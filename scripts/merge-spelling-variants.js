#!/usr/bin/env node
// 英美拼写变体义项对齐：一对变体在词典中各持一半义项（如 honor 缺名词义），
// 取两者并集合并，两个拼写写入同一份完整释义。
// 只处理人工核对过的真变体对；advice/advise、for/four 等不同词严禁入列。
// 用法: node scripts/merge-spelling-variants.js [--dry]
const db = require('../server/db');
const { cleanTranslation } = require('./translation-clean');

const dry = process.argv.includes('--dry');

// 人工核对的真·英美拼写变体对
const PAIRS = [
  ['honor', 'honour'],
  ['favor', 'favour'],
  ['flavor', 'flavour'],
  ['program', 'programme'],
  ['dialog', 'dialogue'],
  ['installment', 'instalment'],
  ['license', 'licence'],
  ['fulfill', 'fulfil'],
  ['tumor', 'tumour'],
  ['apologize', 'apologise'],
  ['offense', 'offence'],
  ['defense', 'defence'],
  ['recognize', 'recognise'],
  ['paralyze', 'paralyse'],
  ['catalog', 'catalogue'],
];

const get = db.prepare('SELECT translation FROM dictionary_cn WHERE headword = ?');
const upd = db.prepare('UPDATE dictionary_cn SET translation = ? WHERE headword = ?');

// 合并前预处理：去 (ue) 拼写提示等注释标记；中文间的空格转分隔符（中文不空格，空格即分隔）
const clean = (t) => String(t || '')
  .replace(/\(ue\)/gi, '')
  .replace(/(?<=[一-鿿])\s+(?=[一-鿿])/g, '；');

let pairsDone = 0, skipped = [];
const tx = db.transaction(() => {
  for (const [a, b] of PAIRS) {
    const ta = get.get(a)?.translation;
    const tb = get.get(b)?.translation;
    if (!ta || !tb) { skipped.push(`${a}/${b}（缺词条）`); continue; }
    if (ta === tb) continue;
    // strictPOS：合并时不再触发"××的→adj"迁移，防止搬运改写
    const merged = cleanTranslation(clean(ta) + '\n' + clean(tb), { strictPOS: true });
    if (!merged) continue;
    console.log(`【${a}】\n  前: ${JSON.stringify(ta)}\n  后: ${JSON.stringify(merged)}`);
    console.log(`【${b}】\n  前: ${JSON.stringify(tb)}\n  后: ${JSON.stringify(merged)}\n`);
    if (!dry) {
      upd.run(merged, a);
      upd.run(merged, b);
    }
    pairsDone++;
  }
});
tx();
if (skipped.length) console.log('跳过:', skipped.join(', '));
console.log(`${dry ? '[DRY RUN] ' : ''}处理 ${pairsDone} 对`);
