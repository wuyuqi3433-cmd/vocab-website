#!/usr/bin/env node
// 全库词性错标与误迁移一键修复脚本（支持 --dry 演练）。
//
// 修复四大类问题：
//   1. translation-clean.js 旧规则 /地$/ -> adv 导致的误迁（87 个无 adv 词性的词 + 6 个含合法 adv 但混入名词"地"的词）
//   2. translation-clean.js 旧规则 /的$/ -> adj 导致的误迁（目的/使…的/代词/介词/副词等）
//   3. 原始词书自身词性错标（account/interfere/offend/relent/plaudit/renunciation/overload/swamp/constituent/priority/gratitude/accumulate/sustain/tighten/persian/defence/dimension 等）
//   4. 旧包含去重规则误删"…的"形容词义项（damp/centenary/fanatic/oriental/outcast/intermediate/textile/hominid/obverse/marsupial/cringing）及脏前缀残留（panic/centigrade/middle）
//
// 用法：node scripts/fix-pos-errors.js [--dry]

const Database = require('better-sqlite3');
const path = require('path');
const { cleanTranslation } = require('./translation-clean');

const DRY = process.argv.includes('--dry');
const DB_PATH = path.join(__dirname, '..', 'data', 'vocab.db');
const db = new Database(DB_PATH, { readonly: DRY });

const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;

