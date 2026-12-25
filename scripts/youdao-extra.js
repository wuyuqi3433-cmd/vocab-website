// P2-10 有道附加数据：短语搭配 + 词源。
// 供给 routes/api.js（词卡详解）与 scripts/backfill-phrases.js（批量回填）复用；
// 网络失败/超时/结构异常一律返回空，不抛错。
const TIMEOUT_MS = 8000;
const USER_AGENT = 'Mozilla/5.0';

function toArray(v) {
  if (Array.isArray(v)) return v;
  return v == null ? [] : [v];
}

function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ');
}

// 中文去掉词典标记（[计]、【名】等）与多余空白
function cleanCn(s) {
  return cleanText(s)
    .replace(/[[【][^\]】]{1,10}[\]】]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 词源保留整段，去 HTML；超 1500 字截断并加省略号
function cleanEtymology(s) {
  const text = cleanText(s).trim();
  return text.length > 1500 ? text.slice(0, 1500) + '…' : text;
}

function parseExtra(json) {
  const out = { phrases: [], etymology: '' };
  if (!json || typeof json !== 'object') return out;

  // 短语：实测结构 j.phrs.phrs[]（部分响应在 j.data 下，兼容两种）
  const phrsRoot = (json.data && json.data.phrs) || json.phrs;
  const rows = toArray(phrsRoot && (phrsRoot.phrs || phrsRoot.phr));
  const seen = new Set();
  for (const item of rows) {
    const phr = (item && item.phr) || item || {};
    const head = phr.headword && phr.headword.l;
    const raw = head && (head.i != null ? head.i : (Array.isArray(head) ? head[0] && head[0].i : null));
    const phrase = typeof raw === 'string' ? raw.trim() : '';
    if (!phrase) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const trs = toArray(phr.trs);
    const parts = [];
    for (const tr of trs) {
      const l = tr && tr.tr && tr.tr.l;
      const val = l && (l.i != null ? l.i : (Array.isArray(l) ? l[0] && l[0].i : null));
      if (typeof val === 'string' && val.trim()) parts.push(val.trim());
    }
    out.phrases.push({ p: phrase, t: cleanCn(parts.join('；')) });
  }

  // 词源：实测结构 j.etym.etyms.zh[].value（兼容 j.data）
  const etymRoot = (json.data && json.data.etym) || json.etym;
  const zh = toArray(etymRoot && etymRoot.etyms && etymRoot.etyms.zh);
  const content = zh.map((x) => (x && x.value) || '').filter(Boolean).join('\n');
  out.etymology = cleanEtymology(content);
  return out;
}

// ---------- 例句与同近义词解析（方案 B） ----------
const RELATED_POS_WHITELIST = new Set([
  'n', 'v', 'vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'int', 'abbr', 'aux', 'num', 'art', 'det',
]);
const RELATED_POS_ALIAS = { a: 'adj', ad: 'adv' };
const INFLECTION_PAREN_RE = /[（(][^()（）]*的(?:ing形式|过去式|过去分词|现在分词|复数|第三人称单数)[^()（）]*[）)]/gi;
const SYNO_WORD_RE = /^[a-z][a-z' -]{1,40}$/;
const REL_WORD_RE = /^[a-z][a-z'-]{1,40}$/;

function isRealSentence(s) {
  if (!s) return false;
  const t = String(s).trim();
  if (/\{|\}|COLLOINEXA/.test(t)) return false;
  if (/^\s*(?:\.\.\.|…)/.test(t)) return false;
  if (!/[.!?]["'”’)\]]*$/.test(t)) return false;
  return t.split(/\s+/).length >= 5;
}

function containsTargetWord(sentence, headword) {
  const hw = String(headword || '').toLowerCase().trim();
  if (!hw) return true;
  const s = String(sentence || '').toLowerCase();
  if (s.includes(hw)) return true;
  if (hw.length >= 5 && s.includes(hw.slice(0, -1))) return true;
  if (hw.length >= 6 && s.includes(hw.slice(0, -2))) return true;
  return false;
}

function normalizeExample(enRaw, cnRaw, headword, { maxWords = 35 } = {}) {
  let en = cleanText(enRaw)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s*\(\s*=\s*[^)]*\)\s*/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([A-Za-z.])([,;:])([A-Za-z])/g, '$1$2 $3')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const cn = cleanText(cnRaw).replace(/\s{2,}/g, ' ').trim();
  if (!en || !cn) return null;
  if (/[\u4e00-\u9fff]|https?:\/\/|www\.|\{|\}|\[|\]/i.test(en)) return null;
  if (!/[\u4e00-\u9fff]/.test(cn)) return null;
  if (((en.match(/"/g) || []).length % 2) !== 0) return null;
  if (!isRealSentence(en)) return null;
  const wc = en.split(/\s+/).length;
  if (wc < 5 || wc > maxWords) return null;
  if (headword && !containsTargetWord(en, headword)) return null;
  return { sentence: en, sentence_cn: cn };
}

function scoreExample(ex, headword) {
  let score = 0;
  const wc = ex.sentence.trim().split(/\s+/).length;
  if (wc >= 7 && wc <= 22) score += 200;
  else if (wc >= 5 && wc <= 35) score += 100;
  const hw = String(headword || '').toLowerCase().trim();
  if (hw) {
    const escaped = hw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(ex.sentence)) score += 80;
  }
  if (!/"/.test(ex.sentence)) score += 20;
  if (ex.source === 'collins') score += 30;
  return score;
}

function collectExamples(json, headword, maxWords) {
  const candidates = [];
  const collinsEntries = toArray(json.collins?.collins_entries?.[0]?.entries?.entry);
  for (const entry of collinsEntries) {
    for (const te of toArray(entry?.tran_entry)) {
      for (const sent of toArray(te?.exam_sents?.sent)) {
        const norm = normalizeExample(sent?.eng_sent, sent?.chn_sent, headword, { maxWords });
        if (norm) candidates.push({ ...norm, source: 'collins' });
      }
    }
  }
  const blngPairs = toArray(json.blng_sents_part?.['sentence-pair']);
  for (const pair of blngPairs) {
    const norm = normalizeExample(pair?.sentence, pair?.['sentence-translation'], headword, { maxWords });
    if (norm) candidates.push({ ...norm, source: 'blng' });
  }
  return candidates;
}

function parseExamples(json, headword, limit = 3) {
  if (!json || typeof json !== 'object') return [];
  let candidates = collectExamples(json, headword, 35);
  if (!candidates.length) {
    candidates = collectExamples(json, headword, 48);
  }
  const seen = new Set();
  const dedup = [];
  for (const c of candidates) {
    const key = c.sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(c);
  }
  dedup.sort((a, b) => scoreExample(b, headword) - scoreExample(a, headword));
  return dedup.slice(0, limit).map(({ sentence, sentence_cn }) => ({ sentence, sentence_cn }));
}

function normPos(raw) {
  const p = String(raw == null ? '' : raw).replace(/[\.\s]+$/g, '').trim().toLowerCase();
  const mapped = RELATED_POS_ALIAS[p] || p;
  return RELATED_POS_WHITELIST.has(mapped) ? mapped : '';
}

function cleanRelatedTran(raw) {
  let s = cleanCn(raw).replace(INFLECTION_PAREN_RE, '');
  s = s
    .replace(/\s*[，,、;；]\s*/g, '；')
    .replace(/；{2,}/g, '；')
    .replace(/^；+|；+$/g, '')
    .trim();
  if (!/[\u4e00-\u9fff]/.test(s)) return '';
  return s;
}

function parseRelated(json, headword) {
  if (!json || typeof json !== 'object') return [];
  const hw = String(headword || '').toLowerCase().trim();
  const out = [];
  const seen = new Set();

  // 近义词：j.syno.synos[]
  for (const item of toArray(json.syno?.synos)) {
    const syno = item?.syno || item;
    const pos = normPos(syno?.pos);
    const tran = cleanRelatedTran(syno?.tran);
    if (!tran) continue;
    for (const wObj of toArray(syno?.ws)) {
      const w = String(wObj?.w || '').toLowerCase().trim();
      if (!w || w === hw || !SYNO_WORD_RE.test(w)) continue;
      const key = `synonym:${w}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: 'synonym', pos, word: w, tran });
    }
  }

  // 同根词：j.rel_word.rels[]
  for (const item of toArray(json.rel_word?.rels)) {
    const rel = item?.rel || item;
    const pos = normPos(rel?.pos);
    for (const wObj of toArray(rel?.words)) {
      const w = String(wObj?.word || '').toLowerCase().trim();
      const tran = cleanRelatedTran(wObj?.tran);
      if (!w || w === hw || !tran || !REL_WORD_RE.test(w)) continue;
      const key = `relative:${w}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: 'relative', pos, word: w, tran });
    }
  }

  return out;
}

function parseFullDetails(json, headword) {
  return {
    ...parseExtra(json),
    examples: parseExamples(json, headword, 3),
    related: parseRelated(json, headword),
  };
}

async function fetchJson(word) {
  const w = String(word == null ? '' : word).trim();
  if (!w) return { phrases: [], etymology: '' };
  try {
    const r = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(w)}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return { phrases: [], etymology: '' };
    return parseExtra(await r.json());
  } catch (_) {
    return { phrases: [], etymology: '' };
  }
}

module.exports = {
  fetchJson,
  parseExtra,
  parseExamples,
  parseRelated,
  parseFullDetails,
  isRealSentence,
  normalizeExample,
  cleanCn,
  cleanEtymology,
};
