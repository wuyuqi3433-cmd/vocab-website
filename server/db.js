const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'vocab.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS decks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  headword TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(deck_id, headword)
);

-- SM-2 card state per (deck-local) word
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_id INTEGER NOT NULL UNIQUE REFERENCES words(id) ON DELETE CASCADE,
  ease_factor REAL NOT NULL DEFAULT 2.5,
  interval_days REAL NOT NULL DEFAULT 0,
  repetitions INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  last_reviewed TEXT
);

CREATE TABLE IF NOT EXISTS review_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK(rating IN (1,2,3,4)),
  reviewed_at TEXT DEFAULT (datetime('now', 'localtime')),
  prev_interval REAL,
  new_interval REAL,
  prev_ease REAL,
  new_ease REAL
);

-- offline dictionary imported from ECDICT
CREATE TABLE IF NOT EXISTS dictionary_cn (
  headword TEXT PRIMARY KEY,
  phonetic TEXT,
  translation TEXT,
  pos TEXT,
  tag TEXT,
  frequency INTEGER
);

-- cache for english definitions fetched from dictionaryapi.dev
CREATE TABLE IF NOT EXISTS dictionary_en (
  headword TEXT PRIMARY KEY,
  data TEXT,
  fetched_at TEXT DEFAULT (datetime('now'))
);

-- form -> lemma mapping built from ECDICT exchange column
CREATE TABLE IF NOT EXISTS lemmas (
  form TEXT PRIMARY KEY,
  lemma TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lemmas_lemma ON lemmas(lemma);

-- example sentences imported from exam word books
CREATE TABLE IF NOT EXISTS word_examples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  headword TEXT NOT NULL,
  sentence TEXT NOT NULL,
  sentence_cn TEXT,
  UNIQUE(headword, sentence)
);
CREATE INDEX IF NOT EXISTS idx_examples_word ON word_examples(headword);

CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due_date);
CREATE INDEX IF NOT EXISTS idx_words_deck ON words(deck_id);
CREATE INDEX IF NOT EXISTS idx_review_log_card ON review_log(card_id);
CREATE INDEX IF NOT EXISTS idx_words_headword ON words(headword);

-- per-deck study plan
CREATE TABLE IF NOT EXISTS plans (
  deck_id INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  daily_new INTEGER NOT NULL DEFAULT 10,
  daily_review_limit INTEGER NOT NULL DEFAULT 20,
  exam_date TEXT,
  weekly_days TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',
  hard_factor REAL NOT NULL DEFAULT 0.7,
  easy_bonus REAL NOT NULL DEFAULT 1.15
);
`);

// migration: suspended flag for cards removed from study rotation
try {
  db.prepare('SELECT suspended FROM cards LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE cards ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0');
}

// migration: question type stored on each review
try {
  db.prepare('SELECT qtype FROM review_log LIMIT 1').get();
} catch (_) {
  db.exec("ALTER TABLE review_log ADD COLUMN qtype TEXT DEFAULT ''");
}

// migration: 每题答题耗时（毫秒），用于学习时长统计（P1-5）
try {
  db.prepare('SELECT duration_ms FROM review_log LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE review_log ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0');
}

// migration: lapse counter (times answered "forgot")
try {
  db.prepare('SELECT lapses FROM cards LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE cards ADD COLUMN lapses INTEGER NOT NULL DEFAULT 0');
}

// migration: FSRS state
try {
  db.prepare('SELECT fsrs_stability FROM cards LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE cards ADD COLUMN fsrs_stability REAL');
  db.exec('ALTER TABLE cards ADD COLUMN fsrs_difficulty REAL');
}

// migration: algorithm choice per plan
try {
  db.prepare('SELECT algorithm FROM plans LIMIT 1').get();
} catch (_) {
  db.exec("ALTER TABLE plans ADD COLUMN algorithm TEXT NOT NULL DEFAULT 'fsrs'");
}

// migration: user-marked shaky words (star)
try {
  db.prepare('SELECT starred FROM cards LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE cards ADD COLUMN starred INTEGER NOT NULL DEFAULT 0');
}

// related/synonym words from word books
db.exec(`
CREATE TABLE IF NOT EXISTS word_related (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  headword TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'relative',
  pos TEXT,
  word TEXT NOT NULL,
  tran TEXT,
  UNIQUE(headword, kind, word)
);
CREATE INDEX IF NOT EXISTS idx_related_headword ON word_related(headword);
`);

// migration: system-built-in flag for decks
try {
  db.prepare('SELECT is_system FROM decks LIMIT 1').get();
} catch (_) {
  db.exec('ALTER TABLE decks ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0');
}

// 预置词库标记为系统词库（不允许手动导入）
const SYSTEM_DECKS = [
  'CET-4 核心词汇', 'CET-6 核心词汇', '考研核心词汇',
  '雅思核心词汇', '高考必备词汇',
  'GMAT 词汇', 'GRE 词汇', 'SAT 词汇', 'TOEFL 词汇',
  '考研英语词汇', '专四词汇（TEM-4）', '专八词汇（TEM-8）',
];
const markSystem = db.prepare('UPDATE decks SET is_system = 1 WHERE name = ?');
for (const n of SYSTEM_DECKS) markSystem.run(n);

// global app settings (e.g. exam countdown) — key/value JSON
db.exec(`
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

// 错词本：答错的词自动收录，连续答对 2 次自动毕业（按 headword 记录，天然覆盖跨词库同名词）
db.exec(`
CREATE TABLE IF NOT EXISTS wrong_book (
  headword TEXT PRIMARY KEY,
  added_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  cleared_at TEXT,
  streak INTEGER NOT NULL DEFAULT 0,
  misses INTEGER NOT NULL DEFAULT 0,
  last_type TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_wrong_book_cleared ON wrong_book(cleared_at);
`);

// 短语搭配 / 词源（P2-10）：来源有道，按需回填，仅用于详解展示
db.exec(`
CREATE TABLE IF NOT EXISTS word_phrases (
  headword TEXT NOT NULL,
  phrase TEXT NOT NULL,
  translation TEXT,
  PRIMARY KEY (headword, phrase)
);
CREATE INDEX IF NOT EXISTS idx_phrases_head ON word_phrases(headword);
CREATE TABLE IF NOT EXISTS word_etymology (
  headword TEXT PRIMARY KEY,
  content TEXT,
  source TEXT DEFAULT 'youdao',
  fetched_at TEXT
);
`);

// 跨日学习时长切片：仅当单题跨越多个自然日时拆分存储（单日仍写 review_log.duration_ms）
db.exec(`
CREATE TABLE IF NOT EXISTS study_time_slices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_log_id INTEGER NOT NULL REFERENCES review_log(id) ON DELETE CASCADE,
  deck_id INTEGER NOT NULL,
  study_date TEXT NOT NULL,
  duration_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_time_slices_date ON study_time_slices(study_date);
CREATE INDEX IF NOT EXISTS idx_time_slices_deck_date ON study_time_slices(deck_id, study_date);
`);

module.exports = db;