// 解析 translation 为 [{ pos, senses: [...] }]
function parseLines(trans) {
  const groups = [];
  const byPos = new Map();
  for (const raw of String(trans || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(POS_RE);
    const pos = m ? m[1].toLowerCase() : '';
    const body = m ? line.slice(m[0].length) : line;
    const senses = body.split(/[；;]+/).map((s) => s.trim()).filter(Boolean);
    if (!byPos.has(pos)) {
      const g = { pos, senses: [] };
      byPos.set(pos, g);
      groups.push(g);
    }
    const g = byPos.get(pos);
    for (const s of senses) {
      if (!g.senses.includes(s)) g.senses.push(s);
    }
  }
  return { groups, byPos };
}

function serializeLines(groups) {
  const raw = groups
    .filter((g) => g.senses.length > 0)
    .map((g) => (g.pos ? `${g.pos}. ${g.senses.join('；')}` : g.senses.join('；')))
    .join('\n');
  return cleanTranslation(raw);
}

// 把 fromPos 中的指定义项（或全部义项，当 matcher 为 null 时）迁移到 toPos
function moveSenses(trans, fromPos, toPos, matcher = null, prependToTarget = false) {
  const { groups, byPos } = parseLines(trans);
  const src = byPos.get(fromPos);
  if (!src || !src.senses.length) return trans;

  const moved = [];
  const kept = [];
  for (const s of src.senses) {
    if (!matcher || matcher(s)) moved.push(s);
    else kept.push(s);
  }
  if (!moved.length) return trans;

  src.senses = kept;
  let dst = byPos.get(toPos);
  if (!dst) {
    dst = { pos: toPos, senses: [] };
    byPos.set(toPos, dst);
    // 如果目标词性不存在，放在源词性原本的位置以保持顺序自然
    const srcIdx = groups.indexOf(src);
    groups.splice(srcIdx, 0, dst);
  }
  if (prependToTarget) {
    for (let i = moved.length - 1; i >= 0; i--) {
      if (!dst.senses.includes(moved[i])) dst.senses.unshift(moved[i]);
    }
  } else {
    for (const s of moved) {
      if (!dst.senses.includes(s)) dst.senses.push(s);
    }
  }
  return serializeLines(groups);
}

// 删除某词性下的全部或匹配义项
function removeSenses(trans, pos, matcher = null) {
  const { groups, byPos } = parseLines(trans);
  const src = byPos.get(pos);
  if (!src) return trans;
  src.senses = matcher ? src.senses.filter((s) => !matcher(s)) : [];
  return serializeLines(groups);
}

// 从最终 translation 提取规范 pos 列表（同步更新 dictionary_cn.pos）
function extractPosField(trans) {
  const seen = [];
  for (const line of String(trans || '').split(/\r?\n/)) {
    const m = line.match(POS_RE);
    if (!m) continue;
    const p = m[1].toLowerCase();
    if (!seen.includes(p)) seen.push(p);
  }
  return seen.join(',');
}

// ========== 第一类：/地$/ -> adv 误迁清单 ==========
// 1A-1: 整行 adv. 应全部迁回 n. 的 74 个名词词条（或放回原位）
const ADV_ALL_TO_N = [
  'margin', 'raise', 'dilemma', 'preserve', 'acre', 'base', 'basin', 'birthplace',
  'common', 'continent', 'destination', 'fibre', 'grass', 'ground', 'height', 'land',
  'plot', 'possession', 'rise', 'room', 'sand', 'seat', 'soil', 'station', 'waste',
  'yard', 'domain', 'cemetery', 'lawn', 'resort', 'texture', 'allot', 'colony',
  'wilderness', 'conquest', 'cradle', 'mire', 'patch', 'turf', 'marsh', 'meadow',
  'terrace', 'plow', 'homestead', 'elevation', 'hinterland', 'campsite', 'habitat',
  'stronghold', 'quagmire', 'locus', 'seclusion', 'citadel', 'cantonment', 'landmass',
  'tableland', 'highland', 'churchyard', 'forestry', 'venue', 'shrine', 'touchdown',
  'sanatorium', 'airbase', 'spa', 'grounding', 'encampment', 'duchy', 'grassland',
  'fen', 'leeway', 'foreland', 'hotbed', 'anchorage', 'graveyard', 'sod', 'desperation',
];

// 1A-2: 整行 adv. 应全部迁回 v. 的 5 个动词词条
const ADV_ALL_TO_V = ['bring', 'plough', 'colonize', 'harrow', 'raze'];

// 1B: 有合法 adv.，但 adv. 行内混入了个别名词"…地"的 6 个词条
const ADV_MIXED_TO_N = {
  smooth: (s) => s === '一块平地',
  flat: (s) => s === '平地',
  home: (s) => s === '产地',
  inland: (s) => s === '内地',
  nowhere: (s) => s === '无名之地',
  down: (s) => s === '开阔的高地',
};

// ========== 第二类：/的$/ -> adj 误迁清单 ==========
const ADJ_MOVE_RULES = {
  // "目的" -> n.
  purpose: { to: 'n', match: (s) => s === '目的', prepend: true },
  intention: { to: 'n', match: (s) => s === '目的' },
  aim: { to: 'n', match: (s) => s === '目的', prepend: true },
  object: { to: 'n', match: (s) => s === '目的' },
  sake: { to: 'n', match: (s) => s === '目的' },
  objective: { to: 'n', match: (s) => s === '目的' },
  motive: { to: 'n', match: (s) => s === '目的' },
  // 动词义项被误迁到 adj. -> v.
  effect: { to: 'v', match: (s) => s === '达到目的' },
  justify: { to: 'v', match: (s) => s === '证明是正当的或有理的' },
  authenticate: { to: 'v', match: null },
  befit: { to: 'v', match: null },
  empty: { to: 'v', match: (s) => s === '使…成为空的' },
  seat: { to: 'v', match: (s) => s === '可容纳…的' },
  shove: { to: 'v', match: (s) => s === '去他的' },
  // 代词所有格被误迁到 adj. -> pron.
  her: { to: 'pron', match: (s) => s === '她的' },
  his: { to: 'pron', match: null },
  its: { to: 'pron', match: null },
  mine: { to: 'pron', match: (s) => s === '我的' },
  my: { to: 'pron', match: (s) => s === '我的', prepend: true },
  our: { to: 'pron', match: null },
  ours: { to: 'pron', match: null },
  their: { to: 'pron', match: null },
  theirs: { to: 'pron', match: null },
  your: { to: 'pron', match: null },
  thy: { to: 'pron', match: null },
  // 副词/介词/名词义项被误迁到 adj.
  yes: { to: 'adv', match: (s) => s === '是的' },
  as: { to: 'adv', match: (s) => s === '和…一样的' },
  of: { to: 'prep', match: (s) => s === '由…组成的' },
  love: { to: 'n', match: (s) => s === '亲爱的' },
  a: { to: 'n', match: (s) => s === '第一流的' },
};

// ========== 第三类 & 特殊精确修复（原始词书错标 + 混合复杂词 + a&n 被吸收还原） ==========
const EXACT_FIXES = {
  // --- 第一类中的特殊项 ---
  misfortune: {
    cat: '1A-adv误标(词书错别字)',
    fn: () => 'n. 不幸；灾祸；灾难',
  },
  airborne: {
    cat: '1A-adv误标(词书错别字)',
    fn: () => 'adj. 空运的；空降的；空气传播的',
  },
  earth: {
    cat: '1A-adv混合误迁(n+v)',
    fn: (t) => {
      let out = moveSenses(t, 'adv', 'v', (s) => s === '把（电线）接地', true);
      out = moveSenses(out, 'adv', 'n', null, false);
      return out;
    },
  },
  'temperate grassland': {
    cat: '1A-adv误迁(短语)',
    fn: () => '温带草原；温带草地',
  },
  common: {
    cat: '1A-adv误迁+控制字符清理',
    fn: (t) => moveSenses(t.replace(/公有地\ue072/g, '公有地'), 'adv', 'n'),
  },

  // --- 第二类中的特殊项 ---
  abnormally: {
    cat: '2-adj误迁(词书错别字)',
    fn: () => 'adv. 不正常地；反常地',
  },
  essentially: {
    cat: '2-adj误迁(词书错别字)',
    fn: () => 'adv. 本质上地；基本上',
  },
  significance: {
    cat: '2-adj误迁(词书多余义项)',
    fn: (t) => removeSenses(t, 'adj', (s) => s === '重要的'),
  },
  superman: {
    cat: '2-adj误迁(词书多余义项)',
    fn: (t) => removeSenses(t, 'adj', (s) => s === '能力非凡的'),
  },
  dereliction: {
    cat: '2-adj误迁(词书错别字)',
    fn: () => 'n. 遗弃；玩忽职守；渎职',
  },
  desert: {
    cat: '2-adj混入名词',
    fn: (t) => removeSenses(t, 'adj', (s) => s === '沙漠'),
  },

  // --- 第三类：原始词书本身词性错标 ---
  interfere: {
    cat: '3-词书错标(CET6_1标adj)',
    fn: () => 'v. 干涉；妨碍；干预；打扰',
  },
  offend: {
    cat: '3-词书错标(IELTS_2标n)',
    fn: () => 'v. 冒犯；得罪；犯罪；使…不愉快',
  },
  relent: {
    cat: '3-词书错标(GRE_3标adj)',
    fn: () => 'v. 变宽厚；变温和；缓和；怜悯',
  },
  plaudit: {
    cat: '3-词书错标(GRE_3标v)',
    fn: () => 'n. 喝彩；赞扬',
  },
  renunciation: {
    cat: '3-词书错标(SAT_3标v)',
    fn: () => 'n. 放弃；弃权；脱离关系；抛弃',
  },
  overload: {
    cat: '3-词书错标(CET4_1标n)',
    fn: () => 'v. 使超载；使过载；使负担太重\nn. 超载；超负荷',
  },
  swamp: {
    cat: '3-词书错标+adv误迁',
    fn: () => 'n. 沼泽；沼泽地；湿地\nv. 使淹没；使陷入困境；使应接不暇',
  },
  constituent: {
    cat: '3-词书错标(IELTS_2标v)',
    fn: (t) => moveSenses(t, 'v', 'n'),
  },
  account: {
    cat: '3-词书错标(KaoYan_1标adj)',
    fn: (t) => {
      // 把 adj. 迁入 n. 并确保 n. 在前
      const moved = moveSenses(t, 'adj', 'n', null, true);
      const { groups, byPos } = parseLines(moved);
      const ordered = [];
      if (byPos.has('n')) ordered.push(byPos.get('n'));
      for (const g of groups) if (g.pos !== 'n') ordered.push(g);
      return serializeLines(ordered);
    },
  },
  priority: {
    cat: '3-词书错标(IELTS_2标adj)',
    fn: (t) => removeSenses(t, 'adj', (s) => s === '优先权'),
  },
  gratitude: {
    cat: '3-词书错标(IELTS_2标adj)',
    fn: (t) => moveSenses(t, 'adj', 'n'),
  },
  accumulate: {
    cat: '3-词书错标(IELTS_2标n)',
    fn: (t) => removeSenses(t, 'n'),
  },
  sustain: {
    cat: '3-词书错标(CET4_1标n)',
    fn: (t) => moveSenses(t, 'n', 'v'),
  },
  tighten: {
    cat: '3-词书错标(CET4_1标adj)',
    fn: (t) => removeSenses(t, 'adj'),
  },
  persian: {
    cat: '3-词书错义(Level8luan_2猫老大)',
    fn: () => 'adj. 波斯的；波斯语的\nn. 波斯人；波斯语；波斯猫',
  },
  defence: {
    cat: '3-非标准词性(vt)',
    fn: (t) => removeSenses(t, 'vt'),
  },
  dimension: {
    cat: '3-嵌入式词性清洗',
    fn: () => 'n. 维；尺度；大小；方面；次元；容积\nv. 标出尺寸\nadj. 规格的',
  },

  // --- 第四类：包含去重误删形容词"的"还原 & 脏前缀清理 ---
  damp: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 潮湿的\nn. 潮湿；湿气\nv. 使潮湿；使阻尼；使沮丧；抑制',
  },
  centenary: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 百年的；一百年的\nn. 百年纪念；一百年',
  },
  fanatic: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 狂热的；盲信的\nn. 狂热者；盲信者',
  },
  oriental: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 东方的；东方人的\nn. 东方人',
  },
  outcast: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 被遗弃的；无家可归的；被逐出的\nn. 被遗弃者；被逐出者；流浪者',
  },
  intermediate: {
    cat: '4-包含去重误删还原',
    fn: () => 'adj. 中间的；中级的\nn. 中间物；媒介\nv. 起媒介作用',
  },
  textile: {
    cat: '4-包含去重误删还原',
    fn: () => 'n. 纺织品；织物\nadj. 纺织的',
  },
  hominid: {
    cat: '4-a&n形容词补全',
    fn: () => 'n. 原始人类；灵长目动物\nadj. 灵长目的；原始人类的',
  },
  obverse: {
    cat: '4-a&n形容词补全',
    fn: () => 'n. 正面\nadj. 正面的；对应的',
  },
  marsupial: {
    cat: '4-a&n形容词补全',
    fn: () => 'n. 有袋动物\nadj. 有袋的；有袋类动物的',
  },
  cringing: {
    cat: '4-a&n形容词补全',
    fn: () => 'adj. 谄媚的；奉承的；畏缩的\nn. 谄媚；奉承',
  },
  panic: {
    cat: '4-脏前缀清理(n&adj)',
    fn: (t) => cleanTranslation(t),
  },
  centigrade: {
    cat: '4-脏前缀清理(n&adj)',
    fn: (t) => cleanTranslation(t),
  },
  middle: {
    cat: '4-脏前缀清理(n&adj)',
    fn: (t) => cleanTranslation(t),
  },
};

