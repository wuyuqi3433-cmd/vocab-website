// 统一 API 请求封装 + pendingReviews 队列（防题数竞态 & keepalive 补发）
export async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText || `HTTP ${res.status}`);
  return data;
}

const inFlightReviews = [];

export function trackReviewPromise(p) {
  inFlightReviews.push(p);
  p.finally(() => {
    const i = inFlightReviews.indexOf(p);
    if (i >= 0) inFlightReviews.splice(i, 1);
  });
  return p;
}

export async function waitPendingReviews() {
  const list = inFlightReviews.slice();
  if (!list.length) return;
  try {
    await Promise.allSettled(list);
  } catch {
    /* ignore */
  }
}

export function submitReviewRequest({ cardId, rating, qtype, wrongType, durationMs, durationSlices, usedTrace }) {
  return fetch(`/api/cards/${cardId}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rating,
      qtype,
      wrong_type: wrongType || undefined,
      duration_ms: durationMs || 0,
      duration_slices: durationSlices || undefined,
      used_trace: usedTrace ? 1 : 0,
    }),
    keepalive: true,
  }).then((r) => {
    if (!r.ok) {
      const err = new Error('HTTP ' + r.status);
      err.status = r.status;
      throw err;
    }
    return r.json();
  });
}

let flushingReviews = false;

export async function flushPendingHistoryReviews(history, onSuccess) {
  if (!Array.isArray(history) || flushingReviews) return;
  const entries = history.filter((e) => e && e.pending && e.q);
  if (!entries.length) return;
  flushingReviews = true;
  try {
    for (const entry of entries) {
      try {
        const data = await submitReviewRequest({
          cardId: entry.q.card_id,
          rating: entry.rating,
          qtype: entry.submitQtype !== undefined ? entry.submitQtype : entry.q.type,
          wrongType: entry.wrongType,
          durationMs: entry.duration || 0,
          durationSlices: entry.duration_slices || undefined,
          usedTrace: entry.ratingMeta?.usedTrace,
        });
        delete entry.pending;
        if (onSuccess) onSuccess(entry, data);
      } catch (err) {
        if (err && err.status >= 400 && err.status < 500) {
          delete entry.pending; // 4xx 重试也不会成功
        }
      }
    }
  } finally {
    flushingReviews = false;
  }
}
