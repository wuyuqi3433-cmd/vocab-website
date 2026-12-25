const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../server/db');
const { scheduleFSRS } = require('../server/srs-fsrs');
const reviewCache = require('../server/review-cache');
const quizRouter = require('./quiz');
const { recordReview: recordWrongBook } = require('./wrong-book');
const { parseFullDetails } = require('../scripts/youdao-extra');
const { createExamStore } = require('../server/exam-store');

const router = express.Router();

// 考试倒计时与成绩归档记录（app_settings.exam / app_settings.exam_history）
const examStore = createExamStore(db);

// 词条数据变化（补释义/删词等）可能让某些题型从"出不了题"变成"出得了题"，
// 复习队列长度随之变化；让包含该词的词库缓存失效，保证题数口径不滞后。
function invalidateWordDecks(headword) {
  const rows = db.prepare('SELECT DISTINCT deck_id FROM words WHERE headword = ?').all(headword);
  for (const r of rows) reviewCache.invalidate(r.deck_id);
}

// 新建卡片时，若同一单词已在其他词库学过，继承其进度
function seedCardFromSibling(wordId, headword, deckId) {
  const sib = db.prepare(`
    SELECT c.* FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.headword = ? AND w.deck_id != ? AND c.repetitions > 0
    ORDER BY c.last_reviewed DESC LIMIT 1
  `).get(headword, deckId);
  if (!sib) return;
  db.prepare(`UPDATE cards SET ease_factor=?, interval_days=?, repetitions=?, due_date=?,
      last_reviewed=?, lapses=?, fsrs_stability=?, fsrs_difficulty=?, starred=?
    WHERE word_id = ?`).run(
    sib.ease_factor, sib.interval_days, sib.repetitions, sib.due_date,
    sib.last_reviewed, sib.lapses, sib.fsrs_stability, sib.fsrs_difficulty,
    sib.starred ? 1 : 0, wordId
  );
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
router.post('/capture', async (req, res) => {
  let word = String(req.body?.word || '').toLowerCase().trim();
  word = word.split(/[\s\t,，]/)[0].replace(/[^a-z'-]/g, '');
  if (!word || word.length > 40) return res.status(400).json({ error: '无效单词' });

  db.prepare("INSERT OR IGNORE INTO decks (name) VALUES ('生词本')").run();
  const deck = db.prepare("SELECT id FROM decks WHERE name = '生词本'").get();

  const existing = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?').get(deck.id, word);
  if (existing) return res.json({ ok: true, added: false, word, deck_id: deck.id });

  const info = db.prepare('INSERT INTO words (deck_id, headword) VALUES (?, ?)').run(deck.id, word);
  db.prepare('INSERT INTO cards (word_id) VALUES (?)').run(info.lastInsertRowid);
  seedCardFromSibling(info.lastInsertRowid, word, deck.id);
  reviewCache.invalidate(deck.id);

  // 缺少本地释义时自动联网查词补全（失败不影响入库）
  let autoFilled = false;
  try {
    const r = await ensureOnlineWord(word);
    if (r && !r.cached) autoFilled = true;
  } catch (_) {}

  res.status(201).json({ ok: true, added: true, word, deck_id: deck.id, auto_filled: autoFilled });
});

// ---------- decks ----------
const stmtDecksAll = db.prepare('SELECT * FROM decks');
const HAS_DICT_SQL = `((dcn.translation IS NOT NULL AND trim(dcn.translation) != '')
  OR EXISTS (SELECT 1 FROM lemmas l JOIN dictionary_cn d2 ON d2.headword = l.lemma
    WHERE l.form = w.headword AND d2.translation IS NOT NULL AND trim(d2.translation) != ''))`;
const stmtDeckCardStats = db.prepare(`
  WITH today AS (SELECT date('now','localtime') AS d)
  SELECT w.deck_id,
    COUNT(*) AS total_words,
    SUM(CASE WHEN c.repetitions > 0 THEN 1 ELSE 0 END) AS learned_words,
    SUM(CASE WHEN c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
      AND ${HAS_DICT_SQL} THEN 1 ELSE 0 END) AS new_words,
    SUM(CASE WHEN c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
      AND NOT ${HAS_DICT_SQL} THEN 1 ELSE 0 END) AS new_missing_dict,
    SUM(CASE WHEN c.repetitions = 0 AND c.suspended = 1 THEN 1 ELSE 0 END) AS suspended_unlearned,
    SUM(CASE WHEN c.repetitions > 0 AND c.suspended = 0
      AND substr(c.due_date,1,10) <= (SELECT d FROM today) THEN 1 ELSE 0 END) AS due_words,
    SUM(CASE WHEN c.repetitions > 0 AND c.suspended = 0
      AND substr(c.due_date,1,10) <= (SELECT d FROM today)
      AND (c.starred = 1 OR c.lapses >= 2) THEN 1 ELSE 0 END) AS due_hard,
    MIN(5, SUM(CASE WHEN c.starred = 1 AND c.repetitions > 0 AND c.suspended = 0
      AND substr(c.due_date,1,10) > (SELECT d FROM today)
      AND (c.last_reviewed IS NULL OR date(c.last_reviewed) < (SELECT d FROM today)) THEN 1 ELSE 0 END)) AS star_extra
  FROM words w
  LEFT JOIN cards c ON c.word_id = w.id
  LEFT JOIN dictionary_cn dcn ON dcn.headword = w.headword
  GROUP BY w.deck_id
`);
const stmtDeckReviewStats = db.prepare(`
  SELECT w.deck_id,
    COUNT(DISTINCT c.word_id) AS reviewed_words,
    SUM(CASE WHEN r.reviewed_at >= datetime('now','-30 days','localtime') THEN 1 ELSE 0 END) AS recent_reviews,
    MAX(r.reviewed_at) AS last_studied
  FROM review_log r
  JOIN cards c ON c.id = r.card_id
  JOIN words w ON w.id = c.word_id
  GROUP BY w.deck_id
`);
const stmtDeckDueCards = db.prepare(`
  SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
  FROM words w JOIN cards c ON c.word_id = w.id
  WHERE w.deck_id = ? AND substr(c.due_date,1,10) <= date('now','localtime') AND c.repetitions > 0
    AND c.suspended = 0 ORDER BY c.due_date
`);
const stmtDeckStarredExtra = db.prepare(`
  SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
  FROM words w JOIN cards c ON c.word_id = w.id
  WHERE w.deck_id = ? AND substr(c.due_date,1,10) > date('now','localtime') AND c.starred = 1
    AND c.repetitions > 0 AND c.suspended = 0
    AND (c.last_reviewed IS NULL OR date(c.last_reviewed) < date('now','localtime'))
  ORDER BY c.last_reviewed ASC LIMIT 5
`);

function ensureDeckReviewQueue(deckId, dueWords, starExtra) {
  const cached = reviewCache.get(deckId);
  if (cached) return cached;
  if (!dueWords && !starExtra) return [];
  const dueCards = stmtDeckDueCards.all(deckId);
  const starredExtra = stmtDeckStarredExtra.all(deckId);
  const seen = new Set(dueCards.map((c) => c.card_id));
  const pool = [...dueCards, ...starredExtra.filter((c) => !seen.has(c.card_id))];
  const questions = quizRouter.buildQuestions(deckId, pool);
  reviewCache.set(deckId, questions);
  return questions;
}

function queryDeckSummaries() {
  const decks = stmtDecksAll.all();
  const cardMap = new Map(stmtDeckCardStats.all().map((r) => [r.deck_id, r]));
  const revMap = new Map(stmtDeckReviewStats.all().map((r) => [r.deck_id, r]));
  const rows = decks.map((d) => {
    const c = cardMap.get(d.id);
    const r = revMap.get(d.id);
    return {
      ...d,
      total_words: c ? c.total_words : 0,
      learned_words: c ? c.learned_words : 0,
      reviewed_words: r ? r.reviewed_words : 0,
      new_words: c ? c.new_words : 0,
      new_missing_dict: c ? c.new_missing_dict : 0,
      suspended_unlearned: c ? c.suspended_unlearned : 0,
      due_words: c ? c.due_words : 0,
      star_extra: c ? c.star_extra : 0,
      due_hard: c ? c.due_hard : 0,
      recent_reviews: r ? r.recent_reviews : 0,
      last_studied: r ? r.last_studied : null,
    };
  });
  rows.sort((a, b) => {
    const aNull = a.last_studied == null ? 1 : 0;
    const bNull = b.last_studied == null ? 1 : 0;
    if (aNull !== bNull) return aNull - bNull;
    if (a.last_studied !== b.last_studied) return a.last_studied < b.last_studied ? 1 : -1;
    if (b.learned_words !== a.learned_words) return b.learned_words - a.learned_words;
    return a.id - b.id;
  });
  return rows;
}

// 服务启动后按事件循环分片预热各词库复习缓存，不阻塞任何 HTTP 请求
function warmReviewCache() {
  try {
    const rows = queryDeckSummaries();
    let idx = 0;
    const step = () => {
      if (idx >= rows.length) return;
      const d = rows[idx++];
      try {
        if (d.due_words || d.star_extra) ensureDeckReviewQueue(d.id, d.due_words, d.star_extra);
      } catch (e) {
        console.error('[warmReviewCache]', d.id, e.message);
      }
      if (idx < rows.length) setImmediate(step);
    };
    setImmediate(step);
  } catch (e) {
    console.error('[warmReviewCache]', e.message);
  }
}

router.get('/decks', (req, res) => {
  const rows = queryDeckSummaries();
  // 首页徽章的"题数"与子页按钮完全同源：未命中缓存时即时生成队列并写入缓存
  //（与 quiz 路由共用 buildQuestions，口径一致），命中直接用缓存长度。
  for (const d of rows) {
    d.expected_review = ensureDeckReviewQueue(d.id, d.due_words, d.star_extra).length;
  }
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
  const deckId = Number(req.params.id);
  const deck = db.prepare('SELECT id, is_system FROM decks WHERE id = ?').get(deckId);
  if (!deck) return res.status(404).json({ error: '词库不存在' });
  if (deck.is_system) return res.status(403).json({ error: '系统自带词库不能删除' });
  db.prepare('DELETE FROM decks WHERE id = ?').run(deckId);
  reviewCache.invalidate(deckId);
  res.json({ ok: true });
});

// ---------- import ----------
router.post('/decks/:id/words', async (req, res) => {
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

  let added = 0;
  let skipped = 0;
  const tx = db.transaction(() => {
    for (const w of words) {
      const insRes = insWord.run(deckId, w);
      if (insRes.changes > 0) added++;
      else skipped++;
      const row = getWord.get(deckId, w);
      if (row && insCard.run(row.id).changes > 0) {
        seedCardFromSibling(row.id, w, deckId);
      }
    }
  });
  tx();
  reviewCache.invalidate(deckId);

  // 本地词典查不到释义的词优先联网补全；已有释义但缺例句或同近义词的历史词条也顺带补齐详情（并发 4，单次最多 60 词）
  const dictCheck = db.prepare(`
    SELECT (EXISTS(SELECT 1 FROM dictionary_cn WHERE headword = @w AND translation != '')
         OR EXISTS(SELECT 1 FROM lemmas l JOIN dictionary_cn d ON d.headword = l.lemma WHERE l.form = @w AND d.translation != '')) AS ok
  `);
  const initialMissing = words.filter((w) => !dictCheck.get({ w }).ok);
  const initialMissingSet = new Set(initialMissing);
  const initialNeedsDetails = words.filter((w) =>
    !initialMissingSet.has(w)
    && !onlineDetailsAttempted.has(w)
    && (!stmtHasExample.get(w) || !stmtHasRelated.get(w))
  );
  const autoFilled = [];
  const detailsFilled = [];
  const queue = [...initialMissing, ...initialNeedsDetails].slice(0, 60);
  if (queue.length) {
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length) {
        const hw = queue.shift();
        try {
          const r = await ensureOnlineWord(hw);
          if (initialMissingSet.has(hw)) {
            if (r && r.translation) autoFilled.push(hw);
          } else if (r && r.details_filled) {
            detailsFilled.push(hw);
          }
        } catch (_) { /* 单个联网查询失败不影响其余词入库 */ }
      }
    });
    await Promise.all(workers);
    reviewCache.invalidate(deckId);
  }
  const stillMissing = words.filter((w) => !dictCheck.get({ w }).ok);

  res.status(201).json({
    imported: words.length,
    added,
    skipped,
    words,
    auto_filled: autoFilled.length,
    online_filled: autoFilled.length,
    details_filled: detailsFilled.length,
    missing: stillMissing,
  });
});

