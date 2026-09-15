const express = require('express');
const db = require('../server/db');

const router = express.Router();
const TYPES = ['choice_cn', 'choice_word', 'fill_blank', 'spelling'];

// ---------- helpers ----------
// 归一化选项文本：消除空格/标点差异导致的"看着一样实则不同"
function cleanTrans(s) {
  return String(s)
    .replace(/\(([^()]*[a-zA-Z][^()]*)\)/g, '')      // (criticise) 拼写变体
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

// 候选干扰项池：带译文与音标，过滤无中文译文的坏数据
function distractorPool(excludeWord, limit = 80) {
  return shuffle(db.prepare(`
    SELECT DISTINCT w.headword AS h, d.translation AS t, d.phonetic AS ph FROM words w
    JOIN dictionary_cn d ON d.headword = w.headword
    WHERE w.headword != ? AND d.translation IS NOT NULL AND d.translation != ''
    ORDER BY RANDOM() LIMIT ?
  `).all(excludeWord, limit)).filter((r) => /[一-鿿]/.test(r.t));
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
    if (answerChunks && answerChunks.length && chunks.some((c) => answerChunks.includes(c))) continue; // 同义
    if (answerLen >= 5 && Math.abs(w.length - answerLen) > answerLen) continue;    // 长度悬殊
    const p = firstPOS(r.t.split('\n')[0]);
    (fam && p && POS_FAMILY(p) === fam ? same : near).push(w);
  }
  const out = same.slice(0, n);
  if (out.length < n) out.push(...near.slice(0, n - out.length));
  if (out.length < n) out.push(...hard.map((r) => r.h).filter((w) => !out.includes(w)).slice(0, n - out.length));
  return out;
}

// 取译文的第一个词性标记（如 "n." → "n"），用于干扰项词性匹配
function firstPOS(s) {
  const m = String(s).trim().match(/^([a-zA-Z&\/]{1,8})\s*[\.．]/);
  return m ? m[1].toLowerCase() : '';
}

function getCn(word) {
  const row = db.prepare('SELECT * FROM dictionary_cn WHERE headword = ?').get(word);
  if (row && row.translation) return row;
  // try lemma via inflection table
  return db.prepare(`
    SELECT d.* FROM dictionary_cn d JOIN lemmas l ON l.lemma = d.headword
    WHERE l.form = ? AND d.translation != ''
  `).get(word) || null;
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
  const candidates = db.prepare(
    "SELECT sentence, sentence_cn FROM word_examples WHERE headword = ? AND sentence_cn IS NOT NULL AND sentence_cn != ''"
  ).all(word);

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
    .replace(/^[a-z]+\.\s*/, '')
    .split(/[;,，、]+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 2);
}

// ---------- 易混淆词算法 ----------
// Damerau-Levenshtein 编辑距离（含相邻换位），带阈值早停
function damerau(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const la = a.length, lb = b.length;
  const d = Array.from({ length: la + 1 }, (_, i) => [i, ...Array(lb).fill(0)]);
  for (let j = 0; j <= lb; j++) d[0][j] = j;
  for (let i = 1; i <= la; i++) {
    let rowMin = d[i][0] = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
  }
  return d[la][lb];
}

