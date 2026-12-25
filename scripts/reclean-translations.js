#!/usr/bin/env node
// 全库释义复洗脚本（2026-12-25）：
//   1. 覆盖 dictionary_cn 全表（包含仅在 dictionary_cn 中的历史词条如 border/repeated）
//   2. 针对此前因有道单条内嵌 \n、未闭合 〈 或混用括号已受损的 10 个词，优先在线重拉有道原始 ec 无损还原
//   3. 统一应用新版 cleanTranslation（含重复/复合/别名词性、实体/角括号、音译/姓氏、混用括号、占位符等修复）
//   4. 重算 pos 列并执行全库质量断言与回归/防误杀检查
//
// 用法：
//   node scripts/reclean-translations.js --dry           # 只读演练 + diff + 断言
//   node scripts/reclean-translations.js --dry --no-online
//   node scripts/reclean-translations.js                 # 正式事务写入（须先停服务并备份！）

const path = require('path');
const Database = require('better-sqlite3');
const { cleanTranslation } = require('./translation-clean');

const DRY = process.argv.includes('--dry');
const NO_ONLINE = process.argv.includes('--no-online');
const DB_PATH = path.join(__dirname, '..', 'data', 'vocab.db');

const CLEAN_OPTS = {
  strictPOS: true,
  dropArchaicWhenRich: true,
  maxSensesPerPos: 7,
  maxLineLen: 68,
};

const REFRESH_WORDS = new Set([
  'devious', 'writer', 'nigh', 'engineering', 'scratch',
  'wear', 'violation', 'patrol', 'west', 'plough',
]);

