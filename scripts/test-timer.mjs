// 活动计时与跨日切片单测：node scripts/test-timer.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/js/timer.js', import.meta.url), 'utf8');
const fakeWindow = {};
vm.runInNewContext(src, { window: fakeWindow });
const { splitSegmentByDay, createActivityTimer } = fakeWindow.StudyTimer;

let pass = 0, fail = 0;
function assert(cond, name, detail) {
  if (cond) { pass++; console.log(`✅ ${name}`); }
  else { fail++; console.log(`❌ ${name}${detail ? ': ' + detail : ''}`); }
}

// 1. 跨日切分：23:59:30 -> 次日 00:01:00 (90s = 30s + 60s)
const t1 = new Date(2026, 10, 28, 23, 59, 30, 0).getTime();
const t2 = new Date(2026, 10, 29, 0, 1, 0, 0).getTime();
const slices1 = splitSegmentByDay(t1, t2);
assert(
  slices1.length === 2 &&
  slices1[0].date === '2026-11-28' && slices1[0].ms === 30000 &&
  slices1[1].date === '2026-11-29' && slices1[1].ms === 60000,
  '跨午夜切分为两天（30s + 60s）',
  JSON.stringify(slices1)
);

// 2. 非法时间段返回空数组
assert(splitSegmentByDay(t2, t1).length === 0, '倒置时间戳返回空');
assert(splitSegmentByDay(NaN, t2).length === 0, 'NaN 返回空');

// 3. 空闲 3 分钟自动暂停，暂停期间不计入答题耗时和本轮总耗时
let now = new Date(2026, 10, 28, 20, 0, 0, 0).getTime();
let pausedEvents = 0, resumedEvents = 0;
const timer = createActivityTimer({
  idleMs: 180000,
  now: () => now,
  onPause: () => pausedEvents++,
  onResume: () => resumedEvents++,
});
timer.startSession();
timer.startQuestion();
now += 10000; // 活跃 10s
timer.recordActivity();
now += 200000; // 离开 200s (> 180s)
const didPause = timer.checkIdle();
assert(didPause && timer.isPaused() && pausedEvents === 1, '超过 3 分钟触发空闲暂停');

now += 600000; // 继续离开 10 分钟
timer.recordActivity(); // 回来继续操作
assert(!timer.isPaused() && resumedEvents === 1, '恢复操作后自动继续计时');
now += 5000; // 再活跃 5s 后作答
const res = timer.finishQuestion();
assert(res.rawElapsedMs === 15000 && res.durationMs === 15000, '空闲时间不计入单题时长（10s + 5s = 15s）', JSON.stringify(res));
assert(timer.getSessionElapsedMs() === 15000, '空闲时间不计入本轮总耗时（15s）', String(timer.getSessionElapsedMs()));

// 4. 跨日单题夹取与按比例分配
let cNow = new Date(2026, 10, 28, 23, 58, 0, 0).getTime(); // 23:58:00
const cTimer = createActivityTimer({ idleMs: 180000, now: () => cNow });
cTimer.startSession();
cTimer.startQuestion();
cNow += 150000; // 到 00:00:30 (2026-11-28 占 120s, 2026-11-29 占 30s)
cTimer.recordActivity();
cNow += 60000; // 再做 60s -> raw=210s -> 夹取到 180s (2026-11-28: 120s, 2026-11-29: 90s -> 比例缩放)
const cRes = cTimer.finishQuestion();
const sumSlices = cRes.slices.reduce((a, x) => a + x.ms, 0);
assert(
  cRes.durationMs === 180000 && cRes.slices.length === 2 && sumSlices === 180000 &&
  cRes.slices[0].date === '2026-11-28' && cRes.slices[1].date === '2026-11-29',
  '跨日长耗时夹取至 180000ms 且切片之和严格相等',
  JSON.stringify(cRes)
);

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_TIMER_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
