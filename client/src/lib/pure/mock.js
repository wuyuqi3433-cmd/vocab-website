// 模拟考计分纯函数（P1-8）
export function mockScore(questions, answers) {
  const qs = Array.isArray(questions) ? questions : [];
  const as = Array.isArray(answers) ? answers : [];
  const byType = {};
  let correct = 0;
  let answered = 0;
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i] || {};
    const a = as[i];
    const type = String(q.type || 'unknown');
    if (!byType[type]) byType[type] = { total: 0, correct: 0, answered: 0 };
    byType[type].total++;
    const isAnswered = !!(a && a.answered !== false);
    if (isAnswered) {
      answered++;
      byType[type].answered++;
    }
    if (isAnswered && a.correct === true) {
      correct++;
      byType[type].correct++;
    }
  }
  const total = qs.length;
  return {
    total,
    correct,
    answered,
    unanswered: total - answered,
    accuracy: total ? correct / total : 0,
    byType,
  };
}
