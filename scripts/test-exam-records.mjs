// 考试自动归档记录 + 成绩管理单测：node scripts/test-exam-records.mjs
// 使用 better-sqlite3 内存库，直接测试 server/exam-store.js（不依赖 Express / 真实数据库文件）
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const {
  EXAM_SUBJECTS,
  localTodayStr,
  localNowStr,
  isValidDateStr,
  isExamFinished,
  createExamStore,
} = require('../server/exam-store');

let pass = 0;
let fail = 0;
function assert(cond, name, detail) {
  if (cond) { pass++; console.log(`✅ ${name}`); }
  else { fail++; console.log(`❌ ${name}${detail ? ': ' + detail : ''}`); }
}
function expectError(fn, status, message, name) {
  try {
    fn();
    assert(false, name, '未抛出异常');
  } catch (e) {
    const ok = !!e && e.status === status && String(e.message) === message;
    assert(ok, name, `实际 status=${e && e.status}, message=${e && e.message}`);
  }
}
// 本地时间构造器（与 Asia/Shanghai 语义一致，不经过 UTC）
const d = (y, m, day, hh = 0, mm = 0, ss = 0) => new Date(y, m - 1, day, hh, mm, ss);

// ---------- 内存库 ----------
const db = new Database(':memory:');
db.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT)');
const store = createExamStore(db);

const resetAll = () => db.exec('DELETE FROM app_settings');
const setExamRow = (subject, date) => {
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('exam', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify({ subject, date }));
};
const examRowCount = () => db.prepare("SELECT COUNT(*) AS n FROM app_settings WHERE key = 'exam'").get().n;

// ---------- 1. 本地日期/时间纯函数 ----------
console.log('\n== 1. 本地日期与时间（Asia/Shanghai 语义） ==');
assert(Array.isArray(EXAM_SUBJECTS) && EXAM_SUBJECTS.length === 10, 'EXAM_SUBJECTS 共 10 个科目');
assert(
  EXAM_SUBJECTS.includes('CET-4') && EXAM_SUBJECTS.includes('考研') && EXAM_SUBJECTS.includes('TEM-8'),
  'EXAM_SUBJECTS 含 CET-4 / 考研 / TEM-8'
);
assert(localTodayStr(d(2026, 12, 15, 23, 30, 0)) === '2026-12-15', 'localTodayStr 2026-12-15 23:30 → 2026-12-15',
  localTodayStr(d(2026, 12, 15, 23, 30, 0)));
// 关键：本地凌晨 00:30 必须仍是当天（toISOString().slice(0,10) 在 UTC+8 会退到前一天）
assert(localTodayStr(d(2026, 12, 15, 0, 30, 0)) === '2026-12-15', 'localTodayStr 本地 00:30 仍为当天（不使用 UTC）',
  localTodayStr(d(2026, 12, 15, 0, 30, 0)));
assert(localTodayStr(d(2026, 1, 5, 12, 0, 0)) === '2026-01-05', 'localTodayStr 月/日补零',
  localTodayStr(d(2026, 1, 5, 12, 0, 0)));
assert(localNowStr(d(2026, 12, 15, 9, 5, 7)) === '2026-12-15 09:05:07', 'localNowStr 格式 YYYY-MM-DD HH:MM:SS',
  localNowStr(d(2026, 12, 15, 9, 5, 7)));

