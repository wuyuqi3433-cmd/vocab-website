// 快捷键纯逻辑（P0-4）：把 keydown 事件归一成"意图"，由 app.js 的 handleShortcut 统一执行动作。
// 独立成 classic script，挂 window.resolveKeyIntent；同时兼容 CommonJS，便于 Node 单测。
(function (root) {
  'use strict';

  var STUDY_VIEW = 'view-study';

  // 入参：{key, inInput, hasModal, view, answered, historyPos, ctrlKey?, metaKey?, altKey?}
  // 返回：'next' | 'submit' | 'star' | 'replay' | 'help' | 'close' | 'back' | 'exit' | null
  function resolveKeyIntent(input) {
    try {
      var i = input || {};
      var key = i.key == null ? '' : String(i.key);

      // 0) 学习页内（含输入框聚焦）允许 Alt+R 重听发音，不与打字或浏览器刷新冲突
      if (i.altKey && !i.ctrlKey && !i.metaKey && !i.hasModal && i.view === STUDY_VIEW &&
          (key === 'r' || key === 'R' || i.code === 'KeyR')) {
        return 'replay';
      }

      // 1) 不拦截 Ctrl/Meta/Alt 组合（浏览器/系统快捷键优先）
      if (i.ctrlKey || i.metaKey || i.altKey) return null;

      // 2) 有弹窗：只认 Esc 关闭
      if (i.hasModal) return key === 'Escape' ? 'close' : null;

      // 3) 输入框聚焦：仅学习视图响应 Enter 提交 / Esc 失焦，其他页面不拦截输入框按键
      if (i.inInput) {
        if (i.view !== STUDY_VIEW) return null;
        if (key === 'Enter') return 'submit';
        if (key === 'Escape') return 'close';
        return null;
      }

      // 4) 帮助面板：任意场景的 '?'（输入框/弹窗内除外，见上）
      if (key === '?') return 'help';

      // 5) 只有学习视图响应其余快捷键；首页/词库页保持现状
      if (i.view !== STUDY_VIEW) return null;

      // 6) 历史回看：←/→ 由 handleShortcut 直接处理；支持 Esc 返回、R 重读、S 标星
      if (i.historyPos != null) {
        if (key === 'Escape') return 'back';
        if (key === 'r' || key === 'R') return 'replay';
        if (key === 's' || key === 'S') return 'star';
        return null;
      }

      // 7) 结果态（已作答）：下一题 / 标星 / 重听 / 返回
      if (i.answered) {
        if (key === ' ' || key === 'Spacebar' || key === 'Enter') return 'next';
        if (key === 's' || key === 'S') return 'star';
        if (key === 'r' || key === 'R') return 'replay';
        if (key === 'Escape') return 'back';
        return null;
      }

      // 8) 未作答：标星、重听（由上层按题型放行）、Esc 退出；空格不响应（避免误翻页）
      if (key === 's' || key === 'S') return 'star';
      if (key === 'r' || key === 'R') return 'replay';
      if (key === 'Escape') return 'exit';
      return null;
    } catch (_) {
      return null;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { resolveKeyIntent: resolveKeyIntent };
  if (root) root.resolveKeyIntent = resolveKeyIntent;
})(typeof window !== 'undefined' ? window : globalThis);
