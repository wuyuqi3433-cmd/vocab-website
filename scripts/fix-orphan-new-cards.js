#!/usr/bin/env node
// 修复历史脏数据：有复习记录但 repetitions=0 的卡片（早期答错不递增 repetitions 遗留）
// 按复习记录补正 repetitions，并把已过期的到期日设为今天（立即进入复习队列）
// 用法: node scripts/fix-orphan-new-cards.js [--dry]
const db = require('../server/db');

const dry = process.argv.includes('--dry');
const rows = db.prepare(`
  SELECT c.id AS card_id, w.headword, c.repetitions, c.due_date,
         COUNT(r.id) AS logs,
         SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END) AS good_logs
  FROM cards c
  JOIN words w ON w.id = c.word_id
  JOIN review_log r ON r.card_id = c.id
  WHERE c.repetitions = 0
  GROUP BY c.id
`).all();

console.log(`找到 ${rows.length} 张"有复习记录却算新词"的卡片`);
const upd = db.prepare(`
  UPDATE cards SET repetitions = ?, interval_days = 1,
    due_date = datetime('now','localtime') WHERE id = ?
`);
let n = 0;
const tx = db.transaction(() => {
  for (const r of rows) {
    const reps = Math.max(1, r.logs); // 按实际复习次数补正（至少 1，脱离"新词"）
    console.log(`  ${r.headword} | 日志 ${r.logs} 次（答对 ${r.good_logs}）| reps ${r.repetitions} → ${reps}`);
    if (!dry) upd.run(reps, r.card_id);
    n++;
  }
});
tx();
console.log(`${dry ? '[DRY RUN] ' : ''}修正 ${n} 张卡片`);