const POS_RE = /^([a-zA-Z&\/]{1,12})\s*[\.．]\s*/;
const POS_FAMILY = (p) => {
  const k = String(p || '').toLowerCase().replace(/\.$/, '');
  if (k === 'vt' || k === 'vi' || k === 'v') return 'v';
  if (k === 'a' || k === 'adj') return 'adj';
  if (k === 'ad' || k === 'adv') return 'adv';
  return k;
};
const INFLECTION_LINE_RE = /[（(]\s*[a-zA-Z'-]+\s*的(?:过去式|过去分词|复数|第三人称单数|现在分词|比较级|最高级)/;

function filterYoudaoEcLines(ecLines) {
  if (!Array.isArray(ecLines) || !ecLines.length) return [];
  const candidates = [];
  for (const raw of ecLines) {
    const line = String(raw || '').replace(/\r?\n/g, ' ').trim();
    if (!line) continue;
    if (/^【[名地]】/.test(line) || /^\[网络\]/.test(line)) continue;
    if (/人名/.test(line) && line.replace(/[（(][^）)]*[）)]/g, '').replace(POS_RE, '').trim().length <= 12) continue;
    const m = line.match(POS_RE);
    const fam = m ? POS_FAMILY(m[1]) : '';
    const isInflection = INFLECTION_LINE_RE.test(line);
    candidates.push({ line, fam, isInflection });
  }
  const hasPrimaryFam = new Set(candidates.filter((c) => !c.isInflection && c.fam).map((c) => c.fam));
  return candidates
    .filter((c) => !(c.isInflection && c.fam && hasPrimaryFam.has(c.fam)))
    .map((c) => c.line);
}

function extractPosField(trans) {
  const seen = [];
  for (const line of String(trans || '').split(/\r?\n/)) {
    const m = line.trim().match(POS_RE);
    if (!m) continue;
    const p = m[1].toLowerCase();
    if (!seen.includes(p)) seen.push(p);
  }
  return seen.join(',');
}

async function fetchYoudaoEc(word) {
  try {
    const r = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const entry = j.ec?.word?.[0];
    if (!entry) return null;
    const ec = (entry.trs || [])
      .flatMap((x) => (x.tr || []).map((y) => {
        const v = y.l?.i?.[0];
        return typeof v === 'string' ? v.replace(/\r?\n/g, ' ').trim() : '';
      }))
      .filter(Boolean);
    return ec.length ? ec : null;
  } catch {
    return null;
  }
}

function runAssertions(finalMap) {
  const errors = [];
  const counts = {
    double_pos_start: 0,
    embedded_pos_in_body: 0,
    angle_or_entity: 0,
    ming_di_tag: 0,
    unbalanced_parens: 0,
    bad_alias_pos: 0,
    translit_leak: 0,
    pos_col_mismatch: 0,
  };
  const samples = {};
  const record = (key, hw, val) => {
    counts[key]++;
    if (!samples[key]) samples[key] = [];
    if (samples[key].length < 5) samples[key].push(`${hw}: ${String(val).replace(/\n/g, ' // ')}`);
  };

  const EMBED_RE = /(?:^|[\s；;，,、。\)）\u4e00-\u9fff])(&?v[ti]?|&?n|&?adj|&?adv|&?prep|&?conj|&?pron|&?abbr|&?aux|&?art|&?num|&?int|&?pl|&?det|&?comb)\s*[\.．]/i;
  const NAT_ITEM = '(?:英|美|法|德|意|西|葡|俄|日|中|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|阿|丹|苏|爱|奥|瑞|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|卡|巴|阿曼|也|苏丹|埃|摩|突|利|肯|坦|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|厄|卢|布|委|秘|玻|智|墨)';
  const NAT_NON_FA_RI = '(?:英|美|德|意|西|葡|俄|韩|瑞典|挪|匈|印|芬|柬|缅|荷|波|捷|希|丹|苏|爱|奥|土|泰|越|蒙|藏|加|澳|新|南非|巴西|罗|保|克|塞|乌|立|拉|爱沙|白|哈|吉|塔|土库|乌兹|亚美|阿塞|格|叙|伊|以|约|黎|沙|科|巴|阿曼|也|苏丹|埃|摩|突|利|肯|坦|赞|津|博|纳|马|尼|加纳|喀|科特|塞内|安|莫|刚|索|厄|卢|布|委|秘|玻|智|墨)';
  const TRANSLIT_RE = new RegExp(`(?:可|常见|中文常?|亦)?音译|可译作|常译[“"]|中亦译[“"]|^[A-Z][a-zA-Z'-]*\\s*[（(]${NAT_ITEM}(?:[、，,；;]${NAT_ITEM})*[）)][一-鿿·•・]+$|[（(]${NAT_ITEM}(?:[、，,；;]${NAT_ITEM})+[）)][一-鿿·•・]{2,6}(?:$|[；;\n])|[一-鿿·•・]{2,6}[（(]${NAT_NON_FA_RI}(?:[、，,；;]${NAT_ITEM})*[）)](?:$|[；;\n])`);

  for (const [hw, rec] of finalMap) {
    const t = rec.translation || '';
    if (/[<>〈〉＜＞]|&(?:lt|gt|amp|quot|nbsp)[;；]?/i.test(t)) record('angle_or_entity', hw, t);
    if (/【[名地]】/.test(t)) record('ming_di_tag', hw, t);
    const o1 = (t.match(/\(/g) || []).length;
    const c1 = (t.match(/\)/g) || []).length;
    const o2 = (t.match(/（/g) || []).length;
    const c2 = (t.match(/）/g) || []).length;
    if (o1 !== c1 || o2 !== c2) record('unbalanced_parens', hw, t);
    if (TRANSLIT_RE.test(t)) record('translit_leak', hw, t);

    let hasDouble = false;
    let hasEmbed = false;
    let hasBadAlias = false;
    const linePos = [];
    for (const raw of t.split('\n')) {
      const l = raw.trim();
      if (!l) continue;
      const m = l.match(POS_RE);
      const body = m ? l.slice(m[0].length) : l;
      if (m) {
        const p = m[1].toLowerCase();
        linePos.push(p);
        if (['cn', 'pronoun', 'inter'].includes(p)) hasBadAlias = true;
        if (/^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/.test(body)) hasDouble = true;
      }
      if (EMBED_RE.test(body)) hasEmbed = true;
    }
    if (hasDouble) record('double_pos_start', hw, t);
    if (hasEmbed) record('embedded_pos_in_body', hw, t);
    if (hasBadAlias) record('bad_alias_pos', hw, t);

    const expectedPos = [...new Set(linePos)].join(',');
    if (expectedPos && (rec.pos || '') !== expectedPos) {
      record('pos_col_mismatch', hw, `pos=${rec.pos} vs expected=${expectedPos}`);
    }
  }

  // fix-pos-errors 回归集合
  const check = (hw, label, pred) => {
    const t = finalMap.get(hw)?.translation || '';
    if (!pred(t)) errors.push(`${hw}: ${label} => ${t.replace(/\n/g, ' // ')}`);
  };

  check('accumulate', 'no n.', (t) => !/^n\./m.test(t));
  check('interfere', 'no adj.', (t) => !/^adj\./m.test(t));
  check('offend', 'no n.', (t) => !/^n\./m.test(t));
  check('relent', 'no adj.', (t) => !/^adj\./m.test(t));
  check('plaudit', 'no v.', (t) => !/^v[ti]?\./m.test(t));
  check('renunciation', 'no v.', (t) => !/^v[ti]?\./m.test(t));
  check('priority', 'no adj. 优先权', (t) => !/^adj\..*(?:^|[；;\s])优先权(?:$|[；;\s])/m.test(t));
  check('gratitude', 'no adj.', (t) => !/^adj\./m.test(t));
  check('sustain', 'no verb sense under n.', (t) => !/^n\..*(?:维持|支撑|经受|遭受)/m.test(t));
  check('tighten', 'no adj.', (t) => !/^adj\./m.test(t));
  check('persian', 'no 猫老大', (t) => !t.includes('猫老大'));
  check('misfortune', 'no adv.', (t) => !/^adv\./m.test(t));
  check('airborne', 'no adv.', (t) => !/^adv\./m.test(t));
  check('abnormally', 'no adj.', (t) => !/^adj\./m.test(t));
  check('essentially', 'no adj.', (t) => !/^adj\./m.test(t));
  check('dereliction', 'no adj.', (t) => !/^adj\./m.test(t));
  check('desert', 'no standalone adj. 沙漠', (t) => !/^adj\..*(?:^|[；;\s])沙漠(?:$|[；;\s])/m.test(t));
  check('purpose', 'keeps n. 目的', (t) => /^n\..*目的/m.test(t));
  check('aim', 'keeps n. 目的', (t) => /^n\..*目的/m.test(t));
  check('damp', 'keeps adj.', (t) => /^adj\./m.test(t));
  check('fanatic', 'keeps adj.', (t) => /^adj\./m.test(t));
  check('oriental', 'keeps adj.', (t) => /^adj\./m.test(t));

  // 防误杀集合
  check('remedy', 'keeps 治疗（法）', (t) => t.includes('治疗（法）'));
  check('anniversary', 'keeps 周年纪念（日）', (t) => t.includes('周年纪念（日）'));
  check('hyperbole', 'keeps 夸张（法）', (t) => t.includes('夸张（法）'));
  check('shorthand', 'keeps 速记（法）', (t) => t.includes('速记（法）'));
  check('calculus', 'keeps 演算（法）', (t) => t.includes('演算（法）'));
  check('notary', 'keeps （法）公证人', (t) => t.includes('（法）公证人'));
  check('carriage', 'keeps （旧时的）马车', (t) => t.includes('（旧时的）马车'));
  check('forum', 'keeps （古罗马）公共集会场所', (t) => t.includes('（古罗马）公共集会场所'));
  check('calibre', 'keeps （管子、枪炮的）口径', (t) => t.includes('（管子、枪炮的）口径'));
  check('bunk', 'keeps （英式，非正式）逃课', (t) => t.includes('（英式，非正式）逃课'));
  check('bracing', 'keeps （建筑、工程）支撑的', (t) => t.includes('（建筑、工程）支撑的'));
  check('participatory', 'keeps （体制、活动、角色）参与式的', (t) => t.includes('（体制、活动、角色）参与式的'));
  check('manumission', 'keeps （农奴，奴隶的）解放', (t) => t.includes('（农奴，奴隶的）解放'));
  check('elemental', 'keeps （土、水、气、火）', (t) => t.includes('（土、水、气、火）'));
  check('brazier', 'strips multi-part translit', (t) => !t.includes('布拉齐尔') && !t.includes('布拉齐耶'));
  check('sierra', 'strips 西拉 and keeps S code word', (t) => !t.includes('西拉') && t.includes('代表字母 S 的代码词'));
  check('canter', 'strips 坎特 and 西班牙语', (t) => !t.includes('坎特') && !t.includes('西班牙语'));

  return { counts, samples, errors };
}

