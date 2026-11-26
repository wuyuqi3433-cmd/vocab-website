// P1-8 模拟考组卷：只读接口，随机抽已学词交给 buildQuestions；绝不写 review_log/cards。
const express = require('express');
const db = require('../server/db');
const { buildQuestions } = require('./quiz');

const router = express.Router();

// 可选的确定性随机（seed）：方便复现同一套卷；不传则真随机
function mulberry32(a) {
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 7;
  for (let i = 0; i < str.length; i++) h = ((h * 31 + str.charCodeAt(i)) >>> 0);
  return h || 1;
}
function shuffled(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// GET /api/decks/:id/mock?count=40&seed=123
router.get('/decks/:id/mock', (req, res) => {
  const deckId = Number(req.params.id);
  const deck = db.prepare('SELECT id, name FROM decks WHERE id = ?').get(deckId);
  if (!deck) return res.status(404).json({ error: '词库不存在' });

  const count = Math.max(1, Math.min(Number(req.query.count) || 40, 80));
  const seedRaw = String(req.query.seed || '').trim();
  const rand = seedRaw ? mulberry32(hashSeed(seedRaw)) : Math.random;

  // 只取已学（repetitions>0）且未移出的卡；纯读，不缓存
  const pool = db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0
  `).all(deckId);

  const questions = buildQuestions(deckId, shuffled(pool, rand), count);
  const note = questions.length < count
    ? `该词库已学可考词不足，实际出题 ${questions.length} 道`
    : null;
  res.json({
    questions,
    total: questions.length,
    requested: count,
    available: pool.length,
    deck_id: deckId,
    deck_name: deck.name,
    note,
  });
});

module.exports = router;
