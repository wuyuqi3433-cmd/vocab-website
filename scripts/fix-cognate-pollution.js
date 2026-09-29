#!/usr/bin/env node
// 修复"同源词归入复习"造成的污染：
// 上一版把这些卡片的 repetitions 设为 1（假装已学）并立即到期，
// 导致从未学过的词混入复习队列、统计虚高、FSRS 状态虚构。
// 处理：repetitions 等调度字段复原为初始值，并置 suspended=1（移出学习，
// 既不出新词也不出复习，词表"已移出"可查看/恢复）。
// 判定：repetitions=1 且 interval_days=0 且 last_reviewed IS NULL 且无复习记录。
// 用法: node scripts/fix-cognate-pollution.js [--dry]
const db = require('../server/db');

const dry = process.argv.includes('--dry');

const rows = db.prepare(`
  SELECT c.id AS card_id, w.headword, d.name AS deck, c.repetitions, c.due_date,
         EXISTS(SELECT 1 FROM review_log r WHERE r.card_id = c.id) AS has_log
  FROM cards c
  JOIN words w ON w.id = c.word_id
  JOIN decks d ON d.id = w.deck_id
  WHERE c.repetitions = 1 AND c.interval_days = 0 AND c.last_reviewed IS NULL
    AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
`).all();

console.log(`找到 ${rows.length} 张"未学却计为已学"的卡片（上一版同源词提升所致）`);
const byDeck = {};
rows.forEach((r) => { byDeck[r.deck] = (byDeck[r.deck] || 0) + 1; });
Object.entries(byDeck).forEach(([d, n]) => console.log(`  ${d}: ${n} 张`));
console.log('样例:', rows.slice(0, 6).map((r) => r.headword).join(', '));

// 复原为初始状态 + 移出学习
const fix = db.prepare(`
  UPDATE cards SET repetitions = 0, interval_days = 0, ease_factor = 2.5,
    lapses = 0, fsrs_stability = NULL, fsrs_difficulty = NULL,
    last_reviewed = NULL, due_date = datetime('now','localtime'), suspended = 1
  WHERE id = ?
`);
const tx = db.transaction(() => { for (const r of rows) if (!dry) fix.run(r.card_id); });
tx();

console.log(`${dry ? '[DRY RUN] ' : ''}已处理 ${rows.length} 张：调度字段复原 + 移出学习（可在词表"已移出"中恢复）`);
