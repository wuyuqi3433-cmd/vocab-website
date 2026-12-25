// 释义清洗 v2：多词书导入产生的重复/损坏释义修复。
// 规则：
//   1. 行内嵌入式词性标记切分（换行丢失时 "特有的vt.拨给" → 两行）
//   2. 按词性分组、组内义项去重（忽略标点/空格/尾部"的"差异）
//   3. 多词性前缀拆分（"n&a. 沙漠" 同时计入 n 和 a 组，跨组自然去重）
//   4. 严格尊重原始词性标记（不再用"的/地"结尾猜测 adj/adv，避免"目的地/高地/目的/使…的"被误迁）
//   5. 组内包含去重（"平均数" ⊆ "平均" 时只留一个；否定/重复前缀及 adj/adv 词尾"的/地"保护除外）
//   6. 受损词条的黏连中文切分（需外部传入 vocab 词表 + segment 开关）

const POS_WHITELIST = ['vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'abbr', 'aux', 'art', 'num', 'int', 'pl', 'n', 'v', 'a', 'u', 'det', 'comb', 'pref', 'suff'];
const EMBEDDED_POS_WHITELIST = ['vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'abbr', 'aux', 'art', 'num', 'int', 'pl', 'n', 'v'];
const POS_ALIAS = { a: 'adj', ad: 'adv', porn: 'pron', pronoun: 'pron', inter: 'int', cn: 'n' };
const POS_RE = /^((?:[a-zA-Z]{1,10}\s*[\.．]\s*[&\/]\s*)*[a-zA-Z&\/]{1,10})\s*[\.．]\s*/;
const REDUNDANT_POS_RE = /^([&\/])?\s*((?:[a-zA-Z]{1,10}\s*[\.．]\s*[&\/]\s*)*[a-zA-Z&\/]{1,10})\s*[\.．]\s*/;
const SENSE_SPLIT = /\s*[；;、，,]\s*/;
const normSense = (s, pos = '') => {
  const base = s.replace(/[^0-9a-z一-鿿]+/gi, '').toLowerCase();
  if (pos === 'adj' && base.length >= 3 && /的$/.test(base)) return base.slice(0, -1);
  if (pos === 'adv' && base.length >= 3 && /地$/.test(base)) return base.slice(0, -1);
  return base;
};

const PERSON_TOKEN_RE = /人名|姓氏|男子名|女子名/;
const NATIONALITY_NAME_RE = /^[(（](?:英|美|法|德|意|西|葡|俄|日|中|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|阿|丹|苏|爱|奥|瑞|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|卡|巴|阿曼|也|苏丹|埃|摩|突|阿|利|肯|坦|乌|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|吉|厄|卢|布|马拉|毛里|塞舌|佛|圣|多|海|古|牙|巴哈|巴巴|特|格林|圣文|安提|多米|巴拿|哥斯|尼加|洪都|萨尔|危地|墨|秘|玻|智|阿根|巴拉|乌拉|委|圭|苏里|[一-鿿]{1,4})(?:[；;、,，][一-鿿]{1,4})*[)）][一-鿿·•・\-]{1,16}(?:（[^）]*）|\([^)]*\))?$/;

// 剔除行内混入的人名义项及其紧随的国别译名片段（如 "-gate: 大门；(Gate)人名；(英)盖特"）
function stripPersonTokens(tokens) {
  const out = [];
  let skippingNames = false;
  for (const tok of tokens) {
    if (PERSON_TOKEN_RE.test(tok)) {
      skippingNames = true;
      continue;
    }
    if (skippingNames && NATIONALITY_NAME_RE.test(tok.trim())) {
      continue;
    }
    skippingNames = false;
    out.push(tok);
  }
  return out;
}

// 清理方括号领域标签（[计] [医] [美] ［美］［口］ 等），[复数] 规范为 （复数），〔...〕 规范为 （...），仅在保留有效中文时生效
function cleanBracketMarkers(line) {
  let s = line
    .replace(/\[复数\]/g, '（复数）')
    .replace(/［复数］/g, '（复数）')
    .replace(/〔([^〕]{1,16})〕/g, '（$1）');
  // 去掉行首或义项内的 [计] / [数] / ［美］［口］ 等短标记
  const stripped = s
    .replace(/\[[^\]]{1,10}\]\s*/g, '')
    .replace(/［[^］]{1,10}］\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (/[一-鿿]/.test(stripped.replace(POS_RE, ''))) s = stripped;
  return s;
}

// 解码 HTML 实体（兼容有道全角分号异常如 &lt；方&gt；）
function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&lt[;；]/gi, '<')
    .replace(/&gt[;；]/gi, '>')
    .replace(/&amp[;；]/gi, '&')
    .replace(/&quot[;；]/gi, '"')
    .replace(/&nbsp[;；]/gi, ' ');
}

