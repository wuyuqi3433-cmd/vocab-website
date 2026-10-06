// 释义清洗 v2：多词书导入产生的重复/损坏释义修复。
// 规则：
//   1. 行内嵌入式词性标记切分（换行丢失时 "特有的vt.拨给" → 两行）
//   2. 按词性分组、组内义项去重（忽略标点/空格/尾部"的"差异）
//   3. 多词性前缀拆分（"n&a. 沙漠" 同时计入 n 和 a 组，跨组自然去重）
//   4. 误挂词性的形容词/副词迁移（"vt. 适当的" → adj 组）
//   5. 组内包含去重（"平均数" ⊆ "平均" 时只留一个；否定/重复前缀除外）
//   6. 受损词条的黏连中文切分（需外部传入 vocab 词表 + segment 开关）

const POS_WHITELIST = ['vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'abbr', 'aux', 'art', 'num', 'int', 'pl', 'n', 'v', 'a', 'u'];
const POS_ALIAS = { a: 'adj', ad: 'adv', porn: 'pron' };
const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;
const SENSE_SPLIT = /\s*[；;、，,]\s*/;
const normSense = (s) =>
  s.replace(/[^0-9a-z一-鿿]+/gi, '').toLowerCase().replace(/[的地]$/, '');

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
    // 丢弃"人名/地名"等词典冗余行（联网词典常见：【名】（Xxx）（英）某某）
    if (/^【[名地]】/.test(line) || /\(人名\)|\(姓氏\)|\(地名\)/.test(line)) continue;
    // 去除词典专业标记：<古> <口> <俚> <法> <医> <化> 等
    line = line.replace(/<[^>]{1,4}>/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!line) continue;
    const m = line.match(POS_RE);
    const rawKey = m ? m[1].toLowerCase() : '';
    const body = m ? line.slice(m[0].length) : line;
    const tokens = splitSenses(body);

    // 多词性前缀拆分："n&a" → [n, adj]；先过别名再校验白名单；
    // 混入未知成分（如源数据错字 lint&n&a）时丢弃未知、保留已知
    let posKeys = rawKey.split(/[&\/]/).filter(Boolean).map((k) => POS_ALIAS[k] || k);
    const known = posKeys.filter((k) => POS_WHITELIST.includes(k));
    posKeys = known.length ? known : [rawKey];

    for (const token of tokens) {
      // 受损词条：尝试切分黏连中文
      const pieces = (damagedEntry && isPureCJK(token) && token.length >= 4 && vocab)
        ? segmentMush(token, vocab) || [token]
        : [token];
      for (const piece of pieces) {
        const norm = normSense(piece);
        if (!norm) continue;
        // "××的/地" 误挂在动词/名词等组下 → 迁移到 adj/adv（strictPOS 时禁用）
        let targets = posKeys;
        if (!strictPOS) {
          if (/的$/.test(piece) && !posKeys.includes('adj')) targets = ['adj'];
          else if (/地$/.test(piece) && !posKeys.includes('adv')) targets = ['adv'];
        }
        for (const pos of targets) {
          const senses = ensure(pos);
          if (!senses.has(norm)) senses.set(norm, piece);
        }
      }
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
      // 包含型重复：义项被组内其他义项包含则去短留长（否定/重复前缀的短义保留）
      const absorbed = entries.some(([other]) =>
        other !== norm && other.includes(norm) && norm.length >= 2 &&
        !/^(不|没|无|再|重|重新)/.test(norm));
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
