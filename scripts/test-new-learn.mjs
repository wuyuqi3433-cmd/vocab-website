// 新词学习流程纯逻辑 & 后端卡片构建单元测试（只读，不修改 data/vocab.db）
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import {
  CONSOLIDATION_TYPES,
  insertConsolidationQuestion,
  mergeDurationData,
  maskWordInSentence,
  resolveNewLearnStepOnStar,
  computeNewLearnSummary,
} from '../client/src/lib/pure/newLearn.js';

const require = createRequire(import.meta.url);
const db = require('../server/db');
const quiz = require('../routes/quiz');

// 1. CONSOLIDATION_TYPES
assert.deepEqual(CONSOLIDATION_TYPES, ['choice_cn', 'choice_word']);

// 2. insertConsolidationQuestion（不修改原数组、队中/队尾/连续插入）
const orig = [{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
const mid = insertConsolidationQuestion(orig, 1, { id: 'c1' }, 4);
assert.equal(orig.length, 6, '原数组不应被修改');
assert.deepEqual(mid.map((x) => x.id), [0, 1, 2, 3, 4, 'c1', 5]);

const tail = insertConsolidationQuestion([{ id: 0 }, { id: 1 }], 0, { id: 'c2' }, 4);
assert.deepEqual(tail.map((x) => x.id), [0, 1, 'c2']);

const afterFirst = insertConsolidationQuestion(mid, 2, { id: 'c3' }, 4);
assert.deepEqual(afterFirst.map((x) => x.id), [0, 1, 2, 3, 4, 'c1', 'c3', 5]);

// 3. mergeDurationData（单日合并、上限夹取、跨日切片合并）
assert.deepEqual(mergeDurationData(5000, null, 3000, null), {
  durationMs: 8000,
  durationSlices: null,
});
assert.deepEqual(mergeDurationData(250000, null, 200000, null), {
  durationMs: 360000,
  durationSlices: null,
});
const multi = mergeDurationData(
  10000,
  [{ date: '2026-12-23', ms: 6000 }, { date: '2026-12-24', ms: 4000 }],
  5000,
  [{ date: '2026-12-24', ms: 3000 }, { date: '2026-12-25', ms: 2000 }],
  '2026-12-25'
);
assert.equal(multi.durationMs, 15000);
assert.deepEqual(multi.durationSlices, [
  { date: '2026-12-23', ms: 6000 },
  { date: '2026-12-24', ms: 7000 },
  { date: '2026-12-25', ms: 2000 },
]);
const singleSliceMerged = mergeDurationData(
  4000,
  [{ date: '2026-12-24', ms: 4000 }],
  2000,
  null,
  '2026-12-24'
);
assert.deepEqual(singleSliceMerged, { durationMs: 6000, durationSlices: null });

// 4. maskWordInSentence（大小写、整词边界、屈折变化）
assert.equal(
  maskWordInSentence('She decided to abandon the old plan and abandoning never helps.', 'abandon'),
  'She decided to ______ the old plan and ______ never helps.'
);
assert.equal(
  maskWordInSentence('Cats eat catfood with a cat.', 'cat'),
  '______ eat catfood with a ______.'
);
assert.equal(
  maskWordInSentence('He studied hard and studies every day.', 'study'),
  'He ______ hard and ______ every day.'
);
assert.equal(
  maskWordInSentence('They stopped running when the bus stopped.', 'stop'),
  'They ______ running when the bus ______.'
);

// 5. resolveNewLearnStepOnStar（标星视同不认识；取消标星/已答/回看/已进入跟写均保持不变）
assert.equal(resolveNewLearnStepOnStar('eval', { starred: true }), 'learn_spell');
assert.equal(resolveNewLearnStepOnStar('confirm_known', { starred: true }), 'learn_spell');
assert.equal(resolveNewLearnStepOnStar('learn_spell', { starred: true }), 'learn_spell');
assert.equal(resolveNewLearnStepOnStar('traced_done', { starred: true, answered: true }), 'traced_done');
assert.equal(resolveNewLearnStepOnStar('eval', { starred: false }), 'eval');
assert.equal(resolveNewLearnStepOnStar('confirm_known', { starred: false }), 'confirm_known');
assert.equal(resolveNewLearnStepOnStar('learn_spell', { starred: false }), 'learn_spell');
assert.equal(resolveNewLearnStepOnStar('traced_done', { starred: false, answered: true }), 'traced_done');
assert.equal(resolveNewLearnStepOnStar('eval', { starred: true, staticOnly: true }), 'eval');
assert.equal(resolveNewLearnStepOnStar('confirm_known', { starred: true, staticOnly: true }), 'confirm_known');
assert.equal(resolveNewLearnStepOnStar('eval', { starred: true, answered: true }), 'eval');
assert.equal(resolveNewLearnStepOnStar('confirm_known', { starred: true, answered: true }), 'confirm_known');

// 6. computeNewLearnSummary（全认识 / 全跟写 / 混合含巩固补练）
assert.deepEqual(
  computeNewLearnSummary(
    [{ card_id: 1 }, { card_id: 2 }],
    [
      { q: { card_id: 1, type: 'new_learn' }, learnOutcome: 'known', correct: true },
      { q: { card_id: 2, type: 'new_learn' }, learnOutcome: 'known', correct: true },
    ]
  ),
  { totalWords: 2, knownCount: 2, tracedCount: 0, checkTotal: 0, checkCorrect: 0, checkPct: null }
);
assert.deepEqual(
  computeNewLearnSummary(
    [{ card_id: 1 }, { card_id: 2 }, { card_id: 3 }],
    [
      { q: { card_id: 1, type: 'new_learn' }, learnOutcome: 'known', correct: true },
      { q: { card_id: 2, type: 'new_learn' }, learnOutcome: 'traced', correct: true },
      { q: { card_id: 3, type: 'new_learn' }, learnOutcome: 'traced', correct: true },
      { q: { card_id: 2, type: 'choice_cn', _learnCheck: true }, correct: true },
      { q: { card_id: 3, type: 'choice_word', _learnCheck: true }, correct: false },
      { q: { card_id: 3, type: 'choice_cn', _learnCheck: true, _retried: true }, correct: true },
    ]
  ),
  { totalWords: 3, knownCount: 1, tracedCount: 2, checkTotal: 3, checkCorrect: 2, checkPct: 67 }
);

// 7. 后端 buildNewLearnCard / buildNewLearnQuestions（只读查询已有词库）
const sample = db.prepare(`
  SELECT w.id AS word_id, w.headword, c.id AS card_id, c.starred, c.lapses, c.repetitions
  FROM words w
  JOIN cards c ON c.word_id = w.id
  JOIN dictionary_cn dcn ON dcn.headword = w.headword
  WHERE dcn.translation IS NOT NULL AND trim(dcn.translation) != ''
  LIMIT 5
`).all();
assert.ok(sample.length > 0, '数据库应至少有 1 条带中文释义的单词');

const built = quiz._internal.buildNewLearnQuestions(sample);
assert.equal(built.length, sample.length);
for (const q of built) {
  assert.equal(q.type, 'new_learn');
  assert.equal(q.prompt, q.headword);
  assert.equal(q.answer, q.headword);
  assert.ok(typeof q.translation === 'string' && q.translation.length > 0);
  assert.equal(typeof q.phonetic, 'string');
  if (q.example) {
    assert.ok(typeof q.example.sentence === 'string' && q.example.sentence.length > 0);
  }
}

assert.equal(
  quiz._internal.buildNewLearnCard({ card_id: 999999, word_id: 999999, headword: '__nonexistent_xyz_word__' }),
  null
);

console.log('✅ ALL_NEW_LEARN_TESTS_OK');