// 全词库头词缓存（词库变更场景少，进程内缓存足够）
let _headwordCache = null;
function confusableWords(word, n, answerChunks) {
  if (!_headwordCache) {
    _headwordCache = db.prepare(`
      SELECT DISTINCT w.headword AS h, d.translation AS t FROM words w
      JOIN dictionary_cn d ON d.headword = w.headword
      WHERE d.translation IS NOT NULL AND d.translation != ''
    `).all();
  }
  const w = word.toLowerCase();
  const maxD = w.length >= 8 ? 2 : 1; // 短词允许 1 处拼写差，长词放宽到 2
  const hits = [];
  for (const r of _headwordCache) {
    const c = r.h;
    if (c === w || Math.abs(c.length - w.length) > 2) continue;
    if (c.includes(word) || w.includes(c)) continue;            // 同源词（work/worker）
    const d = damerau(w, c, maxD);
    if (d > maxD) continue;
    const chunks = meaningChunks(r.t.split('\n')[0]);
    if (answerChunks?.length && chunks.some((x) => answerChunks.includes(x))) continue; // 同义排除
    hits.push({ h: c, d });
  }
  hits.sort((a, b) => a.d - b.d);
  const out = [];
  for (let d = 1; d <= maxD && out.length < n; d++) {
    const group = shuffle(hits.filter((x) => x.d === d).map((x) => x.h));
    out.push(...group.slice(0, n - out.length));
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
  ['巨大', '庞大', '宏大', '巨大'],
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
function bestSenseFor(headword, sentenceCn, posHint) {
  const r = getCn(headword);
  if (!r?.translation) return '';
  const lines = r.translation.split('\n').filter(Boolean);
  if (lines.length <= 1 || !sentenceCn) return normOpt(lines[0] || '');
  let best = lines[0], bestScore = 0;
  for (const line of lines) {
    const score = senseMatchScore(line, sentenceCn, posHint);
    if (score > bestScore) { bestScore = score; best = line; }
  }
  return normOpt(bestScore >= 0.5 ? best : lines[0]);
}

function pickDistractorTranslations(headword, correct, n) {
  const target = normOpt(correct);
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
    const t = normOpt(r.translation.split('\n')[0]);
    if (!t || t === target || out.includes(t) || t.length > 60 || !lenOK(t)) continue;
    const chunks = meaningChunks(t);
    if (chunks.some((c) => targetChunks.includes(c))) continue;
    out.push(t);
  }
  // 剩余名额：第一轮强制同词性；第二轮放宽但避免与已选项词性扎堆
  const passes = targetPOS ? [true, false] : [false];
  for (const strict of passes) {
    for (const r of candidates) {
      if (out.length >= n) break;
      const t = normOpt(r.t.split('\n')[0]);
      if (!t || t === target || t.length > 60 || out.includes(t)) continue;
      if (!lenOK(t)) continue;
      const chunks = meaningChunks(t);
      if (chunks.some((c) => targetChunks.includes(c))) continue; // 义项重叠排除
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
    const translation = normOpt(cn.translation.split('\n')[0]);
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
    }).filter((w) => !others.includes(w));
    others.push(...rest);
    if (others.length < 2) return null;
    const translation = normOpt(cn.translation.split('\n')[0]);
    const options = makeOptions(headword, others);
    // 各选项的释义（答错提示 / 答对拓展用）
    const optionTrans = {};
    for (const w of options) {
      const r = getCn(w);
      optionTrans[w] = r?.translation ? normOpt(r.translation.split('\n')[0]) : '';
    }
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
    // 空格位于句首时，答案和选项首字母大写以匹配句首形式
    const cap = (s) => s.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const keyOf = idx === 0 ? cap : (s) => s;
    const answer = keyOf(headword);
    // 冠词语境：挖空前是 a/an 时，所有选项首音必须同类，否则语法本身就是提示
    const before = ex.sentence.slice(0, idx).trimEnd();
    const article = before.match(/(^|\s)(an|a)$/i);
    const vowel = article ? article[2].toLowerCase() === 'an' : undefined;
    // 按例句译文挑选与语境相符的义项（一词多义/跨词性时尤其重要）
    const answerTran = bestSenseFor(headword, ex.sentence_cn, ex.pos);
    const raws = pickFillDistractors(headword, 3, {
      pos: firstPOS(answerTran),
      vowel,
      answerChunks: meaningChunks(answerTran),
    });
    const options = makeOptions(answer, raws.map(keyOf));
    // 无任何提示：仅凭句子语境推断答案；释义在答题后的详解区展示
    const optionTrans = {};
    for (const w of [headword, ...raws]) {
      optionTrans[keyOf(w)] = bestSenseFor(w, ex.sentence_cn, ex.pos);
    }
    return {
      ...base,
      type,
      prompt: blanked,
      sentence_cn: ex.sentence_cn,
      example_pos: ex.pos,
      options,
      option_trans: optionTrans,
      answer,
    };
  }

  if (type === 'spelling') {
    if (!cn || !cn.translation) return null;
    if (headword.length < 3) return null; // 短词提示会泄底
    return {
      ...base,
      type,
      prompt: cn.translation.split('\n')[0],
      hint: headword[0] + '_'.repeat(Math.max(headword.length - 1, 1)),
      answer: headword,
    };
  }

  return null;
}

// ---------- quiz queue ----------
function getPlan(deckId) {
  let p = db.prepare('SELECT * FROM plans WHERE deck_id = ?').get(deckId);
  if (!p) {
    db.prepare('INSERT OR IGNORE INTO plans (deck_id) VALUES (?)').run(deckId);
    p = db.prepare('SELECT * FROM plans WHERE deck_id = ?').get(deckId);
  }
  return p;
}

