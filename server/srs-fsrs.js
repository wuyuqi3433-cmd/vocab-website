// FSRS-4.5 scheduler (simplified, default 17 weights)
// rating: 1=again 2=hard 3=good 4=easy
const W = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031,
  1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755,
];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const DEFAULT_RETENTION = 0.9;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 若设置了有效考试日期，按距考天数自动提高目标记忆保持率以加密考前复习
function retentionForExam(exam, now = new Date()) {
  if (!exam || !exam.date || !/^\d{4}-\d{2}-\d{2}$/.test(String(exam.date))) {
    return DEFAULT_RETENTION;
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = String(exam.date).split('-').map(Number);
  const examDay = new Date(y, m - 1, d);
  const daysLeft = Math.round((examDay - today) / 86400000);
  if (daysLeft <= 0) return DEFAULT_RETENTION;
  if (daysLeft <= 7) return 0.95;
  if (daysLeft <= 21) return 0.94;
  if (daysLeft <= 45) return 0.93;
  return 0.92;
}

function retrievability(elapsedDays, stability) {
  return Math.pow(1 + FACTOR * elapsedDays / stability, DECAY);
}

function intervalFor(stability, requestRetention = DEFAULT_RETENTION) {
  const r = clamp(Number(requestRetention) || DEFAULT_RETENTION, 0.7, 0.97);
  return clamp((stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1), 0.02, 365 * 2);
}

function nextState(card, rating) {
  const G = rating;
  let S = card.fsrs_stability ?? null;
  let D = card.fsrs_difficulty ?? null;

  if (S == null || D == null || card.repetitions === 0) {
    // first rating on this card
    S = W[G - 1];
    D = clamp(W[4] - (G - 3) * W[5], 1, 10);
    return { stability: S, difficulty: D };
  }

  const elapsed = card.last_reviewed
    ? Math.max(0, (Date.now() - new Date(card.last_reviewed.replace(' ', 'T')).getTime()) / 86400000)
    : 0;
  const R = retrievability(elapsed, S);

  if (G === 1) {
    // forget: post-lapse stability
    S = clamp(W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - R)), 0.01, 36500);
  } else {
    const hardPenalty = G === 2 ? W[15] : 1;
    const easyBonus = G === 4 ? W[16] : 1;
    S = clamp(
      S * (1 + Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) *
        (Math.exp(W[10] * (1 - R)) - 1) * hardPenalty * easyBonus),
      0.01, 36500
    );
  }

  // difficulty update with mean reversion
  let Dnew = D - W[6] * (G - 3);
  Dnew = clamp(W[7] * (W[4] - 0) + (1 - W[7]) * Dnew, 1, 10);

  return { stability: S, difficulty: Dnew };
}

function scheduleFSRS(card, rating, opts = {}) {
  const { stability, difficulty } = nextState(card, rating);
  const targetRetention = opts.requestRetention ?? retentionForExam(opts.exam, opts.now);
  const interval = intervalFor(stability, targetRetention);

  const now = opts.now instanceof Date ? opts.now : new Date();
  // 所有间隔下限 1 天：避免弱记词当天再次到期，
  // 导致"刚复习完退出又显示待复习"
  const effInterval = Math.max(interval, 1);
  const due = new Date(now.getTime() + effInterval * 86400000);
  const fmt = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };

  return {
    ease_factor: card.ease_factor ?? 2.5,
    interval_days: Math.round(interval * 100) / 100,
    repetitions: card.repetitions + 1,
    due_date: fmt(due),
    last_reviewed: fmt(now),
    fsrs_stability: stability,
    fsrs_difficulty: difficulty,
    request_retention: targetRetention,
  };
}

module.exports = { scheduleFSRS, retentionForExam, intervalFor };