router.get('/decks/:id/words', (req, res) => {
  const rows = db.prepare(`
    SELECT w.id, w.headword,
      c.id AS card_id, c.due_date, c.interval_days, c.repetitions, c.ease_factor,
      c.suspended, c.lapses, c.starred,
      (EXISTS(SELECT 1 FROM dictionary_cn dc WHERE dc.headword = w.headword AND dc.translation IS NOT NULL AND trim(dc.translation) != '')
       OR EXISTS(SELECT 1 FROM lemmas l JOIN dictionary_cn d ON d.headword = l.lemma WHERE l.form = w.headword AND d.translation IS NOT NULL AND trim(d.translation) != '')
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
  const cardId = Number(req.params.id);
  const suspended = req.body?.suspended ? 1 : 0;
  const sync = !!req.body?.sync;
  const wordRow = db.prepare(`
    SELECT w.deck_id, w.headword FROM cards c
    JOIN words w ON w.id = c.word_id WHERE c.id = ?
  `).get(cardId);
  if (!wordRow) return res.status(404).json({ error: '卡片不存在' });

  let synced = 1;
  if (sync && wordRow.headword) {
    const info = db.prepare(`
      UPDATE cards SET suspended = ?
      WHERE word_id IN (SELECT id FROM words WHERE headword = ?)
    `).run(suspended, wordRow.headword);
    synced = info.changes;
    invalidateWordDecks(wordRow.headword);
  } else {
    db.prepare('UPDATE cards SET suspended = ? WHERE id = ?').run(suspended, cardId);
    reviewCache.invalidate(wordRow.deck_id);
  }
  res.json({ ok: true, suspended, synced });
});

router.delete('/words/:id', (req, res) => {
  const id = Number(req.params.id);
  const word = db.prepare(`
    SELECT w.id, w.deck_id, d.is_system
    FROM words w JOIN decks d ON d.id = w.deck_id
    WHERE w.id = ?
  `).get(id);
  if (!word) return res.status(404).json({ error: '单词不存在' });
  if (word.is_system) return res.status(403).json({ error: '系统自带词库不支持删除单词' });
  db.prepare('DELETE FROM words WHERE id = ?').run(id);
  reviewCache.invalidate(word.deck_id);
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

function parseDurationSlices(rawSlices) {
  if (!Array.isArray(rawSlices) || !rawSlices.length) return [];
  const merged = new Map();
  let total = 0;
  for (const s of rawSlices) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) continue;
    const ms = Math.round(Number(s.ms));
    if (!Number.isFinite(ms) || ms <= 0) continue;
    const clamped = Math.min(ms, 86400000 - total);
    if (clamped <= 0) break;
    merged.set(s.date, (merged.get(s.date) || 0) + clamped);
    total += clamped;
  }
  return [...merged.entries()].map(([date, ms]) => ({ date, ms }));
}

// POST review result -> FSRS-4.5 (with exam retention scaling)
router.post('/cards/:id/review', (req, res) => {
  const cardId = Number(req.params.id);
  const rating = Number(req.body?.rating);
  if (![1, 2, 3, 4].includes(rating)) return res.status(400).json({ error: 'rating 必须是 1-4' });
  // 答题耗时（毫秒）：非法/负数按 0；上限 1 天，防止异常值污染统计
  const rawDuration = Number(req.body?.duration_ms);
  const durationMs = Number.isFinite(rawDuration) && rawDuration > 0
    ? Math.min(Math.round(rawDuration), 86400000)
    : 0;
  const slices = parseDurationSlices(req.body?.duration_slices);
  const hasMultiDaySlices = slices.length >= 2;

  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
  if (!card) return res.status(404).json({ error: '卡片不存在' });

  const wordRow = db.prepare('SELECT deck_id, headword FROM words WHERE id = ?').get(card.word_id);
  // 复习提交后到期状态已变化，缓存的预览队列作废
  if (wordRow) reviewCache.invalidate(wordRow.deck_id);

  const next = scheduleFSRS(card, rating, { exam: examStore.readExam() });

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
    invalidateWordDecks(wordRow.headword);
  }

  const logInfo = db.prepare(`INSERT INTO review_log (card_id, rating, prev_interval, new_interval, prev_ease, new_ease, qtype, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cardId, rating, card.interval_days, next.interval_days, card.ease_factor, next.ease_factor,
      String(req.body?.qtype || ''), hasMultiDaySlices ? 0 : durationMs);

  // 单题跨越多天时，将切分后的时长写入 study_time_slices，review_log.duration_ms 置 0 防重复统计
  if (hasMultiDaySlices) {
    const insSlice = db.prepare(
      'INSERT INTO study_time_slices (review_log_id, deck_id, study_date, duration_ms) VALUES (?, ?, ?, ?)'
    );
    const deckId = wordRow?.deck_id || 0;
    for (const s of slices) {
      insSlice.run(logInfo.lastInsertRowid, deckId, s.date, s.ms);
    }
  }

  // 错词本：答错自动收录、连对两次自动毕业（按 headword，跨词库一致）
  const wrongType = String(req.body?.wrong_type || req.body?.qtype || '');
  recordWrongBook(wordRow?.headword, rating, wrongType);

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
      if (info.changes) {
        autoUnstarred = true;
        invalidateWordDecks(wordRow.headword);
      }
    }
  }

  res.json({ ...next, auto_unstarred: autoUnstarred });
});