async function main() {
  const db = new Database(DB_PATH, { readonly: DRY });
  const rows = db.prepare('SELECT headword, phonetic, translation, pos FROM dictionary_cn ORDER BY headword').all();

  const refreshed = new Map();
  if (!NO_ONLINE) {
    console.log(`正在在线重拉 ${REFRESH_WORDS.size} 个受损词条...`);
    for (const hw of REFRESH_WORDS) {
      const ec = await fetchYoudaoEc(hw);
      if (ec) {
        const filtered = filterYoudaoEcLines(ec);
        if (filtered.length) {
          refreshed.set(hw, filtered.join('\n'));
          continue;
        }
      }
      console.log(`  ⚠ ${hw}: 在线拉取未命中，将回退本地清洗`);
    }
    console.log(`  ✓ 在线还原命中: ${refreshed.size}/${REFRESH_WORDS.size}`);
  }

  const finalMap = new Map();
  const changedTrans = [];
  const changedPosOnly = [];
  let guarded = 0;

  for (const r of rows) {
    const hw = r.headword;
    const oldTrans = r.translation || '';
    const oldPos = r.pos || '';
    const src = refreshed.has(hw) ? refreshed.get(hw) : oldTrans;
    const cleaned = cleanTranslation(src, CLEAN_OPTS);

    let nextTrans = cleaned;
    if (!nextTrans || !/[一-鿿]/.test(nextTrans)) {
      guarded++;
      nextTrans = oldTrans;
    }
    const nextPos = extractPosField(nextTrans) || oldPos;
    finalMap.set(hw, { headword: hw, translation: nextTrans, pos: nextPos });

    if (nextTrans !== oldTrans) {
      changedTrans.push({ hw, oldTrans, nextTrans, oldPos, nextPos, refreshed: refreshed.has(hw) });
    } else if (nextPos !== oldPos) {
      changedPosOnly.push({ hw, oldPos, nextPos });
    }
  }

  console.log(`\n=== ${DRY ? '[DRY RUN] ' : ''}全库复洗汇总 ===`);
  console.log(`总词条数: ${rows.length}`);
  console.log(`释义变更: ${changedTrans.length} 条（其中在线还原 ${changedTrans.filter((x) => x.refreshed).length} 条）`);
  console.log(`仅 pos 对齐: ${changedPosOnly.length} 条`);
  console.log(`安全守卫跳过（避免写空）: ${guarded} 条`);

  const check = runAssertions(finalMap);
  console.log('\n--- 全库质量断言 ---');
  console.log(check.counts);
  for (const [k, list] of Object.entries(check.samples)) {
    console.log(`  [${k}] 样例:`);
    for (const s of list) console.log(`    ${s}`);
  }
  console.log(`回归/防误杀失败数: ${check.errors.length}`);
  for (const e of check.errors) console.log(`  ✗ ${e}`);

  console.log('\n--- 重点词对比 ---');
  const highlights = ['montage', 'scruple', 'gather', 'nigh', 'stark', 'friendly', 'own', 'gracious', 'west', 'plough', 'engineering', 'devious', 'writer', 'cock', 'convection', 'larva', 'border', 'repeated', 'farmer', 'tiger', 'bike', 'lobe', 'anarchist', 'sue', 'remedy'];
  for (const hw of highlights) {
    const c = changedTrans.find((x) => x.hw === hw);
    if (c) {
      console.log(`[*] ${hw}${c.refreshed ? ' (online)' : ''}`);
      console.log(`    前: ${c.oldTrans.replace(/\n/g, ' // ')}`);
      console.log(`    后: ${c.nextTrans.replace(/\n/g, ' // ')}`);
    } else {
      const r = finalMap.get(hw);
      console.log(`[=] ${hw}: ${(r?.translation || '').replace(/\n/g, ' // ')}`);
    }
  }

  if (DRY) {
    console.log(`\n--- 全部释义变更列表（共 ${changedTrans.length} 条，展示前 100 条）---`);
    for (const c of changedTrans.slice(0, 100)) {
      console.log(`  ${c.hw}: ${c.oldTrans.replace(/\n/g, ' // ')}  ==>  ${c.nextTrans.replace(/\n/g, ' // ')}`);
    }
    if (changedTrans.length > 100) console.log(`  ... 其余 ${changedTrans.length - 100} 条略`);
    db.close();
    return;
  }

  if (check.errors.length > 0) {
    console.error('✗ 存在回归/防误杀失败，已中止写入！');
    db.close();
    process.exit(1);
  }

  const upd = db.prepare('UPDATE dictionary_cn SET translation = ?, pos = ? WHERE headword = ?');
  const tx = db.transaction(() => {
    for (const c of changedTrans) {
      upd.run(c.nextTrans, c.nextPos || null, c.hw);
    }
    for (const p of changedPosOnly) {
      upd.run(finalMap.get(p.hw).translation, p.nextPos || null, p.hw);
    }
  });
  tx();
  console.log(`\n✓ 已事务写入 dictionary_cn：释义更新 ${changedTrans.length} 条，pos 对齐 ${changedPosOnly.length} 条`);
  db.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
