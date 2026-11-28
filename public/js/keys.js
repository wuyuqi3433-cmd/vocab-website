// 快捷键纯逻辑（P0-4 + 自定义快捷键 + 一键标为已掌握）：把 keydown 事件归一成"意图"，
// 由 app.js 的 handleShortcut 统一执行动作。独立成 classic script，挂 window；同时兼容 CommonJS。
(function (root) {
  'use strict';

  var STUDY_VIEW = 'view-study';
  var DEFAULT_KEY_MAP = {
    next: 'Space',
    star: 'S',
    replay: 'R',
    master: 'M',
    help: '?',
  };
  var RESERVED_KEYS = ['Enter', 'Escape', '1', '2', '3', '4', 'ArrowLeft', 'ArrowRight'];
  var IGNORED_KEYS = {
    Shift: 1, Control: 1, Alt: 1, Meta: 1, CapsLock: 1, NumLock: 1, ScrollLock: 1,
    Dead: 1, Process: 1, Unidentified: 1, ContextMenu: 1,
  };

  function normalizeShortcutKey(key, code) {
    var k = key == null ? '' : String(key);
    var c = code == null ? '' : String(code);
    if (!k || IGNORED_KEYS[k]) return null;
    if (k === ' ' || k === 'Spacebar' || k === 'Space' || c === 'Space') return 'Space';
    if (/^[a-zA-Z]$/.test(k)) return k.toUpperCase();
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (k === 'Enter' || k === 'Escape' || k === 'Tab' || k === 'Backspace' ||
        k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') return k;
    if (k.length === 1) return k;
    return null;
  }

  function formatShortcutKey(k) {
    return k === 'Space' ? 'Space' : String(k || '');
  }

  function sanitizeKeyMap(raw) {
    var out = {
      next: DEFAULT_KEY_MAP.next,
      star: DEFAULT_KEY_MAP.star,
      replay: DEFAULT_KEY_MAP.replay,
      master: DEFAULT_KEY_MAP.master,
      help: DEFAULT_KEY_MAP.help,
    };
    if (!raw || typeof raw !== 'object') return out;
    var used = {};
    var actions = ['next', 'star', 'replay', 'master', 'help'];
    for (var i = 0; i < actions.length; i++) {
      var act = actions[i];
      var norm = normalizeShortcutKey(raw[act]);
      if (norm && RESERVED_KEYS.indexOf(norm) === -1 && !used[norm]) {
        out[act] = norm;
        used[norm] = act;
      } else {
        used[out[act]] = act;
      }
    }
    // 防止某项回退到默认值时与另一项的自定义值冲突
    var seen = {};
    for (var j = 0; j < actions.length; j++) {
      var a = actions[j];
      if (seen[out[a]]) {
        out = {
          next: DEFAULT_KEY_MAP.next,
          star: DEFAULT_KEY_MAP.star,
          replay: DEFAULT_KEY_MAP.replay,
          master: DEFAULT_KEY_MAP.master,
          help: DEFAULT_KEY_MAP.help,
        };
        break;
      }
      seen[out[a]] = 1;
    }
    return out;
  }

  function matchesBinding(key, code, binding) {
    if (!binding) return false;
    var k = key == null ? '' : String(key);
    var c = code == null ? '' : String(code);
    if (binding === 'Space') return k === ' ' || k === 'Spacebar' || c === 'Space';
    if (/^[A-Z]$/.test(binding)) return k.toUpperCase() === binding || c === 'Key' + binding;
    return k === binding;
  }

  // 入参：{key, code?, inInput, hasModal, view, answered, historyPos, ctrlKey?, metaKey?, altKey?, keyMap?}
  // 返回：'next' | 'submit' | 'star' | 'replay' | 'master' | 'help' | 'close' | 'back' | 'exit' | null
  function resolveKeyIntent(input) {
    try {
      var i = input || {};
      var key = i.key == null ? '' : String(i.key);
      var code = i.code == null ? '' : String(i.code);
      var km = sanitizeKeyMap(i.keyMap);

      // 0) 学习页内（含输入框聚焦）允许 Alt+重听键（如 Alt+R）重听发音，不与打字或浏览器刷新冲突
      if (i.altKey && !i.ctrlKey && !i.metaKey && !i.hasModal && i.view === STUDY_VIEW &&
          (/^[A-Z]$/.test(km.replay) ? matchesBinding(key, code, km.replay) : (key === 'r' || key === 'R' || code === 'KeyR'))) {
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

      // 4) 帮助面板：任意非弹窗非输入框场景
      if (matchesBinding(key, code, km.help)) return 'help';

      // 5) 只有学习视图响应其余快捷键；首页/词库页保持现状
      if (i.view !== STUDY_VIEW) return null;

      // 6) 历史回看：←/→ 由 handleShortcut 直接处理；支持 Esc 返回、重读、标星
      if (i.historyPos != null) {
        if (key === 'Escape') return 'back';
        if (matchesBinding(key, code, km.replay)) return 'replay';
        if (matchesBinding(key, code, km.star)) return 'star';
        return null;
      }

      // 7) 结果态（已作答）：下一题 / 标星 / 重听 / 已掌握 / 返回
      if (i.answered) {
        if (matchesBinding(key, code, km.next) || key === 'Enter') return 'next';
        if (matchesBinding(key, code, km.star)) return 'star';
        if (matchesBinding(key, code, km.replay)) return 'replay';
        if (matchesBinding(key, code, km.master)) return 'master';
        if (key === 'Escape') return 'back';
        return null;
      }

      // 8) 未作答：标星、重听、已掌握、Esc 退出；翻页键不响应（避免误翻页）
      if (matchesBinding(key, code, km.star)) return 'star';
      if (matchesBinding(key, code, km.replay)) return 'replay';
      if (matchesBinding(key, code, km.master)) return 'master';
      if (key === 'Escape') return 'exit';
      return null;
    } catch (_) {
      return null;
    }
  }

  var exported = {
    resolveKeyIntent: resolveKeyIntent,
    DEFAULT_KEY_MAP: DEFAULT_KEY_MAP,
    RESERVED_KEYS: RESERVED_KEYS,
    normalizeShortcutKey: normalizeShortcutKey,
    formatShortcutKey: formatShortcutKey,
    sanitizeKeyMap: sanitizeKeyMap,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (root) {
    root.resolveKeyIntent = resolveKeyIntent;
    root.KeyBindings = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
