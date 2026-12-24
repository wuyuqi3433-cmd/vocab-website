// 从 OCR 原始文本或带坐标的 token 列表中提取英文单词（过滤音标、词性标注、URL 与单字母噪声）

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

function isVocabLinePhonetic(inner) {
  const s = inner.trim();
  if (!s || s.length > 45) return false;
  if (/[A-Z]/.test(s)) return false;
  if (/\s{2,}/.test(s)) return false;
  return true;
}

function stripPhonetics(text) {
  // 处理词表行尾“单词 [音标]”结构（含嵌套方括号，如 crescent [kres[o]nt]）
  let out = text.replace(/^([ \t]*(?:\d+[.)、][ \t]*)?[A-Za-z]+(?:[-'][A-Za-z]+)*[ \t]+)\[([^\r\n]{1,45})\][ \t]*$/gm, (match, prefix, inner) => {
    if (isVocabLinePhonetic(inner)) return prefix;
    return match;
  });

  // 处理 /.../ 形式的音标（避免误伤 color/colour 或 a / b / c）
  out = out.replace(/\/([^/\r\n]{1,50})\/([ \t]*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi, (match, inner, trail) => {
    if (/^\s|\s$/.test(inner)) return match;
    if (isLikelyPhonetic(inner, Boolean(trail))) {
      return ' ' + (trail || '');
    }
    return match;
  });

  // 处理 [...] 形式的音标
  out = out.replace(/\[([^\]\r\n]{1,50})\]([ \t]*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi, (match, inner, trail) => {
    if (isLikelyPhonetic(inner, Boolean(trail))) {
      return ' ' + (trail || '');
    }
    return match;
  });

  // 处理行尾未闭合的音标方括号（OCR 偶发漏识右括号，如 anguish [ærgw/l）
  out = out.replace(/\[([^\]\r\n]{1,45})$/gm, (match, inner) => {
    if (IPA_CHAR_RE.test(inner) || /[:';,]/.test(inner)) return ' ';
    return match;
  });

  // 处理含显式 IPA 字符的圆括号音标（如 depict (dɪpɪkt)）
  out = out.replace(/\(([^)\r\n]{1,45})\)/g, (match, inner) => {
    if (IPA_CHAR_RE.test(inner)) return ' ';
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

function normalizeWordToken(raw) {
  let w = String(raw || '')
    .normalize('NFKC')
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—]/g, '-')
    .toLowerCase()
    .replace(/^['-]+|['-]+$/g, '');
  // 所有格还原（teacher's -> teacher），保留常见缩写如 o'clock / don't
  if (w.endsWith("'s") && w.length >= 4 && !w.slice(0, -2).includes("'")) {
    w = w.slice(0, -2);
  }
  if (w.length < 2 || w.length > 40) return '';
  if (NON_WORD_MARKERS.has(w)) return '';
  return w;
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
    const w = normalizeWordToken(raw);
    if (!w || seen.has(w)) continue;
    seen.add(w);
    words.push(w);
  }

  return words;
}

// 保持 UTF-16 字符索引长度不变的轻度规范化，使区间掩码与 Vision token 的 [start, end) 精确对齐
function sameLengthNormalize(lineText) {
  return String(lineText || '')
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/［/g, '[')
    .replace(/］/g, ']')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/／/g, '/')
    .replace(/．/g, '.');
}

function findExcludedSpans(lineText) {
  const s = sameLengthNormalize(lineText);
  const spans = [];
  const addSpan = (start, end) => {
    if (end > start) spans.push([start, end]);
  };

  // URL 与邮箱
  for (const re of [/https?:\/\/\S+/gi, /\bwww\.\S+/gi, /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi]) {
    let m;
    while ((m = re.exec(s)) !== null) addSpan(m.index, m.index + m[0].length);
  }

  // 词表行尾“单词 [音标]”结构（含嵌套方括号，如 crescent [kres[o]nt]）
  {
    const m = /^([ \t]*(?:\d+[.)、][ \t]*)?[A-Za-z]+(?:[-'][A-Za-z]+)*[ \t]+)(\[([^\r\n]{1,45})\])[ \t]*$/.exec(s);
    if (m && isVocabLinePhonetic(m[3])) {
      const start = m[1].length;
      addSpan(start, start + m[2].length);
    }
  }

  // /.../ 音标
  {
    const re = /\/([^/\r\n]{1,50})\/([ \t]*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi;
    let m;
    while ((m = re.exec(s)) !== null) {
      const inner = m[1];
      const trail = m[2];
      if (!/^\s|\s$/.test(inner) && isLikelyPhonetic(inner, Boolean(trail))) {
        addSpan(m.index, m.index + inner.length + 2);
      }
    }
  }

  // [...] 音标
  {
    const re = /\[([^\]\r\n]{1,50})\]([ \t]*(?:(?:[a-z]+\.)|[\u4e00-\u9fff]))?/gi;
    let m;
    while ((m = re.exec(s)) !== null) {
      const inner = m[1];
      const trail = m[2];
      if (isLikelyPhonetic(inner, Boolean(trail))) {
        addSpan(m.index, m.index + inner.length + 2);
      }
    }
  }

  // 行尾未闭合的音标方括号（OCR 偶发漏识右括号，如 anguish [ærgw/l）
  {
    const m = /\[([^\]\r\n]{1,45})$/.exec(s);
    if (m && (IPA_CHAR_RE.test(m[1]) || /[:';,]/.test(m[1]))) {
      addSpan(m.index, m.index + m[0].length);
    }
  }

  // 含显式 IPA 字符的圆括号音标（如 depict (dɪpɪkt)）
  {
    const re = /\(([^)\r\n]{1,45})\)/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (IPA_CHAR_RE.test(m[1])) {
        addSpan(m.index, m.index + m[0].length);
      }
    }
  }

  // 词性缩写与词典标记
  const posRegexes = [
    /(^|[\s,，;；(（])((?:n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|int)\.?\/(?:n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|int)\.?)(?=\s|[\u4e00-\u9fff]|$)/gi,
    /(^|[\s,，;；(（/])((?:vt|vi|adj|adv|prep|conj|pron|interj|aux|abbr|sb|sth|etc|esp|usu|infml|fml|e\.g|i\.e|cf|pl|num)\.)(?=\s|[\u4e00-\u9fff/]|$)/gi,
    /(^|[\s,，;；(（/])((?:n|v|a|ad|art|int|fig|lit)\.)(?=\s*[\u4e00-\u9fff]|\s+(?:n|v|vt|vi|adj|adv|prep|conj|pron)\.)/gi,
    /(^|[\s,，;；(（/])(vt|vi|adj|adv|prep|conj|pron|interj|aux|abbr|sb|sth|pl)(?=\s*[\u4e00-\u9fff])/gi,
  ];
  for (const re of posRegexes) {
    let m;
    while ((m = re.exec(s)) !== null) {
      const start = m.index + m[1].length;
      addSpan(start, start + m[2].length);
    }
  }

  return spans;
}

function overlapsExcluded(start, end, spans) {
  for (const [s, e] of spans) {
    if (start < e && end > s) return true;
  }
  return false;
}

// 从 Vision 的 lines + tokens 中过滤出可点击选择的单词框（保留每个出现位置的精确坐标，不去重）
function extractBoxesFromOcr(lines = [], tokens = []) {
  const lineSpans = lines.map((l) => findExcludedSpans(typeof l === 'string' ? l : l?.text || ''));
  const boxes = [];
  let idx = 0;

  for (const tok of tokens) {
    if (!tok || !tok.box) continue;
    const spans = lineSpans[tok.lineIndex] || [];
    if (overlapsExcluded(tok.start, tok.end, spans)) continue;
    const word = normalizeWordToken(tok.text);
    if (!word) continue;
    const b = tok.box;
    if (!(b.w > 0 && b.h > 0)) continue;
    boxes.push({
      id: idx++,
      word,
      text: String(tok.text || word),
      box: {
        x: Math.max(0, Math.min(1, Number(b.x) || 0)),
        y: Math.max(0, Math.min(1, Number(b.y) || 0)),
        w: Math.max(0, Math.min(1, Number(b.w) || 0)),
        h: Math.max(0, Math.min(1, Number(b.h) || 0)),
      },
    });
  }

  return boxes;
}

module.exports = {
  extractWordsFromText,
  extractBoxesFromOcr,
  normalizeWordToken,
  stripPhonetics,
  stripPosAndDictMarkers,
};
