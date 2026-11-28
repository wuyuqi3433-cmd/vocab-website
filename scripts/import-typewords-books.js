#!/usr/bin/env node
// 导入 TypeWords 同源 kajweb/dict 7 个考试词库（GMAT/GRE/SAT/TOEFL/考研/专四/专八）
// 用法:
//   node scripts/import-typewords-books.js --dry   # 只读演练，不写库
//   node scripts/import-typewords-books.js         # 正式导入（须先停服务并备份！）

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { cleanTranslation } = require('./translation-clean');
const { cleanCn } = require('./youdao-extra');

const DRY = process.argv.includes('--dry');
const ROOT = path.join(__dirname, '..');
const BOOKS_DIR = path.join(ROOT, 'data', 'books');
const DB_PATH = path.join(ROOT, 'data', 'vocab.db');

const BOOKS = [
  {
    file: 'GMAT_3.json',
    name: 'GMAT 词汇',
    description: '新东方 GMAT 词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'GRE_3.json',
    name: 'GRE 词汇',
    description: '新东方 GRE 词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'SAT_3.json',
    name: 'SAT 词汇',
    description: '新东方 SAT 词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'TOEFL_3.json',
    name: 'TOEFL 词汇',
    description: '新东方 TOEFL 词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'KaoYan_3.json',
    name: '考研英语词汇',
    description: '新东方考研完整词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'Level4luan_2.json',
    name: '专四词汇（TEM-4）',
    description: '英语专业四级核心词汇（来源 TypeWords / kajweb）',
  },
  {
    file: 'Level8luan_2.json',
    name: '专八词汇（TEM-8）',
    description: '英语专业八级核心词汇（来源 TypeWords / kajweb）',
  },
];

const ACCENT_MAP = [
  [/[éêèë]/gi, 'e'],
  [/[àâáä]/gi, 'a'],
  [/[ç]/gi, 'c'],
  [/[îïíì]/gi, 'i'],
  [/[ôöóò]/gi, 'o'],
  [/[ùûüú]/gi, 'u'],
  [/[ÿý]/gi, 'y'],
  [/[ñ]/gi, 'n'],
];

function normalizeHeadword(raw) {
  let s = String(raw || '').trim();
  for (const [re, rep] of ACCENT_MAP) s = s.replace(re, rep);
  s = s.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s || s.length > 60 || !/[a-z]/.test(s)) return '';
  return s;
}

