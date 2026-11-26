const express = require('express');
const db = require('../server/db');
const quiz = require('./quiz');

const router = express.Router();

// 连续答对多少次自动毕业
const CLEAR_STREAK = 2;

function normalizeHeadword(raw) {
  const h = String(raw || '').toLowerCase().trim();
  if (!h || h.length > 64) return null;
  return h;
}

function wordExists(headword) {
  return !!db.prepare('SELECT 1 FROM words WHERE headword = ? LIMIT 1').get(headword);
}

// 记录一次复习评分到错词本（由 POST /api/cards/:id/review 调用；与跨词库同步同一顺序）
const recordReviewTx = db.transaction((headword, rating, qtype) => {
  if (!headword) return;
  if (rating === 1) {
    // 答错：收录/复活 + 错次 +1；added_at 保持首次收录时间
    db.prepare(`
      INSERT INTO wrong_book (headword, added_at, cleared_at, streak, misses, last_type)
      VALUES (?, datetime('now','localtime'), NULL, 0, 1, ?)
      ON CONFLICT(headword) DO UPDATE SET
        misses = wrong_book.misses + 1,
        streak = 0,
        cleared_at = NULL,
        last_type = excluded.last_type
    `).run(headword, String(qtype || ''));
  } else if (rating === 2) {
    // 近似拼写（hard）不算巩固：连对计数清零，但仍留在错词本
    db.prepare('UPDATE wrong_book SET streak = 0 WHERE headword = ? AND cleared_at IS NULL').run(headword);
  } else {
    // good/easy：只在未毕业记录上累计连对；连对 2 次自动毕业
    const row = db.prepare('SELECT streak FROM wrong_book WHERE headword = ? AND cleared_at IS NULL').get(headword);
    if (!row) return;
    const nextStreak = (row.streak || 0) + 1;
    if (nextStreak >= CLEAR_STREAK) {
      db.prepare("UPDATE wrong_book SET streak = ?, cleared_at = datetime('now','localtime') WHERE headword = ?")
        .run(CLEAR_STREAK, headword);
    } else {
      db.prepare('UPDATE wrong_book SET streak = ? WHERE headword = ?').run(nextStreak, headword);
    }
  }
});

function recordReview(headword, rating, qtype) {
  recordReviewTx(headword, rating, qtype);
}

// GET /api/wrong-book?deck_id=&status=active|cleared|all
router.get('/wrong-book', (req, res) => {
  const deckId = Number(req.query.deck_id) || null;
  const status = ['active', 'cleared', 'all'].includes(req.query.status) ? req.query.status : 'active';
  const where = [];
  const params = [];
  if (status === 'active') where.push('wb.cleared_at IS NULL');
  else if (status === 'cleared') where.push('wb.cleared_at IS NOT NULL');
  if (deckId) {
    // 与错词队列口径一致：词必须在该库、且有可练习的卡（已学、未移出）
    where.push(`EXISTS (
      SELECT 1 FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND w.headword = wb.headword
        AND c.repetitions > 0 AND c.suspended = 0
    )`);
    params.push(deckId);
  }
  const order = status === 'cleared' ? 'wb.cleared_at DESC' : 'wb.added_at DESC, wb.headword';
  const items = db.prepare(`
    SELECT wb.headword, wb.added_at, wb.cleared_at, wb.streak, wb.misses, wb.last_type,
           dcn.translation AS translation
    FROM wrong_book wb
    LEFT JOIN dictionary_cn dcn ON dcn.headword = wb.headword
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${order}
  `).all(...params);

  // 补该库 card_id（进入巩固时前端/调试需要用）
  let cardMap = new Map();
  if (deckId) {
    const cs = db.prepare(`
      SELECT w.headword, c.id AS card_id FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0
    `).all(deckId);
    cardMap = new Map(cs.map((r) => [r.headword, r.card_id]));
  }

  const payload = {
    total: items.length,
    items: items.map((r) => ({
      ...r,
      card_id: deckId ? (cardMap.get(r.headword) ?? null) : null,
    })),
  };

  // 全库视图额外给各词库的 active 数，供首页"去巩固"选择词库（与词库页按钮同口径）
  if (!deckId) {
    payload.by_deck = db.prepare(`
      SELECT d.id AS deck_id, d.name AS deck_name, COUNT(DISTINCT wb.headword) AS n
      FROM wrong_book wb
      JOIN words w ON w.headword = wb.headword
      JOIN cards c ON c.word_id = w.id
      JOIN decks d ON d.id = w.deck_id
      WHERE wb.cleared_at IS NULL AND c.repetitions > 0 AND c.suspended = 0
      GROUP BY d.id
      ORDER BY n DESC, d.id
    `).all();
  }

  res.json(payload);
});

// GET /api/wrong-book/quiz?deck_id=&count=30
router.get('/wrong-book/quiz', (req, res) => {
  const deckId = Number(req.query.deck_id) || null;
  if (!deckId) return res.status(400).json({ error: '缺少 deck_id' });
  const n = Math.min(Math.max(Number(req.query.count) || 30, 1), 100);

  const pool = db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
    FROM wrong_book wb
    JOIN words w ON w.headword = wb.headword AND w.deck_id = ?
    JOIN cards c ON c.word_id = w.id
    WHERE wb.cleared_at IS NULL AND c.repetitions > 0 AND c.suspended = 0
  `).all(deckId);

  const questions = quiz.buildQuestions(deckId, pool, Math.min(n, pool.length));
  res.json({ questions, total: questions.length, pool: pool.length, deck_id: deckId });
});

// POST /api/wrong-book/:headword/clear —— 手动让某个词毕业
router.post('/wrong-book/:headword/clear', (req, res) => {
  const headword = normalizeHeadword(req.params.headword);
  if (!headword) return res.status(400).json({ error: '无效单词' });
  const info = db.prepare(`
    UPDATE wrong_book SET cleared_at = datetime('now','localtime'), streak = ?
    WHERE headword = ?
  `).run(CLEAR_STREAK, headword);
  if (!info.changes) return res.status(404).json({ error: '该词不在错词本' });
  res.json({ ok: true, headword });
});

// POST /api/wrong-book/:headword/add —— 手动收录（P1-8 模拟考错题一键收录用）
router.post('/wrong-book/:headword/add', (req, res) => {
  const headword = normalizeHeadword(req.params.headword);
  if (!headword) return res.status(400).json({ error: '无效单词' });
  if (!wordExists(headword)) return res.status(404).json({ error: '单词不在任何词库中' });
  const lastType = String(req.body?.last_type || '');
  db.prepare(`
    INSERT INTO wrong_book (headword, added_at, cleared_at, streak, misses, last_type)
    VALUES (?, datetime('now','localtime'), NULL, 0, 0, ?)
    ON CONFLICT(headword) DO UPDATE SET cleared_at = NULL, streak = 0, last_type = excluded.last_type
  `).run(headword, lastType);
  res.json({ ok: true, headword });
});

module.exports = router;
module.exports.recordReview = recordReview;
