#!/usr/bin/env node
// 全库单词详情回填脚本（方案 B）：
//   目标范围：
//     1. words 中缺少有效完整例句的词（0 例句，或仅有短语/无中译）
//     2. words 中缺少近义词的词（覆盖全部无任何 word_related 的词）
//     3. 所有自建词库（decks.is_system = 0）中缺少同根词的词
//   顺带写入同一有道 jsonapi 响应中的：短语搭配、词源、缺失音标。
//   严禁修改 dictionary_cn.translation！
//
// 用法：
//   node scripts/backfill-word-details.js --fetch [--cache <path>] [--limit <n>]   # 仅拉取/续传缓存
//   node scripts/backfill-word-details.js --dry   [--cache <path>]                 # 只读演练 + 统计
//   node scripts/backfill-word-details.js         [--cache <path>]                 # 正式事务写库（须先停服务并备份！）

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const Database = require('better-sqlite3');
const { parseFullDetails, isRealSentence } = require('./youdao-extra');

const args = process.argv.slice(2);
const FETCH_ONLY = args.includes('--fetch');
const DRY = args.includes('--dry');
const cacheIdx = args.indexOf('--cache');
const CACHE_PATH = cacheIdx >= 0 && args[cacheIdx + 1]
  ? path.resolve(args[cacheIdx + 1])
  : path.join(__dirname, '..', 'data', 'youdao-details-cache.ndjson');
const limitIdx = args.indexOf('--limit');
const LIMIT = limitIdx >= 0 && Number(args[limitIdx + 1]) > 0 ? Math.floor(Number(args[limitIdx + 1])) : 0;

const DB_PATH = path.join(__dirname, '..', 'data', 'vocab.db');

function collectTargets(db) {
  const allWords = db.prepare('SELECT DISTINCT headword FROM words ORDER BY headword').all().map((r) => r.headword);
  const customDeckWords = new Set(
    db.prepare(`
      SELECT DISTINCT w.headword FROM words w
      JOIN decks d ON d.id = w.deck_id
      WHERE d.is_system = 0
    `).all().map((r) => r.headword)
  );

  const exByHw = new Map();
  for (const r of db.prepare('SELECT headword, sentence, sentence_cn FROM word_examples').all()) {
    if (!exByHw.has(r.headword)) exByHw.set(r.headword, []);
    exByHw.get(r.headword).push(r);
  }
  const hasRealEx = new Set();
  for (const [hw, arr] of exByHw) {
    if (arr.some((e) => isRealSentence(e.sentence) && (e.sentence_cn || '').trim())) {
      hasRealEx.add(hw);
    }
  }
  const hasSyn = new Set(
    db.prepare("SELECT DISTINCT headword FROM word_related WHERE kind = 'synonym'").all().map((r) => r.headword)
  );
  const hasRel = new Set(
    db.prepare("SELECT DISTINCT headword FROM word_related WHERE kind = 'relative'").all().map((r) => r.headword)
  );

  const targets = [];
  let missRealEx = 0, missSyn = 0, customMissRel = 0;
  for (const w of allWords) {
    const mEx = !hasRealEx.has(w);
    const mSyn = !hasSyn.has(w);
    const mCustomRel = customDeckWords.has(w) && !hasRel.has(w);
    if (mEx) missRealEx++;
    if (mSyn) missSyn++;
    if (mCustomRel) customMissRel++;
    if (mEx || mSyn || mCustomRel) targets.push(w);
  }
  return {
    allWordsCount: allWords.length,
    targets: LIMIT > 0 ? targets.slice(0, LIMIT) : targets,
    counts: { missRealEx, missSyn, customMissRel, union: targets.length },
  };
}

async function loadCache(cachePath) {
  const map = new Map();
  if (!fs.existsSync(cachePath)) return map;
  const rl = readline.createInterface({
    input: fs.createReadStream(cachePath, 'utf8'),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && obj.w) map.set(obj.w, obj);
    } catch { /* ignore broken tail line */ }
  }
  return map;
}

