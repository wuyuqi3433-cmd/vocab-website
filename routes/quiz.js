const express = require('express');
const db = require('../server/db');
const reviewCache = require('../server/review-cache');
const { isSpellingVariant } = require('../public/js/spelling-variants');

const router = express.Router();
const TYPES = ['choice_cn', 'choice_word', 'fill_blank', 'spelling'];
// 新题型（对齐四六级/雅思考查形式）：仅用于已学词的复习，按权重混入
//   synonym   同义词配对（雅思阅读"同义替换"、四六级近义词辨析）
//   wordform  词形变化·填空（雅思听力/写作的大小写、单复数、派生词扣分点）
//   listening 听音拼写（雅思听力 form completion 的"听音写词"核心技能）
// 新题型权重略低于基础题型（3 vs 4），整体约占复习题量 1/3
const ADVANCED_WEIGHTS = { synonym: 4, wordform: 6, listening: 4 };
const BASE_WEIGHTS = { choice_cn: 5, choice_word: 5, fill_blank: 5, spelling: 5 };
// 加权乱序 + 去重的题型顺序；repetitions=0（新词学习）只用基础题型
function typeOrder(card) {
  const weights = card.repetitions > 0 ? { ...BASE_WEIGHTS, ...ADVANCED_WEIGHTS } : BASE_WEIGHTS;
  const arr = Object.entries(weights).flatMap(([t, w]) => Array(w).fill(t));
  const seen = new Set(); const order = [];
  for (const t of shuffle(arr)) if (!seen.has(t)) { seen.add(t); order.push(t); }
  return order;
}

