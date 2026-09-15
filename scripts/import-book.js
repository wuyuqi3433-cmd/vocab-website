#!/usr/bin/env node
// Import exam word book JSON (NDJSON, one word per line) from kajweb/dict style exports.
// Usage: node scripts/import-book.js <book.json> [词库名称]
const fs = require('fs');
const path = require('path');
const db = require('../server/db');
const { cleanTranslation } = require('./translation-clean');

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('用法: node scripts/import-book.js <wordbook.json> [词库名称]');
  process.exit(1);
}

const raw = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
let words;
try {
  // try whole-file JSON first
  const parsed = JSON.parse(raw.join('\n'));
  words = Array.isArray(parsed) ? parsed : [parsed];
} catch (_) {
  words = raw.filter(Boolean).map((l) => JSON.parse(l));
}
console.log(`解析到 ${words.length} 个词条`);

const deckName = process.argv[3] || path.basename(file).replace(/\.json$/i, '');

const insDeck = db.prepare('INSERT OR IGNORE INTO decks (name) VALUES (?)');
const getDeck = db.prepare('SELECT id FROM decks WHERE name = ?');
insDeck.run(deckName);
const deckId = getDeck.get(deckName).id;

const insWord = db.prepare('INSERT OR IGNORE INTO words (deck_id, headword) VALUES (?, ?)');
const getWord = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?');
const insCard = db.prepare('INSERT OR IGNORE INTO cards (word_id) VALUES (?)');

const upsertDict = db.prepare(`
  INSERT INTO dictionary_cn (headword, phonetic, translation, pos)
  VALUES (@headword, @phonetic, @translation, @pos)
  ON CONFLICT(headword) DO UPDATE SET
    phonetic = COALESCE(excluded.phonetic, dictionary_cn.phonetic),
    translation = COALESCE(NULLIF(dictionary_cn.translation,''), excluded.translation),
    pos = COALESCE(NULLIF(excluded.pos,''), dictionary_cn.pos)`);

const insExample = db.prepare(`
  INSERT OR IGNORE INTO word_examples (headword, sentence, sentence_cn) VALUES (?, ?, ?)`);

const insRelated = db.prepare(`
  INSERT OR IGNORE INTO word_related (headword, kind, pos, word, tran) VALUES (?, ?, ?, ?, ?)`);

const tx = db.transaction(() => {
  let imported = 0, withExamples = 0, related = 0;
  for (const item of words) {
    const headword = (item.headWord || '').toLowerCase().trim();
    if (!headword) continue;
    const c = item.content?.word?.content || {};

    const trans = (c.trans || [])
      .map((t) => (t.pos ? `${t.pos}. ${t.tranCn}` : t.tranCn))
      .filter(Boolean);
    const phonetic = c.usphone || c.ukphone || null;
    if (trans.length || phonetic) {
      upsertDict.run({
        headword,
        phonetic,
        translation: cleanTranslation(trans.join('\n')),
        pos: (c.trans || []).map((t) => t.pos).filter(Boolean).join(','),
      });
    }

    insWord.run(deckId, headword);
    const w = getWord.get(deckId, headword);
    if (w) { insCard.run(w.id); imported++; }

    for (const s of c.sentence?.sentences || []) {
      if (s.sContent) {
        insExample.run(headword, s.sContent, s.sCn || null);
        withExamples++;
      }
    }

    for (const r of c.relWord?.rels || []) {
      for (const x of r.words || []) {
        if (x.hwd) {
          insRelated.run(headword, 'relative', r.pos || '', x.hwd.toLowerCase(), (x.tran || '').trim());
          related++;
        }
      }
    }
    for (const s of c.syno?.synos || []) {
      for (const x of s.hwds || []) {
        if (x.w) {
          insRelated.run(headword, 'synonym', s.pos || '', x.w.toLowerCase(), (s.tran || '').trim());
          related++;
        }
      }
    }
  }
  return { imported, withExamples, related };
});

const r = tx();
console.log(`✓ 词库「${deckName}」(id=${deckId}): 导入 ${r.imported} 词, ${r.withExamples} 条例句, ${r.related} 条同根/近义词`);
