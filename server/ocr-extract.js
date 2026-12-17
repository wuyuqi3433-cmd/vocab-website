// 从 OCR 原始文本中提取去重后的英文单词（过滤音标、词性标注、URL 与单字母噪声）

const IPA_CHAR_RE = /[ˈˌːæŋðθʃʒɑɔɛɪʊʌəɜɒɡɚɝ\u0250-\u02af\u02b0-\u02ff]/;

// 绝不是常规英文单词的词性缩写、词典标记与罗马数字
const NON_WORD_MARKERS = new Set([
  'vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'interj', 'abbr',
  'sb', 'sth', 'esp', 'usu', 'infml', 'fml', 'eg', 'ie', 'cf', 'pl',
  'num', 'aux', 'bre', 'ame',
  'ii', 'iii', 'iv', 'vii', 'viii', 'ix', 'xi', 'xii', 'xiii', 'xiv', 'xv',
]);

function isLikelyPhonetic(inner, followedByPosOrCn) {
  const s = inner.trim();
  if (!s) return false;
  if (IPA_CHAR_RE.test(s)) return true;
  if (!/\s/.test(s) && /[:';,]/.test(s)) return true;
  if (followedByPosOrCn && !/\s{2,}/.test(s) && s.length <= 36) return true;
  return false;
}

function stripPhonetics(text) {
  // 处理 /.../ 形式的音标（避免误伤 color/colour 或 a / b / c）
  let out = text.replace(/\/([^/\r\n]{1,50})\/(\s*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi, (match, inner, trail) => {
    if (/^\s|\s$/.test(inner)) return match;
    if (isLikelyPhonetic(inner, Boolean(trail))) {
      return ' ' + (trail || '');
    }
    return match;
  });

  // 处理 [...] 形式的音标
  out = out.replace(/\[([^\]\r\n]{1,50})\](\s*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi, (match, inner, trail) => {
    if (isLikelyPhonetic(inner, Boolean(trail))) {
      return ' ' + (trail || '');
    }
    return match;
  });

  return out;
}

function stripPosAndDictMarkers(text) {
  let out = text;
  // 双词性斜杠标注：n./v., vt./vi., adj./adv., a./ad. 等
  out = out.replace(/(^|[\s,，;；(（])(?:n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|int)\.?\/(?:n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|int)\.?(?=\s|[\u4e00-\u9fff]|$)/gi, '$1 ');
  // 明确的非实词词性/词典缩写（带点）
  out = out.replace(/(^|[\s,，;；(（/])(?:vt|vi|adj|adv|prep|conj|pron|interj|aux|abbr|sb|sth|etc|esp|usu|infml|fml|e\.g|i\.e|cf|pl|num)\.(?=\s|[\u4e00-\u9fff/]|$)/gi, '$1 ');
  // 与英文实词重名的缩写（n./v./a./ad./art./int./fig./lit.），仅在中文释义或后续词性前剔除
  out = out.replace(/(^|[\s,，;；(（/])(?:n|v|a|ad|art|int|fig|lit)\.(?=\s*[\u4e00-\u9fff]|\s+(?:n|v|vt|vi|adj|adv|prep|conj|pron)\.)/gi, '$1 ');
  // OCR 偶发漏识别句点的词性标记（紧邻中文释义）
  out = out.replace(/(^|[\s,，;；(（/])(?:vt|vi|adj|adv|prep|conj|pron|interj|aux|abbr|sb|sth|pl)(?=\s*[\u4e00-\u9fff])/gi, '$1 ');
  return out;
}

function extractWordsFromText(input) {
  let text = '';
  if (Array.isArray(input)) {
    text = input.map((item) => (typeof item === 'string' ? item : String(item?.text || ''))).join('\n');
  } else {
    text = String(input || '');
  }
  if (!text.trim()) return [];

  // 统一全角字符与智能引号/连字符
  text = text
    .normalize('NFKC')
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—]/g, '-');

  // 修复教材/文章跨行连字符断词（如 compre-\nhension -> comprehension）
  text = text.replace(/([A-Za-z]{2,})-\r?\n\s*([a-z]{2,})/g, '$1$2');

  // 剔除 URL 与邮箱，避免截图带入 http / www / com 等噪声
  text = text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, ' ');

  text = stripPhonetics(text);
  text = stripPosAndDictMarkers(text);

  const rawTokens = text.match(/[A-Za-z]+(?:[-'][A-Za-z]+)*/g) || [];
  const seen = new Set();
  const words = [];

  for (const raw of rawTokens) {
    let w = raw.toLowerCase().replace(/^['-]+|['-]+$/g, '');
    // 所有格还原（teacher's -> teacher），保留常见缩写如 o'clock / don't
    if (w.endsWith("'s") && w.length >= 4 && !w.slice(0, -2).includes("'")) {
      w = w.slice(0, -2);
    }
    if (w.length < 2 || w.length > 40) continue;
    if (NON_WORD_MARKERS.has(w)) continue;
    if (seen.has(w)) continue;
    seen.add(w);
    words.push(w);
  }

  return words;
}

module.exports = {
  extractWordsFromText,
  stripPhonetics,
  stripPosAndDictMarkers,
};