router.get('/decks/:id/quiz', async (req, res) => {
  try {
  const deckId = Number(req.params.id);
  const plan = getPlan(deckId);

  // 今日已学新词数（首次复习发生在今天的卡片；用 review_log 判断，
  // 避免"学错重练导致 repetitions>1"的新词被漏算）
  const newToday = db.prepare(`
    SELECT COUNT(*) AS n FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = ? AND c.repetitions > 0
      AND date(c.last_reviewed) = date('now','localtime')
      AND date((SELECT MIN(reviewed_at) FROM review_log WHERE card_id = c.id)) = date('now','localtime')
  `).get(deckId).n;

  // 每日新词数：手动设置（考试倒计时为全局展示，不联动排期）
  const dailyNew = plan.daily_new;

  // mode=new 只出新词；mode=review 只出复习；不传则混合（兼容旧调用）
  const mode = ['new', 'review'].includes(req.query.mode) ? req.query.mode : null;

  // extra=1: 用户主动加练，可指定本次数量
  const extra = req.query.extra === '1';
  let newLimit;
  if (extra) {
    const nl = Number(req.query.newLimit);
    newLimit = Number.isFinite(nl) && nl > 0 ? Math.min(Math.round(nl), 200) : 50;
  } else {
    newLimit = Math.max(0, Math.min(dailyNew - newToday, 100));
  }
  // 复习不设上限：当天有多少到期单词就出多少，一轮清空
  let dueCards = (mode === 'new') ? [] : db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND substr(c.due_date,1,10) <= date('now','localtime') AND c.repetitions > 0
      AND c.suspended = 0
    ORDER BY c.due_date
  `).all(deckId);

  // free=1 自由复习：没有到期词时按范围从已学词中抽取（最久没见的优先）
  if (mode === 'review' && req.query.free === '1' && dueCards.length === 0) {
    const scope = ['all', 'starred', 'today', 'week'].includes(req.query.scope) ? req.query.scope : 'all';
    const limit = Math.min(Math.max(Number(req.query.count) || 30, 1), 200);
    const conds = {
      all: '1=1',
      starred: '(c.starred = 1 OR c.lapses >= 2)',
      today: `(SELECT MIN(date(r2.reviewed_at)) FROM review_log r2 WHERE r2.card_id = c.id) = date('now','localtime')`,
      week: `(SELECT MIN(date(r2.reviewed_at)) FROM review_log r2 WHERE r2.card_id = c.id) >= date('now','localtime','-6 days')`,
    };
    dueCards = db.prepare(`
      SELECT w.id AS word_id, w.headword, c.id AS card_id
      FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0 AND ${conds[scope]}
      ORDER BY c.last_reviewed ASC LIMIT ?
    `).all(deckId, limit);
  }

  // 星标词加练：复习时混入尚未到期、但用户标记为不熟的词（最久没见的优先）
  let starredExtra = [];
  if (mode === 'review') {
    starredExtra = db.prepare(`
      SELECT w.id AS word_id, w.headword, c.id AS card_id
      FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.deck_id = ? AND c.starred = 1 AND c.repetitions > 0 AND c.suspended = 0
        AND substr(c.due_date,1,10) > date('now','localtime')
      ORDER BY c.last_reviewed ASC LIMIT 5
    `).all(deckId);
  }
  const seenIds = new Set(dueCards.map((c) => c.card_id));
  const extraCards = starredExtra.filter((c) => !seenIds.has(c.card_id));

  // 学过的同源词（派生关系且释义相关）→ 自动归入复习，不再当新词教
  if (mode !== 'review') promoteLearnedCognates(deckId);

  const newCards = (mode !== 'review' && newLimit > 0) ? db.prepare(`
    SELECT w.id AS word_id, w.headword, c.id AS card_id
    FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
    ORDER BY RANDOM() LIMIT ?
  `).all(deckId, newLimit) : [];

  // 该词库剩余的可学新词数（用于精确区分"没额度"和"真没了"）
  const newRemaining = db.prepare(`
    SELECT COUNT(*) AS n FROM words w JOIN cards c ON c.word_id = w.id
    WHERE w.deck_id = ? AND c.repetitions = 0 AND c.suspended = 0
      AND NOT EXISTS (SELECT 1 FROM review_log r WHERE r.card_id = c.id)
  `).get(deckId).n;

  res.json({
    total: null,
    due_count: dueCards.length,
    starred_extra: extraCards.length,
    new_count: newCards.length,
    plan: {
      new_today_total: newToday,
      daily_new_target: dailyNew,
      new_remaining: newRemaining,
      extra_mode: extra,
    },
    questions: buildQuestions(deckId, [...dueCards, ...extraCards, ...newCards]),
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
  const promote = db.prepare(`
    UPDATE cards SET repetitions = 1, interval_days = 0,
      due_date = datetime('now','localtime') WHERE id = ?
  `);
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
      if (hit) { promote.run(r.card_id); n++; }
    }
  });
  tx();
  return n;
}

function buildQuestions(deckId, pool, count = Infinity) {
  const questions = [];
  for (const card of shuffle(pool)) {
    if (questions.length >= count) break;
    // random type with fallback chain
    let q = null;
    for (const t of shuffle(TYPES)) {
      q = buildQuestion(card, t);
      if (q) break;
    }
    if (q) questions.push({ card_id: card.card_id, word_id: card.word_id, headword: card.headword, ...q });
  }
  return questions;
}

// 为单个单词重新生成一道题（答错加练时换题型用）
router.get('/words/:wordId/question', (req, res) => {
  const word = db.prepare('SELECT id, headword FROM words WHERE id = ?').get(Number(req.params.wordId));
  if (!word) return res.status(404).json({ error: '单词不存在' });
  const card = db.prepare('SELECT * FROM cards WHERE word_id = ?').get(word.id);
  if (!card) return res.status(404).json({ error: '卡片不存在' });

  const exclude = String(req.query.exclude || '');
  const order = [...shuffle(TYPES.filter((t) => t !== exclude)), ...shuffle(TYPES)];
  for (const t of order) {
    const q = buildQuestion({ ...card, headword: word.headword }, t);
    if (q) return res.json({ card_id: card.id, word_id: word.id, headword: word.headword, ...q });
  }
  res.status(404).json({ error: '该单词暂无可用题型' });
});

module.exports = router;
