// 快捷键纯逻辑（P0-4 + 自定义快捷键 + 一键标为已掌握）
const STUDY_VIEW = 'view-study';

export const DEFAULT_KEY_MAP = {
  next: 'Space',
  star: 'S',
  replay: 'R',
  master: 'M',
  help: '?',
};

export const RESERVED_KEYS = ['Enter', 'Escape', '1', '2', '3', '4', 'ArrowLeft', 'ArrowRight'];

const IGNORED_KEYS = {
  Shift: 1, Control: 1, Alt: 1, Meta: 1, CapsLock: 1, NumLock: 1, ScrollLock: 1,
  Dead: 1, Process: 1, Unidentified: 1, ContextMenu: 1,
};

export function normalizeShortcutKey(key, code) {
  const k = key == null ? '' : String(key);
  const c = code == null ? '' : String(code);
  if (!k || IGNORED_KEYS[k]) return null;
  if (k === ' ' || k === 'Spacebar' || k === 'Space' || c === 'Space') return 'Space';
  if (/^[a-zA-Z]$/.test(k)) return k.toUpperCase();
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (
    k === 'Enter' || k === 'Escape' || k === 'Tab' || k === 'Backspace' ||
    k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown'
  ) return k;
  if (k.length === 1) return k;
  return null;
}

export function formatShortcutKey(k) {
  return k === 'Space' ? 'Space' : String(k || '');
}

export function sanitizeKeyMap(raw) {
  let out = { ...DEFAULT_KEY_MAP };
  if (!raw || typeof raw !== 'object') return out;
  const used = {};
  const actions = ['next', 'star', 'replay', 'master', 'help'];
  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    const norm = normalizeShortcutKey(raw[act]);
    if (norm && RESERVED_KEYS.indexOf(norm) === -1 && !used[norm]) {
      out[act] = norm;
      used[norm] = act;
    } else {
      used[out[act]] = act;
    }
  }
  const seen = {};
  for (let j = 0; j < actions.length; j++) {
    const a = actions[j];
    if (seen[out[a]]) {
      out = { ...DEFAULT_KEY_MAP };
      break;
    }
    seen[out[a]] = 1;
  }
  return out;
}

export function matchesBinding(key, code, binding) {
  if (!binding) return false;
  const k = key == null ? '' : String(key);
  const c = code == null ? '' : String(code);
  if (binding === 'Space') return k === ' ' || k === 'Spacebar' || c === 'Space';
  if (/^[A-Z]$/.test(binding)) return k.toUpperCase() === binding || c === 'Key' + binding;
  return k === binding;
}

export function resolveKeyIntent(input) {
  try {
    const i = input || {};
    const key = i.key == null ? '' : String(i.key);
    const code = i.code == null ? '' : String(i.code);
    const km = sanitizeKeyMap(i.keyMap);

    if (
      i.altKey && !i.ctrlKey && !i.metaKey && !i.hasModal && i.view === STUDY_VIEW &&
      (/^[A-Z]$/.test(km.replay) ? matchesBinding(key, code, km.replay) : (key === 'r' || key === 'R' || code === 'KeyR'))
    ) {
      return 'replay';
    }

    if (i.ctrlKey || i.metaKey || i.altKey) return null;
    if (i.hasModal) return key === 'Escape' ? 'close' : null;

    if (i.inInput) {
      if (i.view !== STUDY_VIEW) return null;
      if (key === 'Enter') return 'submit';
      if (key === 'Escape') return 'close';
      return null;
    }

    if (matchesBinding(key, code, km.help)) return 'help';
    if (i.view !== STUDY_VIEW) return null;

    if (i.historyPos != null) {
      if (key === 'Escape') return 'back';
      if (matchesBinding(key, code, km.replay)) return 'replay';
      if (matchesBinding(key, code, km.star)) return 'star';
      return null;
    }

    if (i.answered) {
      if (matchesBinding(key, code, km.next) || key === 'Enter') return 'next';
      if (matchesBinding(key, code, km.star)) return 'star';
      if (matchesBinding(key, code, km.replay)) return 'replay';
      if (matchesBinding(key, code, km.master)) return 'master';
      if (key === 'Escape') return 'back';
      return null;
    }

    if (matchesBinding(key, code, km.star)) return 'star';
    if (matchesBinding(key, code, km.replay)) return 'replay';
    if (matchesBinding(key, code, km.master)) return 'master';
    if (key === 'Escape') return 'exit';
    return null;
  } catch {
    return null;
  }
}

export const KeyBindings = {
  resolveKeyIntent,
  DEFAULT_KEY_MAP,
  RESERVED_KEYS,
  normalizeShortcutKey,
  formatShortcutKey,
  sanitizeKeyMap,
};