async function fetchOne(word, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) {
        if (attempt === retries) return { w: word, ok: false, status: r.status };
        await new Promise((res) => setTimeout(res, 250 * (attempt + 1)));
        continue;
      }
      const j = await r.json();
      const entry = j.ec?.word?.[0];
      const details = parseFullDetails(j, word);
      return {
        w: word,
        ok: true,
        usphone: String(entry?.usphone || '').trim(),
        ukphone: String(entry?.ukphone || '').trim(),
        examples: details.examples,
        related: details.related,
        phrases: details.phrases.slice(0, 8),
        etymology: details.etymology || '',
      };
    } catch (e) {
      if (attempt === retries) return { w: word, ok: false, err: String(e.message || e) };
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1)));
    }
  }
  return { w: word, ok: false };
}

async function runFetch(targets, counts) {
  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  const existing = await loadCache(CACHE_PATH);
  const todo = targets.filter((w) => !existing.get(w)?.ok);
  console.log(`目标统计: ${JSON.stringify(counts)}`);
  console.log(`待拉取词数: ${todo.length} / 目标总数: ${targets.length}（缓存已命中 ok: ${targets.length - todo.length}）`);
  if (!todo.length) return;

  const outStream = fs.createWriteStream(CACHE_PATH, { flags: 'a' });
  let idx = 0, done = 0, okCnt = 0, failCnt = 0;
  const t0 = Date.now();
  const CONCURRENCY = 12;
  let writeBuf = [];
  const flush = () => {
    if (!writeBuf.length) return;
    outStream.write(writeBuf.join('\n') + '\n');
    writeBuf = [];
  };

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (idx < todo.length) {
      const w = todo[idx++];
      const rec = await fetchOne(w);
      writeBuf.push(JSON.stringify(rec));
      if (rec.ok) okCnt++;
      else failCnt++;
      done++;
      if (writeBuf.length >= 50) flush();
      if (done % 500 === 0 || done === todo.length) {
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        const rate = (done / Math.max(0.1, Number(sec))).toFixed(1);
        console.log(`  进度: ${done}/${todo.length} | ok=${okCnt} fail=${failCnt} | ${sec}s (${rate}词/s)`);
      }
    }
  });
  await Promise.all(workers);
  flush();
  await new Promise((resolve) => outStream.end(resolve));
  console.log(`✓ 缓存拉取完成: ${CACHE_PATH} (新增 ok=${okCnt}, fail=${failCnt})`);
  if (failCnt > Math.max(50, todo.length * 0.1)) {
    console.error(`⚠️ 失败率过高 (${failCnt}/${todo.length})，请排查网络或限流后续传。`);
    process.exit(2);
  }
}

