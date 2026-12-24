// 学习页活动计时与跨日切片纯逻辑：3 分钟无操作自动暂停，跨午夜按本地日历日切分
export function fmtLocalDate(ts) {
  const d = new Date(ts);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function splitSegmentByDay(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
  const out = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const nextMid = new Date(cursor);
    nextMid.setHours(24, 0, 0, 0);
    const partEnd = Math.min(endMs, nextMid.getTime());
    if (partEnd > cursor) {
      out.push({ date: fmtLocalDate(cursor), start: cursor, end: partEnd, ms: partEnd - cursor });
    }
    cursor = partEnd;
  }
  return out;
}

function validSeg(seg) {
  return (
    Array.isArray(seg) &&
    seg.length === 2 &&
    Number.isFinite(Number(seg[0])) &&
    Number.isFinite(Number(seg[1])) &&
    Number(seg[1]) > Number(seg[0])
  );
}

export function createActivityTimer(opts) {
  const cfg = opts || {};
  const idleMs = Number.isFinite(Number(cfg.idleMs)) && Number(cfg.idleMs) > 0 ? Number(cfg.idleMs) : 180000;
  const nowFn = typeof cfg.now === 'function' ? cfg.now : () => Date.now();
  const onPause = typeof cfg.onPause === 'function' ? cfg.onPause : null;
  const onResume = typeof cfg.onResume === 'function' ? cfg.onResume : null;

  let sessionSegments = [];
  let segStart = null;
  let qSegments = [];
  let qSegStart = null;
  let lastActivity = null;
  let paused = false;

  function startSession(initialSegments, ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    sessionSegments = Array.isArray(initialSegments)
      ? initialSegments.filter(validSeg).map((s) => [Number(s[0]), Number(s[1])])
      : [];
    segStart = t;
    qSegments = [];
    qSegStart = null;
    lastActivity = t;
    paused = false;
  }

  function startQuestion(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    if (segStart == null && !paused) segStart = t;
    if (lastActivity == null) lastActivity = t;
    qSegments = [];
    qSegStart = paused ? null : t;
  }

  function checkIdle(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    if (paused || lastActivity == null) return false;
    if (t - lastActivity < idleMs) return false;
    const pauseEnd = Math.min(t, lastActivity);
    if (segStart != null && pauseEnd > segStart) sessionSegments.push([segStart, pauseEnd]);
    if (qSegStart != null && pauseEnd > qSegStart) qSegments.push([qSegStart, pauseEnd]);
    segStart = null;
    qSegStart = null;
    paused = true;
    if (onPause) onPause(pauseEnd);
    return true;
  }

  function pauseNow(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    if (paused) return false;
    if (segStart != null && t > segStart) sessionSegments.push([segStart, t]);
    if (qSegStart != null && t > qSegStart) qSegments.push([qSegStart, t]);
    segStart = null;
    qSegStart = null;
    paused = true;
    if (onPause) onPause(t);
    return true;
  }

  function resumeNow(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    lastActivity = t;
    if (!paused) return false;
    paused = false;
    segStart = t;
    qSegStart = t;
    if (onResume) onResume(t);
    return true;
  }

  function recordActivity(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    if (!paused && lastActivity != null && t - lastActivity >= idleMs) {
      checkIdle(t);
    }
    if (paused) return resumeNow(t);
    lastActivity = t;
    return false;
  }

  function finishQuestion(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    checkIdle(t);
    const segs = qSegments.slice();
    if (!paused && qSegStart != null && t > qSegStart) segs.push([qSegStart, t]);
    qSegments = [];
    qSegStart = null;

    const dayMap = {};
    const dayOrder = [];
    let rawElapsedMs = 0;
    for (let i = 0; i < segs.length; i++) {
      const parts = splitSegmentByDay(segs[i][0], segs[i][1]);
      for (let j = 0; j < parts.length; j++) {
        const part = parts[j];
        rawElapsedMs += part.ms;
        if (dayMap[part.date] == null) {
          dayMap[part.date] = 0;
          dayOrder.push(part.date);
        }
        dayMap[part.date] += part.ms;
      }
    }
    rawElapsedMs = Math.max(0, Math.round(rawElapsedMs));
    const durationMs = Math.min(180000, Math.max(150, rawElapsedMs));
    let slices = [];
    if (rawElapsedMs > 0 && dayOrder.length > 0) {
      let sum = 0;
      let maxIdx = 0;
      for (let k = 0; k < dayOrder.length; k++) {
        const d = dayOrder[k];
        let val = Math.round(dayMap[d] * (durationMs / rawElapsedMs));
        if (val < 1 && dayMap[d] > 0) val = 1;
        slices.push({ date: d, ms: val });
        sum += val;
        if (val > slices[maxIdx].ms) maxIdx = k;
      }
      if (sum !== durationMs) slices[maxIdx].ms = Math.max(1, slices[maxIdx].ms + (durationMs - sum));
    } else {
      slices = [{ date: fmtLocalDate(t), ms: durationMs }];
    }

    return { rawElapsedMs, durationMs, slices };
  }

  function exportSegments(ts) {
    const t = Number.isFinite(ts) ? ts : nowFn();
    const out = sessionSegments.slice();
    if (!paused && segStart != null) {
      const activeEnd = lastActivity != null ? Math.min(t, lastActivity + idleMs) : t;
      if (activeEnd > segStart) out.push([segStart, activeEnd]);
    }
    return out;
  }

  function getSessionElapsedMs(ts) {
    const segs = exportSegments(ts);
    let sum = 0;
    for (let i = 0; i < segs.length; i++) sum += Math.max(0, segs[i][1] - segs[i][0]);
    return Math.round(sum);
  }

  return {
    startSession,
    startQuestion,
    recordActivity,
    checkIdle,
    pauseNow,
    resumeNow,
    finishQuestion,
    getSessionElapsedMs,
    exportSegments,
    isPaused: () => paused,
  };
}
