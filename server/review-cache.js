// 复习队列缓存：词库页预览时生成并缓存，点"复习"时复用同一份队列，
// 保证"按钮显示的题数 = 实际进入的题数"。
// 新鲜度判定 = 日期 + 当期"到期卡集合"指纹 + 当期"星标加练候选集合"指纹：
//   日期变了作废；到期时刻陆续到来（日历日语义）导致到期集合变化时也作废；
//   星标增删/自动摘星会改变混入的加练题，也必须让缓存失效（否则题数会滞后）；
//   任何复习提交（改变 due/stability）都会由调用方主动 invalidate。
const crypto = require('crypto');
const db = require('./db');
const cache = new Map(); // deckId -> { key, questions }

const stmtDueIds = db.prepare(`
  SELECT c.id FROM cards c JOIN words w ON w.id = c.word_id
  WHERE w.deck_id = ? AND c.repetitions > 0 AND c.suspended = 0
    AND substr(c.due_date, 1, 10) <= date('now','localtime')
  ORDER BY c.id
`);

// 与 quiz 路由的星标加练候选查询保持一致（starred / 未到期 / 今天没复习 / 最多 5 个）
const stmtStarIds = db.prepare(`
  SELECT c.id FROM cards c JOIN words w ON w.id = c.word_id
  WHERE w.deck_id = ? AND c.starred = 1 AND c.repetitions > 0 AND c.suspended = 0
    AND substr(c.due_date, 1, 10) > date('now','localtime')
    AND (c.last_reviewed IS NULL OR date(c.last_reviewed) < date('now','localtime'))
  ORDER BY c.last_reviewed ASC LIMIT 5
`);

function fingerprint(deckId) {
  const date = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const today = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const dueIds = stmtDueIds.all(deckId).map((r) => r.id).join(',');
  const starIds = stmtStarIds.all(deckId).map((r) => r.id).join(',');
  return crypto.createHash('md5').update(today + '|' + dueIds + '|' + starIds).digest('hex');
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
