#!/usr/bin/env node
// 释义清洗 v2：修复行内嵌入式词性、跨行/包含型重复、多词性前缀冗余、黏连词切分。
// 用法: node scripts/clean-translation-dups.js [--dry]
const db = require('../server/db');
const { cleanTranslation, buildVocab } = require('./translation-clean');

const dry = process.argv.includes('--dry');
const DAMAGED_RE = /(?<=[一-鿿；;，,、])(vt|vi|adj|adv|prep|conj|pron|abbr|aux|art|num|int|pl|n|v)\.\s*[一-鿿]/;

const rows = db.prepare(`
  SELECT headword, translation FROM dictionary_cn
  WHERE translation IS NOT NULL AND translation != ''
`).all();

// Phase 1: 全局义项词表（仅用于受损词条的黏连中文切分）
const vocab = buildVocab(rows.map((r) => r.translation));
console.log(`词表规模: ${vocab.size} 个义项`);

let changed = 0, linesBefore = 0, linesAfter = 0;
const samples = [];
const force = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const beforeMap = new Map(rows.map((r) => [r.headword, r.translation]));

const run = db.transaction(() => {
  for (const r of rows) {
    const next = cleanTranslation(r.translation, {
      vocab,
      segment: DAMAGED_RE.test(r.translation),
    });
    linesBefore += r.translation.split('\n').length;
    linesAfter += next.split('\n').length;
    if (next === r.translation) continue;
    changed++;
    if (!dry) {
      db.prepare('UPDATE dictionary_cn SET translation=? WHERE headword=?').run(next, r.headword);
    }
    samples.push({ headword: r.headword, before: r.translation, after: next });
  }
});
run();

console.log(`词典共 ${rows.length} 个词条`);
console.log(`${dry ? '[DRY RUN] ' : ''}本轮改写 ${changed} 行，释义总行数 ${linesBefore} → ${linesAfter}`);

for (const w of force) {
  const s = samples.find((x) => x.headword === w);
  if (s) {
    console.log(`\n===== ${w} =====\n-- 前 --\n${s.before}\n-- 后 --\n${s.after}`);
  } else if (force.includes(w)) {
    // 未变化的指定词也打印现状，便于人工核对
    const cur = beforeMap.get(w);
    if (cur) console.log(`\n===== ${w}（无变化）=====\n${cur}`);
  }
}

// 收缩最大的词条（人工抽查是否过度合并）
samples.sort((a, b) =>
  (b.before.split('\n').length - b.after.split('\n').length) -
  (a.before.split('\n').length - a.after.split('\n').length));
for (const s of samples.slice(0, 5)) {
  console.log(`\n##### ${s.headword}（${s.before.split('\n').length} 行 → ${s.after.split('\n').length} 行）\n${s.after}`);
}
