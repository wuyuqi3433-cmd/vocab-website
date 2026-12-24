// 拼写题「跟写」纯逻辑（P2-9）
const LETTER = /[A-Za-z]/;

export function traceStep(target, typedIndex, key) {
  try {
    const t = String(target == null ? '' : target).replace(/^\s+|\s+$/g, '');
    const idx = Number(typedIndex);
    if (!t || !Number.isInteger(idx) || idx < 0 || idx > t.length) return { ok: false };
    const k = typeof key === 'string' ? key : '';
    if (k.length !== 1 || !LETTER.test(k)) return { ok: false };
    let i = idx;
    while (i < t.length && !LETTER.test(t[i])) i++;
    if (i >= t.length) return { ok: false };
    if (t[i].toLowerCase() !== k.toLowerCase()) return { ok: false };
    let next = i + 1;
    while (next < t.length && !LETTER.test(t[next])) next++;
    return { ok: true, nextIndex: next };
  } catch {
    return { ok: false };
  }
}
