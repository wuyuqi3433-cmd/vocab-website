// P1-6 完整备份 / 恢复：JSON 导出、只读预览、幂等合并、覆盖式恢复 + 导入前自动备份。
// 只导出"学习数据 + 设置"核心表；词典/例句/同根词等可重建数据不在备份内（避免文件过大）。
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../server/db');
const reviewCache = require('../server/review-cache');

const router = express.Router();
const DATA_DIR = path.join(__dirname, '..', 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const CORE_TABLES = ['decks', 'words', 'cards', 'review_log', 'app_settings'];
const OPTIONAL_TABLES = ['wrong_book', 'word_phrases', 'study_time_slices']; // 存在才导出/恢复

function tableExists(name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}
function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}
function dateStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
function tsStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function localNowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function invalidateAllDeckCaches() {
  try {
    for (const row of db.prepare('SELECT id FROM decks').all()) reviewCache.invalidate(row.id);
  } catch (_) { /* ignore */ }
}

// ---------- 导出 ----------
function buildExport() {
  const tables = {};
  for (const name of CORE_TABLES) tables[name] = db.prepare(`SELECT * FROM ${name}`).all();
  for (const name of OPTIONAL_TABLES) {
    if (tableExists(name)) tables[name] = db.prepare(`SELECT * FROM ${name}`).all();
  }
  return {
    version: 1,
    exported_at: new Date().toISOString(),
    app: { name: 'vocab-website' },
    tables,
  };
}

router.get('/backup/export', (req, res) => {
  try {
    const payload = buildExport();
    res.set('Content-Disposition', `attachment; filename="vocab-backup-${dateStamp()}.json"`);
    res.json(payload);
  } catch (e) {
    res.status(500).json({ error: '导出失败：' + e.message });
  }
});

// ---------- 校验 + 预览（只读） ----------
function validatePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '备份内容为空或不是 JSON 对象' };
  if (Number(body.version) !== 1) return { error: '备份版本不受支持（需要 version: 1）' };
  if (!body.app || body.app.name !== 'vocab-website') return { error: '不是本应用的备份文件（app.name 不匹配）' };
  if (!body.tables || typeof body.tables !== 'object') return { error: '备份缺少 tables 数据' };
  for (const name of CORE_TABLES) {
    if (!Array.isArray(body.tables[name])) return { error: `备份缺少必需的表：${name}` };
  }
  return { tables: body.tables };
}

// 预览冲突：全部只读，不写库
function previewConflicts(tables) {
  const deckById = new Map(tables.decks.map((d) => [d.id, d]));
  const wordById = new Map(tables.words.map((w) => [w.id, w]));
  const localDeckByName = new Map(db.prepare('SELECT id, name FROM decks').all().map((r) => [r.name, r.id]));
  const localWordByKey = new Map(
    db.prepare('SELECT id, deck_id, headword FROM words').all().map((r) => [r.deck_id + '|' + r.headword, r.id])
  );
  const localCardWordIds = new Set(db.prepare('SELECT word_id FROM cards').all().map((r) => r.word_id));
  const localReviewKeys = new Set(
    db.prepare('SELECT card_id, reviewed_at, qtype FROM review_log').all()
      .map((r) => r.card_id + '|' + r.reviewed_at + '|' + (r.qtype || ''))
  );

  // 导入 deck/word/card → 本地映射
  const importedDeckToLocalDeck = new Map(); // jsonDeckId -> localDeckId (仅同名已存在)
  let sameDeckNames = 0;
  for (const d of tables.decks) {
    const lid = localDeckByName.get(String(d.name || ''));
    if (lid) { importedDeckToLocalDeck.set(d.id, lid); sameDeckNames++; }
  }
  const importedWordToLocalWord = new Map();
  let existingWords = 0;
  for (const w of tables.words) {
    const d = deckById.get(w.deck_id);
    if (!d) continue;
    const lid = localDeckByName.get(String(d.name || ''));
    if (!lid) continue;
    const key = lid + '|' + String(w.headword);
    const lw = localWordByKey.get(key);
    if (lw) { importedWordToLocalWord.set(w.id, lw); existingWords++; }
  }
  const localCardByWordId = new Map(db.prepare('SELECT id, word_id FROM cards').all().map((r) => [r.word_id, r.id]));
  let existingCards = 0;
  const importedCardToLocalCard = new Map();
  for (const c of tables.cards) {
    const lw = importedWordToLocalWord.get(c.word_id);
    if (!lw) continue;
    const lc = localCardByWordId.get(lw);
    if (lc) { importedCardToLocalCard.set(c.id, lc); existingCards++; }
  }
  let duplicateReviews = 0;
  for (const r of tables.review_log) {
    const lc = importedCardToLocalCard.get(r.card_id);
    if (!lc) continue;
    if (localReviewKeys.has(lc + '|' + (r.reviewed_at ?? '') + '|' + (r.qtype || ''))) duplicateReviews++;
  }
  return {
    same_deck_names: sameDeckNames,
    existing_words: existingWords,
    existing_cards: existingCards,
    duplicate_reviews: duplicateReviews,
  };
}