// 把行内嵌着的词性标记切分成独立行（仅当词性在白名单内、前后是中文/分隔符/右括号）
function splitEmbeddedPOS(translation) {
  const posAlt = EMBEDDED_POS_WHITELIST.join('|');
  const decoded = decodeHtmlEntities(translation);
  const re = new RegExp(`(?<=[一-鿿；;，,、）)])(${posAlt})\\.\\s*(?=[一-鿿（(\\[〈〔])`, 'g');
  return decoded.replace(re, '\n$1. ');
}

const isPureCJK = (s) => /^[一-鿿]+$/.test(s);

// 保护半角/全角括号及角括号内的分隔符，保留原始符号（不再统一改成全角分号）
const SEP_MAP = { '；': '\u0001', ';': '\u0002', '、': '\u0003', '，': '\u0004', ',': '\u0005' };
const SEP_REV = { '\u0001': '；', '\u0002': ';', '\u0003': '、', '\u0004': '，', '\u0005': ',' };
const maskParens = (s) => s
  .replace(/<[^<>]{1,20}>/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]))
  .replace(/〈[^〈〉]{1,24}〉/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]))
  .replace(/＜[^＜＞]{1,24}＞/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]))
  .replace(/〔[^〔〕]{1,16}〕/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]))
  .replace(/\([^()]*\)/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]))
  .replace(/（[^（）]*）/g, (m0) => m0.replace(/[；;、，,]/g, (ch) => SEP_MAP[ch]));
const unmaskParens = (tokens) => tokens.map((t) => t.replace(/[\u0001-\u0005]/g, (ch) => SEP_REV[ch]));
const splitSenses = (body) => unmaskParens(maskParens(body).split(SENSE_SPLIT).map((t) => t.trim()).filter(Boolean));

// 清理带英文说明的括号、超长百科括号、混用中英文括号、残缺未闭合括号与孤立尖括号
const PAREN_EN_OR_EQ_RE = /([a-z]{2,}|=|\bpl\.)/;
function stripNoiseParens(text) {
  let s = String(text || '');
  // 去掉完整半角/全角括号中的英文说明（保留 DNA/UV/IT/U形 等全大写缩写）或 >=14 字超长百科括号
  const dropParen = (m, inner) => {
    const trimmed = inner.trim();
    if (!trimmed) return '';
    if (PAREN_EN_OR_EQ_RE.test(trimmed)) return '';
    if (trimmed.length >= 14) return '';
    return m;
  };
  const dropMixedParen = (_m, inner) => {
    const trimmed = inner.trim();
    if (!trimmed) return '';
    if (PAREN_EN_OR_EQ_RE.test(trimmed)) return '';
    if (trimmed.length >= 14) return '';
    return `（${trimmed}）`;
  };
  s = s.replace(/\(([^()]*)\)/g, dropParen);
  s = s.replace(/（([^（）]*)）/g, dropParen);
  // 混用中英文括号（如 "（the West)"、"（the Plough)"）
  s = s.replace(/（([^（）()]*)\)/g, dropMixedParen);
  s = s.replace(/\(([^()（）]*)）/g, dropMixedParen);
  // 清理残缺的英文解释加右括号，如 "and open)"、"again)"、"issued by the Treasury)"
  s = s.replace(/\s+[a-zA-Z][a-zA-Z\s,;:'"-]{1,}\)/g, '');
  // 清理未闭合的括号：保留成对，删除孤立的多余括号
  s = balanceOrStripParens(s, '(', ')');
  s = balanceOrStripParens(s, '（', '）');
  return s.replace(/\s{2,}/g, ' ').trim();
}

function balanceOrStripParens(str, openCh, closeCh) {
  const chars = [...str];
  const stack = [];
  const drop = new Set();
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === openCh) {
      stack.push(i);
    } else if (chars[i] === closeCh) {
      if (stack.length) stack.pop();
      else drop.add(i);
    }
  }
  // 未闭合的左括号及其后到末尾若无有效结构则去掉括号本身（如果是行尾残缺如 "（西" 则连带截断）
  for (const idx of stack) {
    const tail = chars.slice(idx + 1).join('').trim();
    if (tail.length <= 2) {
      for (let j = idx; j < chars.length; j++) drop.add(j);
    } else {
      drop.add(idx);
    }
  }
  if (!drop.size) return str;
  return chars.filter((_, i) => !drop.has(i)).join('');
}

