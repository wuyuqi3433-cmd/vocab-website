// 模拟考计分纯函数（P1-8）：给定题目与作答记录，算总分与按题型分布。
// 独立成 classic script，挂 window.mockScore；同时兼容 CommonJS，便于 Node 单测。
(function (root) {
  'use strict';

  // questions: [{type, ...}]
  // answers: 与 questions 同下标的数组（未答为 undefined 或 {answered:false}）
  // 返回：{total, correct, answered, unanswered, accuracy, byType:{type:{total,correct,answered}}}
  function mockScore(questions, answers) {
    var qs = Array.isArray(questions) ? questions : [];
    var as = Array.isArray(answers) ? answers : [];
    var byType = {};
    var correct = 0;
    var answered = 0;
    for (var i = 0; i < qs.length; i++) {
      var q = qs[i] || {};
      var a = as[i];
      var type = String(q.type || 'unknown');
      if (!byType[type]) byType[type] = { total: 0, correct: 0, answered: 0 };
      byType[type].total++;
      var isAnswered = !!(a && a.answered !== false);
      if (isAnswered) { answered++; byType[type].answered++; }
      if (isAnswered && a.correct === true) { correct++; byType[type].correct++; }
    }
    var total = qs.length;
    return {
      total: total,
      correct: correct,
      answered: answered,
      unanswered: total - answered,
      accuracy: total ? correct / total : 0,
      byType: byType,
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { mockScore: mockScore };
  if (root) root.mockScore = mockScore;
})(typeof window !== 'undefined' ? window : globalThis);
