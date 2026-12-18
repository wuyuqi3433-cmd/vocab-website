// 释义清洗 v2：多词书导入产生的重复/损坏释义修复。
// 规则：
//   1. 行内嵌入式词性标记切分（换行丢失时 "特有的vt.拨给" → 两行）
//   2. 按词性分组、组内义项去重（忽略标点/空格/尾部"的"差异）
//   3. 多词性前缀拆分（"n&a. 沙漠" 同时计入 n 和 a 组，跨组自然去重）
//   4. 严格尊重原始词性标记（不再用"的/地"结尾猜测 adj/adv，避免"目的地/高地/目的/使…的"被误迁）
//   5. 组内包含去重（"平均数" ⊆ "平均" 时只留一个；否定/重复前缀及 adj/adv 词尾"的/地"保护除外）
//   6. 受损词条的黏连中文切分（需外部传入 vocab 词表 + segment 开关）

const POS_WHITELIST = ['vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'abbr', 'aux', 'art', 'num', 'int', 'pl', 'n', 'v', 'a', 'u'];
const POS_ALIAS = { a: 'adj', ad: 'adv', porn: 'pron' };
const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;
const SENSE_SPLIT = /\s*[；;、，,]\s*/;
const normSense = (s, pos = '') => {
  const base = s.replace(/[^0-9a-z一-鿿]+/gi, '').toLowerCase();
  if (pos === 'adj' && base.length >= 3 && /的$/.test(base)) return base.slice(0, -1);
  if (pos === 'adv' && base.length >= 3 && /地$/.test(base)) return base.slice(0, -1);
  return base;
};

const PERSON_TOKEN_RE = /人名|姓氏|男子名|女子名/;
const NATIONALITY_NAME_RE = /^\((?:英|美|法|德|意|西|葡|俄|日|中|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|阿|丹|苏|爱|奥|瑞|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|卡|巴|阿曼|也|苏丹|埃|摩|突|阿|利|肯|坦|乌|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|吉|厄|卢|布|马拉|毛里|塞舌|佛|圣|多|海|古|牙|巴哈|巴巴|特|格林|圣文|安提|多米|巴拿|哥斯|尼加|洪都|萨尔|危地|墨|秘|玻|智|阿根|巴拉|乌拉|委|圭|苏里|[一-鿿]{1,4})(?:[；;、,，][一-鿿]{1,4})*\)[一-鿿·•・\-]{1,16}(?:（[^）]*）|\([^)]*\))?$/;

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

// 清理方括号领域标签（[计] [医] [美] 等），[复数] 规范为 （复数），仅在保留有效中文时生效
function cleanBracketMarkers(line) {
  let s = line.replace(/\[复数\]/g, '（复数）');
  // 去掉行首或义项内的 [计] / [数] / [英；非正式] 等短标记，保留如 [the blue(s)] 之外的有效文本
  const stripped = s.replace(/\[[^\]]{1,10}\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();
  if (/[一-鿿]/.test(stripped.replace(POS_RE, ''))) s = stripped;
  return s;
}

// 把行内嵌着的词性标记切分成独立行（仅当词性在白名单内、前后是中文/分隔符）
function splitEmbeddedPOS(translation) {
  const posAlt = POS_WHITELIST.join('|');
  const re = new RegExp(`(?<=[一-鿿；;，,、])(${posAlt})\\.\\s*(?=[一-鿿])`, 'g');
  return String(translation || '').replace(re, '\n$1. ');
}

const isPureCJK = (s) => /^[一-鿿]+$/.test(s);
// 拆分义项时保护括号内的分号/逗号（如 "(to；with)比较" 不应被拆开）
const maskParens = (s) => s.replace(/\([^)]*\)/g, (m0) => m0.replace(/[；;、，,]/g, '\u0001'));
const unmaskParens = (tokens) => tokens.map((t) => t.replace(/\u0001/g, '；'));
const splitSenses = (body) => unmaskParens(maskParens(body).split(SENSE_SPLIT).map((t) => t.trim()).filter(Boolean));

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
  const { vocab = null, segment = false, strictPOS = false } = opts;
  const damaged = String(translation || '');
  const lines = splitEmbeddedPOS(damaged).split(/\r?\n|\\n/);

  const groupOrder = [];
  const groups = new Map(); // 词性 -> Map(归一化 -> 原文)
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
    // 去除词典专业标记：<古> <口> <俚> <英；非正式> <美；非正式> 等
    line = line.replace(/<[^>]{1,12}>/g, '');
    line = cleanBracketMarkers(line);
    line = line.replace(/……+/g, '…').replace(/\s{2,}/g, ' ').trim();
    if (!line) continue;
    const m = line.match(POS_RE);
    const rawKey = m ? m[1].toLowerCase() : '';
    let body = m ? line.slice(m[0].length) : line;
    // 清理正文中残余的无点号复合词性前缀（如 "n&adj恐慌(的)"）
    body = body.replace(/^(?:n&adj|adj&n|n&a|a&n|v&n|n&v|vt&vi|adj&adv)\s*(?=[\u4e00-\u9fff])/i, '');
    const tokens = stripPersonTokens(splitSenses(body));
    if (!tokens.length) continue;

    // 多词性前缀拆分："n&a" → [n, adj]；先过别名再校验白名单；
    // 混入未知成分（如源数据错字 lint&n&a）时丢弃未知、保留已知
    let posKeys = rawKey.split(/[&\/]/).filter(Boolean).map((k) => POS_ALIAS[k] || k);
    const known = posKeys.filter((k) => POS_WHITELIST.includes(k));
    posKeys = known.length ? known : [rawKey];

    for (const token of tokens) {
      const cleanedTok = token.replace(/^[；;、，,\s]+|[；;、，,\s]+$/g, '');
      if (!cleanedTok) continue;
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
          if (!senses.has(norm)) senses.set(norm, piece);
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
      for (const [norm, text] of groups.get(sub).entries()) {
        if (!targetV.has(norm)) targetV.set(norm, text);
      }
      groups.delete(sub);
      const idx = groupOrder.indexOf(sub);
      if (idx !== -1) groupOrder.splice(idx, 1);
    }
  }

  // 包含去重（双向）+ 无词性组跨组去重
  const allNorms = new Set();
  for (const pos of groupOrder) if (pos) for (const norm of groups.get(pos).keys()) allNorms.add(norm);
  const out = [];
  for (const pos of groupOrder) {
    const senses = groups.get(pos);
    const entries = [...senses.entries()];
    const kept = [];
    for (const [norm, text] of entries) {
      if (!pos && allNorms.has(norm)) continue; // 无词性行：已在具名词性中出现
      // 包含型重复：义项被组内其他义项包含则去短留长（否定/重复前缀的短义保留；
      // adj 组中以"的"结尾的义项不被非"的"结尾的长义项吸收，防止"狂热的"被"狂热者"吞掉；adv 组"地"同理）
      const absorbed = entries.some(([other, otherText]) => {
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
    const body = kept.map(([, text]) => text).join('；');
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
