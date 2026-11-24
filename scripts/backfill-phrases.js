#!/usr/bin/env node
// P2-10 短语搭配 + 词源回填（有道公开接口）。
// 用法：
//   node scripts/backfill-phrases.js --dry                # 只统计，不写库
//   node scripts/backfill-phrases.js --limit 20           # 回填 20 个词
//   node scripts/backfill-phrases.js --only-missing       # 跳过已完全有数据的词（默认已跳过）
//   node scripts/backfill-phrases.js --word cancel,hello   # 指定词（便于验收/补漏）
// 注意：批量写入前先停服务；本脚本可重复运行（短语去重、词源只写一次）。
const db = require('../server/db');
const { fetchJson } = require('./youdao-extra');

const argv = process.argv.slice(2);
function argValue(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

const dry = argv.includes('--dry');
const onlyMissing = argv.includes('--only-missing');
const limit = Math.max(1, Math.min(Number(argValue('--limit', '200')) || 200, 1000));
const wordsArg = String(argValue('--word', '')).trim();

function targetWords() {
  if (wordsArg) {
    const seen = new Set();
    return wordsArg.split(',').map((s) => s.trim().toLowerCase()).filter((w) => w && !seen.has(w) && seen.add(w));
  }
  // 默认：有中文释义、且短语/词源未同时齐全的词
  const cond = onlyMissing
    ? `NOT EXISTS (SELECT 1 FROM word_etymology e WHERE e.headword = d.headword)
       AND NOT EXISTS (SELECT 1 FROM word_phrases p WHERE p.headword = d.headword)`
    : `NOT (EXISTS (SELECT 1 FROM word_etymology e WHERE e.headword = d.headword)
       AND EXISTS (SELECT 1 FROM word_phrases p WHERE p.headword = d.headword))`;
  return db.prepare(`
    SELECT d.headword FROM dictionary_cn d
    WHERE d.translation IS NOT NULL AND d.translation != '' AND d.headword GLOB '[A-Za-z]*' AND ${cond}
    ORDER BY d.headword
  `).all().map((r) => r.headword);
}

function countRows(table) {
  try { return db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c; }
  catch (_) { return 0; }
}

async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function fetchWithRetry(hw) {
  // 失败重试 2 次（间隔 1s）；成功但确实无数据也按空结果处理
  for (let attempt = 0; attempt <= 2; attempt++) {
    const data = await fetchJson(hw);
    if (data.phrases.length || data.etymology) return { ok: true, ...data };
    if (attempt < 2) await sleep(1000);
  }
  return { ok: false, phrases: [], etymology: '' };
}

async function main() {
  const all = targetWords();
  const selected = wordsArg ? all.slice(0, limit) : all.slice(0, limit);
  console.log(`有释义且待补的 headword：${all.length} 个；本次预计请求 ${selected.length} 次（limit=${limit}）`);
  console.log(`库里已有：短语 ${countRows('word_phrases')} 行 / 词源 ${countRows('word_etymology')} 条`);
  if (dry) {
    console.log('[dry] 只统计，不写库');
    return;
  }
  if (!selected.length) {
    console.log('没有需要回填的词');
    return;
  }

  const insertPhrase = db.prepare('INSERT OR IGNORE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)');
  const insertEtymology = db.prepare(`
    INSERT INTO word_etymology (headword, content, source, fetched_at)
    VALUES (?, ?, 'youdao', datetime('now','localtime'))
    ON CONFLICT(headword) DO NOTHING
  `);
  const stats = { phrases: 0, etymologies: 0 };
  let batch = [];
  const flush = () => {
    if (!batch.length) return;
    const tx = db.transaction((rows) => {
      for (const row of rows) {
        for (const p of row.phrases) {
          const phrase = String(p.p || '').trim();
          if (!phrase) continue;
          stats.phrases += insertPhrase.run(row.headword, phrase, String(p.t || '')).changes;
        }
        if (row.etymology) stats.etymologies += insertEtymology.run(row.headword, row.etymology).changes;
      }
    });
    tx(batch);
    batch = [];
  };

  let processed = 0, succeeded = 0, failed = 0;
  for (const hw of selected) {
    const data = await fetchWithRetry(hw);
    processed++;
    if (data.ok) {
      succeeded++;
      batch.push({ headword: hw, phrases: data.phrases, etymology: data.etymology });
    } else failed++;
    if (batch.length >= 20) flush();
    if (processed % 20 === 0) {
      flush(); // 先落库再报进度，数字才准确
      console.log(`进度 ${processed}/${selected.length} · 成功 ${succeeded} · 失败 ${failed} · 新增短语 ${stats.phrases} 行 / 词源 ${stats.etymologies} 条`);
    }
  }
  flush();
  console.log(`完成：处理 ${processed}，成功 ${succeeded}，失败 ${failed}，新增短语 ${stats.phrases} 行 / 词源 ${stats.etymologies} 条`);
}

main().catch((e) => {
  console.error('回填失败：', e);
  process.exit(1);
});
