'use strict';

// 考试倒计时设置 + 考试成绩归档记录（存于 app_settings 表，随 JSON 备份自动导出/恢复）
// - app_settings.key = 'exam'         → JSON {"subject":"CET-4","date":"2026-12-12"}
// - app_settings.key = 'exam_history' → JSON 数组，元素：
//   { id, subject, date:'YYYY-MM-DD', score, note, archived_at:'YYYY-MM-DD HH:MM:SS', updated_at? }
//
// 本地时间语义：所有日期比较一律使用本地日历日 YYYY-MM-DD（Asia/Shanghai），
// 禁止使用 toISOString().slice(0, 10)（UTC 会与本地相差 8 小时，考试当天会误判为已结束）。

const crypto = require('crypto');

const EXAM_SUBJECTS = [
  'CET-4', 'CET-6', 'IELTS', '考研', 'TOEFL', 'GRE', 'GMAT', 'SAT', 'TEM-4', 'TEM-8',
];

const SCORE_MAX = 40;
const NOTE_MAX = 120;
const EXAM_KEY = 'exam';
const HISTORY_KEY = 'exam_history';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toDate(now) {
  const d = now instanceof Date ? now : new Date(now);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

// 本地日历日 'YYYY-MM-DD'（按本地年月日，不使用 UTC）
function localTodayStr(now = new Date()) {
  const d = toDate(now);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// 本地时间 'YYYY-MM-DD HH:MM:SS'
function localNowStr(now = new Date()) {
  const d = toDate(now);
  return `${localTodayStr(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// 严格日期校验：格式 YYYY-MM-DD 且为真实存在的公历日期（拒绝 2026-02-30 / 2026-13-01 / 2026-2-3）
function isValidDateStr(str) {
  if (typeof str !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // 用 UTC 构造做纯日历校验（与本地时区无关，不涉及时刻）
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 考试是否已结束：只有严格早于"本地今天"才算结束（考试当天 left === 0，仍视为未结束）
function isExamFinished(exam, now = new Date()) {
  return !!(exam && isValidDateStr(exam.date) && exam.date < localTodayStr(now));
}

// date DESC, archived_at DESC, id DESC（字符串降序比较，纯字典序，不受 locale 影响）
function compareDesc(a, b) {
  if (a === b) return 0;
  return a < b ? 1 : -1;
}

function sortRecords(list) {
  return list.slice().sort((a, b) => (
    compareDesc(String(a.date || ''), String(b.date || ''))
    || compareDesc(String(a.archived_at || ''), String(b.archived_at || ''))
    || compareDesc(String(a.id || ''), String(b.id || ''))
  ));
}

function createExamStore(db) {
  // 业务错误统一携带 HTTP 状态码，由路由层按 err.status 返回
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'HttpError';
      this.status = status;
    }
  }

  const badRequest = (message) => new HttpError(400, message);
  const notFound = (message) => new HttpError(404, message);
  const conflict = (message) => new HttpError(409, message);

  const selectSetting = db.prepare('SELECT value FROM app_settings WHERE key = ?');
  const upsertSetting = db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  const deleteSetting = db.prepare('DELETE FROM app_settings WHERE key = ?');

  function readExam() {
    let row;
    try {
      row = selectSetting.get(EXAM_KEY);
    } catch (_) {
      return null;
    }
    if (!row || !row.value) return null;
    try {
      const v = JSON.parse(row.value);
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
      return v;
    } catch (_) {
      return null;
    }
  }

  function writeExam(exam) {
    upsertSetting.run(EXAM_KEY, JSON.stringify(exam));
  }

  function clearExam() {
    deleteSetting.run(EXAM_KEY);
  }

  function normalizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw.id == null ? '' : String(raw.id);
    if (!id) return null;
    const rec = {
      id,
      subject: raw.subject == null ? '' : String(raw.subject),
      date: raw.date == null ? '' : String(raw.date),
      score: raw.score == null ? '' : String(raw.score),
      note: raw.note == null ? '' : String(raw.note),
      archived_at: raw.archived_at == null ? '' : String(raw.archived_at),
    };
    if (raw.updated_at != null && raw.updated_at !== '') rec.updated_at = String(raw.updated_at);
    return rec;
  }

  // 读取未排序的历史记录（内部用；损坏数据按空数组处理，不抛异常）
  function readRecordsRaw() {
    let row;
    try {
      row = selectSetting.get(HISTORY_KEY);
    } catch (_) {
      return [];
    }
    if (!row || !row.value) return [];
    let parsed;
    try {
      parsed = JSON.parse(row.value);
    } catch (_) {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (const item of parsed) {
      const rec = normalizeRecord(item);
      if (rec) out.push(rec);
    }
    return out;
  }

  function writeRecords(records) {
    upsertSetting.run(HISTORY_KEY, JSON.stringify(records));
  }

  function readRecords() {
    return sortRecords(readRecordsRaw());
  }

  function findBySubjectDate(records, subject, date) {
    return records.find((r) => r.subject === subject && r.date === date) || null;
  }

  function makeRecord({ subject, date, score = '', note = '' }, now) {
    return {
      id: crypto.randomUUID(),
      subject,
      date,
      score,
      note,
      archived_at: localNowStr(now),
    };
  }

  // 把 (subject, date) 归档进 exam_history：同 subject+date 幂等（返回已有记录、不重复追加）
  // 返回 { record, created }
  function archiveInto(records, subject, date, now) {
    const existing = findBySubjectDate(records, subject, date);
    if (existing) return { record: existing, created: false };
    const record = makeRecord({ subject, date }, now);
    records.push(record);
    writeRecords(records);
    return { record, created: true };
  }

  // 过期考试自动归档：已考完（date < 本地今天）则归档进 exam_history 并清空 app_settings.exam
  // archived 表示"这次确实把过期考试归档清空了"（无论该 (subject, date) 记录是否早已存在）；
  // created 额外标明是否新建了历史记录。exam 未过期 / 无考试时返回 { archived:false, record:null }。
  const archiveExpiredExamTx = db.transaction((now) => {
    const exam = readExam();
    if (!isExamFinished(exam, now)) return { archived: false, record: null, created: false };
    const records = readRecordsRaw();
    const { record, created } = archiveInto(records, exam.subject, exam.date, now);
    clearExam();
    return { archived: true, record, created };
  });

  function archiveExpiredExam(now = new Date()) {
    const { archived, record, created } = archiveExpiredExamTx(now);
    return { archived, record, created };
  }

  // 保存考试倒计时设置：
  // - 双空 → 清除
  // - 只填其一 → 400
  // - date < 本地今天 → 直接归档进 exam_history 并清除 exam
  // - 否则写入 app_settings.exam
  const saveExamTx = db.transaction((incoming, now) => {
    const subject = incoming.subject;
    const date = incoming.date;
    if (date < localTodayStr(now)) {
      const records = readRecordsRaw();
      const { record, created } = archiveInto(records, subject, date, now);
      clearExam();
      return { exam: null, archived: true, record, created };
    }
    const exam = { subject, date };
    writeExam(exam);
    return { exam, archived: false, record: null, created: false };
  });

  function saveExam(input = {}, now = new Date()) {
    const body = input && typeof input === 'object' ? input : {};
    const subject = body.subject == null ? '' : String(body.subject).trim();
    const date = body.date == null ? '' : String(body.date).trim();

    if (!subject && !date) {
      clearExam();
      return { exam: null, archived: false, record: null };
    }
    if (!subject || !date) throw badRequest('请选择完整的考试科目和日期');
    if (!EXAM_SUBJECTS.includes(subject)) throw badRequest('不支持的考试科目');
    if (!isValidDateStr(date)) throw badRequest('日期格式无效');

    return saveExamTx({ subject, date }, now);
  }

  const addRecordTx = db.transaction((incoming, now) => {
    const { subject, date, score, note } = incoming;
    const records = readRecordsRaw();
    if (findBySubjectDate(records, subject, date)) throw conflict('该日期的同科目考试记录已存在');
    const record = makeRecord({ subject, date, score, note }, now);
    records.push(record);
    writeRecords(records);
    return { record, records: sortRecords(records) };
  });

  function addRecord(input = {}, now = new Date()) {
    const body = input && typeof input === 'object' ? input : {};
    const subject = body.subject == null ? '' : String(body.subject).trim();
    const date = body.date == null ? '' : String(body.date).trim();
    const score = body.score == null ? '' : String(body.score).trim();
    const note = body.note == null ? '' : String(body.note).trim();

    if (!EXAM_SUBJECTS.includes(subject)) throw badRequest('不支持的考试科目');
    if (!isValidDateStr(date)) throw badRequest('日期格式无效');
    if (score.length > SCORE_MAX) throw badRequest(`成绩长度不能超过 ${SCORE_MAX} 个字符`);
    if (note.length > NOTE_MAX) throw badRequest(`备注长度不能超过 ${NOTE_MAX} 个字符`);

    return addRecordTx({ subject, date, score, note }, now);
  }

  const updateRecordTx = db.transaction((id, patch, now) => {
    const records = readRecordsRaw();
    const idx = records.findIndex((r) => r.id === id);
    if (idx < 0) throw notFound('考试记录不存在');

    const current = { ...records[idx] };

    if (patch.subject !== undefined) {
      const subject = patch.subject == null ? '' : String(patch.subject).trim();
      if (!EXAM_SUBJECTS.includes(subject)) throw badRequest('不支持的考试科目');
      current.subject = subject;
    }
    if (patch.date !== undefined) {
      const date = patch.date == null ? '' : String(patch.date).trim();
      if (!isValidDateStr(date)) throw badRequest('日期格式无效');
      current.date = date;
    }
    if (patch.score !== undefined) {
      const score = patch.score == null ? '' : String(patch.score).trim();
      if (score.length > SCORE_MAX) throw badRequest(`成绩长度不能超过 ${SCORE_MAX} 个字符`);
      current.score = score;
    }
    if (patch.note !== undefined) {
      const note = patch.note == null ? '' : String(patch.note).trim();
      if (note.length > NOTE_MAX) throw badRequest(`备注长度不能超过 ${NOTE_MAX} 个字符`);
      current.note = note;
    }

    const clash = records.some((r, i) => i !== idx && r.subject === current.subject && r.date === current.date);
    if (clash) throw conflict('该日期的同科目考试记录已存在');

    current.updated_at = localNowStr(now);
    records[idx] = current;
    writeRecords(records);
    return { record: current, records: sortRecords(records) };
  });

  function updateRecord(id, patch = {}, now = new Date()) {
    const rid = id == null ? '' : String(id).trim();
    const body = patch && typeof patch === 'object' ? patch : {};
    if (!rid) throw notFound('考试记录不存在');
    return updateRecordTx(rid, body, now);
  }

  const deleteRecordTx = db.transaction((id) => {
    const records = readRecordsRaw();
    const idx = records.findIndex((r) => r.id === id);
    if (idx < 0) throw notFound('考试记录不存在');
    records.splice(idx, 1);
    writeRecords(records);
    return { ok: true, records: sortRecords(records) };
  });

  function deleteRecord(id) {
    const rid = id == null ? '' : String(id).trim();
    if (!rid) throw notFound('考试记录不存在');
    return deleteRecordTx(rid);
  }

  return {
    HttpError,
    readExam,
    readRecords,
    archiveExpiredExam,
    saveExam,
    addRecord,
    updateRecord,
    deleteRecord,
  };
}

module.exports = {
  EXAM_SUBJECTS,
  localTodayStr,
  localNowStr,
  isValidDateStr,
  isExamFinished,
  createExamStore,
};