// ---------- 2. isValidDateStr ----------
console.log('\n== 2. isValidDateStr ==');
assert(isValidDateStr('2026-12-12') === true, '2026-12-12 合法');
assert(isValidDateStr('2024-02-29') === true, '2024-02-29 闰年合法');
assert(isValidDateStr('2026-02-28') === true, '2026-02-28 合法');
assert(isValidDateStr('2026-02-29') === false, '2026-02-29 非闰年拒绝');
assert(isValidDateStr('2026-02-30') === false, '2026-02-30 拒绝');
assert(isValidDateStr('2026-13-01') === false, '2026-13-01 拒绝');
assert(isValidDateStr('2026-00-10') === false, '2026-00-10 拒绝');
assert(isValidDateStr('2026-04-31') === false, '2026-04-31（4 月无 31 日）拒绝');
assert(isValidDateStr('2026-12-32') === false, '2026-12-32 拒绝');
assert(isValidDateStr('2026-1-1') === false, '2026-1-1 格式不严格拒绝');
assert(isValidDateStr('2026-12-12 ') === false, '尾部空格拒绝');
assert(isValidDateStr('20261212') === false, '无分隔符拒绝');
assert(isValidDateStr('') === false, '空串拒绝');
assert(isValidDateStr(null) === false && isValidDateStr(undefined) === false, 'null / undefined 拒绝');
assert(isValidDateStr(20261212) === false, '数字类型拒绝');

// ---------- 3. isExamFinished ----------
console.log('\n== 3. isExamFinished ==');
const exam1212 = { subject: 'CET-4', date: '2026-12-12' };
assert(isExamFinished(exam1212, d(2026, 12, 15, 10, 0, 0)) === true, '考试日 2026-12-12 在 12-15 → 已结束');
assert(isExamFinished(exam1212, d(2026, 12, 13, 0, 0, 0)) === true, '考试次日 00:00 → 已结束');
assert(isExamFinished(exam1212, d(2026, 12, 12, 0, 0, 0)) === false, '考试当天 00:00 → 未结束');
assert(isExamFinished(exam1212, d(2026, 12, 12, 23, 59, 59)) === false, '考试当天 23:59:59 → 仍未结束（left=0）');
assert(isExamFinished({ subject: 'CET-4', date: '2026-12-20' }, d(2026, 12, 15)) === false, '未来日期 → 未结束');
assert(isExamFinished(null, d(2026, 12, 15)) === false, 'exam=null → 未结束');
assert(isExamFinished({ subject: 'CET-4', date: '2026-02-30' }, d(2026, 12, 15)) === false, '非法日期 → 不判为结束');
assert(isExamFinished(exam1212, d(2026, 12, 12, 0, 30, 0)) === false,
  '本地凌晨 00:30 的当天不算结束（避免 UTC 误判）');

// ---------- 4. archiveExpiredExam 自动归档 ----------
console.log('\n== 4. archiveExpiredExam 自动归档 ==');
resetAll();
assert(store.readRecords().length === 0, '初始 exam_history 为空数组');
assert(store.archiveExpiredExam(d(2026, 12, 15)).archived === false, '无考试时 archiveExpiredExam 不归档');

setExamRow('CET-4', '2026-12-12');
const onExamDay = store.archiveExpiredExam(d(2026, 12, 12, 23, 59, 59));
assert(onExamDay.archived === false && onExamDay.record === null, '考试当天不归档', JSON.stringify(onExamDay));
assert(examRowCount() === 1 && store.readExam()?.date === '2026-12-12', '考试当天 app_settings.exam 保留');
assert(store.readRecords().length === 0, '考试当天不产生历史记录');

const archived = store.archiveExpiredExam(d(2026, 12, 15, 10, 30, 0));
assert(archived.archived === true, '2026-12-15 触发自动归档');
assert(
  archived.record && archived.record.subject === 'CET-4' && archived.record.date === '2026-12-12',
  '归档记录保留 subject / date', JSON.stringify(archived.record)
);
assert(archived.record.score === '' && archived.record.note === '', '归档记录 score / note 为空串');
assert(archived.record.archived_at === '2026-12-15 10:30:00', 'archived_at = localNowStr(now)',
  archived.record.archived_at);
assert(typeof archived.record.id === 'string' && archived.record.id.length >= 8, '归档记录 id 为 UUID 字符串',
  archived.record.id);
assert(store.readExam() === null && examRowCount() === 0, '归档后 app_settings.exam 被删除');
assert(store.readRecords().length === 1, '归档后 exam_history 有 1 条记录');

