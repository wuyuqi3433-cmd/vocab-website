// 拼写题「跟写」纯逻辑（P2-9）：逐字母比对，大小写不敏感；空格/连字符等分隔符自动跳过。
// 独立成 classic script，挂 window.traceStep；同时兼容 CommonJS，便于 Node 单测。
(function (root) {
  'use strict';

  var LETTER = /[A-Za-z]/;

  // target: 目标单词
  // typedIndex: 当前下一个待匹配字符在 target 中的下标
  // key: 本次按下的键
  // 返回 {ok:false} 或 {ok:true, nextIndex}
  function traceStep(target, typedIndex, key) {
    try {
      var t = String(target == null ? '' : target).replace(/^\s+|\s+$/g, '');
      var idx = Number(typedIndex);
      if (!t || !Number.isInteger(idx) || idx < 0 || idx > t.length) return { ok: false };
      var k = typeof key === 'string' ? key : '';
      if (k.length !== 1 || !LETTER.test(k)) return { ok: false }; // 非字母键不计错、不前进
      var i = idx;
      // 空格/连字符/撇号等非字母字符自动跳过（不要求用户输入）
      while (i < t.length && !LETTER.test(t[i])) i++;
      if (i >= t.length) return { ok: false };
      if (t[i].toLowerCase() !== k.toLowerCase()) return { ok: false };
      var next = i + 1;
      while (next < t.length && !LETTER.test(t[next])) next++;
      return { ok: true, nextIndex: next };
    } catch (_) {
      return { ok: false };
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { traceStep: traceStep };
  if (root) root.traceStep = traceStep;
})(typeof window !== 'undefined' ? window : globalThis);
