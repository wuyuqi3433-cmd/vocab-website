// 学习会话持久化（与原版 vocab-study-session 结构完全兼容）
export const SESSION_KEY = 'vocab-study-session';

export function isSameLocalDay(ts) {
  if (!ts) return false;
  const d = new Date(ts);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

export function readSavedSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!s || !Array.isArray(s.questions) || !s.questions.length) return null;
    return s;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function cleanStaleSession() {
  const s = readSavedSession();
  if (!s) return;
  if (s.index >= s.questions.length) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  if (s.mode === 'review' && !isSameLocalDay(s.savedAt)) {
    localStorage.removeItem(SESSION_KEY);
  }
}

export function getSavedSession(deckId) {
  const s = readSavedSession();
  if (!s || s.deckId !== deckId || s.index >= s.questions.length) return null;
  return s;
}

export function saveSessionData(data) {
  if (data.mode === 'wrong' || data.mode === 'mock') return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      ...data,
      savedAt: Date.now(),
    }));
  } catch {
    /* ignore quota errors */
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export function removeWordFromSavedSession(deckId, wordId) {
  const saved = readSavedSession();
  if (!saved || saved.deckId !== deckId || !Array.isArray(saved.questions)) return;
  const origIdx = Number(saved.index) || 0;
  let removedBefore = 0;
  const nextQ = saved.questions.filter((q, idx) => {
    const remove = q && q.word_id === wordId;
    if (remove && idx < origIdx) removedBefore++;
    return !remove;
  });
  if (!nextQ.length || origIdx - removedBefore >= nextQ.length) {
    clearSession();
  } else if (nextQ.length !== saved.questions.length) {
    saved.questions = nextQ;
    saved.index = origIdx - removedBefore;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(saved));
    } catch {
      /* ignore */
    }
  }
}