const again = store.archiveExpiredExam(d(2026, 12, 15, 11, 0, 0));
assert(again.archived === false && again.record === null, '二次调用幂等：无 exam 可归档');
assert(store.readRecords().length === 1, '二次调用幂等：历史记录不重复');

// exam 再次写入同一 (subject, date)（如已手动补录过该场考试）→ 不追加重复记录
setExamRow('CET-4', '2026-12-12');
const dupArchive = store.archiveExpiredExam(d(2026, 12, 16, 8, 0, 0));
assert(dupArchive.archived === true && dupArchive.created === false, '已存在同 (subject,date) 记录时不重复追加',
  JSON.stringify(dupArchive));
assert(dupArchive.record.id === archived.record.id, '返回已存在的历史记录（同一 id）');
assert(store.readRecords().length === 1, '历史记录仍为 1 条（幂等）');
assert(store.readExam() === null, '即使重复也删除 app_settings.exam');

// ---------- 5. saveExam ----------
console.log('\n== 5. saveExam ==');
resetAll();
const saved = store.saveExam({ subject: 'CET-6', date: '2026-12-20' }, d(2026, 12, 15, 9, 0, 0));
assert(saved.archived === false && saved.record === null, '未来日期不归档');
assert(saved.exam && saved.exam.subject === 'CET-6' && saved.exam.date === '2026-12-20', '未来日期写入 exam',
  JSON.stringify(saved.exam));
assert(store.readExam()?.subject === 'CET-6' && store.readExam()?.date === '2026-12-20', 'readExam 读回一致');
assert(store.readRecords().length === 0, '未来日期不写 exam_history');

const pastSave = store.saveExam({ subject: 'IELTS', date: '2026-12-01' }, d(2026, 12, 15, 9, 0, 0));
assert(pastSave.archived === true && pastSave.exam === null, '过去日期直接归档并清空 exam', JSON.stringify(pastSave));
assert(pastSave.record.subject === 'IELTS' && pastSave.record.date === '2026-12-01', '归档记录字段正确');
assert(store.readExam() === null, '过去日期写入后 exam 为空');
assert(store.readRecords().length === 1, '过去日期写入后历史记录 1 条');

const pastSaveDup = store.saveExam({ subject: 'IELTS', date: '2026-12-01' }, d(2026, 12, 16, 9, 0, 0));
assert(pastSaveDup.archived === true && pastSaveDup.created === false, '同 (subject,date) 再次提交不重复归档');
assert(pastSaveDup.record.id === pastSave.record.id, '返回已有归档记录 id');
assert(store.readRecords().length === 1, '历史记录仍为 1 条');

const todaySave = store.saveExam({ subject: '考研', date: '2026-12-15' }, d(2026, 12, 15, 8, 0, 0));
assert(todaySave.archived === false && todaySave.exam?.date === '2026-12-15', '考试当天仍写入 exam（未归档）',
  JSON.stringify(todaySave));

const cleared = store.saveExam({}, d(2026, 12, 15, 8, 0, 0));
assert(cleared.exam === null && cleared.archived === false && cleared.record === null, '双空清除 exam',
  JSON.stringify(cleared));
assert(store.readExam() === null && examRowCount() === 0, '双空后 app_settings.exam 已删除');
assert(store.saveExam({ subject: '', date: '' }).exam === null, 'subject / date 均为空串同样清除');

expectError(() => store.saveExam({ subject: 'CET-4' }), 400, '请选择完整的考试科目和日期', '只填科目 → 400');
expectError(() => store.saveExam({ date: '2026-12-20' }), 400, '请选择完整的考试科目和日期', '只填日期 → 400');
expectError(() => store.saveExam({ subject: '   ', date: '2026-12-20' }), 400, '请选择完整的考试科目和日期',
  '科目仅空白视为未填 → 400');
