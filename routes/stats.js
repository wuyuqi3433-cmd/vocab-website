const express = require('express');
const db = require('../server/db');

const router = express.Router();

// ---------- F. 全局累计统计 ----------
router.get('/stats/overview', (req, res) => {
  const totalReviews = db.prepare('SELECT COUNT(*) AS n FROM review_log').get().n;

  // 打卡天数 & 连续打卡
  const days = db.prepare(`
    SELECT DISTINCT date(reviewed_at) AS d FROM review_log ORDER BY d DESC
  `).all().map((r) => r.d);
  let streak = 0;
  const day = new Date(); day.setHours(0, 0, 0, 0);
  // 今天没学不打断连击：从今天或昨天开始数
  if (!(days.length && days[0] === fmtDate(day))) day.setDate(day.getDate() - 1);
  while (days.includes(fmtDate(day))) { streak++; day.setDate(day.getDate() - 1); }

  const todayCount = db.prepare(
    "SELECT COUNT(*) AS n FROM review_log WHERE date(reviewed_at) = date('now','localtime')"
  ).get().n;

  // 今日按"去重单词"统计：新学 = 首次学习发生在今天；复习 = 今天学了但不是首次
  const firstDaySql = `
    SELECT c.word_id AS wid, MIN(date(r.reviewed_at)) AS first_day
    FROM review_log r JOIN cards c ON c.id = r.card_id
    GROUP BY c.word_id`;
  const todayNew = db.prepare(`
    SELECT COUNT(DISTINCT c.word_id) AS n FROM review_log r
    JOIN cards c ON c.id = r.card_id
    WHERE date(r.reviewed_at) = date('now','localtime')
      AND c.word_id IN (SELECT wid FROM (${firstDaySql}) WHERE first_day = date('now','localtime'))
  `).get().n;
  const todayReviewed = db.prepare(`
    SELECT COUNT(DISTINCT c.word_id) AS n FROM review_log r
    JOIN cards c ON c.id = r.card_id
    WHERE date(r.reviewed_at) = date('now','localtime')
      AND c.word_id NOT IN (SELECT wid FROM (${firstDaySql}) WHERE first_day >= date('now','localtime'))
  `).get().n;

  const totalWords = db.prepare('SELECT COUNT(*) AS n FROM words').get().n;
  const learnedWords = db.prepare('SELECT COUNT(*) AS n FROM cards WHERE repetitions > 0').get().n;

  res.json({
    total_days: days.length,
    streak,
    total_reviews: totalReviews,
    today_reviews: todayCount,
    today_new: todayNew,
    today_reviewed: todayReviewed,
    total_words: totalWords,
    learned_words: learnedWords,
  });
});

function fmtDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- A. 学习热力图（按天复习次数）----------
router.get('/stats/heatmap', (req, res) => {
  const deckId = Number(req.query.deck_id);
  const rows = deckId
    ? db.prepare(`
        SELECT date(r.reviewed_at) AS d, COUNT(*) AS n
        FROM review_log r JOIN cards c ON c.id = r.card_id JOIN words w ON w.id = c.word_id
        WHERE w.deck_id = ?
        GROUP BY d
      `).all(deckId)
    : db.prepare('SELECT date(reviewed_at) AS d, COUNT(*) AS n FROM review_log GROUP BY d').all();
  res.json(rows);
});

// ---------- A2. 学习日历（按月）----------
router.get('/stats/calendar', (req, res) => {
  const deckId = Number(req.query.deck_id);
  const year = Number(req.query.year) || new Date().getFullYear();
  const month = Number(req.query.month) || new Date().getMonth() + 1; // 1-12
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const to = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  const params = [from, to];
  let sql = `
    SELECT date(reviewed_at) AS d, COUNT(*) AS n
    FROM review_log r ${deckId ? 'JOIN cards c ON c.id = r.card_id JOIN words w ON w.id = c.word_id' : ''}
    WHERE date(reviewed_at) BETWEEN ? AND ?
    ${deckId ? 'AND w.deck_id = ?' : ''}
    GROUP BY d`;
  if (deckId) params.push(deckId);

  const rows = db.prepare(sql).all(...params);
  res.json({ year, month, days: Object.fromEntries(rows.map((r) => [r.d, r.n])) });
});

// ---------- B. 各词库掌握度（首页环形图数据已含在 /api/decks，无需单独接口）----------

// ---------- D. 未来 7 天复习量预测 ----------
router.get('/decks/:id/forecast', (req, res) => {
  const deckId = Number(req.params.id);
  const rows = db.prepare(`
    SELECT due_date FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0
  `).all(deckId);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const buckets = [];
  for (let i = 0; i < 8; i++) {
    const d = new Date(today); d.setDate(d.getDate() + i);
    buckets.push({ label: i === 0 ? '今天' : i === 1 ? '明天' : `${d.getMonth() + 1}/${d.getDate()}`, count: 0 });
  }
  for (const r of rows) {
    const due = new Date(r.due_date.replace(' ', 'T'));
    const idx = Math.floor((due - today) / 86400000);
    buckets[Math.min(Math.max(idx, 0), 7)].count++;
  }
  res.json(buckets);
});

// ---------- E. 题型正确率 ----------
router.get('/decks/:id/accuracy', (req, res) => {
  const deckId = Number(req.params.id);
  const rows = db.prepare(`
    SELECT r.qtype AS type,
           COUNT(*) AS total,
           SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END) AS correct
    FROM review_log r
    JOIN cards c ON c.id = r.card_id JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = ? AND r.qtype != ''
    GROUP BY r.qtype ORDER BY total DESC
  `).all(deckId);
  res.json(rows.map((r) => ({
    type: r.type,
    total: r.total,
    correct_rate: Math.round((r.correct / r.total) * 100),
  })));
});

// ---------- C. 记忆保持曲线（基于 SM-2 稳定性模型）----------
router.get('/decks/:id/retention', (req, res) => {
  const deckId = Number(req.params.id);
  const cards = db.prepare(`
    SELECT c.interval_days AS interval,
           COALESCE(c.fsrs_stability, c.interval_days * c.ease_factor) AS stability,
           c.last_reviewed
    FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0 AND c.interval_days >= 1
  `).all(deckId);

  const now = Date.now();
  const buckets = [
    { label: '≤3天', min: 1, max: 3 },
    { label: '4-7天', min: 3, max: 7 },
    { label: '8-14天', min: 7, max: 14 },
    { label: '15-30天', min: 14, max: 30 },
    { label: '>30天', min: 30, max: 1e9 },
  ].map((b) => ({ ...b, retentions: [] }));

  for (const c of cards) {
    if (!c.last_reviewed) continue; // 从未实际复习过的卡（如批量标记已学）无保持度可言
    const elapsed = (now - new Date(c.last_reviewed.replace(' ', 'T')).getTime()) / 86400000;
    const stability = Math.max(c.stability, 0.5);
    const retention = Math.exp(-elapsed / stability);
    const b = buckets.find((x) => c.interval > x.min && c.interval <= x.max);
    if (b) b.retentions.push(retention);
  }

  const result = buckets.map(({ label, retentions }) => ({
    label,
    count: retentions.length,
    avg_retention: retentions.length
      ? Math.round((retentions.reduce((a, b) => a + b, 0) / retentions.length) * 100)
      : null,
  }));
  res.json(result);
});

module.exports = router;
