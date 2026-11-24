// P0-2 评分纯函数单测：node scripts/test-grade.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { gradeAnswer } = require('../public/js/grade.js');

let pass = 0, fail = 0;
const cases = [
  ['拼写·完全正确且无退格无提示 → 4', { correct: true, kind: 'spelling' }, 4],
  ['拼写·正确但有退格 → 3', { correct: true, kind: 'spelling', backspaces: 2 }, 3],
  ['拼写·正确但用过提示 → 3', { correct: true, kind: 'spelling', usedHint: true }, 3],
  ['拼写·近似拼写 → 2', { correct: false, near: true, kind: 'spelling' }, 2],
  ['拼写·答错 → 1', { correct: false, kind: 'spelling' }, 1],
  ['听力·沿用拼写规则（正确无提示）→ 4', { correct: true, kind: 'listening' }, 4],
  ['词形·正确但有退格 → 3', { correct: true, kind: 'wordform', backspaces: 1 }, 3],
  ['选择·秒答 500ms → 4', { correct: true, kind: 'choice_cn', elapsedMs: 500 }, 4],
  ['选择·1199ms 边界内 → 4', { correct: true, kind: 'choice_word', elapsedMs: 1199 }, 4],
  ['选择·1200ms 边界 → 3', { correct: true, kind: 'choice_word', elapsedMs: 1200 }, 3],
  ['选择·答错 → 1', { correct: false, kind: 'choice_cn', elapsedMs: 300 }, 1],
  ['选择·无耗时数据 → 3（不误判秒答）', { correct: true, kind: 'synonym' }, 3],
  ['兜底·未知题型正确 → 3', { correct: true, kind: 'weird_type' }, 3],
  ['兜底·null 输入 → 1', null, 1],
  ['兜底·空对象 → 1', {}, 1],
  ['near 优先于 correct（近似拼写仍记难）→ 2', { correct: true, near: true, kind: 'spelling' }, 2],
  ['easyMs 可配：600ms 且阈值 500 → 3', { correct: true, kind: 'choice_cn', elapsedMs: 600, easyMs: 500 }, 3],
  ['easyMs 可配：400ms 且阈值 500 → 4', { correct: true, kind: 'choice_cn', elapsedMs: 400, easyMs: 500 }, 4],
];

for (const [name, input, expect] of cases) {
  const got = gradeAnswer(input);
  if (got === expect) { pass++; console.log(`✅ ${name}（${got}）`); }
  else { fail++; console.log(`❌ ${name}：期望 ${expect}，实际 ${got}`); }
}

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_GRADE_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