expectError(() => store.saveExam({ subject: 'XYZ', date: '2026-12-20' }), 400, '不支持的考试科目', '非法科目 → 400');
expectError(() => store.saveExam({ subject: 'CET-4', date: '2026-02-30' }), 400, '日期格式无效', '2026-02-30 → 400');
expectError(() => store.saveExam({ subject: 'CET-4', date: '2026-13-01' }), 400, '日期格式无效', '2026-13-01 → 400');
expectError(() => store.saveExam({ subject: 'CET-4', date: '2026/12/20' }), 400, '日期格式无效', '斜杠日期 → 400');
assert(examRowCount() === 0, '校验失败不写入 app_settings.exam');

// ---------- 6. addRecord ----------
console.log('\n== 6. addRecord ==');
resetAll();
const added = store.addRecord({ subject: 'CET-4', date: '2026-06-13', score: '568', note: '一次过' },
  d(2026, 6, 13, 8, 9, 10));
assert(added.record.id && added.record.subject === 'CET-4' && added.record.date === '2026-06-13', 'addRecord 写入成功');
assert(added.record.score === '568' && added.record.note === '一次过', 'score / note 按传入保存');
assert(added.record.archived_at === '2026-06-13 08:09:10', 'archived_at = localNowStr(now)', added.record.archived_at);
assert(added.record.updated_at === undefined, '新建记录不带 updated_at');
assert(Array.isArray(added.records) && added.records.length === 1, 'addRecord 返回全量 records');

expectError(() => store.addRecord({ subject: 'CET-4', date: '2026-06-13' }), 409,
  '该日期的同科目考试记录已存在', '同 (subject,date) 重复 → 409');
assert(store.readRecords().length === 1, '409 后未写入重复记录');

const addedOther = store.addRecord({ subject: 'CET-6', date: '2026-06-13', score: '  512  ' });
assert(addedOther.record.subject === 'CET-6', '同日不同科目允许');
assert(addedOther.record.score === '512', 'score 前后空白被 trim', JSON.stringify(addedOther.record.score));
assert(addedOther.record.note === '', '未传 note 默认为空串');

expectError(() => store.addRecord({ subject: 'BAD', date: '2026-06-13' }), 400, '不支持的考试科目',
  'addRecord 非法科目 → 400');
expectError(() => store.addRecord({ subject: 'CET-4', date: '2026-02-30' }), 400, '日期格式无效',
  'addRecord 非法日期 → 400');
expectError(() => store.addRecord({ subject: 'CET-4', date: '2026-07-01', score: 'x'.repeat(41) }), 400,
  '成绩长度不能超过 40 个字符', 'score 41 字 → 400');
const okScore40 = store.addRecord({ subject: 'CET-4', date: '2026-07-01', score: 'x'.repeat(40) });
assert(okScore40.record.score.length === 40, 'score 恰好 40 字允许');
expectError(() => store.addRecord({ subject: 'CET-4', date: '2026-07-02', note: 'n'.repeat(121) }), 400,
  '备注长度不能超过 120 个字符', 'note 121 字 → 400');
const okNote120 = store.addRecord({ subject: 'CET-4', date: '2026-07-02', note: 'n'.repeat(120) });
assert(okNote120.record.note.length === 120, 'note 恰好 120 字允许');
assert(store.addRecord({ subject: 'GRE', date: '2026-07-03', score: 328 }).record.score === '328',
  '数字 score 转字符串保存');

// ---------- 7. updateRecord ----------
console.log('\n== 7. updateRecord ==');
const targetId = added.record.id;
const upd1 = store.updateRecord(targetId, { score: '600' }, d(2026, 6, 14, 12, 0, 0));
assert(upd1.record.score === '600' && upd1.record.note === '一次过', '修改成绩，其他字段保持不变',
  JSON.stringify(upd1.record));