// ---------- 全局考试倒计时（首页设置）+ 考试成绩归档记录 ----------
// 业务逻辑集中在 server/exam-store.js；此处只做 HTTP 层适配（err.status 兜底 400）
const examErrorStatus = (err) => (Number.isInteger(err?.status) ? err.status : 400);

router.get('/exam', (req, res) => {
  try {
    examStore.archiveExpiredExam(); // 考期已过 → 自动归档进 exam_history 并清空 exam
    res.json(examStore.readExam());
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

router.put('/exam', (req, res) => {
  try {
    const r = examStore.saveExam(req.body || {});
    // 历史日期直接归档：{ archived: true, exam: null, record }
    if (r.archived) return res.json({ archived: true, exam: null, record: r.record });
    // 兼容旧接口：设置成功返回 { subject, date }，清除返回 null
    res.json(r.exam);
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

// 考试成绩归档记录
router.get('/exam/records', (req, res) => {
  try {
    examStore.archiveExpiredExam(); // 先归档过期考试，列表即刻包含刚归档的记录
    res.json({ records: examStore.readRecords() });
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/exam/records', (req, res) => {
  try {
    const r = examStore.addRecord(req.body || {});
    res.status(201).json(r);
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

router.patch('/exam/records/:id', (req, res) => {
  try {
    const r = examStore.updateRecord(req.params.id, req.body || {});
    res.json(r);
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

router.delete('/exam/records/:id', (req, res) => {
  try {
    const r = examStore.deleteRecord(req.params.id);
    res.json(r);
  } catch (err) {
    res.status(examErrorStatus(err)).json({ error: err.message });
  }
});

// ---------- 评分方式设置（P0-2：详细评级开关） ----------
// app_settings.grading = {detailed:boolean, easyMs:number}；缺省视为开启
const DEFAULT_GRADING = { detailed: true, easyMs: 1200 };
function readGrading() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'grading'").get();
  if (!row) return { ...DEFAULT_GRADING };
  try {
    const v = JSON.parse(row.value) || {};
    return {
      detailed: v.detailed !== false,
      easyMs: Number.isFinite(Number(v.easyMs)) && Number(v.easyMs) >= 300 && Number(v.easyMs) <= 5000
        ? Math.round(Number(v.easyMs))
        : DEFAULT_GRADING.easyMs,
    };
  } catch (_) {
    return { ...DEFAULT_GRADING };
  }
}
router.get('/grading', (req, res) => {
  res.json(readGrading());
});
router.put('/grading', (req, res) => {
  const body = req.body || {};
  if (typeof body.detailed !== 'boolean') return res.status(400).json({ error: 'detailed 必须是布尔值' });
  const easyMs = body.easyMs == null ? DEFAULT_GRADING.easyMs : Number(body.easyMs);
  if (!Number.isFinite(easyMs) || easyMs < 300 || easyMs > 5000)
    return res.status(400).json({ error: 'easyMs 必须是 300–5000 之间的数字' });
  const value = JSON.stringify({ detailed: body.detailed, easyMs: Math.round(easyMs) });
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('grading', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(value);
  res.json(JSON.parse(value));
});

// ---------- 每日目标设置（P1-7） ----------
// app_settings.goal = {new:1..200, review:0..500, updated_at}；无记录返回 null（前端隐藏目标卡）
const DEFAULT_GOAL = { new: 20, review: 0 };
function readGoal() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'goal'").get();
  if (!row) return null;
  try {
    const g = JSON.parse(row.value) || {};
    const nNew = Math.round(Number(g.new));
    const nReview = Math.round(Number(g.review));
    if (!Number.isInteger(nNew) || nNew < 1 || nNew > 200) return null;
    return {
      new: nNew,
      review: Number.isInteger(nReview) && nReview >= 0 && nReview <= 500 ? nReview : 0,
      updated_at: g.updated_at || null,
    };
  } catch (_) {
    return null;
  }
}
router.get('/goal', (req, res) => {
  res.json(readGoal());
});
router.put('/goal', (req, res) => {
  const body = req.body || {};
  const nNew = Number(body.new);
  const nReview = body.review == null ? DEFAULT_GOAL.review : Number(body.review);
  if (!Number.isInteger(nNew) || nNew < 1 || nNew > 200)
    return res.status(400).json({ error: '新学目标需为 1–200 的整数' });
  if (!Number.isInteger(nReview) || nReview < 0 || nReview > 500)
    return res.status(400).json({ error: '复习目标需为 0–500 的整数（0 表示不限）' });
  const value = JSON.stringify({ new: nNew, review: nReview, updated_at: new Date().toISOString() });
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('goal', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(value);
  res.json(JSON.parse(value));
});

// ---------- 发音（P0-3：有道真人音频优先 + 本地缓存） ----------
// 仅接受"单词"形态的入参（真人发音接口只适合单词；句子由前端走 TTS）。
const AUDIO_WORD_RE = /^[A-Za-z][A-Za-z' -]{0,63}$/;
const AUDIO_DIR = path.join(__dirname, '..', 'data', 'audio');
const AUDIO_TTL = 2592000; // 30 天

router.get('/audio/:word', async (req, res) => {
  const word = String(req.params.word || '').trim();
  // 拒绝路径穿越/任意内容：只允许字母、空格、连字符、撇号，且必须以字母开头
  if (!AUDIO_WORD_RE.test(word) || word.includes('..')) {
    return res.status(400).json({ error: '无效单词' });
  }
  const type = String(req.query.type) === '1' ? 1 : 2; // 1 英音 / 2 美音，默认美音
  const hash = crypto.createHash('md5').update(word).digest('hex');
  const dir = path.join(AUDIO_DIR, String(type));
  const file = path.join(dir, `${hash}.mp3`);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }

  if (fs.existsSync(file)) {
    return res.sendFile(file, { maxAge: AUDIO_TTL * 1000 });
  }

  try {
    const upstream = await fetch(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${type}`,
      { signal: AbortSignal.timeout(3000), headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    if (!upstream.ok) return res.status(404).json({ error: '语音获取失败' });
    const contentType = String(upstream.headers.get('content-type') || '');
    if (!contentType.startsWith('audio')) return res.status(404).json({ error: '语音格式异常' });
    const buf = Buffer.from(await upstream.arrayBuffer());
    // 落盘失败不影响本次响应
    try { fs.writeFileSync(file, buf); } catch (_) { /* ignore */ }
    res.set('Cache-Control', `public, max-age=${AUDIO_TTL}`);
    res.type(contentType || 'audio/mpeg');
    return res.send(buf);
  } catch (_) {
    return res.status(404).json({ error: '语音获取失败' }); // 前端回退 TTS，不 500
  }
});

// ---------- global search (供 cmdk 搜索面板使用) ----------
router.get('/search', (req, res) => {
  const raw = String(req.query.q || '').trim();
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 20, 40));
  if (!raw) return res.json({ words: [] });

  const hasLatin = /[a-zA-Z]/.test(raw);
  let rows = [];

  const escLike = (s) => s.replace(/[\\%_]/g, '\\$&');
  if (hasLatin) {
    const q = raw.toLowerCase();
    const qEsc = escLike(q);
    const prefixRows = db.prepare(`
      SELECT dc.headword, dc.phonetic, dc.translation
      FROM dictionary_cn dc
      WHERE dc.headword LIKE ? ESCAPE '\\'
      ORDER BY
        CASE WHEN dc.headword = ? THEN 0 ELSE 1 END,
        length(dc.headword) ASC,
        dc.headword ASC
      LIMIT ?
    `).all(`${qEsc}%`, q, limit);
    rows = prefixRows;

    if (rows.length < limit) {
      const seen = new Set(rows.map((r) => r.headword));
      const subRows = db.prepare(`
        SELECT dc.headword, dc.phonetic, dc.translation
        FROM dictionary_cn dc
        WHERE dc.headword LIKE ? ESCAPE '\\'
        ORDER BY length(dc.headword) ASC, dc.headword ASC
        LIMIT ?
      `).all(`%${qEsc}%`, limit * 2);
      for (const r of subRows) {
        if (seen.has(r.headword)) continue;
        seen.add(r.headword);
        rows.push(r);
        if (rows.length >= limit) break;
      }
    }
  } else {
    rows = db.prepare(`
      SELECT dc.headword, dc.phonetic, dc.translation,
        EXISTS(SELECT 1 FROM words w WHERE w.headword = dc.headword) AS in_deck
      FROM dictionary_cn dc
      WHERE dc.translation LIKE ? ESCAPE '\\'
      ORDER BY in_deck DESC, length(dc.headword) ASC, dc.headword ASC
      LIMIT ?
    `).all(`%${escLike(raw)}%`, limit);
  }

  if (!rows.length) return res.json({ words: [] });

  const headwords = rows.map((r) => r.headword);
  const placeholders = headwords.map(() => '?').join(',');
  const metaRows = db.prepare(`
    SELECT w.headword, d.name AS deck_name, MAX(COALESCE(c.starred, 0)) AS starred
    FROM words w
    JOIN decks d ON d.id = w.deck_id
    LEFT JOIN cards c ON c.word_id = w.id
    WHERE w.headword IN (${placeholders})
    GROUP BY w.headword, d.name
    ORDER BY d.id
  `).all(...headwords);

  const deckMap = new Map();
  const starMap = new Map();
  for (const m of metaRows) {
    if (!deckMap.has(m.headword)) deckMap.set(m.headword, []);
    deckMap.get(m.headword).push(m.deck_name);
    if (m.starred) starMap.set(m.headword, true);
  }

  const words = rows.map((r) => {
    const cleaned = String(r.translation || '')
      .replace(/\(([^()]*[a-z]{2,}[^()]*)\)/g, '')
      .replace(/（([^（）]*[a-z]{2,}[^（）]*)）/g, '')
      .replace(/\((?:英|美|亦|古|[法德以瑞典西意])[^)]{0,15}\)/g, '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)[0] || '';
    return {
      headword: r.headword,
      phonetic: r.phonetic || '',
      translation: cleaned,
      decks: deckMap.get(r.headword) || [],
      starred: !!starMap.get(r.headword),
    };
  });

  res.json({ words });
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

  const inDecks = db.prepare(`
    SELECT DISTINCT d.name, c.suspended FROM words w
    JOIN decks d ON d.id = w.deck_id
    LEFT JOIN cards c ON c.word_id = w.id
    WHERE w.headword = ? ORDER BY d.id
  `).all(word);
  res.json({
    headword: word,
    in_decks: inDecks.map((x) => ({ name: x.name, suspended: !!(x.suspended === null ? 0 : x.suspended) })),
    starred: !!db.prepare(`
      SELECT MAX(c.starred) AS s FROM cards c JOIN words w ON w.id = c.word_id WHERE w.headword = ?
    `).get(word)?.s,
    cn: cn ? { phonetic: cn.phonetic,
      // 按词性分行的释义：保留换行供前端分行展示，仅压缩行内空白
      translation: (cn.translation || '')
        .replace(/\(([^()]*[a-z]{2,}[^()]*)\)/g, '')
        .replace(/（([^（）]*[a-z]{2,}[^（）]*)）/g, '')
        .replace(/\((?:英|美|亦|古|[法德以瑞典西意])[^)]{0,15}\)/g, '')
        .replace(/[^\S\n]+/g, ' ')
        .trim() } : null,
    en: en ? JSON.parse(en.data) : null,
    related: db.prepare(`
      SELECT kind, pos, word, tran FROM word_related WHERE headword = ? ORDER BY kind, pos
    `).all(word),
    examples: db.prepare(`
      SELECT sentence, sentence_cn FROM word_examples
      WHERE headword = ?
      ORDER BY (
        CASE
          WHEN (substr(trim(sentence), -1) IN ('.', '!', '?') OR substr(trim(sentence), -2, 1) IN ('.', '!', '?'))
           AND (length(trim(sentence)) - length(replace(trim(sentence), ' ', ''))) >= 4
          THEN 0 ELSE 1
        END
      ), length(sentence) ASC
      LIMIT 3
    `).all(word),
    // P2-10：短语搭配（最多 8 条）与词源（无则 null）
    phrases: db.prepare('SELECT phrase AS p, translation AS t FROM word_phrases WHERE headword = ? ORDER BY rowid LIMIT 8')
      .all(word).map((x) => ({ p: x.p, t: x.t || '' })),
    etymology: (db.prepare('SELECT content FROM word_etymology WHERE headword = ?').get(word) || {}).content || null,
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
  invalidateWordDecks(word.headword);
  res.json({ ok: true });
});

// ---------- 在线查词（本地词典缺失时联网获取） ----------
// 数据源：有道词典公开接口（返回中文释义 + 英美音标），失败时按错误返回
function onlineLookup(word) {
  return fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j) return null;
      const entry = j.ec?.word?.[0];
      const lines = [];
      let phonetic = '';
      if (entry) {
        phonetic = entry.usphone || entry.ukphone || '';
        for (const tr of entry.trs || []) {
          for (const t of tr.tr || []) {
            const rawLi = t.l?.i?.[0];
            const li = typeof rawLi === 'string' ? rawLi.replace(/\r?\n/g, ' ').trim() : '';
            if (li && !lines.includes(li)) lines.push(li);
          }
        }
      }
      // 兜底：网络释义（无 ec 词条时）
      if (!lines.length && j.web_trans?.['web-translation']?.[0]) {
        const tr = j.web_trans['web-translation'][0].trans?.map((x) => x.value).filter(Boolean) || [];
        if (tr.length) lines.push('n. ' + tr.slice(0, 4).join('；'));
      }
      if (!lines.length) return null;
      return { translation: lines.join('\n'), phonetic, ...parseFullDetails(j, word) };
    })
    .catch(() => null);
}

// 联网查词时顺带写入例句/同近义词/短语/词源（失败不影响主流程；均按约束幂等去重）
function saveYoudaoExtra(headword, extraOrPhrases, etymologyArg) {
  const extra = Array.isArray(extraOrPhrases)
    ? { phrases: extraOrPhrases, etymology: etymologyArg, examples: [], related: [] }
    : (extraOrPhrases || {});
  const { phrases = [], etymology = '', examples = [], related = [] } = extra;
  const addedStats = { examplesAdded: 0, relatedAdded: 0, phrasesAdded: 0, etymologyAdded: 0 };
  try {
    const tx = db.transaction(() => {
      if (examples.length) {
        const curCount = db.prepare('SELECT COUNT(*) AS cnt FROM word_examples WHERE headword = ?').get(headword)?.cnt || 0;
        const quota = Math.min(3, Math.max(0, 5 - curCount));
        if (quota > 0) {
          const insEx = db.prepare('INSERT OR IGNORE INTO word_examples (headword, sentence, sentence_cn) VALUES (?, ?, ?)');
          let added = 0;
          for (const ex of examples) {
            if (added >= quota) break;
            if (!ex?.sentence || !ex?.sentence_cn) continue;
            const info = insEx.run(headword, String(ex.sentence).trim(), String(ex.sentence_cn).trim());
            if (info.changes > 0) {
              added++;
              addedStats.examplesAdded++;
            }
          }
        }
      }
      if (related.length) {
        const insRel = db.prepare('INSERT OR IGNORE INTO word_related (headword, kind, pos, word, tran) VALUES (?, ?, ?, ?, ?)');
        for (const r of related) {
          const rw = String(r?.word || '').trim();
          const rt = String(r?.tran || '').trim();
          if (!rw || !rt) continue;
          const kind = r.kind === 'synonym' ? 'synonym' : 'relative';
          const info = insRel.run(headword, kind, String(r.pos || ''), rw, rt);
          if (info.changes > 0) addedStats.relatedAdded++;
        }
      }
      const insPhr = db.prepare('INSERT OR IGNORE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)');
      for (const p of phrases.slice(0, 8)) {
        const phrase = String(p.p || '').trim();
        if (!phrase) continue;
        const info = insPhr.run(headword, phrase, String(p.t || ''));
        if (info.changes > 0) addedStats.phrasesAdded++;
      }
      if (etymology) {
        const info = db.prepare(`INSERT INTO word_etymology (headword, content, source, fetched_at)
          VALUES (?, ?, 'youdao', datetime('now','localtime'))
          ON CONFLICT(headword) DO NOTHING`).run(headword, etymology);
        if (info.changes > 0) addedStats.etymologyAdded++;
      }
    });
    tx();
  } catch (_) { /* 附加数据失败不影响主流程 */ }
  return addedStats;
}

// 合并联网释义与本地已有释义：按词性分组去重，本地优先（保留已有义项顺序与用词），
// 联网数据只补充本地没有的义项，避免重复。
function mergeTranslation(localTran, onlineTran) {
  const { cleanTranslation } = require('../scripts/translation-clean');
  const opts = { strictPOS: true, dropArchaicWhenRich: true, maxSensesPerPos: 7, maxLineLen: 68 };
  if (!localTran) return cleanTranslation(onlineTran, opts) || onlineTran;
  const merged = cleanTranslation(`${localTran}\n${onlineTran}`, opts);
  return merged || localTran;
}

// 进程内去重：已有释义但缺例句/同近义词的词每次运行最多联网补拉一次，避免生僻词反复请求接口
const onlineDetailsAttempted = new Set();
const stmtHasExample = db.prepare('SELECT 1 FROM word_examples WHERE headword = ? LIMIT 1');
const stmtHasRelated = db.prepare('SELECT 1 FROM word_related WHERE headword = ? LIMIT 1');

function extractPosFromTrans(trans) {
  const seen = [];
  for (const line of String(trans || '').split(/\r?\n/)) {
    const m = line.trim().match(/^([a-zA-Z&\/]{1,12})\s*[\.．]\s*/);
    if (!m) continue;
    const p = m[1].toLowerCase();
    if (!seen.includes(p)) seen.push(p);
  }
  return seen.join(',');
}

async function ensureOnlineWord(hw) {
  const existing = db.prepare('SELECT translation, phonetic, pos FROM dictionary_cn WHERE headword = ?').get(hw);
  const hasTrans = !!(existing?.translation && existing.translation.trim());
  const hasEx = !!stmtHasExample.get(hw);
  const hasRel = !!stmtHasRelated.get(hw);

  if (hasTrans && ((hasEx && hasRel) || onlineDetailsAttempted.has(hw))) {
    return { cached: true, translation: existing.translation, phonetic: existing.phonetic || null, details_filled: false };
  }

  const result = await onlineLookup(hw);
  if (!result) {
    if (hasTrans) {
      onlineDetailsAttempted.add(hw);
      return { cached: true, translation: existing.translation, phonetic: existing.phonetic || null, details_filled: false };
    }
    return null;
  }

  if (hasTrans) {
    // 已有释义：不覆盖原释义，仅补空 phonetic/pos 并顺带补全缺失的例句/同近义词/短语/词源
    const keepPhonetic = existing.phonetic || result.phonetic || null;
    const keepPos = existing.pos || extractPosFromTrans(existing.translation) || null;
    if (keepPhonetic !== existing.phonetic || keepPos !== existing.pos) {
      db.prepare('UPDATE dictionary_cn SET phonetic = ?, pos = ? WHERE headword = ?')
        .run(keepPhonetic, keepPos, hw);
    }
    const added = saveYoudaoExtra(hw, result);
    onlineDetailsAttempted.add(hw);
    if (added.examplesAdded > 0 || added.relatedAdded > 0) invalidateWordDecks(hw);
    const detailsFilled = (added.examplesAdded + added.relatedAdded + added.phrasesAdded + added.etymologyAdded) > 0;
    return { cached: true, translation: existing.translation, phonetic: keepPhonetic, details_filled: detailsFilled };
  }

  const merged = mergeTranslation('', result.translation);
  const nextPos = extractPosFromTrans(merged) || null;
  const keepPhonetic = existing?.phonetic || result.phonetic || null;
  if (existing) {
    db.prepare('UPDATE dictionary_cn SET translation = ?, phonetic = ?, pos = COALESCE(NULLIF(pos, \'\'), ?) WHERE headword = ?')
      .run(merged, keepPhonetic, nextPos, hw);
  } else {
    db.prepare('INSERT INTO dictionary_cn (headword, translation, phonetic, pos) VALUES (?, ?, ?, ?)')
      .run(hw, merged, result.phonetic || null, nextPos);
  }
  saveYoudaoExtra(hw, result);
  onlineDetailsAttempted.add(hw);
  invalidateWordDecks(hw);
  return { cached: false, translation: merged, phonetic: keepPhonetic, details_filled: true };
}

// 按单词联网查词并写入词典（供例句点词即查浮层兜底使用）
router.post('/lookup/:word/online', async (req, res) => {
  const hw = String(req.params.word || '').toLowerCase().trim();
  if (!/^[a-z][a-z' -]{0,63}$/.test(hw)) return res.status(400).json({ error: '无效单词' });
  const r = await ensureOnlineWord(hw);
  if (!r) return res.status(404).json({ error: '未查到该词的释义' });
  res.json({ ok: true, ...r });
});

// 联网查询并写入词典（供前端缺释义徽章/词卡使用）
router.post('/words/:id/lookup-online', async (req, res) => {
  const word = db.prepare('SELECT headword FROM words WHERE id = ?').get(Number(req.params.id));
  if (!word) return res.status(404).json({ error: '单词不存在' });
  const r = await ensureOnlineWord(word.headword);
  if (!r) return res.status(404).json({ error: '未查到该词的释义，请手动补充' });
  res.json({ ok: true, ...r });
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
  const insCard = db.prepare('INSERT OR IGNORE INTO cards (word_id) VALUES (?)');
  const updCard = db.prepare(`UPDATE cards SET repetitions=?, lapses=?, interval_days=?, ease_factor=?,
      due_date=?, fsrs_stability=COALESCE(?, fsrs_stability), fsrs_difficulty=COALESCE(?, fsrs_difficulty)
    WHERE id = ?`);
  const upsertDict = db.prepare(`
    INSERT INTO dictionary_cn (headword, phonetic, translation) VALUES (?, ?, ?)
    ON CONFLICT(headword) DO UPDATE SET
      translation = COALESCE(NULLIF(dictionary_cn.translation,''), excluded.translation),
      phonetic = COALESCE(dictionary_cn.phonetic, excluded.phonetic)`);

  let decksCreated = 0, wordsAdded = 0, cardsUpdated = 0, defsFilled = 0;
  const touchedDecks = new Set();
  const tx = db.transaction(() => {
    for (const r of dataRows) {
      if (r.length < 2 || !r[0].trim() || !r[1].trim()) continue;
      const [deckName, headword, translation, phonetic, reps, lapses, interval, ease, dueDate] = r.map((s) => s.trim());
      const w = headword.toLowerCase();
      if (!w.match(/^[\w'-]+$/)) continue;

      const deckExisted = getDeck.get(deckName);
      if (!deckExisted) { insDeck.run(deckName); decksCreated++; }
      const deckId = getDeck.get(deckName).id;
      touchedDecks.add(deckId);

      const existed = getWord.get(deckId, w);
      insWord.run(deckId, w);
      const wordRow = existed || getWord.get(deckId, w);
      if (!existed) {
        wordsAdded++;
        if (insCard.run(wordRow.id).changes > 0) seedCardFromSibling(wordRow.id, w, deckId);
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
  for (const did of touchedDecks) reviewCache.invalidate(did);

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

router.warmReviewCache = warmReviewCache;
module.exports = router;
