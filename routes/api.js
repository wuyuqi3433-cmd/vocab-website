const express = require('express');
const db = require('../server/db');
const { scheduleFSRS } = require('../server/srs-fsrs');

const router = express.Router();

// 新建卡片时，若同一单词已在其他词库学过，继承其进度
function seedCardFromSibling(wordId, headword, deckId) {
  const sib = db.prepare(`
    SELECT c.* FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.headword = ? AND w.deck_id != ? AND c.repetitions > 0
    ORDER BY c.last_reviewed DESC LIMIT 1
  `).get(headword, deckId);
  if (!sib) return;
  db.prepare(`UPDATE cards SET ease_factor=?, interval_days=?, repetitions=?, due_date=?,
      last_reviewed=?, lapses=?, fsrs_stability=?, fsrs_difficulty=?
    WHERE id = ?`).run(
    sib.ease_factor, sib.interval_days, sib.repetitions, sib.due_date,
    sib.last_reviewed, sib.lapses, sib.fsrs_stability, sib.fsrs_difficulty, wordId
  );
}

// ---------- plan helpers ----------
function getPlan(deckId) {
  if (!deckId) return {};
  let p = db.prepare('SELECT * FROM plans WHERE deck_id = ?').get(deckId);
  if (!p) {
    db.prepare('INSERT OR IGNORE INTO plans (deck_id) VALUES (?)').run(deckId);
    p = db.prepare('SELECT * FROM plans WHERE deck_id = ?').get(deckId);
  }
  return p;
}

function clampNum(v, min, max, dflt) {
  v = Number(v);
  if (!Number.isFinite(v)) return dflt;
  return Math.min(max, Math.max(min, Math.round(v * 100) / 100));
}

// CORS: allow browser extensions to call the capture API
router.use((req, res, next) => {
  const origin = req.get('origin') || '';
  if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ---------- quick capture from browser extension ----------
router.post('/capture', (req, res) => {
  let word = String(req.body?.word || '').toLowerCase().trim();
  word = word.split(/[\s\t,，]/)[0].replace(/[^a-z'-]/g, '');
  if (!word || word.length > 40) return res.status(400).json({ error: '无效单词' });

  db.prepare("INSERT OR IGNORE INTO decks (name) VALUES ('生词本')").run();
  const deck = db.prepare("SELECT id FROM decks WHERE name = '生词本'").get();

  const existing = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?').get(deck.id, word);
  if (existing) return res.json({ ok: true, added: false, word });

  const info = db.prepare('INSERT INTO words (deck_id, headword) VALUES (?, ?)').run(deck.id, word);
  db.prepare('INSERT INTO cards (word_id) VALUES (?)').run(info.lastInsertRowid);
  seedCardFromSibling(info.lastInsertRowid, word, deck.id);
  res.status(201).json({ ok: true, added: true, word });
});

// ---------- decks ----------
router.get('/decks', (req, res) => {
  const rows = db.prepare(`
    SELECT d.*,
      (SELECT COUNT(*) FROM words w WHERE w.deck_id = d.id) AS total_words,
      (SELECT COUNT(*) FROM words w JOIN cards c ON c.word_id = w.id
        WHERE w.deck_id = d.id AND c.repetitions > 0) AS learned_words,
      (SELECT COUNT(*) FROM words w JOIN cards c ON c.word_id = w.id
        WHERE w.deck_id = d.id AND substr(c.due_date,1,10) <= date('now','localtime') AND c.repetitions > 0 AND c.suspended = 0) AS due_words,
      (SELECT COUNT(*) FROM review_log r JOIN cards c ON c.id = r.card_id JOIN words w ON w.id = c.word_id
        WHERE w.deck_id = d.id AND r.reviewed_at >= datetime('now','-30 days','localtime')) AS recent_reviews,
      (SELECT MAX(r.reviewed_at) FROM review_log r JOIN cards c ON c.id = r.card_id JOIN words w ON w.id = c.word_id
        WHERE w.deck_id = d.id) AS last_studied
    FROM decks d
    ORDER BY recent_reviews DESC, last_studied IS NULL, last_studied DESC, d.created_at DESC
  `).all();
  res.json(rows);
});

router.post('/decks', (req, res) => {
  const { name, description = '' } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: '词库名不能为空' });
  try {
    const info = db.prepare('INSERT INTO decks (name, description) VALUES (?, ?)')
      .run(name.trim(), description);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: '词库已存在' });
    throw e;
  }
});