assert(upd1.record.updated_at === '2026-06-14 12:00:00', 'updated_at = localNowStr(now)', upd1.record.updated_at);
assert(upd1.record.archived_at === '2026-06-13 08:09:10', '更新不影响 archived_at');
assert(upd1.records.length === store.readRecords().length, 'updateRecord 返回全量 records');
assert(store.readRecords().find((r) => r.id === targetId).score === '600', '修改已持久化');

const updClear = store.updateRecord(targetId, { score: '', note: '  ' }, d(2026, 6, 14, 12, 30, 0));
assert(updClear.record.score === '' && updClear.record.note === '', '清空成绩 / 备注（空串与纯空白）',
  JSON.stringify(updClear.record));

const updNote = store.updateRecord(targetId, { note: '二战 600' }, d(2026, 6, 15, 1, 2, 3));
assert(updNote.record.note === '二战 600' && updNote.record.score === '', '仅更新备注，未传字段保持原值');
assert(updNote.record.updated_at === '2026-06-15 01:02:03', 'updated_at 随每次更新刷新');

expectError(() => store.updateRecord(targetId, { score: 'x'.repeat(41) }), 400, '成绩长度不能超过 40 个字符',
  'updateRecord score 超长 → 400');
expectError(() => store.updateRecord(targetId, { note: 'n'.repeat(121) }), 400, '备注长度不能超过 120 个字符',
  'updateRecord note 超长 → 400');
expectError(() => store.updateRecord(targetId, { subject: '不存在的科目' }), 400, '不支持的考试科目',
  'updateRecord 非法科目 → 400');
expectError(() => store.updateRecord(targetId, { date: '2026-02-30' }), 400, '日期格式无效',
  'updateRecord 非法日期 → 400');
assert(store.readRecords().find((r) => r.id === targetId).note === '二战 600', '校验失败不落库');

const extra = store.addRecord({ subject: 'CET-4', date: '2026-07-04' });
expectError(() => store.updateRecord(extra.record.id, { date: '2026-07-01' }), 409,
  '该日期的同科目考试记录已存在', 'updateRecord 改 date 与另一条记录冲突 → 409');
const extra2 = store.addRecord({ subject: 'TOEFL', date: '2026-07-04' });
expectError(() => store.updateRecord(extra2.record.id, { subject: 'CET-4' }), 409,
  '该日期的同科目考试记录已存在', 'updateRecord 改 subject 造成冲突 → 409');
const selfUpd = store.updateRecord(extra.record.id, { subject: 'CET-4', date: '2026-07-04', score: '500' });
assert(selfUpd.record.score === '500', '更新自身相同 (subject,date) 不算冲突');

expectError(() => store.updateRecord('no-such-id', { score: '1' }), 404, '考试记录不存在',
  'updateRecord 不存在 → 404');
expectError(() => store.updateRecord('', { score: '1' }), 404, '考试记录不存在', 'updateRecord 空 id → 404');

// ---------- 8. deleteRecord ----------
console.log('\n== 8. deleteRecord ==');
const beforeDelete = store.readRecords().length;
const del = store.deleteRecord(targetId);
assert(del.ok === true, 'deleteRecord 返回 ok:true');
assert(del.records.length === beforeDelete - 1, 'deleteRecord 返回删除后的全量 records',
  JSON.stringify(del.records.length));
assert(!store.readRecords().some((r) => r.id === targetId), '记录已从 exam_history 移除');
expectError(() => store.deleteRecord(targetId), 404, '考试记录不存在', '重复删除同一记录 → 404');
expectError(() => store.deleteRecord('no-such-id'), 404, '考试记录不存在', 'deleteRecord 不存在 → 404');

// ---------- 9. 排序：date DESC, archived_at DESC, id DESC ----------
console.log('\n== 9. 记录排序（date DESC, archived_at DESC, id DESC） ==');
resetAll();
store.addRecord({ subject: 'CET-4', date: '2026-06-13' }, d(2026, 6, 13, 10, 0, 0));
store.addRecord({ subject: 'CET-6', date: '2026-12-20' }, d(2026, 12, 20, 10, 0, 0));
store.addRecord({ subject: 'IELTS', date: '2026-01-05' }, d(2026, 1, 5, 10, 0, 0));