const ARCHAIC_TAG_RE = /[<〈＜][^>〉＞]{0,20}(?:古旧|古语|旧用法|旧式|旧用|旧义|古|旧|罕)[^>〉＞]{0,20}[>〉＞]|[（(]\s*(?:古|旧|罕|旧义|古旧|古旧[\/／]罕用|罕用)\s*[）)]/;
const EN_PHRASE_ENTRY_RE = /^[a-zA-Z]{2,}(?:\s+[a-zA-Z'-]+)+\s*[：:]/;

const NAT_ITEM = '(?:英|美|法|德|意|西|葡|俄|日|中|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|阿|丹|苏|爱|奥|瑞|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|卡|巴|阿曼|也|苏丹|埃|摩|突|利|肯|坦|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|厄|卢|布|委|秘|玻|智|墨)';
const NAT_NON_FA_RI = '(?:英|美|德|意|西|葡|俄|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|丹|苏|爱|奥|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|巴|阿曼|也|苏丹|埃|摩|突|利|肯|坦|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|厄|卢|布|委|秘|玻|智|墨)';
const TRANSLIT_WORD_RE = /(?:可|常见|中文常?|亦)?音译|可译作|常译[“"]|中亦译[“"]/;
const TRANSLIT_EN_PREFIX_RE = new RegExp(`^[A-Z][a-zA-Z'-]*\\s*[（(]${NAT_ITEM}(?:[、，,；;]${NAT_ITEM})*[）)][一-鿿·•・]+$`);
const TRANSLIT_MULTI_NAT_RE = new RegExp(`^(?:亦译[（(]|[（(]${NAT_ITEM}(?:[、，,；;]${NAT_ITEM})+[）)][一-鿿·•・]{2,8}$)`);
const TRANSLIT_TAIL_NAT_RE = new RegExp(`^[一-鿿·•・]{2,6}[（(]${NAT_NON_FA_RI}(?:[、，,；;]${NAT_ITEM})*[）)]$`);
const TRANSLIT_FR_NAME_RE = /^[一-鿿·•・]{2,6}[（(]法[）)]$/;
const TRANSLIT_SINGLE_NAT_PREFIX_RE = new RegExp(`^[（(]${NAT_ITEM}[）)][一-鿿·•・]{2,6}$`);
const TRANSLIT_LANG_RE = /^(?:西班牙|意大利|瑞典|葡萄牙|德|法|俄|荷|波兰|匈牙利|阿拉伯)语$/;

// 过滤同一行内的音译/姓氏人名泄露；仅当同行已有明确音译/他国译名时才剔除 XX（法），避免误删“治疗（法）”等正常释义
function filterTransliterationItems(items) {
  let hasTranslit = false;
  let tailMode = '';
  const keep = items.map((item) => {
    const t = String(item.text || '').trim().replace(/^[；;、，,\s]+|[；;、，,\s]+$/g, '');
    const hitWord = TRANSLIT_WORD_RE.test(t);
    const hitEn = TRANSLIT_EN_PREFIX_RE.test(t);
    const hitMulti = TRANSLIT_MULTI_NAT_RE.test(t);
    const hitTail = TRANSLIT_TAIL_NAT_RE.test(t);
    if (hitWord || hitEn || hitMulti || hitTail) {
      hasTranslit = true;
      if (t.includes('可音译为')) tailMode = 'names';
      else if (hitWord || /^亦译[（(]/.test(t)) tailMode = 'natOrLang';
      else tailMode = '';
      return false;
    }
    if (tailMode === 'names' && /^[一-鿿·•・]{2,5}$/.test(t)) {
      return false;
    }
    if (tailMode === 'natOrLang' && (TRANSLIT_SINGLE_NAT_PREFIX_RE.test(t) || TRANSLIT_LANG_RE.test(t))) {
      return false;
    }
    tailMode = '';
    return true;
  });
  if (!hasTranslit) return items;
  return items.filter((item, idx) => {
    if (!keep[idx]) return false;
    const t = String(item.text || '').trim().replace(/^[；;、，,\s]+|[；;、，,\s]+$/g, '');
    if (TRANSLIT_FR_NAME_RE.test(t)) return false;
    return true;
  });
}

// 贪心+回溯：把黏连中文切成词表中的已知义项；无法完整切分则返回 null
function segmentMush(token, vocab, memo = new Map()) {
  const seg = (i) => {
    if (i === token.length) return [];
    if (memo.has(i)) return memo.get(i);
    memo.set(i, null); // 防环
    for (let len = Math.min(6, token.length - i); len >= 2; len--) {
      const sub = token.slice(i, i + len);
      if (!vocab.has(sub)) continue;
      const rest = seg(i + len);
      if (rest !== null) return memo.set(i, [sub, ...rest]).get(i);
    }
    return null;
  };
  const parts = seg(0);
  return parts && parts.length >= 2 ? parts : null;
}

function cleanTranslation(translation, opts = {}) {
  const {
    vocab = null,
    segment = false,
    strictPOS = false,
    dropArchaicWhenRich = false,
    maxSensesPerPos = 0,
    maxLineLen = 0,
  } = opts;
  const damaged = String(translation || '');
  const lines = splitEmbeddedPOS(damaged).split(/\r?\n|\\n/);

  const groupOrder = [];
  const groups = new Map(); // 词性 -> Map(归一化 -> { text, archaic })
  const ensure = (pos) => {
    if (!groups.has(pos)) { groups.set(pos, new Map()); groupOrder.push(pos); }
    return groups.get(pos);
  };

  const damagedEntry = segment && /(?<=[一-鿿；;，,、])(vt|vi|adj|adv|prep|conj|pron|abbr|aux|art|num|int|pl|n|v)\.\s*[一-鿿]/.test(damaged);

  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    // 丢弃"人名/地名/[网络]"等词典冗余行
    if (/^【[名地]】/.test(line) || /^\[网络\]/.test(line)) continue;
    const isNumberedLine = /^\d+\.\s*/.test(line);
    const m = line.match(POS_RE);
    const rawKey = m ? m[1].toLowerCase() : '';
    let body = m ? line.slice(m[0].length) : line;
    // 同样丢弃跟在词性前缀之后的"【名】/【地】/[网络]"行（如 "n. 【名】（俄、罗）斯塔尔克"）
    if (/^【[名地]】/.test(body.trim()) || /^\[网络\]/.test(body.trim())) continue;

    // 多词性前缀拆分："n&a" / "vt.&vi." → [n, adj] / [vt, vi]；先过别名再校验白名单；
    // 混入未知成分（如源数据错字 lint&n&a）时丢弃未知、保留已知
    let posKeys = rawKey.split(/[&\/\.．\s]+/).filter(Boolean).map((k) => POS_ALIAS[k] || k);
    const known = posKeys.filter((k) => POS_WHITELIST.includes(k));
    posKeys = known.length ? [...new Set(known)] : [rawKey];

    // 循环剥离 body 开头紧跟的重复/冗余词性标记（如 "n. n."、"adj. adj."、"v. vt."、"vt. &vi."）
    while (posKeys[0]) {
      const rm = body.match(REDUNDANT_POS_RE);
      if (!rm) break;
      const parts = rm[2].toLowerCase().split(/[&\/\.．\s]+/).filter(Boolean).map((k) => POS_ALIAS[k] || k);
      if (!parts.length || !parts.every((k) => POS_WHITELIST.includes(k))) break;
      if (rm[1]) {
        for (const p of parts) if (!posKeys.includes(p)) posKeys.push(p);
      }
      body = body.slice(rm[0].length);
    }

    // 清理正文中残余的无点号复合词性前缀（如 "n&adj恐慌(的)"）
    body = body.replace(/^(?:n&adj|adj&n|n&a|a&n|v&n|n&v|vt&vi|adj&adv)\s*(?=[\u4e00-\u9fff])/i, '');
    // 先按分号切分保留子句级古旧标记（如 "<旧>使变温和，减轻" 中两个子义项都属于古旧），再按逗号/顿号拆分
    const clauses = unmaskParens(maskParens(body).split(/\s*[；;]\s*/).map((t) => t.trim()).filter(Boolean));
    let rawItems = [];
    let skippingNames = false;
    for (const clause of clauses) {
      const clauseArchaic = ARCHAIC_TAG_RE.test(clause);
      const subTokens = unmaskParens(maskParens(clause).split(/\s*[、，,]\s*/).map((t) => t.trim()).filter(Boolean));
      for (const st of subTokens) {
        if (PERSON_TOKEN_RE.test(st)) { skippingNames = true; continue; }
        if (skippingNames && NATIONALITY_NAME_RE.test(st.trim())) continue;
        skippingNames = false;
        rawItems.push({ text: st, archaic: clauseArchaic || ARCHAIC_TAG_RE.test(st) });
      }
    }
    rawItems = filterTransliterationItems(rawItems);
    if (!rawItems.length) continue;

    for (const item of rawItems) {
      const rawTok = item.text;
      if (EN_PHRASE_ENTRY_RE.test(rawTok.trim())) continue;
      const isArchaic = item.archaic;
      // 去除词典专业标记：<古> 〈旧〉 <口> <俚> <英；非正式> 等，以及残缺标签/占位符
      let tok = rawTok
        .replace(/<[^>]{1,20}>/g, '')
        .replace(/〈[^〉]{1,24}〉/g, '')
        .replace(/＜[^＞]{1,24}＞/g, '')
        .replace(/\s+[A-Z]?\s*<(?=\s*$|[；;、，,])/g, '')
        .replace(/[<〈＜][^>〉＞]{0,12}$/g, '')
        .replace(/^[一-鿿；;、，,\s]{1,8}[>〉＞]\s*/g, '')
        .replace(/~\s*(?:sth|sb)\.?/gi, '')
        .replace(/[<>〈〉＜＞]/g, '');
      tok = cleanBracketMarkers(tok);
      tok = stripNoiseParens(tok);
      tok = tok.replace(/……+/g, '…').replace(/\s{2,}/g, ' ').trim();
      const cleanedTok = tok.replace(/^[；;、，,\s]+|[；;、，,\s]+$/g, '');
      if (!cleanedTok || !/[一-鿿]/.test(cleanedTok)) continue;
      // 受损词条：尝试切分黏连中文
      const pieces = (damagedEntry && isPureCJK(cleanedTok) && cleanedTok.length >= 4 && vocab)
        ? segmentMush(cleanedTok, vocab) || [cleanedTok]
        : [cleanedTok];
      for (const piece of pieces) {
        // 严格遵循原始词性标记（不再按"的/地"结尾强行迁移到 adj/adv，避免"目的地/盆地/目的/使…的"错标）
        for (const pos of posKeys) {
          const norm = normSense(piece, pos);
          if (!norm) continue;
          const senses = ensure(pos);
          if (!senses.has(norm)) {
            senses.set(norm, { text: piece, archaic: isArchaic, numbered: !pos && isNumberedLine });
          } else {
            const cur = senses.get(norm);
            if (!isArchaic && cur.archaic) cur.archaic = false;
            if (!(!pos && isNumberedLine) && cur.numbered) cur.numbered = false;
          }
        }
      }
    }
  }

  // v. 与 vt./vi. 冗余归并：同时存在 v 与 vt/vi 时合并进 v 组；无 v 但 vt/vi 义项有重叠时也合并为 v
  const hasV = groups.has('v');
  const hasVt = groups.has('vt');
  const hasVi = groups.has('vi');
  const shouldMergeV = hasV && (hasVt || hasVi);
  let shouldMergeVtVi = false;
  if (!hasV && hasVt && hasVi) {
    const vtNorms = new Set(groups.get('vt').keys());
    for (const k of groups.get('vi').keys()) {
      if (vtNorms.has(k)) { shouldMergeVtVi = true; break; }
    }
  }
  if (shouldMergeV || shouldMergeVtVi) {
    const targetV = ensure('v');
    for (const sub of ['vt', 'vi']) {
      if (!groups.has(sub)) continue;
      for (const [norm, entry] of groups.get(sub).entries()) {
        if (!targetV.has(norm)) targetV.set(norm, entry);
        else if (!entry.archaic && targetV.get(norm).archaic) targetV.get(norm).archaic = false;
      }
      groups.delete(sub);
      const idx = groupOrder.indexOf(sub);
      if (idx !== -1) groupOrder.splice(idx, 1);
    }
  }

  // 包含去重（双向）+ 无词性组跨组去重 + 可选古旧义项过滤/条数与长度上限
  const hasNamedPos = groupOrder.some(Boolean);
  const allNorms = new Set();
  for (const pos of groupOrder) {
    if (!pos) continue;
    for (const norm of groups.get(pos).keys()) {
      allNorms.add(norm);
      allNorms.add(norm.replace(/[的地]$/, ''));
    }
  }
  const out = [];
  for (const pos of groupOrder) {
    const senses = groups.get(pos);
    let entries = [...senses.entries()];
    // 古旧义项过滤：若同词性下有 >= 2 条现代义项，则去掉 <古>/<旧>/<罕>/（古）义项
    if (dropArchaicWhenRich) {
      const modernCount = entries.filter(([, e]) => !e.archaic).length;
      if (modernCount >= 2) entries = entries.filter(([, e]) => !e.archaic);
    }
    const kept = [];
    for (const [norm, entry] of entries) {
      const text = entry.text;
      if (!pos) {
        if (allNorms.has(norm) || allNorms.has(norm.replace(/[的地]$/, ''))) continue; // 无词性行：已在具名词性中出现
        if (hasNamedPos && (entry.numbered || /^\d+\.\s*/.test(text))) continue; // 已存在具名词性时跳过无词性编号百科行
      }
      // 包含型重复：义项被组内其他义项包含则去短留长（否定/重复前缀的短义保留；
      // adj 组中以"的"结尾的义项不被非"的"结尾的长义项吸收，防止"狂热的"被"狂热者"吞掉；adv 组"地"同理）
      const absorbed = entries.some(([other, otherEntry]) => {
        const otherText = otherEntry.text;
        if (other === norm || !other.includes(norm) || norm.length < 2) return false;
        if (/^(不|没|无|再|重|重新)/.test(norm)) return false;
        if (pos === 'adj' && /的$/.test(text) && !/的$/.test(otherText)) return false;
        if (pos === 'adv' && /地$/.test(text) && !/地$/.test(otherText)) return false;
        return true;
      });
      if (absorbed) continue;
      kept.push([norm, text]);
    }
    if (!kept.length) continue;

    // 防膨胀：条数上限 + 单行长度上限（至少保留前 2 条义项）
    let finalTexts = kept.map(([, text]) => text);
    if (maxSensesPerPos > 0 && finalTexts.length > maxSensesPerPos) {
      finalTexts = finalTexts.slice(0, maxSensesPerPos);
    }
    if (maxLineLen > 0 && finalTexts.length > 2) {
      const prefixLen = pos ? pos.length + 2 : 0;
      const limited = [];
      let curLen = prefixLen;
      for (const t of finalTexts) {
        const addLen = limited.length ? t.length + 1 : t.length;
        if (limited.length >= 2 && curLen + addLen > maxLineLen) break;
        limited.push(t);
        curLen += addLen;
      }
      finalTexts = limited;
    }

    const body = finalTexts.join('；');
    out.push(pos ? `${pos}. ${body}` : body);
  }
  return out.join('\n');
}

// 从全部词条的义项中构建切分用词表
function buildVocab(translations) {
  const vocab = new Set();
  for (const t of translations) {
    for (const line of splitEmbeddedPOS(t).split(/\r?\n|\\n/)) {
      const m = line.trim().match(POS_RE);
      const body = m ? line.trim().slice(m[0].length) : line.trim();
      for (const token of splitSenses(body)) {
        const s = token.trim();
        if (s.length >= 2 && s.length <= 6 && isPureCJK(s)) vocab.add(s);
      }
    }
  }
  return vocab;
}

module.exports = { cleanTranslation, buildVocab };
