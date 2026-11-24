// 评分纯函数（P0-2）：把「对=3 / 近似=2 / 错=1」细分为 1–4，交给 FSRS。
// 独立成 classic script，挂 window.gradeAnswer；同时兼容 CommonJS，便于 Node 直测。
(function (root) {
  'use strict';

  var SPELLING_KINDS = ['spelling', 'listening', 'wordform'];
  var CHOICE_KINDS = ['choice_cn', 'choice_word', 'synonym', 'fill_blank'];
  var DEFAULT_EASY_MS = 1200;

  // 入参：{correct, near, backspaces, usedHint, elapsedMs, kind, easyMs?}
  // 返回：1 重来 / 2 困难 / 3 良好 / 4 容易
  function gradeAnswer(input) {
    try {
      var i = input || {};
      var correct = !!i.correct;
      var near = !!i.near;
      var kind = String(i.kind || '');
      var backspaces = Math.max(0, Math.floor(Number(i.backspaces) || 0));
      var usedHint = !!i.usedHint;
      var elapsedMs = Number(i.elapsedMs);
      var easyMs = Number(i.easyMs);
      if (!isFinite(easyMs) || easyMs <= 0) easyMs = DEFAULT_EASY_MS;

      // 拼写类：错了看是不是近似；对了看有没有用提示/退格
      if (SPELLING_KINDS.indexOf(kind) >= 0) {
        if (near) return 2;
        if (!correct) return 1;
        if (!backspaces && !usedHint) return 4;
        return 3;
      }

      // 选择类：对了看是不是秒答
      if (CHOICE_KINDS.indexOf(kind) >= 0) {
        if (!correct) return 1;
        if (isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < easyMs) return 4;
        return 3;
      }

      // 兜底：未知题型/异常输入
      return correct ? 3 : 1;
    } catch (_) {
      return input && input.correct ? 3 : 1;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { gradeAnswer: gradeAnswer };
  if (root) root.gradeAnswer = gradeAnswer;
})(typeof window !== 'undefined' ? window : globalThis);
