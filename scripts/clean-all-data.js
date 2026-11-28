#!/usr/bin/env node
// 全量数据清洗脚本（2026-11-28）：
//   Phase A: 修复词库错拼词条（words + dictionary_cn）
//   Phase B: 清洗 dictionary_cn（全表 7,185 行）与 word_related.tran
//   Phase C: 清洗 word_examples 内容（删坏句、修漏空格/粘连/拼写/标点/注释/括号/中译、去重）
//   Phase D: 例句数量治理 + 缺失音标补全（联网有道 jsonapi 为 0 完整句词条补 2-3 条，过密词条裁剪至 ≤5 条）
//
// 用法:
//   node scripts/clean-all-data.js --dry            # 演练（含联网探测，不写库）
//   node scripts/clean-all-data.js --dry --skip-online
//   node scripts/clean-all-data.js                  # 正式写库（须先停服务并备份！）

const Database = require('better-sqlite3');
const path = require('path');
const { cleanTranslation, buildVocab } = require('./translation-clean');

const DRY = process.argv.includes('--dry');
const SKIP_ONLINE = process.argv.includes('--skip-online');
const DB_PATH = path.join(__dirname, '..', 'data', 'vocab.db');

const db = new Database(DB_PATH, { readonly: DRY });
if (!DRY) db.pragma('foreign_keys = ON');

