// 临时验证：例句填空干扰项质量（冠词一致 / 词性一致 / 选项数）
const db = require('../server/db');
const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;
const fam = (p) => ({ v: 'v', vt: 'v', vi: 'v', a: 'adj', ad: 'adv' }[p] || p);
const tranCache = db.prepare('SELECT translation, phonetic FROM dictionary_cn WHERE headword = ?');
const posOf = (w) => {
  const r = tranCache.get(w.toLowerCase());
  if (!r) return null;
  const m = r.translation.match(POS_RE);
  return m ? fam(m[1].toLowerCase()) : null;
};
// 与服务器 startsWithVowelSound 同逻辑的字母级近似（验证用）
const CONS = /^(uni|usu|use|eu|one)/, VOW = /^(hou|hon|hei)/;
const vowelSound = (w) => (CONS.test(w) ? false : VOW.test(w) ? true : /^[aeiou]/.test(w));

(async () => {
  let total = 0, opt4 = 0, artCases = 0, artOK = 0, posKnown = 0, posMatch = 0;
  for (let i = 0; i < 600 && total < 100; i++) {
    const res = await fetch('http://127.0.0.1:3000/api/words/' + (100 + i) + '/question');
    const q = await res.json().catch(() => null);
    if (!q || q.type !== 'fill_blank') continue;
    total++;
    if (q.options.length === 4) opt4++;
    const idx = q.prompt.indexOf('______');
    const before = q.prompt.slice(0, idx).trimEnd();
    const am = before.match(/(^|\s)(an|a)$/i);
    if (am) {
      artCases++;
      const wantVowel = am[2].toLowerCase() === 'an'; // am[1] 是分隔符，am[2] 才是冠词
      const allOK = q.options.every((o) => vowelSound(o.toLowerCase()) === wantVowel);
      if (allOK) artOK++; else console.log('冠词违规:', q.prompt.slice(0, 45), '|', q.options.join(','));
    }
    const r = tranCache.get(q.answer.toLowerCase());
    const ap = r ? (r.translation.match(POS_RE) || [])[1] : null;
    if (ap) {
      posKnown++;
      const af = fam(ap.toLowerCase());
      if (q.options.filter((o) => (posOf(o) || 'x') === af).length >= 3) posMatch++;
      else if (q.options.length === 4) console.log('词性不一致:', q.answer, '(' + af + ') |', q.options.join(','));
    }
  }
  console.log('---');
  console.log('总题数:', total, '| 四选项:', opt4, '| 冠词题:', artCases, '合规:', artOK, '| 答案词性已知:', posKnown, '≥3选项同词性:', posMatch);
})();