let sorted = store.readRecords();
assert(sorted.map((r) => r.date).join(',') === '2026-12-20,2026-06-13,2026-01-05',
  '按 date DESC 排序', sorted.map((r) => r.date).join(','));

// 同日多条：archived_at DESC
const sameDayA = store.addRecord({ subject: 'GRE', date: '2026-06-13' }, d(2026, 6, 13, 9, 0, 0));
const sameDayB = store.addRecord({ subject: 'SAT', date: '2026-06-13' }, d(2026, 6, 14, 9, 0, 0));
sorted = store.readRecords();
const jun13 = sorted.filter((r) => r.date === '2026-06-13');
assert(jun13.length === 3, '2026-06-13 共 3 条记录（不同科目）', JSON.stringify(jun13.map((r) => r.subject)));
assert(jun13[0].id === sameDayB.record.id && jun13[1].id === store.readRecords()
  .find((r) => r.subject === 'CET-4' && r.date === '2026-06-13').id && jun13[2].id === sameDayA.record.id,
  '同日按 archived_at DESC 排序（06-14 → 06-13 10:00 → 06-13 09:00）',
  jun13.map((r) => `${r.subject}@${r.archived_at}`).join(' | '));

// 同日且 archived_at 完全相同 → id DESC
resetAll();
const tie1 = store.addRecord({ subject: 'CET-4', date: '2026-08-08' }, d(2026, 8, 8, 12, 0, 0));
const tie2 = store.addRecord({ subject: 'CET-6', date: '2026-08-08' }, d(2026, 8, 8, 12, 0, 0));
sorted = store.readRecords();
const expectedTieIds = [tie1.record.id, tie2.record.id].sort().reverse();
assert(sorted[0].id === expectedTieIds[0] && sorted[1].id === expectedTieIds[1],
  '同日同 archived_at 时按 id DESC 排序', sorted.map((r) => r.id).join(','));

// addRecord / updateRecord 返回的 records 同样是排序后的全量数组
const sortedCheck = store.addRecord({ subject: 'CET-4', date: '2027-01-01' }, d(2026, 12, 31, 12, 0, 0));
assert(sortedCheck.records.length === 3 && sortedCheck.records[0].date === '2027-01-01',
  'addRecord 返回的 records 已排序（最新日期在前）', sortedCheck.records.map((r) => r.date).join(','));

// ---------- 10. 损坏数据容错 + readExam ----------
console.log('\n== 10. 损坏数据容错 ==');
resetAll();
db.prepare("INSERT INTO app_settings (key, value) VALUES ('exam', 'not-json')").run();
assert(store.readExam() === null, 'exam 值非 JSON → readExam 返回 null');
db.prepare("UPDATE app_settings SET value = '[1,2,3]' WHERE key = 'exam'").run();
assert(store.readExam() === null, 'exam 值为数组 → readExam 返回 null');
db.prepare("UPDATE app_settings SET value = '{\"subject\":\"CET-4\",\"date\":\"2026-12-12\"}' WHERE key = 'exam'").run();
assert(store.readExam()?.subject === 'CET-4', '正常 exam JSON 可读');
db.prepare("INSERT INTO app_settings (key, value) VALUES ('exam_history', 'oops')").run();
assert(Array.isArray(store.readRecords()) && store.readRecords().length === 0, 'exam_history 损坏 → 空数组，不抛异常');
db.prepare("UPDATE app_settings SET value = '{\"a\":1}' WHERE key = 'exam_history'").run();
assert(store.readRecords().length === 0, 'exam_history 为对象 → 空数组');
db.prepare("DELETE FROM app_settings").run();
assert(store.readExam() === null && store.readRecords().length === 0, '无记录时 readExam=null / readRecords=[]');

db.close();
console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_EXAM_RECORD_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
