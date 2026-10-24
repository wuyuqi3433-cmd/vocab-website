// 复习队列缓存：词库页预览时生成并缓存，点"复习"时复用同一份队列，
// 保证"按钮显示的题数 = 实际进入的题数"（当日有效，任何复习提交后失效）。
const cache = new Map(); // deckId -> { date: 'YYYY-MM-DD', questions: [] }

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = {
  get(deckId) {
    const c = cache.get(deckId);
    return c && c.date === today() ? c.questions : null;
  },
  set(deckId, questions) {
    cache.set(deckId, { date: today(), questions });
  },
  invalidate(deckId) {
    cache.delete(deckId);
  },
};
