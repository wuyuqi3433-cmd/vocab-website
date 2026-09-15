#!/usr/bin/env node
// 词性错标修复：利用高精度形态学规则找出"词性与释义不匹配"的行并重标。
// 规则（全部要求证据充分，避免误伤 witness/vehement 这类合法多词性词）：
//   A. 形容词+en → 动词（tighten=adj.tight+en）：词条已有动词行时，
//      其余词性行重标为 v；"(××)人名"行直接删除
//   B. -tion/-sion 名词后缀：adj./adv. 行重标为 n（名词性误标）
//   C. -ness 纯名词后缀：adj./adv. 行重标为 n
//   D. -ify 动词后缀：非动词行重标为 v
// 重标后走 cleanTranslation 归一化去重。
// 用法: node scripts/fix-pos-mismatch.js [--dry]
const db = require('../server/db');
const { cleanTranslation } = require('./translation-clean');

const dry = process.argv.includes('--dry');
const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;
const EN_EXCEPTIONS = new Set(['drunken']);
const isAdjInDict = db.prepare("SELECT COUNT(*) AS n FROM dictionary_cn WHERE headword = ? AND translation LIKE '%adj.%'");

const rules = [
  {
    name: 'A 形容词+en→动词',
    match(w) { return w.length >= 6 && w.endsWith('en') && !EN_EXCEPTIONS.has(w) && isAdjInDict.get(w.slice(0, -2)).n > 0; },
    fixLine(pos, body, lines) {
      if (!['v', 'vt', 'vi'].includes(pos)) {
        if (body.includes('人名')) return null; // 人名行：删除
        return 'v';
      }
      return pos;
    },
    hasVerb(lines) { return lines.some((l) => { const m = l.match(POS_RE); return m && ['v', 'vt', 'vi'].includes(m[1].toLowerCase()); }); },
  },
  {
    name: 'B -tion/-sion 名词',
    match(w) { return /(tion|sion)$/.test(w); },
    fixLine(pos) {
      if (['adj', 'adv'].includes(pos)) return 'n';
      return pos;
    },
  },
  {
    name: 'C -ness 名词',
    match(w) { return w.endsWith('ness'); },
    fixLine(pos) {
      if (['adj', 'adv'].includes(pos)) return 'n';
      return pos;
    },
  },
  {
    name: 'D -ify 动词',
    match(w) { return w.endsWith('ify'); },
    fixLine(pos) {
      if (pos && !['v', 'vt', 'vi'].includes(pos)) return 'v';
      return pos;
    },
  },
];

const rows = db.prepare("SELECT headword, translation FROM dictionary_cn WHERE translation IS NOT NULL AND translation != ''").all();
let fixed = 0;
const changes = [];
const run = db.transaction(() => {
  for (const r of rows) {
    const lines = r.translation.split(/\r?\n/);
    for (const rule of rules) {
      if (!rule.match(r.headword)) continue;
      if (rule.hasVerb && !rule.hasVerb(lines)) continue; // 词条本身没有动词行 → 不适用
      let touched = false;
      const next = [];
      for (const line of lines) {
        const m = line.match(POS_RE);
        const pos = m ? m[1].toLowerCase() : '';
        const body = m ? line.slice(m[0].length) : line;
        const newPOS = rule.fixLine(pos, body, lines);
        if (newPOS === null) { touched = true; continue; } // 删除该行
        if (newPOS !== pos) touched = true;
        next.push(newPOS === pos ? line : `${newPOS}. ${body.trim()}`);
      }
      if (!touched) continue;
      // strictPOS：重标时不再触发"××的→adj"迁移规则，否则会撤销修复
      const merged = cleanTranslation(next.join('\n'), { strictPOS: true });
      if (merged && merged !== r.translation) {
        changes.push({ headword: r.headword, rule: rule.name, before: r.translation, after: merged });
        if (!dry) db.prepare('UPDATE dictionary_cn SET translation=? WHERE headword=?').run(merged, r.headword);
        r.translation = merged;
        fixed++;
      }
      break; // 每词命中一条规则即可
    }
  }
});
run();

console.log(`${dry ? '[DRY RUN] ' : ''}修复 ${fixed} 个词条\n`);
for (const c of changes) {
  console.log(`===== ${c.headword}（${c.rule}）\n-- 前 --\n${c.before}\n-- 后 --\n${c.after}\n`);
}
