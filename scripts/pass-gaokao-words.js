#!/usr/bin/env node
// 高考词"_PASS"脚本：把高考词表中仍是新词的单词标记为已学并拉长复习间隔，
// 已学且干净（无标星、错<2）的高考词同样拉长间隔；薄弱词保留正常复习。
// 用法: node scripts/pass-gaokao-words.js [--dry]
const fs = require('fs');
const db = require('../server/db');

const dry = process.argv.includes('--dry');

// 读高考词表
const raw = fs.readFileSync(__dirname + '/../data/books/GaoZhong_2.json', 'utf8').trim().split(/\r?\n/);
let list = [];
try {
  const p = JSON.parse(raw.join('\n'));
  list = (Array.isArray(p) ? p : [p]).map((x) => (x.headWord || '').toLowerCase());
} catch {
  list = raw.filter(Boolean).map((l) => { try { return JSON.parse(l).headWord.toLowerCase(); } catch { return ''; } });
}
const gaozhong = new Set(list.filter(Boolean));
console.log('高考词表:', gaozhong.size, '词');

const rndDays = () => 120 + Math.floor(Math.random() * 181); // 120–300 天随机散布
const dueAt = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

let newPassed = 0, learnedStretched = 0, weakKept = 0;
const byDeck = {};
const tx = db.transaction(() => {
  // 1) 新词 → 已学 + 超长间隔（高稳定性，FSRS 后续自然长间隔）
  const newCards = db.prepare(`
    SELECT c.id, w.headword, w.deck_id FROM cards c
    JOIN words w ON w.id = c.word_id
    WHERE c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
  `).all().filter((r) => gaozhong.has(r.headword));
  const updNew = db.prepare(`
    UPDATE cards SET repetitions = 1, interval_days = ?, ease_factor = 2.5,
      fsrs_stability = ?, fsrs_difficulty = 4.8, due_date = ?
    WHERE id = ?
  `);
  for (const c of newCards) {
    const days = rndDays();
    if (!dry) updNew.run(days, days, dueAt(days), c.id);
    newPassed++;
  }

  // 2) 已学干净高考词 → 仅推远到期日（不动学习统计）
  const learnedCards = db.prepare(`
    SELECT c.id, w.headword, c.starred, c.lapses, d.name FROM cards c
    JOIN words w ON w.id = c.word_id JOIN decks d ON d.id = w.deck_id
    WHERE c.repetitions > 0 AND c.suspended = 0
  `).all();
  const updLearned = db.prepare('UPDATE cards SET due_date = ?, interval_days = MAX(interval_days, ?) WHERE id = ?');
  for (const c of learnedCards) {
    if (!gaozhong.has(c.headword)) continue;
    if (c.starred === 1 || c.lapses >= 2) { weakKept++; continue; }
    const days = rndDays();
    if (!dry) updLearned.run(dueAt(days), days, c.id);
    learnedStretched++;
    byDeck[c.name] = (byDeck[c.name] || 0) + 1;
  }
});
tx();

console.log(`${dry ? '[DRY] ' : ''}新词标记已学: ${newPassed} 张`);
console.log(`${dry ? '[DRY] ' : ''}已学词拉长间隔: ${learnedStretched} 张`);
console.log(`薄弱词保留正常复习: ${weakKept} 张`);
Object.entries(byDeck).forEach(([k, v]) => console.log('  拉长分布:', k, v));
