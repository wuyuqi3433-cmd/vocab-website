// P1-8 模拟考计分纯函数单测：node scripts/test-mock.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/js/mock.js', import.meta.url), 'utf8');
const fakeWindow = {};
vm.runInNewContext(src, { window: fakeWindow });
const mockScore = fakeWindow.mockScore;

const questions = [
  { type: 'choice_cn' }, { type: 'choice_cn' },
  { type: 'spelling' }, { type: 'spelling' }, { type: 'listening' },
];
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`✅ ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

// 1) 全对
let r = mockScore(questions, questions.map(() => ({ answered: true, correct: true })));
ok('全对：5/5、正确率 100%、无未答', r.total === 5 && r.correct === 5 && r.answered === 5 && r.unanswered === 0 && r.accuracy === 1, JSON.stringify(r));

// 2) 全错
r = mockScore(questions, questions.map(() => ({ answered: true, correct: false })));
ok('全错：0/5、正确率 0、全部已答', r.correct === 0 && r.answered === 5 && r.accuracy === 0, JSON.stringify({ correct: r.correct, answered: r.answered, accuracy: r.accuracy }));

// 3) 部分对 + 按题型分布
r = mockScore(questions, [
  { answered: true, correct: true }, { answered: true, correct: false },
  { answered: true, correct: true }, { answered: true, correct: false },
  { answered: true, correct: true },
]);
ok('部分对：3/5、正确率 60%', r.correct === 3 && r.accuracy === 0.6, JSON.stringify({ correct: r.correct, accuracy: r.accuracy }));
ok('按题型分布正确（choice 1/2、spelling 1/2、listening 1/1）',
  r.byType.choice_cn.total === 2 && r.byType.choice_cn.correct === 1
  && r.byType.spelling.total === 2 && r.byType.spelling.correct === 1
  && r.byType.listening.total === 1 && r.byType.listening.correct === 1,
  JSON.stringify(r.byType));

// 4) 未答（undefined / answered:false / 空数组）
r = mockScore(questions, [{ answered: true, correct: true }, undefined, { answered: false, correct: true }]);
ok('未答：只算已答且答对，未答计入总数', r.total === 5 && r.correct === 1 && r.answered === 1 && r.unanswered === 4, JSON.stringify(r));

// 5) 空卷 / 异常输入
r = mockScore([], []);
ok('空卷：0/0、accuracy 0', r.total === 0 && r.accuracy === 0 && r.unanswered === 0);
r = mockScore(null, null);
ok('异常输入兜底：total 0', r.total === 0 && r.accuracy === 0);

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_MOCK_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