// ---------------- Helpers ----------------
const isRealSentence = (s) => {
  if (!s) return false;
  const t = s.trim();
  if (/\{|\}|COLLOINEXA/.test(t)) return false;
  if (!/[.!?]["'”’)\]]*$/.test(t)) return false;
  return t.split(/\s+/).length >= 5;
};

const decodeEntities = (s) => String(s || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'");

// 精确词粘连与拼写/断词修复表（经全库扫描逐条人工核实）
const GLUE_AND_TYPO_FIXES = [
  // id 2823
  [/\btolocate\b/g, 'to locate'],
  [/\bbyclimbing\b/g, 'by climbing'],
  // id 4074
  [/\bstruckwhen\b/g, 'struck when'],
  // id 25447
  [/\bchangesare\b/g, 'changes are'],
  // id 28052
  [/\banupright\b/g, 'an upright'],
  // id 4386
  [/\bwishthis\b/g, 'wish this'],
  // id 4551
  [/\bhisdance\b/g, 'his dance'],
  // id 676
  [/\bshownby\b/g, 'shown by'],
  // id 22428
  [/\bThatis\b/g, 'That is'],
  [/\bmoreor\b/g, 'more or'],
  // id 5788
  [/\bofmoney\b/g, 'of money'],
  // id 5943
  [/\bseereal\b/g, 'see real'],
  [/\bliveelephants\b/g, 'live elephants'],
  // id 5948
  [/\bhadshed\b/g, 'had shed'],
  // id 5949
  [/\bafull\b/g, 'a full'],
  [/\bloadof\b/g, 'load of'],
  // id 20307
  [/\bisolatedgeographical\b/g, 'isolated geographical'],
  // id 855
  [/\bisa\b/g, 'is a'],
  [/\blogicin\b/g, 'logic in'],
  // id 5962
  [/\bhislong\b/g, 'his long'],
  // id 1801
  [/\bIttookme\b/g, 'It took me'],
  [/\blongerthan\b/g, 'longer than'],
  // id 5963
  [/\balong lineof\b/g, 'a long line of'],
  // id 6740
  [/\bpaintedhouses\b/g, 'painted houses'],
  // id 28547
  [/\bThecomplex\b/g, 'The complex'],
  // id 7078
  [/\btoget\b/g, 'to get'],
  // id 27641
  [/\btohumans\b/g, 'to humans'],
  // 拼写与断词错误
  [/\bhigh-guality\b/g, 'high-quality'],
  [/\bdiffe-rent\b/g, 'different'],
  [/\bsce-nery\b/g, 'scenery'],
  [/\bin-terests\b/g, 'interests'],
  [/\bmumber\b/g, 'number'],
  [/\bfinshing\b/g, 'fishing'],
  [/\bmoistenend\b/g, 'moistened'],
  [/\bkonw\b/g, 'know'],
  [/They"ll\b/g, "They'll"],
];

// 缩写白名单：点号后紧跟字母时不拆空格（主要针对 D.C. / e.g. / i.e. / U.S. / L.M. 等）
const DOTTED_ABBR_RE = /\b(?:[A-Za-z]\.){2,}|(?:www\.[A-Za-z0-9-]+|\.(?:com|org|net|edu|gov))\b/;

function cleanSentenceEn(raw, id) {
  let s = decodeEntities(raw)
    .replace(/\u00ad/g, '') // 软连字符（如 wit\u00adnesses -> witnesses）
    .replace(/[\u00a0\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g, ' ');

  // 剥离行内词典注释 (= ... )，注意保留前后正确空格
  s = s.replace(/\s*\(\s*=\s*[^)]*\)\s*/g, (match, offset, str) => {
    const before = offset > 0 ? str[offset - 1] : '';
    const after = str[offset + match.length] || '';
    if (!before) return '';
    if (!after || /^[,.;:!?'"”’)\]]/.test(after)) return '';
    return ' ';
  });

  // 定向粘连词与拼写修复
  for (const [re, rep] of GLUE_AND_TYPO_FIXES) s = s.replace(re, rep);
  if (id === 3513) s = s.replace(/\s+aromatherapy\s*$/i, '');
  if (id === 5287) s = s.replace(/\s*\[henroost\]/, '');

  // 全角/非标符号统一
  s = s.replace(/，/g, ', ').replace(/﹣/g, '-').replace(/˚/g, '°');

  // 标点前多余空格："word ." / "word ," / "word !" -> "word."
  s = s.replace(/\s+([,.;:!?])/g, '$1');

  // 标点后漏空格：
  // 1) 逗号/分号/冒号后紧跟字母（如 "not,it" / "tracks:horticulture" / "L.M.:Well"）
  s = s.replace(/([A-Za-z.])([,;:])([A-Za-z])/g, '$1$2 $3');
  // 2) 句末点号后紧跟大写字母（至少2字母词结尾，排除 U.S. / D.C. / Ph.D. 等），以及逗号/冒号/分号后漏空格
  s = s.replace(/\b([A-Za-z]{2,})\.([A-Z][a-z]{0,})\b/g, (m, a, b) => {
    if (/^(?:Ph|Dr|Mr|Ms|St|Co|No|vs|etc)$/i.test(a)) return m;
    return `${a}. ${b}`;
  });
  // 保护被误拆的域名或特殊缩写
  if (DOTTED_ABBR_RE.test(s)) {
    s = s.replace(/D\.\s+C\./g, 'D.C.').replace(/L\.\s+M\.:/g, 'L.M.:');
  }

  // 修复已核实的 7 条未闭合双引号
  if (id === 505 && !s.endsWith('"')) s = s + '"';
  if ((id === 1195 || id === 1196 || id === 1898 || id === 4316 || id === 7350) && !s.endsWith('"')) s = s + '"';
  if (id === 2316 && !s.startsWith('"')) s = '"' + s;

  return s.replace(/\s{2,}/g, ' ').trim();
}

function cleanSentenceCn(raw, id) {
  let cn = decodeEntities(raw)
    .replace(/[\u00a0\u2000-\u200f\u202f\u205f\u3000\ufeff]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (id === 20889) cn = cn.replace(/〕/g, '');
  if (id === 7375) cn = cn.replace(/^\(从句指过去,主句指现在\)。/, '');
  if (id === 2316) cn = '“我的行为代表了一半斑马的利益，”代数老师说。';
  if (id === 505 && !cn.endsWith('”')) cn = cn + '”';
  if (id === 1195) cn = cn.replace(/描述”/, '描述：“') + '”';
  if ((id === 1196 || id === 4316 || id === 7350) && !cn.endsWith('”')) cn = cn + '”';
  return cn;
}

// ---------------- Online Youdao Fetch ----------------
function normalizeYoudaoExample(enRaw, cnRaw) {
  let en = decodeEntities(enRaw)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([A-Za-z.])([,;:])([A-Za-z])/g, '$1$2 $3')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const cn = decodeEntities(cnRaw).replace(/\s{2,}/g, ' ').trim();
  if (!en || !cn) return null;
  if (/[\u4e00-\u9fff]|https?:\/\/|www\.|\{|\}|\[|\]/i.test(en)) return null;
  if (!/[一-鿿]/.test(cn)) return null;
  if (!isRealSentence(en)) return null;
  const wc = en.split(/\s+/).length;
  if (wc < 5 || wc > 32) return null;
  // 双引号需成对
  if (((en.match(/"/g) || []).length % 2) !== 0) return null;
  return { sentence: en, sentence_cn: cn };
}

function containsTargetWord(sentence, headword) {
  const s = sentence.toLowerCase();
  const hw = headword.toLowerCase();
  if (s.includes(hw)) return true;
  if (hw.length >= 5 && s.includes(hw.slice(0, -1))) return true;
  if (hw.length >= 6 && s.includes(hw.slice(0, -2))) return true;
  return false;
}

async function fetchYoudaoWord(word, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const entry = j.ec?.word?.[0];
      const phonetic = (entry?.usphone || entry?.ukphone || '').trim() || null;
      const pairs = j.blng_sents_part?.['sentence-pair'] || [];
      const examples = [];
      const seen = new Set();
      for (const p of pairs) {
        const norm = normalizeYoudaoExample(p.sentence, p['sentence-translation']);
        if (!norm) continue;
        if (!containsTargetWord(norm.sentence, word)) continue;
        const k = norm.sentence.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        examples.push(norm);
        if (examples.length >= 3) break;
      }
      return { ok: true, phonetic, examples };
    } catch {
      if (attempt === retries) return { ok: false, phonetic: null, examples: [] };
      await new Promise((res) => setTimeout(res, 250 * (attempt + 1)));
    }
  }
  return { ok: false, phonetic: null, examples: [] };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  });
  await Promise.all(workers);
  return results;
}

function scoreExample(ex, headword) {
  let score = 0;
  if (isRealSentence(ex.sentence)) score += 1000;
  const wc = ex.sentence.trim().split(/\s+/).length;
  if (wc >= 7 && wc <= 22) score += 200;
  else if (wc >= 5 && wc <= 30) score += 100;
  const hw = headword.toLowerCase();
  const re = new RegExp(`\\b${hw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  if (re.test(ex.sentence)) score += 80;
  if (!/^\.\.\.|^…/.test(ex.sentence.trim())) score += 50;
  if (!/"/.test(ex.sentence)) score += 20;
  if ((ex.sentence_cn || '').trim()) score += 40;
  return score;
}

// ---------------- Main ----------------
(async () => {
  const stats = {
    phaseA: { typoFixed: 0 },
    phaseB: { dictUpdated: 0, dictTargeted: 0, relatedUpdated: 0, emptyGuardTriggered: 0 },
    phaseC: { deletedBroken: 0, deletedDup: 0, updatedEn: 0, updatedCn: 0 },
    phaseD: {
      phoneticTargets: 0, phoneticFilled: 0,
      exampleTargets: 0, onlineOk: 0, onlineFail: 0,
      wordsAddedExamples: 0, examplesInserted: 0,
      phrasesPruned: 0, excessPruned: 0,
    },
  };

  // Pre-collect online targets BEFORE opening write transaction
  const TYPO_MAP = [
    { from: 'relinguish', to: 'relinquish', translation: 'vt. 放弃；撤回' },
    { from: 'groa', to: 'groan', translation: 'v. 呻吟；呻吟着表示\nn. 呻吟；承受重压发出的声音' },
    { from: 'chiche', to: 'cliche', translation: 'n. 陈腐思想；陈词滥调' },
    { from: 'aupair', to: 'au pair', translation: 'n. 互惠生（在国外家庭帮做家务换取食宿的年轻人）\nadj. 互惠生的' },
  ];
  const typoAfterMap = new Map(TYPO_MAP.map((x) => [x.from, x.to]));

  const emptyPhoneticWords = db.prepare(`
    SELECT DISTINCT w.headword FROM words w
    LEFT JOIN dictionary_cn dc ON dc.headword = w.headword
    WHERE dc.phonetic IS NULL OR trim(dc.phonetic) = ''
  `).all().map((r) => typoAfterMap.get(r.headword) || r.headword);

  const uniquePhoneticTargets = [...new Set(emptyPhoneticWords)];
  stats.phaseD.phoneticTargets = uniquePhoneticTargets.length;

  // Words in decks with 0 real sentences (excluding ones that will still have 0 after Phase C)
  const allDeckWords = db.prepare('SELECT DISTINCT headword FROM words').all()
    .map((r) => typoAfterMap.get(r.headword) || r.headword);
  const uniqueDeckWords = [...new Set(allDeckWords)];

  const exRowsAll = db.prepare('SELECT id, headword, sentence, sentence_cn FROM word_examples').all();
  const realCountByHw = new Map();
  for (const e of exRowsAll) {
    const hw = typoAfterMap.get(e.headword) || e.headword;
    const isBroken = /\{|\}|COLLOINEXA/.test(e.sentence) || /^\s*\(\s*=/.test(e.sentence) || !(e.sentence_cn || '').trim() || e.id === 24914;
    if (isBroken) continue;
    const cleaned = cleanSentenceEn(e.sentence, e.id);
    if (isRealSentence(cleaned)) realCountByHw.set(hw, (realCountByHw.get(hw) || 0) + 1);
  }
  const zeroRealTargets = uniqueDeckWords.filter((hw) => !realCountByHw.get(hw));
  stats.phaseD.exampleTargets = zeroRealTargets.length;

  const onlineResults = new Map();
  if (!SKIP_ONLINE) {
    const fetchList = [...new Set([...uniquePhoneticTargets, ...zeroRealTargets])];
    console.log(`联网探测/回填目标: ${fetchList.length} 词（音标 ${uniquePhoneticTargets.length} + 缺完整例句 ${zeroRealTargets.length}）...`);
    let done = 0;
    await runPool(fetchList, 8, async (w) => {
      const res = await fetchYoudaoWord(w);
      onlineResults.set(w, res);
      if (res.ok) stats.phaseD.onlineOk++;
      else stats.phaseD.onlineFail++;
      done++;
      if (done % 200 === 0 || done === fetchList.length) {
        console.log(`  进度: ${done}/${fetchList.length}`);
      }
    });
  }

  // ---------------- Apply DB Phases ----------------
  const applyAll = () => {
    // === Phase A: 修复错拼词条 ===
    for (const item of TYPO_MAP) {
      const hasOld = db.prepare('SELECT id, deck_id FROM words WHERE headword = ?').all(item.from);
      if (!hasOld.length) continue;
      for (const row of hasOld) {
        const conflict = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?').get(row.deck_id, item.to);
        if (!conflict) {
          if (!DRY) db.prepare('UPDATE words SET headword = ? WHERE id = ?').run(item.to, row.id);
          stats.phaseA.typoFixed++;
        }
      }
      if (!DRY) {
        const oldDc = db.prepare('SELECT phonetic FROM dictionary_cn WHERE headword = ?').get(item.from);
        const newDc = db.prepare('SELECT headword FROM dictionary_cn WHERE headword = ?').get(item.to);
        if (!newDc) {
          db.prepare('INSERT INTO dictionary_cn (headword, phonetic, translation) VALUES (?, ?, ?)').run(
            item.to, oldDc?.phonetic || null, item.translation
          );
        }
        db.prepare('DELETE FROM dictionary_cn WHERE headword = ?').run(item.from);
      }
    }

    // === Phase B: 清洗 dictionary_cn 与 word_related ===
    const TARGETED_DICT_FIXES = {
      ambassador: (t) => t.replace(/^rn\./gm, 'n.'),
      nothing: (t) => t.split('\n').filter((l) => !/^neg\./i.test(l.trim())).join('\n'),
      altitude: (t) => t.replace(/\nadv\.\s*高地/, '；高地'),
      buffaloes: () => 'n. 水牛（buffalo 的复数）',
      vital: (t) => t.replace(/极期重要的/g, '极其重要的'),
      equal: (t) => t.replace(/相等的事务/g, '相等的事物'),
      characterize: () => 'v. 以…为特征；表示…的特性；描述…的特性',
      justify: (t) => t.replace(/为辩护/g, '为…辩护'),
      classify: (t) => t.replace(/把分类\(归类\)/g, '把…分类（归类）'),
      blue: () => 'n. （复数）蓝色制服；蓝颜料；布鲁斯（一种伤感的美国黑人民歌）\nadj. 蓝色的；沮丧的；忧郁的；下流的\nv. 把…染成蓝色；使成蓝色；给…用上蓝剂',
      cabbage: (t) => t.replace(/（俚\)/g, '（俚）'),
      chart: (t) => t.replace(/跟踪（进展或发展(?!）)/g, '跟踪（进展或发展）'),
      march: (t) => t.replace(/三月\(略作；/g, '三月；'),
      surplus: (t) => t.replace(/剩余\)/g, '剩余'),
      woman: (t) => t.replace(/\(pl\.）women妇女/g, '（复数 women）妇女'),
      undercharge: () => 'v. 少收（钱）；使充气不足\nn. 少收的费用；装药不足',
      fluke: (t) => t.replace(/；（Fluke[^；\n]*$/m, ''),
      vigor: () => 'n. 活力；精力（美式拼法，英式常作 vigour）；（文风、表达等的）气势；力度',
    };
    const PHONETIC_FIXES = {
      subordinate: 'səˈbɔːdɪnət',
      advocate: 'ˈædvəkeɪt',
    };

    const dictRows = db.prepare('SELECT headword, phonetic, translation FROM dictionary_cn').all();
    const deckSet = new Set(db.prepare('SELECT DISTINCT headword FROM words').all().map((r) => r.headword));
    const vocab = buildVocab(dictRows.map((r) => r.translation || ''));
    const DAMAGED_RE = /(?<=[一-鿿；;，,、])(vt|vi|adj|adv|prep|conj|pron|abbr|aux|art|num|int|pl|n|v)\.\s*[一-鿿]/;

    for (const r of dictRows) {
      let trans = r.translation || '';
      const orig = trans;
      if (TARGETED_DICT_FIXES[r.headword]) {
        trans = TARGETED_DICT_FIXES[r.headword](trans);
        if (trans !== orig) stats.phaseB.dictTargeted++;
      }
      if (trans.trim()) {
        const cleaned = cleanTranslation(trans, {
          vocab,
          segment: DAMAGED_RE.test(trans),
          strictPOS: r.headword === 'altitude',
        });
        if (cleaned && cleaned.trim()) {
          trans = cleaned;
        } else if (deckSet.has(r.headword)) {
          // 安全守卫：绝不把词库词清成空串
          stats.phaseB.emptyGuardTriggered++;
        }
      }
      let ph = r.phonetic;
      if (PHONETIC_FIXES[r.headword]) ph = PHONETIC_FIXES[r.headword];

      if (trans !== orig || ph !== r.phonetic) {
        stats.phaseB.dictUpdated++;
        if (!DRY) {
          db.prepare('UPDATE dictionary_cn SET translation = ?, phonetic = ? WHERE headword = ?').run(trans, ph, r.headword);
        }
      }
    }

    // word_related.tran 清洗
    const relRows = db.prepare("SELECT id, tran FROM word_related WHERE tran LIKE '%<%' OR tran LIKE '%[%'").all();
    for (const r of relRows) {
      const cleaned = r.tran
        .replace(/<[^>]{1,12}>/g, '')
        .replace(/\[[^\]]{1,10}\]\s*/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (cleaned && cleaned !== r.tran) {
        stats.phaseB.relatedUpdated++;
        if (!DRY) db.prepare('UPDATE word_related SET tran = ? WHERE id = ?').run(cleaned, r.id);
      }
    }

    // === Phase C: 全表清洗 word_examples ===
    const exRows = db.prepare('SELECT id, headword, sentence, sentence_cn FROM word_examples ORDER BY id').all();
    const seenByHead = new Set();
    for (const e of exRows) {
      const isBroken = /\{|\}|COLLOINEXA/.test(e.sentence || '')
        || /^\s*\(\s*=/.test(e.sentence || '')
        || !(e.sentence_cn || '').trim()
        || e.id === 24914;
      if (isBroken) {
        stats.phaseC.deletedBroken++;
        if (!DRY) db.prepare('DELETE FROM word_examples WHERE id = ?').run(e.id);
        continue;
      }

      const nextEn = cleanSentenceEn(e.sentence, e.id);
      const nextCn = cleanSentenceCn(e.sentence_cn, e.id);
      if (!nextEn || !nextCn) {
        stats.phaseC.deletedBroken++;
        if (!DRY) db.prepare('DELETE FROM word_examples WHERE id = ?').run(e.id);
        continue;
      }

      const dupKey = `${e.headword}||${nextEn.toLowerCase()}`;
      if (seenByHead.has(dupKey)) {
        stats.phaseC.deletedDup++;
        if (!DRY) db.prepare('DELETE FROM word_examples WHERE id = ?').run(e.id);
        continue;
      }
      seenByHead.add(dupKey);

      if (nextEn !== e.sentence) stats.phaseC.updatedEn++;
      if (nextCn !== e.sentence_cn) stats.phaseC.updatedCn++;
      if ((nextEn !== e.sentence || nextCn !== e.sentence_cn) && !DRY) {
        db.prepare('UPDATE word_examples SET sentence = ?, sentence_cn = ? WHERE id = ?').run(nextEn, nextCn, e.id);
      }
    }

    // === Phase D1: 音标回填 ===
    for (const hw of uniquePhoneticTargets) {
      const res = onlineResults.get(hw);
      if (!res?.phonetic) continue;
      stats.phaseD.phoneticFilled++;
      if (!DRY) {
        db.prepare("UPDATE dictionary_cn SET phonetic = ? WHERE headword = ? AND (phonetic IS NULL OR trim(phonetic) = '')").run(res.phonetic, hw);
      }
    }

    // === Phase D2: 缺失完整例句补全 ===
    for (const hw of zeroRealTargets) {
      const res = onlineResults.get(hw);
      if (!res?.examples?.length) continue;
      let added = 0;
      for (const ex of res.examples) {
        const dupKey = `${hw}||${ex.sentence.toLowerCase()}`;
        if (seenByHead.has(dupKey)) continue;
        seenByHead.add(dupKey);
        if (!DRY) {
          const info = db.prepare('INSERT OR IGNORE INTO word_examples (headword, sentence, sentence_cn) VALUES (?, ?, ?)').run(hw, ex.sentence, ex.sentence_cn);
          if (info.changes > 0) { stats.phaseD.examplesInserted++; added++; }
        } else {
          stats.phaseD.examplesInserted++; added++;
        }
      }
      if (added > 0) stats.phaseD.wordsAddedExamples++;
    }

    // === Phase D3: 词库词例句数量与质量裁剪 ===
    // 仅在写库后基于最新 word_examples；dry 模式下只做估算统计
    if (!DRY) {
      const finalDeckWords = db.prepare('SELECT DISTINCT headword FROM words').all().map((r) => r.headword);
      const getEx = db.prepare('SELECT id, sentence, sentence_cn FROM word_examples WHERE headword = ?');
      const delEx = db.prepare('DELETE FROM word_examples WHERE id = ?');
      for (const hw of finalDeckWords) {
        const list = getEx.all(hw);
        if (!list.length) continue;
        const realList = list.filter((e) => isRealSentence(e.sentence));
        let remaining = list;
        if (realList.length >= 2) {
          const toDrop = list.filter((e) => !isRealSentence(e.sentence) || /^\s*(?:\.\.\.|…)/.test(e.sentence));
          // 确保至少保留 2 条完整句且不把所有句子都删光
          const keepIds = new Set(list.map((x) => x.id));
          for (const d of toDrop) {
            if (keepIds.size > 2) {
              delEx.run(d.id);
              keepIds.delete(d.id);
              stats.phaseD.phrasesPruned++;
            }
          }
          remaining = list.filter((e) => keepIds.has(e.id));
        }
        if (remaining.length > 5) {
          remaining.sort((a, b) => scoreExample(b, hw) - scoreExample(a, hw) || a.id - b.id);
          for (const drop of remaining.slice(5)) {
            delEx.run(drop.id);
            stats.phaseD.excessPruned++;
          }
        }
      }
    } else {
      // Dry-run estimate for pruning
      for (const hw of uniqueDeckWords) {
        const list = exRows.filter((e) => (typoAfterMap.get(e.headword) || e.headword) === hw && !(/\{|\}|COLLOINEXA/.test(e.sentence) || /^\s*\(\s*=/.test(e.sentence) || !(e.sentence_cn || '').trim() || e.id === 24914));
        const realCnt = list.filter((e) => isRealSentence(cleanSentenceEn(e.sentence, e.id))).length + (onlineResults.get(hw)?.examples?.length || 0);
        let remain = list.length + (onlineResults.get(hw)?.examples?.length || 0);
        if (realCnt >= 2) {
          const nonReal = list.filter((e) => {
            const s = cleanSentenceEn(e.sentence, e.id);
            return !isRealSentence(s) || /^\s*(?:\.\.\.|…)/.test(s);
          }).length;
          const drop = Math.min(nonReal, Math.max(0, remain - 2));
          stats.phaseD.phrasesPruned += drop;
          remain -= drop;
        }
        if (remain > 5) stats.phaseD.excessPruned += remain - 5;
      }
    }
  };

  if (DRY) applyAll();
  else db.transaction(applyAll)();

  console.log(`\n=== ${DRY ? 'DRY RUN ' : ''}全库数据清洗结果 ===`);
  console.log(JSON.stringify(stats, null, 2));
})();
