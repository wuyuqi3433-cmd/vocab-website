// FSRS 考试日期自动调整目标记忆保持率单测：node scripts/test-fsrs-exam.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { scheduleFSRS, retentionForExam, intervalFor } = require('../server/srs-fsrs.js');

let pass = 0, fail = 0;
function assert(cond, name, detail) {
  if (cond) { pass++; console.log(`✅ ${name}`); }
  else { fail++; console.log(`❌ ${name}${detail ? ': ' + detail : ''}`); }
}

const now = new Date(2026, 10, 28, 12, 0, 0); // 2026-11-28
assert(retentionForExam(null, now) === 0.9, '无考试保持率 = 0.9');
assert(retentionForExam({ subject: 'CET-4', date: '2026-11-20' }, now) === 0.9, '已过考试日期保持率回退 0.9');
assert(retentionForExam({ subject: 'CET-4', date: '2026-11-28' }, now) === 0.9, '当天考试保持率 = 0.9');
assert(retentionForExam({ subject: 'CET-4', date: '2026-12-03' }, now) === 0.95, '距考 5 天（≤7）保持率 = 0.95');
assert(retentionForExam({ subject: 'CET-4', date: '2026-12-12' }, now) === 0.94, '距考 14 天（≤21）保持率 = 0.94');
assert(retentionForExam({ subject: 'CET-4', date: '2026-12-28' }, now) === 0.93, '距考 30 天（≤45）保持率 = 0.93');
assert(retentionForExam({ subject: 'CET-4', date: '2027-02-01' }, now) === 0.92, '距考 >45 天保持率 = 0.92');

const card = {
  ease_factor: 2.5,
  interval_days: 10,
  repetitions: 3,
  last_reviewed: '2026-11-18 12:00:00',
  fsrs_stability: 12,
  fsrs_difficulty: 4.5,
};

const rNone = scheduleFSRS(card, 3, { exam: null, now });
const rFar = scheduleFSRS(card, 3, { exam: { subject: 'CET-4', date: '2027-02-01' }, now });
const rNear = scheduleFSRS(card, 3, { exam: { subject: 'CET-4', date: '2026-12-12' }, now });
const rUrgent = scheduleFSRS(card, 3, { exam: { subject: 'CET-4', date: '2026-12-03' }, now });

assert(
  rNone.interval_days > rFar.interval_days &&
  rFar.interval_days > rNear.interval_days &&
  rNear.interval_days > rUrgent.interval_days,
  '距考越近，同卡片 Good 评分下间隔严格加密缩短',
  `none=${rNone.interval_days}, far=${rFar.interval_days}, near=${rNear.interval_days}, urgent=${rUrgent.interval_days}`
);

const firstNew = scheduleFSRS({ repetitions: 0, ease_factor: 2.5 }, 1, { exam: { subject: 'CET-4', date: '2026-12-03' }, now });
const dueDay = firstNew.due_date.slice(0, 10);
assert(dueDay > '2026-11-28', '所有间隔下限仍保持 >= 1 天', JSON.stringify(firstNew));
assert(intervalFor(10, 0.95) < intervalFor(10, 0.9), 'intervalFor 随 retention 升高而缩短');

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_FSRS_EXAM_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
