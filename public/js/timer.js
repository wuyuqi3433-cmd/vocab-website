// 学习页活动计时与跨日切片纯逻辑：3 分钟无操作自动暂停，跨午夜按本地日历日切分。
// 独立成 classic script，挂 window.StudyTimer；同时兼容 CommonJS，便于 Node 单测。
(function (root) {
  'use strict';

  function fmtLocalDate(ts) {
    var d = new Date(ts);
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function splitSegmentByDay(startMs, endMs) {
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
    var out = [];
    var cursor = startMs;
    while (cursor < endMs) {
      var nextMid = new Date(cursor);
      nextMid.setHours(24, 0, 0, 0);
      var partEnd = Math.min(endMs, nextMid.getTime());
      if (partEnd > cursor) {
        out.push({ date: fmtLocalDate(cursor), start: cursor, end: partEnd, ms: partEnd - cursor });
      }
      cursor = partEnd;
    }
    return out;
  }

  function validSeg(seg) {
    return Array.isArray(seg) && seg.length === 2 &&
      Number.isFinite(Number(seg[0])) && Number.isFinite(Number(seg[1])) &&
      Number(seg[1]) > Number(seg[0]);
  }

  function createActivityTimer(opts) {
    var cfg = opts || {};
    var idleMs = Number.isFinite(Number(cfg.idleMs)) && Number(cfg.idleMs) > 0 ? Number(cfg.idleMs) : 180000;
    var nowFn = typeof cfg.now === 'function' ? cfg.now : function () { return Date.now(); };
    var onPause = typeof cfg.onPause === 'function' ? cfg.onPause : null;
    var onResume = typeof cfg.onResume === 'function' ? cfg.onResume : null;

    var sessionSegments = [];
    var segStart = null;
    var qSegments = [];
    var qSegStart = null;
    var lastActivity = null;
    var paused = false;

    function startSession(initialSegments, ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      sessionSegments = Array.isArray(initialSegments)
        ? initialSegments.filter(validSeg).map(function (s) { return [Number(s[0]), Number(s[1])]; })
        : [];
      segStart = t;
      qSegments = [];
      qSegStart = null;
      lastActivity = t;
      paused = false;
    }

    function startQuestion(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      if (segStart == null && !paused) segStart = t;
      if (lastActivity == null) lastActivity = t;
      qSegments = [];
      qSegStart = paused ? null : t;
    }

    function checkIdle(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      if (paused || lastActivity == null) return false;
      if (t - lastActivity < idleMs) return false;
      var pauseEnd = Math.min(t, lastActivity);
      if (segStart != null && pauseEnd > segStart) sessionSegments.push([segStart, pauseEnd]);
      if (qSegStart != null && pauseEnd > qSegStart) qSegments.push([qSegStart, pauseEnd]);
      segStart = null;
      qSegStart = null;
      paused = true;
      if (onPause) onPause(pauseEnd);
      return true;
    }

    function pauseNow(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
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
      var t = Number.isFinite(ts) ? ts : nowFn();
      lastActivity = t;
      if (!paused) return false;
      paused = false;
      segStart = t;
      qSegStart = t;
      if (onResume) onResume(t);
      return true;
    }

    function recordActivity(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      if (!paused && lastActivity != null && t - lastActivity >= idleMs) {
        checkIdle(t);
      }
      if (paused) return resumeNow(t);
      lastActivity = t;
      return false;
    }

    function finishQuestion(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      checkIdle(t);
      var segs = qSegments.slice();
      if (!paused && qSegStart != null && t > qSegStart) segs.push([qSegStart, t]);
      qSegments = [];
      qSegStart = null;

      var dayMap = {};
      var dayOrder = [];
      var rawElapsedMs = 0;
      for (var i = 0; i < segs.length; i++) {
        var parts = splitSegmentByDay(segs[i][0], segs[i][1]);
        for (var j = 0; j < parts.length; j++) {
          var part = parts[j];
          rawElapsedMs += part.ms;
          if (dayMap[part.date] == null) {
            dayMap[part.date] = 0;
            dayOrder.push(part.date);
          }
          dayMap[part.date] += part.ms;
        }
      }
      rawElapsedMs = Math.max(0, Math.round(rawElapsedMs));
      var durationMs = Math.min(180000, Math.max(150, rawElapsedMs));
      var slices = [];
      if (rawElapsedMs > 0 && dayOrder.length > 0) {
        var sum = 0;
        var maxIdx = 0;
        for (var k = 0; k < dayOrder.length; k++) {
          var d = dayOrder[k];
          var val = Math.round(dayMap[d] * (durationMs / rawElapsedMs));
          if (val < 1 && dayMap[d] > 0) val = 1;
          slices.push({ date: d, ms: val });
          sum += val;
          if (val > slices[maxIdx].ms) maxIdx = k;
        }
        if (sum !== durationMs) slices[maxIdx].ms = Math.max(1, slices[maxIdx].ms + (durationMs - sum));
      } else {
        slices = [{ date: fmtLocalDate(t), ms: durationMs }];
      }

      return { rawElapsedMs: rawElapsedMs, durationMs: durationMs, slices: slices };
    }

    function exportSegments(ts) {
      var t = Number.isFinite(ts) ? ts : nowFn();
      var out = sessionSegments.slice();
      if (!paused && segStart != null) {
        var activeEnd = lastActivity != null ? Math.min(t, lastActivity + idleMs) : t;
        if (activeEnd > segStart) out.push([segStart, activeEnd]);
      }
      return out;
    }

    function getSessionElapsedMs(ts) {
      var segs = exportSegments(ts);
      var sum = 0;
      for (var i = 0; i < segs.length; i++) sum += Math.max(0, segs[i][1] - segs[i][0]);
      return Math.round(sum);
    }

    return {
      startSession: startSession,
      startQuestion: startQuestion,
      recordActivity: recordActivity,
      checkIdle: checkIdle,
      pauseNow: pauseNow,
      resumeNow: resumeNow,
      finishQuestion: finishQuestion,
      getSessionElapsedMs: getSessionElapsedMs,
      exportSegments: exportSegments,
      isPaused: function () { return paused; },
    };
  }

  var api = {
    fmtLocalDate: fmtLocalDate,
    splitSegmentByDay: splitSegmentByDay,
    createActivityTimer: createActivityTimer,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.StudyTimer = api;
})(typeof window !== 'undefined' ? window : globalThis);
