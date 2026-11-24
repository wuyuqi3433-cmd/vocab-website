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

module.exports = { fetchJson, parseExtra, cleanCn, cleanEtymology };