const decodeEntities = (s) => String(s || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'");

const DOTTED_ABBR_RE = /\b(?:[A-Za-z]\.){2,}|(?:www\.[A-Za-z0-9-]+|\.(?:com|org|net|edu|gov))\b/;

function cleanSentenceEn(raw) {
  let s = decodeEntities(raw)
    .replace(/\u00ad/g, '')
    .replace(/[\u00a0\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g, ' ');

  s = s.replace(/\s*\(\s*=\s*[^)]*\)\s*/g, (match, offset, str) => {
    const before = offset > 0 ? str[offset - 1] : '';
    const after = str[offset + match.length] || '';
    if (!before) return '';
    if (!after || /^[,.;:!?'"”’)\]]/.test(after)) return '';
    return ' ';
  });

  s = s.replace(/，/g, ', ').replace(/﹣/g, '-').replace(/˚/g, '°');
  s = s.replace(/\s+([,.;:!?])/g, '$1');
  s = s.replace(/([A-Za-z.])([,;:])([A-Za-z])/g, '$1$2 $3');
  s = s.replace(/\b([A-Za-z]{2,})\.([A-Z][a-z]{0,})\b/g, (m, a, b) => {
    if (/^(?:Ph|Dr|Mr|Ms|St|Co|No|vs|etc)$/i.test(a)) return m;
    return `${a}. ${b}`;
  });
  if (DOTTED_ABBR_RE.test(s)) {
    s = s.replace(/D\.\s+C\./g, 'D.C.').replace(/L\.\s+M\.:/g, 'L.M.:').replace(/U\.\s+S\./g, 'U.S.');
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}

function cleanSentenceCn(raw) {
  return decodeEntities(raw)
    .replace(/[\u00a0\u2000-\u200f\u202f\u205f\u3000\ufeff]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isRealSentence(s) {
  if (!s) return false;
  const t = s.trim();
  if (/\{|\}|COLLOINEXA/.test(t)) return false;
  if (!/[.!?]["'”’)\]]*$/.test(t)) return false;
  return t.split(/\s+/).length >= 5;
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

function parseBookEntries(filePath) {
  const rawLines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  try {
    const parsed = JSON.parse(rawLines.join('\n'));
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (_) {
    return rawLines.filter(Boolean).map((line) => JSON.parse(line));
  }
}

function buildDictPayload(c) {
  const transArr = Array.isArray(c.trans) ? c.trans : [];
  const rawLines = transArr
    .map((t) => {
      const cn = String(t.tranCn || '').trim();
      if (!cn) return '';
      return t.pos ? `${t.pos}. ${cn}` : cn;
    })
    .filter(Boolean);

  let translation = cleanTranslation(rawLines.join('\n'));
  if (!translation && rawLines.length) {
    // 若严格清洗过滤掉全部内容，回退为保留原始中文释义（去标记）
    translation = transArr
      .map((t) => cleanCn(t.tranCn || ''))
      .filter(Boolean)
      .join('；');
  }
  const phonetic = String(c.usphone || c.ukphone || '').trim() || null;
  const pos = transArr.map((t) => String(t.pos || '').trim()).filter(Boolean).join(',');
  return { phonetic, translation, pos };
}

function main() {
  for (const book of BOOKS) {
    const p = path.join(BOOKS_DIR, book.file);
    if (!fs.existsSync(p)) {
      console.error(`缺少词书文件: ${p}`);
      process.exit(1);
    }
  }

  const db = new Database(DB_PATH, { readonly: DRY });
  if (!DRY) db.pragma('foreign_keys = ON');

  // 预加载内存索引，保证干跑与写入都能高效判断已有状态
  const dictMap = new Map();
  for (const r of db.prepare('SELECT headword, phonetic, translation, pos FROM dictionary_cn').all()) {
    dictMap.set(r.headword, {
      phonetic: (r.phonetic || '').trim(),
      translation: (r.translation || '').trim(),
      pos: (r.pos || '').trim(),
    });
  }

  const learnedSet = new Set(
    db.prepare(`
      SELECT DISTINCT w.headword FROM cards c
      JOIN words w ON w.id = c.word_id
      WHERE c.repetitions > 0
    `).all().map((r) => r.headword)
  );

  const exMap = new Map(); // headword -> Set(lowercase sentences)
  for (const r of db.prepare('SELECT headword, sentence FROM word_examples').all()) {
    if (!exMap.has(r.headword)) exMap.set(r.headword, new Set());
    exMap.get(r.headword).add(r.sentence.toLowerCase());
  }

  const phraseCountMap = new Map();
  for (const r of db.prepare('SELECT headword, COUNT(*) AS cnt FROM word_phrases GROUP BY headword').all()) {
    phraseCountMap.set(r.headword, r.cnt);
  }

  // 准备写入语句（仅非 DRY 时编译）
  const stmts = DRY ? null : {
    insDeck: db.prepare('INSERT OR IGNORE INTO decks (name, description) VALUES (?, ?)'),
    getDeck: db.prepare('SELECT id, description FROM decks WHERE name = ?'),
    updDeckDesc: db.prepare("UPDATE decks SET description = ? WHERE id = ? AND (description IS NULL OR trim(description) = '')"),
    insWord: db.prepare('INSERT OR IGNORE INTO words (deck_id, headword) VALUES (?, ?)'),
    getWord: db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?'),
    getCardByWord: db.prepare('SELECT id FROM cards WHERE word_id = ?'),
    insCard: db.prepare('INSERT INTO cards (word_id) VALUES (?)'),
    getSiblingCard: db.prepare(`
      SELECT c.* FROM cards c JOIN words w ON w.id = c.word_id
      WHERE w.headword = ? AND w.deck_id != ? AND c.repetitions > 0
      ORDER BY c.last_reviewed DESC LIMIT 1
    `),
    copySiblingCard: db.prepare(`
      UPDATE cards SET ease_factor=?, interval_days=?, repetitions=?, due_date=?,
        last_reviewed=?, lapses=?, fsrs_stability=?, fsrs_difficulty=?, starred=?
      WHERE id = ?
    `),
    upsertDict: db.prepare(`
      INSERT INTO dictionary_cn (headword, phonetic, translation, pos)
      VALUES (@headword, @phonetic, @translation, @pos)
      ON CONFLICT(headword) DO UPDATE SET
        phonetic = COALESCE(NULLIF(dictionary_cn.phonetic,''), excluded.phonetic),
        translation = COALESCE(NULLIF(dictionary_cn.translation,''), excluded.translation),
        pos = COALESCE(NULLIF(dictionary_cn.pos,''), excluded.pos)
    `),
    insExample: db.prepare('INSERT OR IGNORE INTO word_examples (headword, sentence, sentence_cn) VALUES (?, ?, ?)'),
    insPhrase: db.prepare('INSERT OR IGNORE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)'),
    insRelated: db.prepare('INSERT OR IGNORE INTO word_related (headword, kind, pos, word, tran) VALUES (?, ?, ?, ?, ?)'),
  };

  const totals = {
    parsed: 0,
    skippedInvalid: 0,
    wordsInDecks: 0,
    newCards: 0,
    inheritedLearned: 0,
    newDictWords: 0,
    examplesInserted: 0,
    phrasesInserted: 0,
    relatedInserted: 0,
  };
  const allMissingTrans = new Set();
  const allMissingRealEx = new Set();

  const processBook = (book) => {
    const entries = parseBookEntries(path.join(BOOKS_DIR, book.file));
    const stat = {
      name: book.name,
      parsed: entries.length,
      validUnique: 0,
      newCards: 0,
      inheritedLearned: 0,
      freshNew: 0,
      newDictWords: 0,
      examplesInserted: 0,
      phrasesInserted: 0,
      relatedInserted: 0,
      missingTrans: 0,
    };

    let deckId = null;
    const existingInDeck = new Set();
    if (!DRY) {
      stmts.insDeck.run(book.name, book.description);
      const d = stmts.getDeck.get(book.name);
      deckId = d.id;
      if (!d.description) stmts.updDeckDesc.run(book.description, deckId);
      for (const r of db.prepare('SELECT headword FROM words WHERE deck_id = ?').all(deckId)) {
        existingInDeck.add(r.headword);
      }
    } else {
      const d = db.prepare('SELECT id FROM decks WHERE name = ?').get(book.name);
      if (d) {
        deckId = d.id;
        for (const r of db.prepare('SELECT headword FROM words WHERE deck_id = ?').all(deckId)) {
          existingInDeck.add(r.headword);
        }
      }
    }

    const seenInBook = new Set();

    for (const item of entries) {
      const headword = normalizeHeadword(item.headWord);
      if (!headword) {
        totals.skippedInvalid++;
        continue;
      }
      const c = item.content?.word?.content || {};

      // 1. dictionary_cn（仅补缺词或缺失字段，绝不覆盖已有清洗结果）
      const payload = buildDictPayload(c);
      const prevDict = dictMap.get(headword);
      if (payload.translation || payload.phonetic) {
        if (!prevDict) {
          stat.newDictWords++;
          totals.newDictWords++;
          dictMap.set(headword, {
            phonetic: payload.phonetic || '',
            translation: payload.translation || '',
            pos: payload.pos || '',
          });
          if (!DRY) stmts.upsertDict.run({ headword, ...payload });
        } else {
          const needUpdate =
            (!prevDict.phonetic && payload.phonetic) ||
            (!prevDict.translation && payload.translation) ||
            (!prevDict.pos && payload.pos);
          if (needUpdate) {
            if (!prevDict.phonetic && payload.phonetic) prevDict.phonetic = payload.phonetic;
            if (!prevDict.translation && payload.translation) prevDict.translation = payload.translation;
            if (!prevDict.pos && payload.pos) prevDict.pos = payload.pos;
            if (!DRY) stmts.upsertDict.run({ headword, ...payload });
          }
        }
      }

      // 2. words & cards & 跨库进度继承
      if (!seenInBook.has(headword)) {
        seenInBook.add(headword);
        stat.validUnique++;
        const finalDict = dictMap.get(headword);
        if (!finalDict || !finalDict.translation) {
          stat.missingTrans++;
          allMissingTrans.add(headword);
        }

        if (!existingInDeck.has(headword)) {
          stat.newCards++;
          totals.newCards++;
          const isLearnedSibling = learnedSet.has(headword);
          if (isLearnedSibling) {
            stat.inheritedLearned++;
            totals.inheritedLearned++;
          } else {
            stat.freshNew++;
          }

          if (!DRY) {
            stmts.insWord.run(deckId, headword);
            const w = stmts.getWord.get(deckId, headword);
            if (w && !stmts.getCardByWord.get(w.id)) {
              const info = stmts.insCard.run(w.id);
              const sib = stmts.getSiblingCard.get(headword, deckId);
              if (sib) {
                stmts.copySiblingCard.run(
                  sib.ease_factor,
                  sib.interval_days,
                  sib.repetitions,
                  sib.due_date,
                  sib.last_reviewed,
                  sib.lapses,
                  sib.fsrs_stability,
                  sib.fsrs_difficulty,
                  sib.starred ? 1 : 0,
                  info.lastInsertRowid
                );
              }
            }
          }
          existingInDeck.add(headword);
        }
      }

      // 3. word_examples（严格过滤完整句+中文，且单词总上限 5 条）
      if (!exMap.has(headword)) exMap.set(headword, new Set());
      const curExSet = exMap.get(headword);
      if (curExSet.size < 5) {
        const candidates = [];
        const candSeen = new Set();
        for (const s of c.sentence?.sentences || []) {
          const en = cleanSentenceEn(s.sContent);
          const cn = cleanSentenceCn(s.sCn);
          if (!isRealSentence(en) || !cn || !/[\u4e00-\u9fff]/.test(cn)) continue;
          const low = en.toLowerCase();
          if (curExSet.has(low) || candSeen.has(low)) continue;
          candSeen.add(low);
          candidates.push({ sentence: en, sentence_cn: cn, score: scoreExample({ sentence: en, sentence_cn: cn }, headword) });
        }
        candidates.sort((a, b) => b.score - a.score);
        const room = 5 - curExSet.size;
        for (const ex of candidates.slice(0, room)) {
          curExSet.add(ex.sentence.toLowerCase());
          stat.examplesInserted++;
          totals.examplesInserted++;
          if (!DRY) stmts.insExample.run(headword, ex.sentence, ex.sentence_cn);
        }
      }
      if (exMap.get(headword).size === 0) allMissingRealEx.add(headword);
      else allMissingRealEx.delete(headword);

      // 4. word_phrases（最多 8 条）
      const curPhrases = phraseCountMap.get(headword) || 0;
      if (curPhrases < 8) {
        let addedP = 0;
        const pSeen = new Set();
        for (const p of c.phrase?.phrases || []) {
          if (curPhrases + addedP >= 8) break;
          const phrase = String(p.pContent || '').replace(/\s+/g, ' ').trim();
          const tran = cleanCn(p.pCn || '');
          if (!phrase || !tran || phrase.length > 100) continue;
          const low = phrase.toLowerCase();
          if (pSeen.has(low)) continue;
          pSeen.add(low);
          if (!DRY) {
            const r = stmts.insPhrase.run(headword, phrase, tran);
            if (r.changes) {
              addedP++;
              stat.phrasesInserted++;
              totals.phrasesInserted++;
            }
          } else {
            addedP++;
            stat.phrasesInserted++;
            totals.phrasesInserted++;
          }
        }
        if (addedP) phraseCountMap.set(headword, curPhrases + addedP);
      }

      // 5. word_related（同根词 + 同义词）
      for (const r of c.relWord?.rels || []) {
        for (const x of r.words || []) {
          const rw = normalizeHeadword(x.hwd);
          if (!rw || rw === headword) continue;
          const tran = cleanCn(x.tran || '');
          if (!DRY) {
            const res = stmts.insRelated.run(headword, 'relative', String(r.pos || '').trim(), rw, tran);
            if (res.changes) { stat.relatedInserted++; totals.relatedInserted++; }
          } else {
            stat.relatedInserted++; totals.relatedInserted++;
          }
        }
      }
      for (const s of c.syno?.synos || []) {
        for (const x of s.hwds || []) {
          const sw = normalizeHeadword(x.w);
          if (!sw || sw === headword) continue;
          const tran = cleanCn(s.tran || '');
          if (!DRY) {
            const res = stmts.insRelated.run(headword, 'synonym', String(s.pos || '').trim(), sw, tran);
            if (res.changes) { stat.relatedInserted++; totals.relatedInserted++; }
          } else {
            stat.relatedInserted++; totals.relatedInserted++;
          }
        }
      }
    }

    totals.parsed += stat.parsed;
    totals.wordsInDecks += stat.validUnique;
    return stat;
  };

  console.log(DRY ? '=== [DRY RUN] 只读演练模式 ===' : '=== 正式写入数据库模式 ===');
  const results = DRY ? BOOKS.map(processBook) : db.transaction(() => BOOKS.map(processBook))();

  for (const r of results) {
    console.log(
      `✓ ${r.name}: 解析 ${r.parsed} / 去重有效 ${r.validUnique} | 新增卡 ${r.newCards}（继承已学 ${r.inheritedLearned}, 纯新词 ${r.freshNew}）| 新词典 ${r.newDictWords} | 新例句 ${r.examplesInserted} | 新短语 ${r.phrasesInserted} | 关联词 ${r.relatedInserted} | 缺释义 ${r.missingTrans}`
    );
  }
  console.log('--- 合计 ---');
  console.log(JSON.stringify({
    dry: DRY,
    ...totals,
    distinctMissingTranslation: allMissingTrans.size,
    missingTranslationSample: [...allMissingTrans].slice(0, 20),
    distinctZeroExampleWords: allMissingRealEx.size,
  }, null, 2));
}

main();
