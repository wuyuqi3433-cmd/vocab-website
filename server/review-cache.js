// 复习队列缓存：词库页预览时生成并缓存，点"复习"时复用同一份队列，
// 保证"按钮显示的题数 = 实际进入的题数"。
// 新鲜度判定 = 日期 + 当期到期卡集合的指纹：
//   日期变了作废；到期时刻陆续到来（日历日语义）导致到期集合变化时也作废；
//   任何复习提交（改变 due/stability）都会由调用方主动 invalidate。
const crypto = require('crypto');
const db = require('./db');
const cache = new Map(); // deckId -> { key, questions }

function fingerprint(deckId) {
  const date = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const today = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const ids = db.prepare(`
    SELECT c.id FROM cards c JOIN words w ON w.id = c.word_id
    WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0
      AND substr(c.due_date, 1, 10) <= date('now','localtime')
    ORDER BY c.id
  `).all(deckId).map((r) => r.id).join(',');
  return crypto.createHash('md5').update(today + '|' + ids).digest('hex');
}

module.exports = {
  get(deckId) {
    const c = cache.get(deckId);
    return c && c.key === fingerprint(deckId) ? c.questions : null;
  },
  set(deckId, questions) {
    cache.set(deckId, { key: fingerprint(deckId), questions });
  },
  invalidate(deckId) {
    cache.delete(deckId);
  },
};