// ---------- helpers ----------
// 归一化选项文本：消除空格/标点差异导致的"看着一样实则不同"
function cleanTrans(s) {
  return String(s)
    .replace(/\(([^()]*[a-z]{2,}[^()]*)\)/g, '')      // (criticise) 拼写变体
    .replace(/（([^（）]*[a-z]{2,}[^（）]*)）/g, '')    // （如 heavenly body 天体）等全角英文括号
    .replace(/\((?:英|美|亦|古|[法德以瑞典西意])[^)]{0,15}\)/g, '')
    .replace(/\(=?[a-zA-Z][a-zA-Z' -]{0,30}\)/g, '')
    .replace(/\s+/g, ' ');
}

function normOpt(s) {
  return cleanTrans(s)
    .trim()
    .replace(/\s*；\s*/g, ';')
    .replace(/\s*;\s*/g, ';')
    .replace(/\s*、\s*/g, ';');
}

// 选择题/拼写提示用精简释义：保持词性前缀，控制总长度在 maxLen 以内（至少保留 1 条义项）
function conciseOpt(s, maxLen = 46) {
  const full = normOpt(s);
  if (full.length <= maxLen) return full;
  const m = full.match(/^([a-zA-Z&\/]{1,8}\.\s*)(.*)$/);
  const prefix = m ? m[1] : '';
  const body = m ? m[2] : full;
  const parts = body.split(';').map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 1) return full;
  const out = [];
  let len = prefix.length;
  for (const p of parts) {
    const add = out.length ? p.length + 1 : p.length;
    if (out.length >= 1 && len + add > maxLen) break;
    out.push(p);
    len += add;
  }
  return prefix + out.join(';');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- 干扰项质量管线 ----------
// 词性归一：v/vt/vi 同族，a/ad 视为 adj/adv
const POS_FAMILY = (p) => ({ v: 'v', vt: 'v', vi: 'v', a: 'adj', ad: 'adv' }[p] || p);

// a/an 首音判定：优先用词典音标（university=辅音/j/、hour=哑音h等例外用词表兜底）
const CONSONANT_SOUND = new Set(['university', 'uniform', 'unique', 'unit', 'united', 'universe', 'universal', 'unicorn', 'useful', 'user', 'usual', 'utensil', 'european', 'euphemism', 'one', 'once']);
const VOWEL_SOUND = new Set(['hour', 'honest', 'honor', 'honour', 'heir', 'herb', 'honorary']);
function startsWithVowelSound(word, phonetic) {
  const w = String(word).toLowerCase();
  if (CONSONANT_SOUND.has(w)) return false;
  if (VOWEL_SOUND.has(w)) return true;
  if (phonetic) {
    const ipa = String(phonetic).replace(/^['ˈˌ./]+/, '');
    if (/^[ɑæɛeɪiɔoʊuəɜʌ]/.test(ipa)) return true;
    if (/^[a-z]/i.test(ipa)) return false;
  }
  return /^[aeiou]/.test(w);
}

// 候选干扰项池：从进程内全词表缓存随机抽样，过滤无中文译文的坏数据与同根词（considerable/considerably）
function distractorPool(excludeWord, limit = 80) {
  const cache = getHeadwordCache();
  if (cache.length <= limit) {
    return shuffle(cache).filter((r) => r.h !== excludeWord && r.hasCn && !isDerivSibling(excludeWord, r.h) && !isSpellingVariant(excludeWord, r.h));
  }
  const picked = [];
  const seen = new Set();
  const maxAttempts = limit * 4;
  for (let i = 0; i < maxAttempts && picked.length < limit; i++) {
    const idx = Math.floor(Math.random() * cache.length);
    if (seen.has(idx)) continue;
    seen.add(idx);
    const r = cache[idx];
    if (r.h === excludeWord || !r.hasCn) continue;
    picked.push(r);
  }
  return picked.filter((r) => !isDerivSibling(excludeWord, r.h) && !isSpellingVariant(excludeWord, r.h));
}

// 例句填空干扰项：词性一致优先，冠词 a/an 硬约束，
// 排除同源词（worker之于work）与同义词（两选项都 fits 空格），长度均衡
function pickFillDistractors(headword, n, { pos, vowel, answerChunks } = {}) {
  const fam = pos ? POS_FAMILY(pos) : null;
  const answerLen = headword.length;
  const hard = [], same = [], near = [];
  for (const r of distractorPool(headword, 80)) {
    const w = r.h;
    if (w.includes(headword) || headword.includes(w)) continue;                    // 同源词
    if (vowel !== undefined && startsWithVowelSound(w, r.ph) !== vowel) continue;  // 冠词一致（语法硬约束）
    hard.push(r);
    const chunks = meaningChunks(r.t.split('\n')[0]);
    if (answerChunks && answerChunks.length && chunksOverlapAny(chunks, answerChunks)) continue; // 同义
    if (answerLen >= 5 && Math.abs(w.length - answerLen) > answerLen) continue;    // 长度悬殊
    const p = firstPOS(r.t.split('\n')[0]);
    (fam && p && POS_FAMILY(p) === fam ? same : near).push(w);
  }
  const out = [];
  for (const w of [...same, ...near, ...hard.map((r) => r.h)]) {
    if (out.length >= n) break;
    if (out.includes(w) || out.some((x) => isSpellingVariant(x, w))) continue;
    out.push(w);
  }
  return out;
}

// 取译文的第一个词性标记（如 "n." → "n"），用于干扰项词性匹配
function firstPOS(s) {
  const m = String(s).trim().match(/^([a-zA-Z&\/]{1,8})\s*[\.．]/);
  return m ? m[1].toLowerCase() : '';
}

const stmtGetCn = db.prepare('SELECT * FROM dictionary_cn WHERE headword = ?');
const stmtGetCnLemma = db.prepare(`
  SELECT d.* FROM dictionary_cn d JOIN lemmas l ON l.lemma = d.headword
  WHERE l.form = ? AND d.translation IS NOT NULL AND trim(d.translation) != ''
`);
const stmtGetExamples = db.prepare(
  "SELECT sentence, sentence_cn FROM word_examples WHERE headword = ? AND sentence_cn IS NOT NULL AND sentence_cn != ''"
);
const stmtGetSynonyms = db.prepare(
  "SELECT word FROM word_related WHERE headword = ? AND kind = 'synonym'"
);
const stmtGetSynonyms4 = db.prepare(
  "SELECT word FROM word_related WHERE headword = ? AND kind = 'synonym' LIMIT 4"
);
const stmtGetRelatives16 = db.prepare(`
  SELECT wr.word AS d FROM word_related wr
  JOIN dictionary_cn d2 ON d2.headword = wr.word AND d2.translation != ''
  WHERE wr.headword = ? AND wr.kind = 'relative' LIMIT 16
`);
const stmtPickWordformEx = db.prepare(
  "SELECT sentence, sentence_cn FROM word_examples WHERE headword = ? AND sentence_cn != '' AND instr(lower(sentence), lower(?)) > 0 LIMIT 1"
);

const HAS_DICT_SQL = `((dcn.translation IS NOT NULL AND trim(dcn.translation) != '')
  OR EXISTS (SELECT 1 FROM lemmas l JOIN dictionary_cn d2 ON d2.headword = l.lemma
    WHERE l.form = w.headword AND d2.translation IS NOT NULL AND trim(d2.translation) != ''))`;

function getCn(word) {
  const row = stmtGetCn.get(word);
  if (row && row.translation && row.translation.trim()) return row;
  // try lemma via inflection table
  return stmtGetCnLemma.get(word) || null;
}

// 判断是否为完整句子（过滤词书里的名词短语/搭配标签）
// 规则：≥5 个词 + 句末标点；另排除 JSON 垃圾数据
function isRealSentence(s) {
  if (s.includes('{') || s.includes('COLLOINEXA')) return false;
  const words = s.trim().split(/\s+/);
  return words.length >= 5 && /[.!?]['’”]?$/.test(s);
}

function getExample(word) {
  // 例句填空的素材：必须是完整句子（≥5词+句末标点）且带中文翻译。
  // 两者缺一不出此题型（词典英文例句无翻译，整体弃用）。
  const candidates = stmtGetExamples.all(word);

  const clean = (s) => s
    .replace(/\s*\([=：:]([^)]*)\)\s*/g, '')   // (= says that ) 等注释
    .replace(/[\u2018\u2019\u02BC]/g, "'")      // 弯引号
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')            // 各类破折号
    .replace(/\s{2,}/g, ' ')
    .trim();

  const valid = candidates
    .map((ex) => ({ ...ex, sentence: clean(ex.sentence) }))
    .filter((ex) => isRealSentence(ex.sentence));
  if (!valid.length) return null;
  const ex = valid[Math.floor(Math.random() * valid.length)];
  return { sentence: ex.sentence, sentence_cn: ex.sentence_cn };
}

function makeOptions(correct, distractors) {
  // 过滤与正确答案相同的干扰项，避免出现两个相同文本的选项
  return shuffle([correct, ...distractors.filter((d) => d !== correct).slice(0, 3)]);
}

// 不区分大小写地查找整词出现位置（避免正则转义问题）
function isWordChar(c) { return /[a-z'-]/i.test(c); }
function findWholeWord(sentence, word) {
  const lower = sentence.toLowerCase();
  let i = -1;
  while ((i = lower.indexOf(word, i + 1)) !== -1) {
    const before = i === 0 ? ' ' : lower[i - 1];
    const after = lower[i + word.length] || ' ';
    if (!isWordChar(before) && !isWordChar(after)) return i;
  }
  return -1;
}

// 拆解释义为独立义项（去掉词性前缀），用于判断语义重叠
function meaningChunks(s) {
  return normOpt(s).toLowerCase()
    .replace(/^[a-z]+[&\/]?[a-z]*\.\s*/, '')
    .replace(/[（(][^()（）]{0,24}[）)]/g, '')
    .replace(/…+|\.{2,}/g, '')
    .split(/[;,，、]+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 2);
}

// 义项重叠判定：忽略尾部"的/地/得"，并允许包含关系（"相当" ⊂ "相当大"）。
// 用于排除"看着就一样"的干扰项（如 considerably 题混入 considerable 的释义）。
const stripTailParticles = (s) => s.replace(/[的地得]+$/, '');
function chunksOverlap(a, b) {
  const na = stripTailParticles(a), nb = stripTailParticles(b);
  if (na === nb) return true;
  if (na.length < 2 || nb.length < 2) return false;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (/^(不|没|无|未|别|非|反)/.test(longer)) return false; // 反义不算重叠（"不同意" vs "同意"）
  return longer.includes(shorter);
}
const chunksOverlapAny = (chunks, targets) => chunks.some((c) => targets.some((t) => chunksOverlap(c, t)));

// 同根词判定：considerable / considerably 这类互为词缀派生的一对。
// 二者中文释义通常只差"的/地"或细微差别，同时出现会让选项无法分辨。
const DERIV_SUFFIXES = ['ly', 'ness', 'ment', 'able', 'ible', 'tion', 'sion', 'ity', 'ous', 'ive',
  'ful', 'less', 'ish', 'ism', 'ist', 'ance', 'ence', 'ant', 'ent', 'ize', 'ise', 'ify',
  'ing', 'ed', 'es', 'er', 'or', 'al', 'ic', 'en', 's', 'y'];
function derivStems(w) {
  const base = String(w).toLowerCase();
  const out = new Set([base]);
  for (const suf of DERIV_SUFFIXES) {
    if (base.length - suf.length >= 3 && base.endsWith(suf)) {
      const s1 = base.slice(0, -suf.length);
      out.add(s1);
      if (s1.endsWith('i')) out.add(s1.slice(0, -1) + 'y'); // happi → happy
      out.add(s1.replace(/e$/, ''));
    }
  }
  return out;
}
function isDerivSibling(a, b) {
  const sa = derivStems(a);
  for (const s of derivStems(b)) if (s.length >= 3 && sa.has(s)) return true;
  return false;
}

// 严格词形判定：derived 是否为 base 真正的"词形变化"（屈折/派生），供词形变化题使用。
// 要求：更深更长，且两侧词干变体有交集（处理 y→i、去尾 e、辅音重复）。
// 排除 chap→chapter 这类仅有字面前缀相同的不同词。
// 同义词题专用：义项精确匹配（去 的/地/得），或极小差异包含（永久性⊃永久）
// 比通用 chunksOverlap 严格，避免 install→constitute 之外的弱相关对
function synChunks(s) {
  return normOpt(s).toLowerCase()
    .replace(/^[a-z]+[&\/]?[a-z]*\.\s*/, '')
    .split(/[;，、,]+/)
    .map((x) => x.trim().replace(/[的地得]+$/, ''))
    .filter((x) => x.length >= 2)
    .slice(0, 3);
}
function senseExactOverlap(t1, t2) {
  const c1 = synChunks(t1), c2 = synChunks(t2);
  return c1.some((a) => c2.some((b) => {
    if (a === b) return true;
    const short = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    return short.length >= 2 && long.includes(short) && long.length - short.length <= 2;
  }));
}

function isWordformOf(base, derived) {
  const b = String(base).toLowerCase(), d = String(derived).toLowerCase();
  if (d === b || d.length < b.length + 2 || d.length > b.length + 12) return false;
  const bv = derivStems(b);
  bv.add(b.replace(/e$/, ''));
  const dv = derivStems(d);
  const lcp = (x, y) => { let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++; return i; };
  for (const x of bv) {
    for (const y of dv) {
      if (x.length < 4 || y.length < 4) continue;
      if (x === y) return true;
      // 词干近似：短词干几乎被长词干完整覆盖（admit/admis、favor/favour、happy/happi）
      const short = x.length <= y.length ? x : y;
      const long = x.length <= y.length ? y : x;
      if (lcp(short, long) >= short.length - 1) return true;
    }
  }
  return false;
}

// ---------- 易混淆词算法 ----------
// Damerau-Levenshtein 编辑距离（含相邻换位），复用 Int32Array 零分配 + 阈值早停
let _damBufSize = 64;
let _damPrev2 = new Int32Array(_damBufSize);
let _damPrev1 = new Int32Array(_damBufSize);
let _damCurr = new Int32Array(_damBufSize);
function damerau(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (lb + 1 > _damBufSize) {
    _damBufSize = lb + 16;
    _damPrev2 = new Int32Array(_damBufSize);
    _damPrev1 = new Int32Array(_damBufSize);
    _damCurr = new Int32Array(_damBufSize);
  }
  let prev2 = _damPrev2, prev1 = _damPrev1, curr = _damCurr;
  for (let j = 0; j <= lb; j++) prev1[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    const aiPrev = i > 1 ? a.charCodeAt(i - 2) : -1;
    for (let j = 1; j <= lb; j++) {
      const bj = b.charCodeAt(j - 1);
      let v = prev1[j] + 1;
      const ins = curr[j - 1] + 1;
      if (ins < v) v = ins;
      const sub = prev1[j - 1] + (ai === bj ? 0 : 1);
      if (sub < v) v = sub;
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aiPrev === bj) {
        const tr = prev2[j - 2] + 1;
        if (tr < v) v = tr;
      }
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const tmp = prev2; prev2 = prev1; prev1 = curr; curr = tmp;
  }
  return prev1[lb];
}

function letterMask(s) {
  let m = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i) - 97;
    if (code >= 0 && code < 26) m |= (1 << code);
  }
  return m;
}
function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

// 全词库头词缓存 + 按词长分桶索引（词库变更场景少，进程内缓存足够）
let _headwordCache = null;
let _headwordsByLen = null;
const _confusableRawCache = new Map();
function getHeadwordCache() {
  if (!_headwordCache) {
    _headwordCache = db.prepare(`
      SELECT DISTINCT w.headword AS h, d.translation AS t, d.phonetic AS ph FROM words w
      JOIN dictionary_cn d ON d.headword = w.headword
      WHERE d.translation IS NOT NULL AND d.translation != ''
    `).all().map((r) => ({ ...r, hasCn: /[一-鿿]/.test(r.t), mask: letterMask(r.h) }));
    _headwordsByLen = new Map();
    for (const r of _headwordCache) {
      const len = r.h.length;
      let bucket = _headwordsByLen.get(len);
      if (!bucket) { bucket = []; _headwordsByLen.set(len, bucket); }
      bucket.push(r);
    }
  }
  return _headwordCache;
}
function getConfusableRaw(w, word) {
  const cached = _confusableRawCache.get(w);
  if (cached) return cached;
  getHeadwordCache();
  const maxD = w.length >= 8 ? 2 : 1; // 短词允许 1 处拼写差，长词放宽到 2
  const wMask = letterMask(w);
  const maxBitDiff = maxD * 2;
  const raw = [];
  for (let len = Math.max(1, w.length - maxD); len <= w.length + maxD; len++) {
    const bucket = _headwordsByLen.get(len);
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const r = bucket[i];
      const c = r.h;
      if (c === w) continue;
      // 每次编辑至多翻转 2 个字母位（必要条件，零漏检）
      if (popcount32(wMask ^ r.mask) > maxBitDiff) continue;
      if (c.includes(w) || w.includes(c)) continue; // 同源词（work/worker）
      if (isSpellingVariant(w, c) || isDerivSibling(w, c)) continue; // 英美拼写变体/同根派生词
      const d = damerau(w, c, maxD);
      if (d <= maxD) raw.push({ h: c, t: r.t, d });
    }
  }
  raw.sort((a, b) => a.d - b.d);
  _confusableRawCache.set(w, raw);
  return raw;
}
function confusableWords(word, n, answerChunks) {
  const w = word.toLowerCase();
  const maxD = w.length >= 8 ? 2 : 1;
  const raw = getConfusableRaw(w, word);
  const hits = [];
  for (const r of raw) {
    if (answerChunks?.length) {
      const chunks = meaningChunks(r.t.split('\n')[0]);
      if (chunksOverlapAny(chunks, answerChunks)) continue; // 同义排除
    }
    hits.push(r);
  }
  const out = [];
  for (let d = 1; d <= maxD && out.length < n; d++) {
    const group = shuffle(hits.filter((x) => x.d === d).map((x) => x.h));
    for (const cand of group) {
      if (out.length >= n) break;
      if (out.some((x) => isSpellingVariant(x, cand))) continue;
      out.push(cand);
    }
  }
  return out.slice(0, n);
}

// ---------- 义项匹配：按例句语境挑选相符释义 ----------
// 常见同义/近义映射：例句译文用词与词典义项用词不同但指同一意思
const SYN_GROUPS = [
  ['提高', '增加', '增长', '上涨', '上升', '提升'],
  ['降低', '减少', '下降', '削减', '下跌'],
  ['开始', '启动', '着手', '发起'],
  ['结束', '终止', '完成', '停止'],
  ['支持', '赞成', '拥护'],
  ['反对', '抵制', '抗拒'],
  ['影响', '作用', '效应'],
  ['原因', '理由', '缘由'],
  ['结果', '后果', '效果'],
  ['重要', '关键', '重大'],
  ['困难', '艰难', '费劲'],
  ['方法', '办法', '方式', '手段'],
  ['计划', '方案', '打算'],
  ['问题', '难题', '疑问'],
  ['观点', '看法', '意见', '见解'],
  ['巨大', '庞大', '宏大'],
  ['危险', '风险', '危害'],
  ['错误', '过失', '差错'],
  ['成功', '成就', '获胜'],
  ['失败', '失利', '挫败'],
  ['喜欢', '喜爱', '热爱'],
  ['讨厌', '厌恶', '憎恨'],
  ['害怕', '恐惧', '畏惧'],
  ['生气', '愤怒', '恼火'],
  ['高兴', '开心', '愉快', '喜悦'],
  ['悲伤', '难过', '伤心'],
  ['惊讶', '吃惊', '震惊'],
  ['担心', '忧虑', '焦虑'],
  ['放松', '轻松', '松弛'],
  ['紧张', '紧绷', '紧迫'],
  ['清楚', '清晰', '明白'],
  ['模糊', '含糊', '不清楚'],
  ['简单', '容易', '简易'],
  ['复杂', '繁杂', '错综'],
  ['明显', '显著', '清楚'],
  ['突然', '忽然', '骤然'],
  ['逐渐', '渐渐', '逐步'],
  ['经常', '常常', '频繁'],
  ['偶尔', '有时', '间或'],
  ['立即', '马上', '立刻'],
  ['最终', '最后', '终于'],
  ['首先', '最初', '起初'],
];
const SYN_INDEX = (() => {
  const m = new Map();
  SYN_GROUPS.forEach((g, i) => g.forEach((w) => { if (!m.has(w)) m.set(w, new Set()); m.get(w).add(i); }));
  return m;
})();
// 把文本拆成可比较的语义单元（去虚词、去标点）
const STOP_CHARS = /[的了着过是有在和与及或等之其所以被把从到对于关于一个一些这个那个]/g;
function semUnits(s) {
  const t = String(s).replace(/^[a-z]{1,8}\s*[\.．]\s*/i, '')   // 去词性前缀
    .replace(/[（(][^)）]*[)）]/g, '')                          // 去括号注释
    .replace(/[^\u4e00-\u9fff]/g, ' ')                          // 只留中文
    .replace(STOP_CHARS, '');
  return t.split(/\s+/).map((x) => x.trim()).filter((x) => x.length >= 2);
}
// 单字集合（用于模糊匹配）
const charSet = (s) => new Set([...String(s).replace(/[^\u4e00-\u9fff]/g, '')]);
function overlapScore(a, b) {
  const sa = charSet(a), sb = charSet(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const c of sa) if (sb.has(c)) inter++;
  return inter / Math.min(sa.size, sb.size);
}
// 义项与例句译文的相符度
function senseMatchScore(senseBody, sentenceCn, posHint) {
  const units = semUnits(sentenceCn);
  const senseUnits = semUnits(senseBody);
  if (!units.length || !senseUnits.length) return 0;
  let best = 0;
  for (const u of units) {
    for (const s of senseUnits) {
      if (u === s) best = Math.max(best, 1);
      else if (u.includes(s) || s.includes(u)) best = Math.max(best, 0.8);
      else if (overlapScore(u, s) >= 0.5) best = Math.max(best, 0.5);
      // 同义组命中
      const gu = SYN_INDEX.get(u), gs = SYN_INDEX.get(s);
      if (gu && gs && [...gu].some((x) => gs.has(x))) best = Math.max(best, 0.7);
    }
  }
  // 词性一致加分（例句词性来自词书标注）
  if (posHint && firstPOS(senseBody) && POS_FAMILY(firstPOS(senseBody)) === POS_FAMILY(posHint)) {
    best += 0.15;
  }
  return best;
}
// 从词典全部义项中挑出与例句译文最相符的一行；无把握时回退第一行
// posHint：语法位推断出的期望词性——有证据时只在词性相容的义项中挑选
function bestSenseFor(headword, sentenceCn, posHint) {
  const r = getCn(headword);
  if (!r?.translation) return '';
  const lines = r.translation.split('\n').filter(Boolean);
  if (!lines.length) return '';
  let pool = lines;
  if (posHint) {
    const want = POS_FAMILY(posHint);
    const compat = lines.filter((l) => {
      const p = firstPOS(l);
      return p && POS_FAMILY(p) === want;
    });
    if (compat.length) pool = compat;
  }
  if (pool.length <= 1 || !sentenceCn) return normOpt(pool[0]);
  let best = pool[0], bestScore = 0;
  for (const line of pool) {
    const score = senseMatchScore(line, sentenceCn, posHint);
    if (score > bestScore) { bestScore = score; best = line; }
  }
  return normOpt(bestScore >= 0.5 ? best : pool[0]);
}

// ---------- 语法位判定：根据挖空前后推断期望词性 ----------
const PREP_WORDS = new Set(['after', 'before', 'with', 'of', 'for', 'in', 'on', 'by', 'at', 'from',
  'without', 'upon', 'about', 'into', 'through', 'during', 'against', 'between', 'among',
  'within', 'beyond', 'toward', 'towards', 'under', 'over', 'behind', 'beside', 'near', 'across',
  'along', 'around', 'despite', 'except', 'inside', 'outside', 'upon', 'via', 'per']);
const DETERMINERS = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'his', 'her',
  'its', 'our', 'your', 'their', 'some', 'any', 'no', 'every', 'each', 'both', 'all', 'such',
  'another', 'other', 'same', 'much', 'many', 'more', 'most', 'few', 'little', 'several']);