async function main() {
  const db = new Database(DB_PATH, { readonly: FETCH_ONLY || DRY });
  const { targets, counts } = collectTargets(db);

  if (FETCH_ONLY) {
    await runFetch(targets, counts);
    db.close();
    return;
  }

  console.log(`=== ${DRY ? '[DRY RUN] 只读演练' : '正式事务写库'} ===`);
  console.log(`缓存路径: ${CACHE_PATH}`);
  console.log(`目标统计: ${JSON.stringify(counts)}`);

  const cacheMap = await loadCache(CACHE_PATH);

  // 预加载当前状态
  const exMap = new Map(); // hw -> { total, real, lowerSet }
  for (const r of db.prepare('SELECT headword, sentence, sentence_cn FROM word_examples').all()) {
    if (!exMap.has(r.headword)) exMap.set(r.headword, { total: 0, real: 0, lowerSet: new Set() });
    const entry = exMap.get(r.headword);
    entry.total++;
    entry.lowerSet.add(r.sentence.toLowerCase());
    if (isRealSentence(r.sentence) && (r.sentence_cn || '').trim()) entry.real++;
  }

  const relSet = new Set(); // `${hw}\t${kind}\t${word}`
  const synWordsBefore = new Set();
  const relWordsBefore = new Set();
  for (const r of db.prepare('SELECT headword, kind, word FROM word_related').all()) {
    relSet.add(`${r.headword}\t${r.kind}\t${r.word}`);
    if (r.kind === 'synonym') synWordsBefore.add(r.headword);
    else relWordsBefore.add(r.headword);
  }

  const phraseMap = new Map(); // hw -> Set(phrase)
  for (const r of db.prepare('SELECT headword, phrase FROM word_phrases').all()) {
    if (!phraseMap.has(r.headword)) phraseMap.set(r.headword, new Set());
    phraseMap.get(r.headword).add(r.phrase);
  }

  const etymSet = new Set(db.prepare('SELECT headword FROM word_etymology').all().map((r) => r.headword));
  const phoneticEmptySet = new Set(
    db.prepare("SELECT headword FROM dictionary_cn WHERE phonetic IS NULL OR trim(phonetic) = ''").all().map((r) => r.headword)
  );

  const stmts = DRY ? null : {
    insEx: db.prepare('INSERT OR IGNORE INTO word_examples (headword, sentence, sentence_cn) VALUES (?, ?, ?)'),
    insRel: db.prepare('INSERT OR IGNORE INTO word_related (headword, kind, pos, word, tran) VALUES (?, ?, ?, ?, ?)'),
    insPhr: db.prepare('INSERT OR IGNORE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)'),
    insEtym: db.prepare("INSERT INTO word_etymology (headword, content, source, fetched_at) VALUES (?, ?, 'youdao', datetime('now','localtime')) ON CONFLICT(headword) DO NOTHING"),
    updPhonetic: db.prepare("UPDATE dictionary_cn SET phonetic = ? WHERE headword = ? AND (phonetic IS NULL OR trim(phonetic) = '')"),
  };

  const stats = {
    cacheHitOk: 0,
    cacheMiss: 0,
    exWordsAdded: 0,
    exInserted: 0,
    synWordsAdded: 0,
    synInserted: 0,
    relWordsAdded: 0,
    relInserted: 0,
    phrWordsAdded: 0,
    phrInserted: 0,
    etymInserted: 0,
    phoneticFilled: 0,
    emptyTranSkipped: 0,
  };
  const samples = [];

  const applyOne = (hw) => {
    const rec = cacheMap.get(hw);
    if (!rec || !rec.ok) {
      stats.cacheMiss++;
      return;
    }
    stats.cacheHitOk++;

    const exAdded = [];
    const relAdded = [];
    const phrAdded = [];
    let etymAdded = false;
    let phAdded = false;

    // 1. 例句：有效完整句 < 3 且总例句 < 5
    const curEx = exMap.get(hw) || { total: 0, real: 0, lowerSet: new Set() };
    const exQuota = Math.min(Math.max(0, 3 - curEx.real), Math.max(0, 5 - curEx.total));
    if (exQuota > 0 && Array.isArray(rec.examples)) {
      for (const ex of rec.examples) {
        if (exAdded.length >= exQuota) break;
        const sent = String(ex?.sentence || '').trim();
        const cn = String(ex?.sentence_cn || '').trim();
        if (!sent || !cn || !isRealSentence(sent)) continue;
        const lower = sent.toLowerCase();
        if (curEx.lowerSet.has(lower)) continue;
        curEx.lowerSet.add(lower);
        curEx.total++;
        curEx.real++;
        if (!DRY) stmts.insEx.run(hw, sent, cn);
        exAdded.push({ sentence: sent, sentence_cn: cn });
      }
      exMap.set(hw, curEx);
      if (exAdded.length) {
        stats.exWordsAdded++;
        stats.exInserted += exAdded.length;
      }
    }

    // 2. 近义词 / 同根词（严格跳过空 tran）
    let addedSynForWord = 0;
    let addedRelForWord = 0;
    const hadSyn = synWordsBefore.has(hw);
    const hadRel = relWordsBefore.has(hw);
    if (Array.isArray(rec.related)) {
      for (const r of rec.related) {
        const rw = String(r?.word || '').trim();
        const rt = String(r?.tran || '').trim();
        const kind = r?.kind === 'synonym' ? 'synonym' : 'relative';
        if (!rw || !rt) {
          stats.emptyTranSkipped++;
          continue;
        }
        const key = `${hw}\t${kind}\t${rw}`;
        if (relSet.has(key)) continue;
        relSet.add(key);
        if (!DRY) stmts.insRel.run(hw, kind, String(r.pos || ''), rw, rt);
        relAdded.push({ kind, pos: r.pos || '', word: rw, tran: rt });
        if (kind === 'synonym') {
          addedSynForWord++;
          synWordsBefore.add(hw);
        } else {
          addedRelForWord++;
          relWordsBefore.add(hw);
        }
      }
    }
    if (addedSynForWord) {
      stats.synInserted += addedSynForWord;
      if (!hadSyn) stats.synWordsAdded++;
    }
    if (addedRelForWord) {
      stats.relInserted += addedRelForWord;
      if (!hadRel) stats.relWordsAdded++;
    }

    // 3. 短语搭配：当前 < 8 时补至最多 8 条
    const curPhr = phraseMap.get(hw) || new Set();
    const phrQuota = Math.max(0, 8 - curPhr.size);
    if (phrQuota > 0 && Array.isArray(rec.phrases)) {
      for (const p of rec.phrases) {
        if (phrAdded.length >= phrQuota) break;
        const phrase = String(p?.p || '').trim();
        if (!phrase || curPhr.has(phrase)) continue;
        curPhr.add(phrase);
        if (!DRY) stmts.insPhr.run(hw, phrase, String(p.t || ''));
        phrAdded.push({ p: phrase, t: p.t || '' });
      }
      phraseMap.set(hw, curPhr);
      if (phrAdded.length) {
        stats.phrWordsAdded++;
        stats.phrInserted += phrAdded.length;
      }
    }

    // 4. 词源
    if (rec.etymology && !etymSet.has(hw)) {
      etymSet.add(hw);
      if (!DRY) stmts.insEtym.run(hw, String(rec.etymology));
      stats.etymInserted++;
      etymAdded = true;
    }

    // 5. 缺失音标补全
    const ph = String(rec.usphone || rec.ukphone || '').trim();
    if (ph && phoneticEmptySet.has(hw)) {
      phoneticEmptySet.delete(hw);
      if (!DRY) stmts.updPhonetic.run(ph, hw);
      stats.phoneticFilled++;
      phAdded = true;
    }

    if (samples.length < 10 && exAdded.length && relAdded.length) {
      samples.push({
        hw,
        ex: exAdded[0],
        synCount: addedSynForWord,
        relCount: addedRelForWord,
        phrCount: phrAdded.length,
        etymAdded,
        phAdded,
      });
    }
  };

  if (DRY) {
    for (const hw of targets) applyOne(hw);
  } else {
    const tx = db.transaction(() => {
      for (const hw of targets) applyOne(hw);
    });
    tx();
  }

  console.log('\n--- 增量统计 ---');
  console.log(JSON.stringify(stats, null, 2));

  console.log('\n--- 样例预览（最多 10 个） ---');
  for (const s of samples) {
    console.log(`  ${s.hw} | +syn=${s.synCount} +rel=${s.relCount} +phr=${s.phrCount} etym=${s.etymAdded} ph=${s.phAdded}`);
    console.log(`    EN: ${s.ex.sentence}`);
    console.log(`    CN: ${s.ex.sentence_cn}`);
  }

  db.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
