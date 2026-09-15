#!/usr/bin/env node
// Import ECDICT CSV (https://github.com/skywind3000/ECDICT) into SQLite.
// Usage: node scripts/import-ecdict.js [path/to/ecdict.csv]
//   without args: downloads the mini dictionary (~10k common words) automatically
const fs = require('fs');
const path = require('path');
const https = require('https');
const db = require('../server/db');

const CSV_PATH = process.argv[2];
const MINI_URL = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.mini.csv';

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const get = (u) =>
      https.get(u, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return get(res.headers.location);
        }
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
      }).on('error', reject);
    get(url);
    file.on('error', reject);
  });
}

// minimal CSV line parser supporting quoted fields with embedded commas/newlines
function parseLine(line) {
  const fields = [];
  let cur = '', inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { fields.push(cur); cur = ''; }
    else cur += c;
  }
  fields.push(cur);
  return fields;
}

async function main() {
  let csvPath = CSV_PATH;
  if (!csvPath) {
    csvPath = path.join(__dirname, '..', 'data', 'ecdict.mini.csv');
    if (!fs.existsSync(csvPath)) {
      console.log('未指定词库文件，正在下载 ECDICT 精简版（约 10 万常用词）...');
      await download(MINI_URL, csvPath);
      console.log('下载完成:', csvPath);
    }
  }
  if (!fs.existsSync(csvPath)) {
    console.error('文件不存在:', csvPath);
    console.error('用法: node scripts/import-ecdict.js /path/to/ecdict.csv');
    console.error('完整版下载: https://github.com/skywind3000/ECDICT/releases (ecdict-csv.7z)');
    process.exit(1);
  }

  // 合并导入：词书释义优先保留，ECDICT 只补缺的词；lemmas 全量重建
  db.exec('DELETE FROM lemmas;');
  const insDict = db.prepare(`
    INSERT OR IGNORE INTO dictionary_cn (headword, phonetic, translation, pos, tag, frequency)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const insLemma = db.prepare('INSERT OR REPLACE INTO lemmas (form, lemma) VALUES (?, ?)');

  // exchange keys: p=过去式 d=过去分词 i=现在分词 3=三单 r=比较级 t=最高级 s=复数
  const FORM_KEYS = new Set(['p', 'd', 'i', '3', 'r', 't', 's']);

  const rl = require('readline').createInterface({
    input: fs.createReadStream(csvPath),
    crlfDelay: Infinity,
  });

  let header = null, count = 0, lemmaCount = 0;
  let batch = [];
  const BATCH_SIZE = 5000;

  const flush = () => {
    if (!batch.length) return;
    db.transaction(() => batch.forEach((fn) => fn()))();
    batch = [];
  };

  console.time('导入耗时');
  for await (let raw of rl) {
    raw = raw.trim();
    if (!raw) continue;
    const f = parseLine(raw);
    if (!header) {
      header = f.map((s) => s.toLowerCase());
      continue;
    }
    const row = Object.fromEntries(header.map((h, i) => [h, f[i] || '']));
    const word = row.word?.toLowerCase().trim();
    if (!word || !word.match(/^[\w'-]+$/) || !row.translation) continue;

    batch.push(() => insDict.run(
      word, row.phonetic || null, row.translation || null,
      row.pos || null, row.tag || null, Number(row.frq) || 0
    ));
    count++;

    if (row.exchange) {
      for (const pair of row.exchange.split('/')) {
        const [k, v] = pair.split(':');
        if (k && v && FORM_KEYS.has(k)) {
          batch.push(() => insLemma.run(v.toLowerCase(), word));
          lemmaCount++;
        }
      }
    }
    if (batch.length >= BATCH_SIZE) flush();
  }
  flush();

  console.timeEnd('导入耗时');
  console.log(`✓ 已导入 ${count} 个词条, ${lemmaCount} 条词形变化映射`);
  console.log('提示: 完整版(77万词条)可从 https://github.com/skywind3000/ECDICT/releases 下载后重新运行本脚本');
}

main().catch((e) => { console.error(e); process.exit(1); });