// 组装全部待处理 headword（保持去重，EXACT_FIXES 与通用规则可叠加执行，如 seat 同时有 adv 和 adj 误迁）
const allWords = new Set([
  ...ADV_ALL_TO_N,
  ...ADV_ALL_TO_V,
  ...Object.keys(ADV_MIXED_TO_N),
  ...Object.keys(ADJ_MOVE_RULES),
  ...Object.keys(EXACT_FIXES),
]);

const getRow = db.prepare('SELECT headword, translation, pos FROM dictionary_cn WHERE headword = ?');
const updRow = DRY ? null : db.prepare('UPDATE dictionary_cn SET translation = ?, pos = ? WHERE headword = ?');

const changes = [];
const catCounts = new Map();

function applyAll() {
  for (const hw of [...allWords].sort()) {
    const row = getRow.get(hw);
    if (!row || !row.translation) continue;
    let next = row.translation;
    const cats = [];

    if (EXACT_FIXES[hw]) {
      next = EXACT_FIXES[hw].fn(next);
      cats.push(EXACT_FIXES[hw].cat);
    } else {
      if (ADV_ALL_TO_N.includes(hw)) {
        const t2 = moveSenses(next, 'adv', 'n');
        if (t2 !== next) { next = t2; cats.push('1A-adv误迁回n'); }
      }
      if (ADV_ALL_TO_V.includes(hw)) {
        const t2 = moveSenses(next, 'adv', 'v');
        if (t2 !== next) { next = t2; cats.push('1A-adv误迁回v'); }
      }
      if (ADV_MIXED_TO_N[hw]) {
        const t2 = moveSenses(next, 'adv', 'n', ADV_MIXED_TO_N[hw]);
        if (t2 !== next) { next = t2; cats.push('1B-adv混入名词地回n'); }
      }
      if (ADJ_MOVE_RULES[hw]) {
        const rule = ADJ_MOVE_RULES[hw];
        const t2 = moveSenses(next, 'adj', rule.to, rule.match, !!rule.prepend);
        if (t2 !== next) { next = t2; cats.push(`2-adj误迁回${rule.to}`); }
      }
    }

    if (!next || !next.trim()) {
      throw new Error(`安全守卫触发：${hw} 修复后为空！`);
    }

    const nextPos = extractPosField(next) || row.pos || '';
    if (next !== row.translation || nextPos !== (row.pos || '')) {
      const catLabel = cats.join('+') || 'other';
      catCounts.set(catLabel, (catCounts.get(catLabel) || 0) + 1);
      changes.push({
        hw,
        cat: catLabel,
        before: row.translation,
        after: next,
        posBefore: row.pos,
        posAfter: nextPos,
      });
      if (!DRY) {
        updRow.run(next, nextPos, hw);
      }
    }
  }
}

if (DRY) {
  applyAll();
} else {
  db.transaction(applyAll)();
}

console.log(`${DRY ? '[DRY RUN] ' : ''}总计修复词条数: ${changes.length}\n`);
console.log('按类别统计:');
for (const [k, v] of [...catCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  console.log(`  ${k}: ${v}`);
}
console.log('\n详细变更清单:');
for (const c of changes) {
  console.log(`- ${c.hw} [${c.cat}] pos:${c.posBefore || ''}->${c.posAfter}`);
  console.log(`    前: ${c.before.replace(/\n/g, ' // ')}`);
  console.log(`    后: ${c.after.replace(/\n/g, ' // ')}`);
}