router.post('/backup/preview', (req, res) => {
  const v = validatePayload(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    const t = v.tables;
    res.json({
      ok: true,
      exported_at: req.body.exported_at || null,
      counts: {
        decks: t.decks.length,
        words: t.words.length,
        cards: t.cards.length,
        review_log: t.review_log.length,
        app_settings: t.app_settings.length,
        wrong_book: Array.isArray(t.wrong_book) ? t.wrong_book.length : 0,
        word_phrases: Array.isArray(t.word_phrases) ? t.word_phrases.length : 0,
        study_time_slices: Array.isArray(t.study_time_slices) ? t.study_time_slices.length : 0,
      },
      conflicts: previewConflicts(t),
      optional_tables: OPTIONAL_TABLES.filter((n) => Array.isArray(t[n]) && tableExists(n)),
    });
  } catch (e) {
    res.status(400).json({ error: '备份内容无法解析：' + e.message });
  }
});

// ---------- 合并导入（幂等） ----------
function runMerge(t) {
  const result = {
    decks: { inserted: 0, reused: 0 },
    words: { inserted: 0, reused: 0 },
    cards: { inserted: 0, updated: 0, kept: 0 },
    review_log: { inserted: 0, skipped: 0 },
    app_settings: { inserted: 0, skipped: 0 },
    optional: {},
  };
  const tx = db.transaction(() => {
    // 词库：按 name 找/建
    const getDeck = db.prepare('SELECT id FROM decks WHERE name = ?');
    const insDeck = db.prepare('INSERT INTO decks (name, description, is_system) VALUES (?, ?, ?)');
    const deckIdMap = new Map();
    for (const d of t.decks) {
      const name = String(d.name || '').trim();
      if (!name) continue;
      const row = getDeck.get(name);
      if (row) { deckIdMap.set(d.id, row.id); result.decks.reused++; }
      else {
        const info = insDeck.run(name, String(d.description || ''), d.is_system ? 1 : 0);
        deckIdMap.set(d.id, Number(info.lastInsertRowid));
        result.decks.inserted++;
      }
    }
    // 单词：按 (deck_id, headword) upsert
    const getWord = db.prepare('SELECT id FROM words WHERE deck_id = ? AND headword = ?');
    const insWord = db.prepare('INSERT INTO words (deck_id, headword) VALUES (?, ?)');
    const wordIdMap = new Map();
    for (const w of t.words) {
      const localDeckId = deckIdMap.get(w.deck_id);
      const headword = String(w.headword || '').trim().toLowerCase();
      if (!localDeckId || !headword) continue;
      const row = getWord.get(localDeckId, headword);
      if (row) { wordIdMap.set(w.id, row.id); result.words.reused++; }
      else {
        const info = insWord.run(localDeckId, headword);
        wordIdMap.set(w.id, Number(info.lastInsertRowid));
        result.words.inserted++;
      }
    }
    // 卡片：按 word_id upsert；保留 last_reviewed 较晚的一条
    const getCard = db.prepare('SELECT * FROM cards WHERE word_id = ?');
    const insCard = db.prepare(`INSERT INTO cards
      (word_id, ease_factor, interval_days, repetitions, due_date, last_reviewed, suspended, lapses, fsrs_stability, fsrs_difficulty, starred)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const updCard = db.prepare(`UPDATE cards SET ease_factor=?, interval_days=?, repetitions=?, due_date=?,
      last_reviewed=?, suspended=?, lapses=?, fsrs_stability=?, fsrs_difficulty=?, starred=? WHERE id=?`);
    const cardIdMap = new Map();
    for (const c of t.cards) {
      const localWordId = wordIdMap.get(c.word_id);
      if (!localWordId) continue;
      const local = getCard.get(localWordId);
      if (!local) {
        const info = insCard.run(
          localWordId,
          c.ease_factor ?? 2.5, c.interval_days ?? 0, c.repetitions ?? 0,
          c.due_date ?? localNowStr(), c.last_reviewed ?? null,
          c.suspended ? 1 : 0, c.lapses ?? 0,
          c.fsrs_stability ?? null, c.fsrs_difficulty ?? null, c.starred ? 1 : 0
        );
        cardIdMap.set(c.id, Number(info.lastInsertRowid));
        result.cards.inserted++;
      } else {
        cardIdMap.set(c.id, local.id);
        const importedNewer = String(c.last_reviewed || '') > String(local.last_reviewed || '')
          || (!c.last_reviewed && !local.last_reviewed && (c.repetitions || 0) > (local.repetitions || 0));
        if (importedNewer) {
          updCard.run(
            c.ease_factor ?? local.ease_factor, c.interval_days ?? local.interval_days,
            c.repetitions ?? local.repetitions, c.due_date ?? local.due_date,
            c.last_reviewed ?? local.last_reviewed, c.suspended ? 1 : 0,
            Math.max(local.lapses || 0, c.lapses || 0),
            c.fsrs_stability ?? local.fsrs_stability, c.fsrs_difficulty ?? local.fsrs_difficulty,
            c.starred ? 1 : 0, local.id
          );
          result.cards.updated++;
        } else result.cards.kept++;
      }
    }
    // 复习记录：按 (card_id, reviewed_at, qtype) 去重追加
    const reviewExists = db.prepare('SELECT id FROM review_log WHERE card_id = ? AND reviewed_at = ? AND qtype = ? LIMIT 1');
    const insReview = db.prepare(`INSERT INTO review_log
      (card_id, rating, reviewed_at, prev_interval, new_interval, prev_ease, new_ease, qtype, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const newReviewIdMap = new Map();
    for (const r of t.review_log) {
      const localCardId = cardIdMap.get(r.card_id);
      if (!localCardId) { result.review_log.skipped++; continue; }
      const qtype = String(r.qtype || '');
      const reviewedAt = r.reviewed_at ?? '';
      if (reviewExists.get(localCardId, reviewedAt, qtype)) { result.review_log.skipped++; continue; }
      const info = insReview.run(
        localCardId, r.rating, reviewedAt,
        r.prev_interval ?? null, r.new_interval ?? null, r.prev_ease ?? null, r.new_ease ?? null,
        qtype, Number.isFinite(Number(r.duration_ms)) ? Number(r.duration_ms) : 0
      );
      newReviewIdMap.set(r.id, Number(info.lastInsertRowid));
      result.review_log.inserted++;
    }
    if (Array.isArray(t.study_time_slices) && tableExists('study_time_slices')) {
      const insSlice = db.prepare(
        'INSERT INTO study_time_slices (review_log_id, deck_id, study_date, duration_ms) VALUES (?, ?, ?, ?)'
      );
      let n = 0;
      for (const s of t.study_time_slices) {
        const localReviewId = newReviewIdMap.get(s.review_log_id);
        if (!localReviewId) continue;
        const localDeckId = deckIdMap.get(s.deck_id) || s.deck_id || 0;
        insSlice.run(localReviewId, localDeckId, String(s.study_date || ''), Number(s.duration_ms) || 0);
        n++;
      }
      result.optional.study_time_slices = n;
    }
    // 设置：本地优先，缺失才补
    const settingExists = db.prepare('SELECT 1 FROM app_settings WHERE key = ?');
    const insSetting = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?)');
    for (const s of (t.app_settings || [])) {
      if (!s || !s.key) continue;
      if (settingExists.get(s.key)) { result.app_settings.skipped++; continue; }
      insSetting.run(s.key, s.value);
      result.app_settings.inserted++;
    }
    // 可选表：本地优先
    if (Array.isArray(t.wrong_book) && tableExists('wrong_book')) {
      const ins = db.prepare('INSERT OR IGNORE INTO wrong_book (headword, added_at, cleared_at, streak, misses, last_type) VALUES (?, ?, ?, ?, ?, ?)');
      let n = 0;
      for (const w of t.wrong_book) { n += ins.run(w.headword, w.added_at, w.cleared_at ?? null, w.streak ?? 0, w.misses ?? 0, w.last_type ?? '').changes; }
      result.optional.wrong_book = n;
    }
    if (Array.isArray(t.word_phrases) && tableExists('word_phrases')) {
      const ins = db.prepare('INSERT OR IGNORE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)');
      let n = 0;
      for (const p of t.word_phrases) {
        if (!p || !p.headword || !p.phrase) continue;
        n += ins.run(p.headword, p.phrase, p.translation ?? '').changes;
      }
      result.optional.word_phrases = n;
    }
  });
  tx();
  invalidateAllDeckCaches();
  return result;
}

// ---------- 覆盖恢复 ----------
function runReplace(t) {
  const result = { decks: 0, words: 0, cards: 0, review_log: 0, app_settings: 0, optional: {} };
  const tx = db.transaction(() => {
    // 清空学习数据（词典类表保持不动）
    if (tableExists('study_time_slices')) db.prepare('DELETE FROM study_time_slices').run();
    db.prepare('DELETE FROM review_log').run();
    db.prepare('DELETE FROM cards').run();
    db.prepare('DELETE FROM words').run();
    db.prepare('DELETE FROM decks').run();
    db.prepare('DELETE FROM app_settings').run();
    if (tableExists('wrong_book')) db.prepare('DELETE FROM wrong_book').run();
    if (Array.isArray(t.word_phrases) && tableExists('word_phrases')) db.prepare('DELETE FROM word_phrases').run();
    db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('decks','words','cards','review_log','study_time_slices')").run();

    const insDeck = db.prepare('INSERT INTO decks (id, name, description, created_at, is_system) VALUES (?, ?, ?, ?, ?)');
    for (const d of t.decks) {
      insDeck.run(d.id, d.name, d.description ?? '', d.created_at ?? new Date().toISOString(), d.is_system ? 1 : 0);
      result.decks++;
    }
    const insWord = db.prepare('INSERT INTO words (id, deck_id, headword, created_at) VALUES (?, ?, ?, ?)');
    for (const w of t.words) {
      insWord.run(w.id, w.deck_id, w.headword, w.created_at ?? new Date().toISOString());
      result.words++;
    }
    const insCard = db.prepare(`INSERT INTO cards
      (id, word_id, ease_factor, interval_days, repetitions, due_date, last_reviewed, suspended, lapses, fsrs_stability, fsrs_difficulty, starred)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const c of t.cards) {
      insCard.run(c.id, c.word_id, c.ease_factor ?? 2.5, c.interval_days ?? 0, c.repetitions ?? 0,
        c.due_date ?? localNowStr(), c.last_reviewed ?? null, c.suspended ? 1 : 0,
        c.lapses ?? 0, c.fsrs_stability ?? null, c.fsrs_difficulty ?? null, c.starred ? 1 : 0);
      result.cards++;
    }
    const insReview = db.prepare(`INSERT INTO review_log
      (id, card_id, rating, reviewed_at, prev_interval, new_interval, prev_ease, new_ease, qtype, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of t.review_log) {
      insReview.run(r.id, r.card_id, r.rating, r.reviewed_at ?? '', r.prev_interval ?? null,
        r.new_interval ?? null, r.prev_ease ?? null, r.new_ease ?? null, String(r.qtype || ''), r.duration_ms ?? 0);
      result.review_log++;
    }
    const insSetting = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)');
    for (const s of (t.app_settings || [])) {
      if (!s || !s.key) continue;
      insSetting.run(s.key, s.value);
      result.app_settings++;
    }
    if (Array.isArray(t.wrong_book) && tableExists('wrong_book')) {
      const ins = db.prepare('INSERT OR REPLACE INTO wrong_book (headword, added_at, cleared_at, streak, misses, last_type) VALUES (?, ?, ?, ?, ?, ?)');
      let n = 0;
      for (const w of t.wrong_book) { ins.run(w.headword, w.added_at, w.cleared_at ?? null, w.streak ?? 0, w.misses ?? 0, w.last_type ?? ''); n++; }
      result.optional.wrong_book = n;
    }
    if (Array.isArray(t.word_phrases) && tableExists('word_phrases')) {
      const ins = db.prepare('INSERT OR REPLACE INTO word_phrases (headword, phrase, translation) VALUES (?, ?, ?)');
      let n = 0;
      for (const p of t.word_phrases) {
        if (!p || !p.headword || !p.phrase) continue;
        ins.run(p.headword, p.phrase, p.translation ?? '');
        n++;
      }
      result.optional.word_phrases = n;
    }
    if (Array.isArray(t.study_time_slices) && tableExists('study_time_slices')) {
      const ins = db.prepare('INSERT INTO study_time_slices (id, review_log_id, deck_id, study_date, duration_ms) VALUES (?, ?, ?, ?, ?)');
      let n = 0;
      for (const s of t.study_time_slices) {
        ins.run(s.id, s.review_log_id, s.deck_id, s.study_date, s.duration_ms);
        n++;
      }
      result.optional.study_time_slices = n;
    }
    // 重置自增序列到当前最大 id
    for (const tbl of ['decks', 'words', 'cards', 'review_log', 'study_time_slices']) {
      const max = db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${tbl}`).get().m;
      db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(tbl);
      if (max > 0) db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(tbl, max);
    }
  });
  tx();
  invalidateAllDeckCaches();
  return result;
}

// ---------- 导入 ----------
router.post('/backup/import', async (req, res) => {
  const mode = req.query.mode === 'replace' ? 'replace' : req.query.mode === 'merge' ? 'merge' : null;
  if (!mode) return res.status(400).json({ error: 'mode 必须是 merge 或 replace' });
  const v = validatePayload(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  try {
    ensureBackupDir();
    const backupPath = path.join(BACKUP_DIR, `pre-import-${tsStamp()}.db`);
    await db.backup(backupPath);
    const result = mode === 'merge' ? runMerge(v.tables) : runReplace(v.tables);
    res.json({ ok: true, mode, backup: `data/backups/${path.basename(backupPath)}`, result });
  } catch (e) {
    // 事务已回滚；失败时数据保持原样
    res.status(500).json({ error: '导入失败（已整体回滚）：' + e.message });
  }
});

module.exports = router;