const MODALS = new Set(['will', 'would', 'can', 'could', 'should', 'must', 'may', 'might', 'shall',
  'do', 'does', 'did', 'have', 'has', 'had', 'cannot', "can't", "don't", "doesn't", "didn't",
  "won't", "wouldn't", "shouldn't", "couldn't", "mustn't", "isn't", "aren't", "wasn't", "weren't"]);
const BE_VERBS = new Set(['is', 'are', 'was', 'were', 'be', 'been', 'being', 'am']);
const NOT_ADJ_FOLLOW = new Set(['of', 'in', 'with', 'to', 'for', 'on', 'at', 'by', 'from', 'that',
  'which', 'who', 'and', 'or', 'but', 'as', 'than', 'when', 'while', 'after', 'before', 'is', 'are', 'was', 'were']);
// 返回 'n' | 'v' | 'adj' | 'adv' | null（无法判断时不加约束）
function expectedPOS(sentence, blankStart, blankEnd) {
  const before = sentence.slice(0, blankStart);
  const after = sentence.slice(blankEnd);
  const prev = (before.toLowerCase().match(/([a-z']+)\s*$/) || [])[1] || '';
  const next = (after.toLowerCase().match(/^\s*([a-z']+)/) || [])[1] || '';
  if (DETERMINERS.has(prev)) {
    // "a ______ change" → 形容词；"the ______ of ..." / 句末 → 名词
    return (next && !NOT_ADJ_FOLLOW.has(next)) ? 'adj' : 'n';
  }
  if (PREP_WORDS.has(prev)) {
    if (!next) return 'n';
    // "to ______" 多为不定式；其余介词后带名词时可能是形容词（in ______ condition）
    return NOT_ADJ_FOLLOW.has(next) ? 'n' : 'adj';
  }
  if (MODALS.has(prev) || BE_VERBS.has(prev)) return 'v';
  if (/^(i|you|he|she|we|they|it|who|that|which)$/.test(prev)) return 'v';
  // "the plan ______" / "his mother ______"：限定词 + 名词 + 空 → 动词
  if (/(?:a|an|the|this|that|my|his|her|its|our|your|their|some|any|no|every)\s+[a-z']+\s*$/.test(before.toLowerCase())) return 'v';
  return null;
}

function pickDistractorTranslations(headword, correct, n) {
  const target = conciseOpt(correct);
  const targetChunks = meaningChunks(correct);
  const targetPOS = firstPOS(correct) ? POS_FAMILY(firstPOS(correct)) : null;
  const tLen = target.length;
  // 释义长度均衡：与正确答案差 3 倍以上本身就是提示
  const lenOK = (t) => tLen < 4 || (t.length <= tLen * 3 && t.length >= tLen / 3);
  const out = [];
  const candidates = distractorPool(headword, 80);
  // 混淆词优先：拼写相近但意义不同的词的释义（如 adopt 之于 adapt）
  for (const hw of confusableWords(headword, 2, targetChunks)) {
    const r = getCn(hw);
    if (!r?.translation) continue;
    const t = conciseOpt(r.translation.split('\n')[0]);
    if (!t || t === target || out.includes(t) || t.length > 60 || !lenOK(t)) continue;
    const chunks = meaningChunks(t);
    if (chunksOverlapAny(chunks, targetChunks)) continue;
    out.push(t);
  }
  // 剩余名额：第一轮强制同词性；第二轮放宽但避免与已选项词性扎堆
  const passes = targetPOS ? [true, false] : [false];
  for (const strict of passes) {
    for (const r of candidates) {
      if (out.length >= n) break;
      const t = conciseOpt(r.t.split('\n')[0]);
      if (!t || t === target || t.length > 60 || out.includes(t)) continue;
      if (!lenOK(t)) continue;
      const chunks = meaningChunks(t);
      if (chunksOverlapAny(chunks, targetChunks)) continue; // 义项重叠排除
      const pos = firstPOS(t) ? POS_FAMILY(firstPOS(t)) : null;
      if (strict && (!pos || pos !== targetPOS)) continue;
      if (!strict && out.some((x) => (firstPOS(x) ? POS_FAMILY(firstPOS(x)) : null) === pos)) continue;
      out.push(t);
    }
  }
  return out.slice(0, n);
}

// ---------- question builders ----------
function buildQuestion(card, type) {
  const { headword } = card;
  const cn = getCn(headword);
  const base = { card_id: card.card_id ?? card.id };

  if ((type === 'choice_cn' || type === 'choice_word') && (!cn || !cn.translation)) return null;

  if (type === 'choice_cn') {
    const translation = conciseOpt(cn.translation.split('\n')[0]);
    const others = pickDistractorTranslations(headword, translation, 3);
    if (others.length < 2) return null;
    return {
      ...base,
      type,
      prompt: headword,
      phonetic: cn.phonetic,
      options: makeOptions(translation, others),
      answer: translation,
    };
  }

  if (type === 'choice_word') {
    // 选项为单词：先取 2 个拼写相近、意义不同的混淆词（如 adopt 之于 adapt），
    // 剩余名额走质量管线（词性一致/同源排除/同义排除），无冠词约束
    const answerTran = cn.translation.split('\n')[0] || '';
    const answerChunks = meaningChunks(answerTran);
    const others = confusableWords(headword, 2, answerChunks);
    const rest = pickFillDistractors(headword, 3 - others.length, {
      pos: firstPOS(answerTran),
      answerChunks,
    }).filter((w) => !others.includes(w) && !others.some((x) => isSpellingVariant(x, w)));
    others.push(...rest);
    if (others.length < 2) return null;
    const translation = conciseOpt(cn.translation.split('\n')[0]);
    const options = makeOptions(headword, others);
    // 各选项的释义（答错提示 / 答对拓展用）
    const optionTrans = {};
    for (const w of options) {
      const r = getCn(w);
      optionTrans[w] = r?.translation ? conciseOpt(r.translation.split('\n')[0]) : '';
    }
    // 守卫：四个选项必须都有释义，否则此题不出
    if (options.some((o) => !optionTrans[o])) return null;
    return {
      ...base,
      type,
      prompt: translation,
      options,
      option_trans: optionTrans,
      answer: headword,
      answerIndex: options.indexOf(headword),
    };
  }

  if (type === 'fill_blank') {
    const ex = getExample(headword);
    if (!ex) return null;
    const idx = findWholeWord(ex.sentence, headword);
    if (idx < 0) return null;
    const blanked = ex.sentence.slice(0, idx) + '______' +
      ex.sentence.slice(idx + headword.length);
    if (findWholeWord(blanked, headword) !== -1) return null; // 目标词在句中多次出现会泄底
    // 空格位于句首时，答案和选项首字母大写以匹配句首形式
    const cap = (s) => s.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const keyOf = idx === 0 ? cap : (s) => s;
    const answer = keyOf(headword);
    // 冠词语境：挖空前是 a/an 时，所有选项首音必须同类，否则语法本身就是提示
    const before = ex.sentence.slice(0, idx).trimEnd();
    const article = before.match(/(^|\s)(an|a)$/i);
    const vowel = article ? article[2].toLowerCase() === 'an' : undefined;
    // 语法位判定期望词性（介词后→名词、限定词后→形容词/名词、情态动词后→动词…）
    const wantPOS = expectedPOS(ex.sentence, idx, idx + headword.length);
    // 按"语法位 + 例句译文"挑选相符义项（一词多义/跨词性时尤其重要）
    const answerTran = bestSenseFor(headword, ex.sentence_cn, wantPOS);
    // 守卫：选中义项的词性与语法位冲突 → 此题不出（避免正确答案给错义项）
    if (wantPOS && answerTran) {
      const ap = firstPOS(answerTran);
      if (ap && POS_FAMILY(ap) !== POS_FAMILY(wantPOS)) return null;
    }
    const raws = pickFillDistractors(headword, 3, {
      pos: firstPOS(answerTran),
      vowel,
      answerChunks: meaningChunks(answerTran),
    });
    if (raws.length < 2) return null;
    const options = makeOptions(answer, raws.map(keyOf));
    // 无任何提示：仅凭句子语境推断答案；释义在答题后的详解区展示
    const optionTrans = {};
    for (const w of [headword, ...raws]) {
      optionTrans[keyOf(w)] = bestSenseFor(w, ex.sentence_cn, wantPOS);
    }
    // 守卫：四个选项必须都有释义，否则此题不出
    if (options.some((o) => !optionTrans[o])) return null;
    return {
      ...base,
      type,
      prompt: blanked,
      sentence_cn: ex.sentence_cn,
      options,
      option_trans: optionTrans,
      answer,
    };
  }

  if (type === 'spelling') {
    if (!cn || !cn.translation) return null;
    if (headword.length < 3) return null; // 短词提示会泄底
    // 释义与近义词相近的词：拼写时易与近义词混淆，降低出拼写题的概率（70% 跳过换其他题型）
    const syns = stmtGetSynonyms4.all(headword);
    if (syns.length && syns.some((s) => {
      const r = getCn(s.word);
      return r?.translation && meaningsRelated(r.translation, cn.translation);
    }) && Math.random() > 0.3) return null;
    return {
      ...base,
      type,
      prompt: conciseOpt(cn.translation.split('\n')[0]),
      hint: headword[0] + '_'.repeat(Math.max(headword.length - 1, 1)),
      answer: headword,
    };
  }

  // ---------- A. 同义词配对：给单词选最接近的同义词 ----------
  if (type === 'synonym') {
    if (!cn || !cn.translation) return null;
    // 候选：词书标注的近义词中，词典有释义且义项真正相关
    const synRows = stmtGetSynonyms.all(headword).map((r) => r.word);
    const valid = synRows.filter((w) => {
      const r = getCn(w);
      if (!r?.translation) return false;
      if (isSpellingVariant(headword, w)) return false; // 英美拼写变体不算同义词
      if (isDerivSibling(headword, w)) return false; // 同根词不算同义词
      return senseExactOverlap(cn.translation, r.translation);
    });
    if (!valid.length) return null;
    const synAnswer = valid[Math.floor(Math.random() * valid.length)];
    // 干扰项：意义不相关、非同根的词，尽量同词性
    const others = pickFillDistractors(headword, 3, {
      pos: firstPOS(cn.translation.split('\n')[0]),
      answerChunks: meaningChunks(cn.translation),
    }).filter((w) => w !== synAnswer && !valid.includes(w) && !isSpellingVariant(synAnswer, w) && !isDerivSibling(synAnswer, w));
    if (others.length < 2) return null;
    const options = makeOptions(synAnswer, others);
    const optionTrans = {};
    for (const w of options) {
      const r = getCn(w);
      optionTrans[w] = r?.translation ? conciseOpt(r.translation.split('\n')[0]) : '';
    }
    if (options.some((o) => !optionTrans[o])) return null;
    return {
      ...base,
      type,
      prompt: headword,
      phonetic: cn.phonetic,
      hint: conciseOpt(cn.translation.split('\n')[0]),
      options,
      option_trans: optionTrans,
      answer: synAnswer,
      answerIndex: options.indexOf(synAnswer),
    };
  }

  // ---------- B. 词形变化：给例句挖空 + 词基提示，填正确词形（单复数/时态/派生） ----------
  if (type === 'wordform') {
    // 候选派生词：word_related 标注 + 全库前缀匹配兜底（处理 y→i、去 e 等常见变化）
    const relWords = stmtGetRelatives16.all(headword).map((r) => r.d);
    const rels = relWords;
    if (!rels.length) return null;
    const pickEx = stmtPickWordformEx;
    // 例句清洗：去词典注释（(= ...)）等，与例句填空同一标准
    const cleanS = (x) => x
      .replace(/\s*\([=：:]([^)]*)\)\s*/g, ' ')
      .replace(/[\u2018\u2019\u02BC]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\s{2,}/g, ' ')
      .trim();
    // 派生形式必须在例句中原样出现（整词边界）且为完整句；方向必须是"更长且含词干"
    const cands = [];
    for (const w of rels) {
      if (isSpellingVariant(headword, w)) continue;
      if (!isWordformOf(headword, w)) continue;
      const exRow = pickEx.get(w, w);
      if (!exRow) continue;
      const cleaned = cleanS(exRow.sentence);
      if (!isRealSentence(cleaned)) continue;
      const at = findWholeWord(cleaned, w);
      if (at < 0) continue;
      const blanked = cleaned.slice(0, at) + '______' + cleaned.slice(at + w.length);
      if (findWholeWord(blanked, w) !== -1) continue;
      cands.push({ derived: w, sentence: cleaned, sentence_cn: exRow.sentence_cn, idx: at, blanked });
    }
    if (!cands.length) return null;
    const pick = cands[Math.floor(Math.random() * cands.length)];
    const blanked = pick.blanked;
    // 填空题：直接输入正确词形（无需干扰项）
    return {
      ...base,
      type,
      prompt: blanked,
      sentence_cn: pick.sentence_cn,
      hint: `用 ${headword} 的正确词形填空（${pick.derived.length} 个字母）`,
      answer: pick.derived,
    };
  }

  // ---------- C. 听音拼写：系统朗读单词，凭听音拼写（雅思听力核心技能） ----------
  if (type === 'listening') {
    if (!cn || !cn.translation) return null;
    if (headword.length < 3) return null;
    const syns = stmtGetSynonyms4.all(headword);
    if (syns.length && syns.some((s) => {
      const r = getCn(s.word);
      return r?.translation && meaningsRelated(r.translation, cn.translation);
    }) && Math.random() > 0.3) return null;
    return {
      ...base,
      type,
      prompt: 'listen-spell',
      hint: conciseOpt(cn.translation.split('\n')[0]),
      answer: headword,
      speak: true,
    };
  }

  return null;
}

// ---------- quiz queue ----------
router.get('/decks/:id/quiz', async (req, res) => {
  try {
  const deckId = Number(req.params.id);

  // 每次学习的新词数量由请求参数决定（前端选数量），不再有每日上限
  const mode = ['new', 'review'].includes(req.query.mode) ? req.query.mode : null;
  const isFree = mode === 'review' && req.query.free === '1';
  const nl = Number(req.query.newLimit);
  const newLimit = Number.isFinite(nl) && nl > 0 ? Math.min(Math.round(nl), 200) : 20;
  // 复习不设上限：当天有多少到期单词就出多少，一轮清空；显式 free=1 自由复习时只按 scope 抽题
  let dueCards = (mode === 'new' || isFree) ? [] : db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND substr(c.due_date,1,10) <= date('now','localtime') AND c.repetitions > 0
      AND c.suspended = 0
    ORDER BY c.due_date
  `).all(deckId);

  // free=1 自由复习：按范围从已学词中抽取（最久没见的优先），严格尊重 scope
  if (isFree) {
    const scope = ['all', 'starred', 'today', 'week'].includes(req.query.scope) ? req.query.scope : 'all';
    const limit = Math.min(Math.max(Number(req.query.count) || 30, 1), 200);
    const conds = {
      all: '1=1',
      starred: '(c.starred = 1 OR c.lapses >= 2)',
      today: `(SELECT MIN(date(r2.reviewed_at)) FROM review_log r2 WHERE r2.card_id = c.id) = date('now','localtime')`,
      week: `(SELECT MIN(date(r2.reviewed_at)) FROM review_log r2 WHERE r2.card_id = c.id) >= date('now','localtime','-6 days')`,
    };
    // 跳过今天已复习过的词（含被跨词库同步为"今天复习"的），避免刚学完就再次出现；
    // scope=today 例外——它的语义本来就是"复习今天学过的词"
    const skipToday = scope === 'today' ? '' : `AND (c.last_reviewed IS NULL OR date(c.last_reviewed) < date('now','localtime'))`;
    dueCards = db.prepare(`
      SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
      FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0 AND ${conds[scope]} ${skipToday}
      ORDER BY c.last_reviewed ASC LIMIT ?
    `).all(deckId, limit);
  }

  // 星标词加练：仅常规复习混入尚未到期、但用户标记为不熟的词（自由复习不混入）
  let starredExtra = [];
  if (mode === 'review' && !isFree) {
    starredExtra = db.prepare(`
      SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
      FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND c.starred = 1 AND c.repetitions > 0 AND c.suspended = 0
        AND substr(c.due_date,1,10) > date('now','localtime')
        AND (c.last_reviewed IS NULL OR date(c.last_reviewed) < date('now','localtime'))
      ORDER BY c.last_reviewed ASC LIMIT 5
    `).all(deckId);
  }
  const seenIds = new Set(dueCards.map((c) => c.card_id));
  const extraCards = starredExtra.filter((c) => !seenIds.has(c.card_id));

  // 学过的同源词（派生关系且释义相关）→ 移出学习，不再作为新词出现
  if (mode !== 'review') promoteLearnedCognates(deckId);

  const newCards = (mode !== 'review' && newLimit > 0) ? db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
    FROM words w
    JOIN cards c ON c.word_id = w.id
    LEFT JOIN dictionary_cn dcn ON dcn.headword = w.headword
    WHERE w.deck_id = ? AND c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
      AND ${HAS_DICT_SQL}
    ORDER BY RANDOM() LIMIT ?
  `).all(deckId, newLimit) : [];

  // 该词库剩余的可学新词数与缺释义新词数（区分"真没了"和"缺释义无法出题"）
  const newStats = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN ${HAS_DICT_SQL} THEN 1 ELSE 0 END), 0) AS remaining,
      COALESCE(SUM(CASE WHEN NOT ${HAS_DICT_SQL} THEN 1 ELSE 0 END), 0) AS missing_dict
    FROM words w
    JOIN cards c ON c.word_id = w.id
    LEFT JOIN dictionary_cn dcn ON dcn.headword = w.headword
    WHERE w.deck_id = ? AND c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
  `).get(deckId);
  const newRemaining = newStats?.remaining || 0;
  const newMissingDict = newStats?.missing_dict || 0;

  // 常规复习：优先复用当日缓存队列（词库页预览时生成），保证题数与按钮显示一致；
  // preview=1 只返回计数不传题目（供词库页按钮使用，同时生成并缓存队列）
  if (mode === 'review' && req.query.free !== '1') {
    let questions = reviewCache.get(deckId);
    if (!questions) {
      questions = buildQuestions(deckId, [...dueCards, ...extraCards]);
      reviewCache.set(deckId, questions);
    }
    if (req.query.preview === '1') {
      return res.json({ count: questions.length, due_count: dueCards.length, starred_extra: extraCards.length });
    }
    return res.json({
      total: null,
      due_count: dueCards.length,
      starred_extra: extraCards.length,
      new_count: 0,
      new_remaining: newRemaining,
      new_missing_dict: newMissingDict,
      questions: JSON.parse(JSON.stringify(questions)),
    });
  }

  res.json({
    total: null,
    due_count: dueCards.length,
    starred_extra: extraCards.length,
    new_count: newCards.length,
    new_remaining: newRemaining,
    new_missing_dict: newMissingDict,
    questions: mode === 'new'
      ? buildNewLearnQuestions(newCards)
      : buildQuestions(deckId, [...dueCards, ...extraCards, ...newCards]),
  });
  } catch (err) {
    console.error('quiz 路由错误:', err);
    res.status(500).json({ error: '生成题目失败：' + err.message });
  }
});

// ---------- 同源词归入复习 ----------
// 若某新词的"派生关系同源词"在同一词库已学，则把它标记为已学并立即到期，
// 于是它出现在复习队列而非新词队列（不删词、不删卡，可正常复习）。
// 限定：仅派生关系（词根包含/常见词缀派生）且释义相关（中文义项有交集）。
// 派生后缀（长的优先匹配，可连续剥离）
const DERIVE_SUFFIXES = ['ization', 'isation', 'ations', 'ation', 'ition', 'sion', 'tion', 'ment',
  'ness', 'ity', 'ance', 'ence', 'able', 'ible', 'ive', 'ous', 'ial', 'al', 'ly', 'ers', 'ors',
  'ist', 'ism', 'ant', 'ent', 'ize', 'ise', 'ify', 'ing', 'ed', 'es', 'er', 'or', 's', 'y'];
const lcp = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
// 词干变体集合：自身 + 逐层剥离后缀（含去尾 e/i/y、还原辅音重复）
function stemVariants(w) {
  const out = new Set([w]);
  let s = String(w).toLowerCase();
  for (let round = 0; round < 2; round++) {
    let hit = false;
    for (const suf of DERIVE_SUFFIXES) {
      if (s.length - suf.length >= 3 && s.endsWith(suf)) {
        s = s.slice(0, -suf.length);
        out.add(s);
        const t = s.replace(/[eiy]$/, ''); if (t.length >= 3) out.add(t);
        const u = s.replace(/([bdfglmnprt])\1$/, '$1'); if (u.length >= 3) out.add(u);
        hit = true; break;
      }
    }
    if (!hit) break;
  }
  return [...out];
}
// 两词干是否"几乎完整包含"（如 admis 之于 admit、classific 之于 classif）
function stemsClose(a, b) {
  if (a === b) return true;
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  if (short.length < 4) return false;
  return lcp(short, long) >= short.length - 1 && long.length - short.length <= 4;
}
// 是否为派生关系：词形相近 或（词形差异大但词书已标注同根 + 义项高度相关）
function isDerivation(a, b, relatedTran) {
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  if (x === y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  for (const p of stemVariants(x)) {
    for (const q of stemVariants(y)) {
      if ((p !== x || q !== y) && stemsClose(p, q)) return true;
    }
  }
  // 拉丁词根变形（intellectual/intelligence、generalize/generate 等）：
  // 共享前缀 ≥ 5 且词书已标注 relative（调用方保证），交由释义相关性把关
  return lcp(x, y) >= 5;
}
// 释义相关性：把两条释义的全部义项拆开比较（含字符重叠）
function meaningsRelated(t1, t2) {
  if (!t1 || !t2) return false;
  const split = (s) => normOpt(String(s).replace(/\n/g, '；'))
    .replace(/^[a-zA-Z&\/]{1,8}\s*[.．]\s*/g, '')
    .split(/[；;、，,]/).map((x) => x.trim()).filter((x) => x.length >= 2);
  const a1 = split(t1), a2 = split(t2);
  for (const x of a1) for (const y of a2) {
    if (x === y) return true;
    if (x.includes(y) || y.includes(x)) return true;
    if (overlapScore(x, y) >= 0.6) return true;
  }
  return false;
}

function promoteLearnedCognates(deckId) {
  // 该词库中仍是新词、且存在"已学同源词"的卡片
  const rows = db.prepare(`
    SELECT c.id AS card_id, w.headword AS hw, dcn.translation AS tran
    FROM cards c
    JOIN words w ON w.id = c.word_id
    LEFT JOIN dictionary_cn dcn ON dcn.headword = w.headword
    WHERE w.deck_id = ? AND c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
      AND EXISTS (
        SELECT 1 FROM word_related wr
        JOIN words w2 ON w2.headword = wr.word AND w2.deck_id = w.deck_id
        JOIN cards c2 ON c2.word_id = w2.id
        WHERE wr.headword = w.headword AND wr.kind = 'relative' AND c2.repetitions > 0
      )
  `).all(deckId);
  if (!rows.length) return 0;

  const learnedTran = db.prepare(`
    SELECT dcn.translation AS tran FROM words w2
    LEFT JOIN dictionary_cn dcn ON dcn.headword = w2.headword
    JOIN cards c2 ON c2.word_id = w2.id
    WHERE w2.headword = ? AND w2.deck_id = ? AND c2.repetitions > 0 LIMIT 1
  `);
  const suspendCard = db.prepare('UPDATE cards SET suspended = 1 WHERE id = ?');
  let n = 0;
  const tx = db.transaction(() => {
    for (const r of rows) {
      // 该词的已学同源词中，是否存在"派生关系 + 释义相关"的
      const rels = db.prepare(`
        SELECT wr.word FROM word_related wr
        JOIN words w2 ON w2.headword = wr.word AND w2.deck_id = ?
        JOIN cards c2 ON c2.word_id = w2.id
        WHERE wr.headword = ? AND wr.kind = 'relative' AND c2.repetitions > 0
      `).all(deckId, r.hw);
      const hit = rels.some((x) => {
        if (!isDerivation(r.hw, x.word)) return false;
        const lt = learnedTran.get(x.word, deckId)?.tran;
        return meaningsRelated(r.tran, lt);
      });
      // 移出学习：不改 repetitions/调度字段，避免污染统计与 FSRS 状态
      if (hit) { suspendCard.run(r.card_id); n++; }
    }
  });
  tx();
  return n;
}

function buildQuestions(deckId, pool, count = Infinity) {
  const questions = [];
  for (const card of shuffle(pool)) {
    if (questions.length >= count) break;
    // 加权题型顺序（已学词含新题型；新词只有基础题型），逐个尝试直到出题成功
    let q = null;
    for (const t of typeOrder(card)) {
      q = buildQuestion(card, t);
      if (q) break;
    }
    if (q) {
      // hard：极度不熟（标星 或 累计答错≥2 次）。前端在首答答错时会为该词追加加固题；
      // 队列本身不再预生成加固题，保证"首页/按钮/进入后"三处题数完全一致，
      // 且复习过程中总题数只会因答错增加，不会莫名减少。
      questions.push({
        card_id: card.card_id,
        word_id: card.word_id,
        headword: card.headword,
        starred: !!card.starred,
        hard: !!(card.starred || card.lapses >= 2),
        ...q,
      });
    }
  }
  return questions;
}

// ---------- 新词初学卡片构建（认读自评 + 看义跟写） ----------
function buildNewLearnCard(card) {
  const { headword } = card;
  const cn = getCn(headword);
  if (!cn || !cn.translation) return null;
  const ex = getExample(headword) || stmtGetExamples.all(headword)[0] || null;
  return {
    card_id: card.card_id ?? card.id,
    word_id: card.word_id,
    headword,
    starred: !!card.starred,
    hard: !!(card.starred || card.lapses >= 2),
    type: 'new_learn',
    prompt: headword,
    phonetic: cn.phonetic || '',
    translation: cn.translation,
    example: ex ? { sentence: ex.sentence, sentence_cn: ex.sentence_cn } : null,
    answer: headword,
  };
}

function buildNewLearnQuestions(cards) {
  const questions = [];
  for (const card of shuffle(cards)) {
    const q = buildNewLearnCard(card);
    if (q) questions.push(q);
  }
  return questions;
}

const ALL_QUIZ_TYPES = ['choice_cn', 'choice_word', 'fill_blank', 'spelling', 'synonym', 'wordform', 'listening'];
const ALL_QUIZ_TYPE_SET = new Set(ALL_QUIZ_TYPES);

// 为单个单词重新生成一道题（答错加练/新词巩固用；exclude 支持逗号分隔的多个题型，types 支持白名单）
router.get('/words/:wordId/question', (req, res) => {
  const word = db.prepare('SELECT id, headword FROM words WHERE id = ?').get(Number(req.params.wordId));
  if (!word) return res.status(404).json({ error: '单词不存在' });
  const card = db.prepare('SELECT * FROM cards WHERE word_id = ?').get(word.id);
  if (!card) return res.status(404).json({ error: '卡片不存在' });

  // exclude：可传逗号分隔的多个题型（如 "choice_cn,spelling"），优先避开这些题型；
  // types：可选题型白名单（如 "choice_cn,choice_word"），优先只在白名单内随机尝试，全部失败再回退。
  const excludes = new Set(String(req.query.exclude || '').split(',').map((s) => s.trim()).filter(Boolean));
  const rawTypes = String(req.query.types || '').split(',').map((s) => s.trim()).filter((t) => ALL_QUIZ_TYPE_SET.has(t));
  const allowed = [...new Set(rawTypes)];
  let order;
  if (allowed.length) {
    const shuffledAllowed = shuffle(allowed);
    const weighted = typeOrder(card);
    const rest = weighted.filter((t) => !allowed.includes(t));
    order = [
      ...shuffledAllowed.filter((t) => !excludes.has(t)),
      ...shuffledAllowed.filter((t) => excludes.has(t)),
      ...rest.filter((t) => !excludes.has(t)),
      ...rest.filter((t) => excludes.has(t)),
    ];
  } else {
    const weighted = typeOrder(card);
    order = [...weighted.filter((t) => !excludes.has(t)), ...weighted.filter((t) => excludes.has(t))];
  }
  for (const t of order) {
    const q = buildQuestion({ ...card, headword: word.headword }, t);
    if (q) {
      return res.json({
        card_id: card.id,
        word_id: word.id,
        headword: word.headword,
        starred: !!card.starred,
        hard: !!(card.starred || card.lapses >= 2),
        ...q,
      });
    }
  }
  res.status(404).json({ error: '该单词暂无可用题型' });
});

module.exports = router;
module.exports.buildQuestions = buildQuestions;
module.exports._internal = {
  getConfusableRaw,
  confusableWords,
  meaningChunks,
  chunksOverlapAny,
  buildQuestion,
  buildNewLearnCard,
  buildNewLearnQuestions,
};