router.delete('/decks/:id', (req, res) => {
  db.prepare('DELETE FROM decks WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- import ----------
router.post('/decks/:id/words', (req, res) => {
  const deckId = Number(req.params.id);
  const deck = db.prepare('SELECT id, is_system FROM decks WHERE id = ?').get(deckId);
  if (!deck) return res.status(404).json({ error: '词库不存在' });
  if (deck.is_system) return res.status(403).json({ error: '系统自带词库不支持手动导入，请创建自己的词库' });

  let words = [];
  if (Array.isArray(req.body?.words)) {
    words = req.body.words;
  } else if (typeof req.body?.text === 'string') {
    // one word per line; strip line numbers like "1. apple" or "1 apple"
    words = req.body.text.split(/\r?\n/)
      .map((l) => l.trim().replace(/^\d+[.、)\s]+/, '').split(/[\s\t,，]/)[0])
      .filter(Boolean);
  }
  const sanitize = (w) => String(w).normalize('NFKC').toLowerCase().trim()
    .split(/[\s\t,，]/)[0].replace(/[^a-z'-]/g, '').slice(0, 40);
  words = [...new Set(words.map(sanitize).filter(Boolean))];
  if (!words.length) return res.status(400).json({ error: '没有可导入的单词' });

  const insWord = db.prepare('INSERT OR IGNORE INTO words (deck_id, headword) VALUES (?, ?)');
  const insCard = db.prepare('INSERT OR IGNORE INTO cards (word_id) VALUES (?)');
  const getWord = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?');

  const tx = db.transaction(() => {
    for (const w of words) {
      insWord.run(deckId, w);
      const row = getWord.get(deckId, w);
      if (row) {
        insCard.run(row.id);
        seedCardFromSibling(row.id, w, deckId);
      }
    }
  });
  tx();

  // 词典校验：本地词典（含屈折变化表）查不到释义的词照常入库，但明确告知
  const dictCheck = db.prepare(`
    SELECT (EXISTS(SELECT 1 FROM dictionary_cn WHERE headword = @w)
         OR EXISTS(SELECT 1 FROM lemmas l JOIN dictionary_cn d ON d.headword = l.lemma WHERE l.form = @w)) AS ok
  `);
  const missingWords = words.filter((w) => !dictCheck.get({ w }).ok);

  res.status(201).json({ imported: words.length, words, missing: missingWords });
});

router.get('/decks/:id/words', (req, res) => {
  const rows = db.prepare(`
    SELECT w.id, w.headword,
      c.id AS card_id, c.due_date, c.interval_days, c.repetitions, c.ease_factor,
      c.suspended, c.lapses, c.starred,
      (EXISTS(SELECT 1 FROM dictionary_cn dc WHERE dc.headword = w.headword)
       OR EXISTS(SELECT 1 FROM lemmas l JOIN dictionary_cn d ON d.headword = l.lemma WHERE l.form = w.headword)
      ) AS has_dict
    FROM words w LEFT JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? ORDER BY w.headword
  `).all(Number(req.params.id));
  res.json(rows);
});

// ---------- 本词库今日学习/复习的具体单词 ----------
router.get('/decks/:id/today', (req, res) => {
  const deckId = Number(req.params.id);
  const today = "date('now','localtime')";
  const base = `
    FROM review_log r
    JOIN cards c ON c.id = r.card_id
    JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = @id AND date(r.reviewed_at) = ${today}`;
  // 新学：该卡片的首次学习发生在今天；复习：更早之前学过
  const firstDay = `(SELECT MIN(date(reviewed_at)) FROM review_log WHERE card_id = c.id)`;
  const pick = (cond) => db.prepare(`
    SELECT w.headword, MAX(r.reviewed_at) AS last_at ${base} AND ${cond}
    GROUP BY w.headword ORDER BY last_at DESC
  `).all({ id: deckId }).map((r) => r.headword);

  res.json({
    new: pick(`${firstDay} = ${today}`),
    reviewed: pick(`${firstDay} < ${today}`),
  });
});

// toggle "removed from study rotation" (word stays in the list)
// 标星/取消标星（不熟标记）：同名单词跨词库同步
router.post('/cards/:id/star', (req, res) => {
  const card = db.prepare(`
    SELECT c.id, c.word_id, w.headword FROM cards c JOIN words w ON w.id = c.word_id
    WHERE c.id = ?`).get(Number(req.params.id));
  if (!card) return res.status(404).json({ error: '卡片不存在' });
  const starred = req.body?.starred ? 1 : 0;
  const info = db.prepare(`
    UPDATE cards SET starred = ? WHERE word_id IN (
      SELECT id FROM words WHERE headword = ?
    )`).run(starred, card.headword);
  res.json({ ok: true, starred: !!starred, synced: info.changes });
});

router.post('/cards/:id/suspend', (req, res) => {
  const suspended = req.body?.suspended ? 1 : 0;
  const info = db.prepare('UPDATE cards SET suspended = ? WHERE id = ?')
    .run(suspended, Number(req.params.id));
  if (!info.changes) return res.status(404).json({ error: '卡片不存在' });
  res.json({ ok: true, suspended });
});

router.delete('/words/:id', (req, res) => {
  db.prepare('DELETE FROM words WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// 按单词（而非卡片）标星：供词卡详情弹窗使用，同名单词跨词库同步
router.post('/words/star', (req, res) => {
  const headword = String(req.body?.headword || '').toLowerCase().trim();
  if (!headword) return res.status(400).json({ error: '缺少单词' });
  const starred = req.body?.starred ? 1 : 0;
  const info = db.prepare(`
    UPDATE cards SET starred = ? WHERE word_id IN (SELECT id FROM words WHERE headword = ?)
  `).run(starred, headword);
  res.json({ ok: true, starred: !!starred, synced: info.changes });
});

// ---------- study ----------
// GET study queue: due cards first, then new cards up to dailyNew limit
router.get('/decks/:id/study', (req, res) => {
  const deckId = Number(req.params.id);
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 20, 100));
  const newLimit = Math.max(1, Math.min(Number(req.query.newLimit) || 10, 50));

  const due = db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.due_date
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND substr(c.due_date,1,10) <= date('now','localtime') AND c.repetitions > 0
      AND c.suspended = 0
    ORDER BY c.due_date LIMIT ?
  `).all(deckId, limit);

  const fresh = db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.due_date
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND c.repetitions = 0 AND substr(c.due_date,1,10) <= date('now','localtime')
      AND c.suspended = 0
    ORDER BY w.id LIMIT ?
  `).all(deckId, newLimit);

  res.json({ due, new_cards: fresh });
});

// POST review result -> SM-2 (uses per-deck plan params)
router.post('/cards/:id/review', (req, res) => {
  const cardId = Number(req.params.id);
  const rating = Number(req.body?.rating);
  if (![1, 2, 3, 4].includes(rating)) return res.status(400).json({ error: 'rating 必须是 1-4' });

  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
  if (!card) return res.status(404).json({ error: '卡片不存在' });

  const wordRow = db.prepare('SELECT deck_id, headword FROM words WHERE id = ?').get(card.word_id);

  const next = scheduleFSRS(card, rating);

  // 星标词加练：复习间隔减半（下限 1 天），让不熟的词更频繁出现
  if (card.starred) {
    const scaled = Math.max(next.interval_days * 0.5, 1);
    next.interval_days = Math.round(scaled * 100) / 100;
    const d = new Date(Date.now() + scaled * 86400000);
    const pad = (n) => String(n).padStart(2, '0');
    next.due_date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  db.prepare(`UPDATE cards SET ease_factor=@ease_factor, interval_days=@interval_days,
    repetitions=@repetitions, due_date=@due_date, last_reviewed=@last_reviewed,
    lapses=lapses+@lapse,
    fsrs_stability=COALESCE(@fsrs_stability, fsrs_stability),
    fsrs_difficulty=COALESCE(@fsrs_difficulty, fsrs_difficulty)
    WHERE id=@id`)
    .run({ fsrs_stability: null, fsrs_difficulty: null, ...next, lapse: rating === 1 ? 1 : 0, id: cardId });

  // 同步进度到其他词库中的同一单词
  if (wordRow?.headword) {
    const newLapses = (card.lapses || 0) + (rating === 1 ? 1 : 0);
    db.prepare(`UPDATE cards SET
        ease_factor=?, interval_days=?, repetitions=?, due_date=?, last_reviewed=?,
        lapses=MAX(lapses, ?),
        fsrs_stability=COALESCE(?, fsrs_stability),
        fsrs_difficulty=COALESCE(?, fsrs_difficulty)
      WHERE id IN (
        SELECT c2.id FROM cards c2 JOIN words w2 ON w2.id = c2.word_id
        WHERE w2.headword = ? AND w2.deck_id != ?
      )`).run(
      next.ease_factor, next.interval_days, next.repetitions, next.due_date, next.last_reviewed,
      newLapses,
      next.fsrs_stability ?? null, next.fsrs_difficulty ?? null,
      wordRow.headword, wordRow.deck_id
    );
  }

  db.prepare(`INSERT INTO review_log (card_id, rating, prev_interval, new_interval, prev_ease, new_ease, qtype)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(cardId, rating, card.interval_days, next.interval_days, card.ease_factor, next.ease_factor,
      String(req.body?.qtype || ''));

  // 方案 C：标星词连续答对（评分 ≥3，即 good/easy）3 次 → 自动摘星，回归正常节奏
  // 评分 1/2（答错、勉强/近似拼写）会重置连对计数；跨词库按单词同步摘星
  const UNSTAR_AFTER = 3;
  let autoUnstarred = false;
  if (card.starred && rating >= 3) {
    const recent = db.prepare(`
      SELECT rating FROM review_log WHERE card_id = ? ORDER BY reviewed_at DESC, id DESC LIMIT ?
    `).all(cardId, UNSTAR_AFTER);
    if (recent.length === UNSTAR_AFTER && recent.every((x) => x.rating >= 3)) {
      const info = db.prepare(`
        UPDATE cards SET starred = 0 WHERE word_id IN (SELECT id FROM words WHERE headword = ?)
      `).run(wordRow.headword);
      if (info.changes) autoUnstarred = true;
    }
  }

  res.json({ ...next, auto_unstarred: autoUnstarred });
});

// ---------- study plan ----------
router.get('/decks/:id/plan', (req, res) => {
  const deckId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM decks WHERE id = ?').get(deckId))
    return res.status(404).json({ error: '词库不存在' });

  res.json(getPlan(deckId));
});

router.put('/decks/:id/plan', (req, res) => {
  const deckId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM decks WHERE id = ?').get(deckId))
    return res.status(404).json({ error: '词库不存在' });

  getPlan(deckId); // ensure row exists

  const b = req.body || {};
  // 学习日与考试日期已下线：随时可学；考试倒计时为全局设置（见 /api/exam）
  // 记忆算法固定为 FSRS；顺带将 plans 表的历史参数（SM-2 倍率、旧算法标记）重置为默认
  db.prepare(`UPDATE plans SET daily_new=?, weekly_days='0,1,2,3,4,5,6', exam_date=NULL,
    hard_factor=0.7, easy_bonus=1.15, algorithm='fsrs' WHERE deck_id=?`).run(
    clampNum(b.daily_new, 0, 200, 10),
    deckId
  );
  res.json(getPlan(deckId));
});

// ---------- 全局考试倒计时（首页设置） ----------
const EXAM_SUBJECTS = ['CET-4', 'CET-6', 'IELTS'];
router.get('/exam', (req, res) => {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'exam'").get();
  res.json(row ? JSON.parse(row.value) : null);
});
router.put('/exam', (req, res) => {
  const { subject = '', date = '' } = req.body || {};
  if (subject && !EXAM_SUBJECTS.includes(subject))
    return res.status(400).json({ error: '考试科目仅支持 CET-4 / CET-6 / IELTS' });
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    return res.status(400).json({ error: '日期格式无效' });
  const value = subject && date ? JSON.stringify({ subject, date }) : null;
  if (value) {
    db.prepare("INSERT INTO app_settings (key, value) VALUES ('exam', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(value);
  } else {
    db.prepare("DELETE FROM app_settings WHERE key = 'exam'").run();
  }
  res.json(value ? JSON.parse(value) : null);
});

// ---------- dictionary lookup ----------
router.get('/lookup/:word', (req, res) => {
  const word = req.params.word.toLowerCase().trim();

  const cn = db.prepare('SELECT * FROM dictionary_cn WHERE headword = ?').get(word)
    || lookupCnByLemma(word);

  let en = db.prepare("SELECT data FROM dictionary_en WHERE headword = ?").get(word);

  // 英英释义缺失时后台抓取（不阻塞响应，3 秒超时），下次查询即可命中缓存
  if (!en && process.env.DICT_EN_ONLINE !== '0' && !res.writableEnded) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        clearTimeout(timer);
        if (data) db.prepare('INSERT OR REPLACE INTO dictionary_en (headword, data) VALUES (?, ?)').run(word, JSON.stringify(data));
      })
      .catch(() => clearTimeout(timer));
  }

  res.json({
    headword: word,
    starred: !!db.prepare(`
      SELECT MAX(c.starred) AS s FROM cards c JOIN words w ON w.id = c.word_id WHERE w.headword = ?
    `).get(word)?.s,
    cn: cn ? { phonetic: cn.phonetic,
      // 按词性分行的释义：保留换行供前端分行展示，仅压缩行内空白
      translation: cn.translation
        .replace(/\(([^()]*[a-zA-Z][^()]*)\)/g, '')
                .replace(/\((?:英|美|亦|古|[法德以瑞典西意])[^)]{0,15}\)/g, '')
        .replace(/[^\S\n]+/g, ' ')
        .trim() } : null,
    en: en ? JSON.parse(en.data) : null,
    related: db.prepare(`
      SELECT kind, pos, word, tran FROM word_related WHERE headword = ? ORDER BY kind, pos
    `).all(word),
    examples: db.prepare(`
      SELECT sentence, sentence_cn FROM word_examples WHERE headword = ? LIMIT 3
    `).all(word),
  });
});

// ECDICT stores inflections in `exchange`; map "p/d/i/3" forms back to lemma translation
function lookupCnByLemma(word) {
  const ex = db.prepare(`
    SELECT d.* FROM dictionary_cn d
    JOIN lemmas l ON l.lemma = d.headword
    WHERE l.form = ?`).get(word);
  return ex || null;
}

// ---------- custom translation (手动补释义) ----------
router.put('/words/:id/translation', (req, res) => {
  const word = db.prepare('SELECT headword FROM words WHERE id = ?').get(Number(req.params.id));
  if (!word) return res.status(404).json({ error: '单词不存在' });
  const translation = String(req.body?.translation || '').trim();
  if (!translation) return res.status(400).json({ error: '释义不能为空' });

  const existing = db.prepare('SELECT phonetic FROM dictionary_cn WHERE headword = ?').get(word.headword);
  if (existing) {
    db.prepare('UPDATE dictionary_cn SET translation = ? WHERE headword = ?').run(translation, word.headword);
  } else {
    db.prepare('INSERT INTO dictionary_cn (headword, translation) VALUES (?, ?)').run(word.headword, translation);
  }
  res.json({ ok: true });
});

// ---------- export (CSV 备份) ----------
router.get('/export/csv', (req, res) => {
  const rows = db.prepare(`
    SELECT d.name AS deck, w.headword, dcn.translation, dcn.phonetic,
           c.repetitions, c.lapses, c.interval_days, c.ease_factor, c.due_date
    FROM words w
    JOIN decks d ON d.id = w.deck_id
    LEFT JOIN cards c ON c.word_id = w.id
    LEFT JOIN dictionary_cn dcn ON dcn.headword = w.headword
    ORDER BY d.name, w.headword
  `).all();

  const esc = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s; // 防 CSV 公式注入
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = ['词库', '单词', '释义', '音标', '已学次数', '答错次数', '当前间隔(天)', '难度系数', '下次复习时间'];
  const csv = '\uFEFF' + [header.map(esc).join(','), ...rows.map((r) =>
    [r.deck, r.headword, r.translation, r.phonetic, r.repetitions ?? 0, r.lapses ?? 0, r.interval_days ?? 0, r.ease_factor ?? '', r.due_date ?? ''].map(esc).join(',')
  )].join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vocab-export-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

// ---------- import (从导出的 CSV 恢复) ----------
// 解析含引号/换行的标准 CSV
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

router.post('/import/csv', (req, res) => {
  const csv = String(req.body?.csv || '');
  if (!csv.trim()) return res.status(400).json({ error: 'CSV 内容为空' });

  // 去掉 BOM，解析并跳过表头
  const rows = parseCsv(csv.replace(/^\uFEFF/, ''));
  if (!rows.length) return res.status(400).json({ error: 'CSV 内容为空' });
  const dataRows = rows[0][0] === '词库' ? rows.slice(1) : rows;

  const insDeck = db.prepare('INSERT OR IGNORE INTO decks (name) VALUES (?)');
  const getDeck = db.prepare('SELECT id FROM decks WHERE name = ?');
  const insWord = db.prepare('INSERT OR IGNORE INTO words (deck_id, headword) VALUES (?, ?)');
  const getWord = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?');
  const insCard = db.prepare('INSERT INTO cards (word_id) VALUES (?)');
  const updCard = db.prepare(`UPDATE cards SET repetitions=?, lapses=?, interval_days=?, ease_factor=?,
      due_date=?, fsrs_stability=COALESCE(?, fsrs_stability), fsrs_difficulty=COALESCE(?, fsrs_difficulty)
    WHERE id = ?`);
  const upsertDict = db.prepare(`
    INSERT INTO dictionary_cn (headword, phonetic, translation) VALUES (?, ?, ?)
    ON CONFLICT(headword) DO UPDATE SET
      translation = COALESCE(NULLIF(dictionary_cn.translation,''), excluded.translation),
      phonetic = COALESCE(dictionary_cn.phonetic, excluded.phonetic)`);

  let decksCreated = 0, wordsAdded = 0, cardsUpdated = 0, defsFilled = 0;
  const tx = db.transaction(() => {
    for (const r of dataRows) {
      if (r.length < 2 || !r[0].trim() || !r[1].trim()) continue;
      const [deckName, headword, translation, phonetic, reps, lapses, interval, ease, dueDate] = r.map((s) => s.trim());
      const w = headword.toLowerCase();
      if (!w.match(/^[\w'-]+$/)) continue;

      const deckExisted = getDeck.get(deckName);
      if (!deckExisted) { insDeck.run(deckName); decksCreated++; }
      const deckId = getDeck.get(deckName).id;

      const existed = getWord.get(deckId, w);
      insWord.run(deckId, w);
      const wordRow = existed || getWord.get(deckId, w);
      if (!existed) {
        wordsAdded++;
        seedCardFromSibling(wordRow.id, w, deckId);
        insCard.run(wordRow.id);
      }

      // 恢复学习进度：仅当备份进度不少于现有进度时覆盖
      const rep = Math.max(0, Number(reps) || 0);
      if (rep > 0) {
        const card = db.prepare('SELECT * FROM cards WHERE word_id = ?').get(wordRow.id);
        if ((card?.repetitions || 0) < rep) {
          updCard.run(
            rep,
            Math.max(card?.lapses || 0, Number(lapses) || 0),
            Number(interval) || card?.interval_days || 0,
            Number(ease) || card?.ease_factor || 2.5,
            dueDate || card?.due_date,
            null, null,
            card.id
          );
          cardsUpdated++;
        }
      }

      if (translation) {
        const before = db.prepare('SELECT translation FROM dictionary_cn WHERE headword = ?').get(w);
        upsertDict.run(w, phonetic || null, translation);
        if (!before || !before.translation) defsFilled++;
      }
    }
  });
  tx();

  res.json({
    ok: true,
    decks_created: decksCreated,
    words_added: wordsAdded,
    cards_updated: cardsUpdated,
    definitions_filled: defsFilled,
  });
});

// ---------- 重命名（仅自建词库）----------
router.put('/decks/:id/rename', (req, res) => {
  const deck = db.prepare('SELECT id, is_system FROM decks WHERE id = ?').get(Number(req.params.id));
  if (!deck) return res.status(404).json({ error: '词库不存在' });
  if (deck.is_system) return res.status(403).json({ error: '系统自带词库不能重命名' });

  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: '名称不能为空' });
  if (db.prepare('SELECT id FROM decks WHERE name = ? AND id != ?').get(name, deck.id))
    return res.status(409).json({ error: '已有同名词库' });

  db.prepare('UPDATE decks SET name = ? WHERE id = ?').run(name, deck.id);
  res.json({ ok: true, name });
});

module.exports = router;
