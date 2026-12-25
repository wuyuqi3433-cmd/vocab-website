// 新词学习流程纯逻辑（认读自评 + 看义跟写 + 轮内穿插巩固）
// 无 DOM 依赖，Node ESM 可直测。

export const CONSOLIDATION_TYPES = ['choice_cn', 'choice_word'];

const MAX_MERGED_DURATION_MS = 360000;

function formatLocalDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 在不修改原数组的情况下，将占位巩固题插入到 baseIdx + offset 位置（超过队尾则追加到末尾）。
 */
export function insertConsolidationQuestion(questions, baseIdx, placeholder, offset = 4) {
  const list = Array.isArray(questions) ? [...questions] : [];
  const start = Math.max(0, Number(baseIdx) || 0);
  const step = Math.max(1, Number(offset) || 4);
  const at = Math.min(start + step, list.length);
  list.splice(at, 0, placeholder);
  return list;
}

/**
 * 合并初学阶段与巩固阶段的耗时数据。
 * 单日合并上限 360000ms（6 分钟）；跨日时合并 slices，仅在跨越 >= 2 天时返回 durationSlices。
 */
export function mergeDurationData(prevMs, prevSlices, curMs, curSlices, fallbackDate = formatLocalDate()) {
  const pMs = Math.max(0, Math.round(Number(prevMs) || 0));
  const cMs = Math.max(0, Math.round(Number(curMs) || 0));
  const durationMs = Math.min(MAX_MERGED_DURATION_MS, pMs + cMs);

  const hasPrevSlices = Array.isArray(prevSlices) && prevSlices.length > 0;
  const hasCurSlices = Array.isArray(curSlices) && curSlices.length > 0;

  if (!hasPrevSlices && !hasCurSlices) {
    return { durationMs, durationSlices: null };
  }

  const merged = new Map();
  const addSlice = (date, ms) => {
    const d = String(date || '');
    const m = Math.round(Number(ms) || 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || m <= 0) return;
    merged.set(d, (merged.get(d) || 0) + m);
  };

  if (hasPrevSlices) {
    for (const s of prevSlices) addSlice(s?.date, s?.ms);
  } else if (pMs > 0) {
    const firstDate = hasCurSlices ? curSlices[0]?.date : fallbackDate;
    addSlice(firstDate || fallbackDate, pMs);
  }

  if (hasCurSlices) {
    for (const s of curSlices) addSlice(s?.date, s?.ms);
  } else if (cMs > 0) {
    const lastDate = hasPrevSlices ? prevSlices[prevSlices.length - 1]?.date : fallbackDate;
    addSlice(fallbackDate || lastDate, cMs);
  }

  // 若总和超出上限，按顺序裁剪多余毫秒
  let remaining = MAX_MERGED_DURATION_MS;
  const out = [];
  for (const [date, ms] of [...merged.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (remaining <= 0) break;
    const clamped = Math.min(ms, remaining);
    if (clamped > 0) {
      out.push({ date, ms: clamped });
      remaining -= clamped;
    }
  }

  return {
    durationMs,
    durationSlices: out.length >= 2 ? out : null,
  };
}

/**
 * 隐藏单词默写模式下，把例句中目标词（含常见屈折变化 s/es/ed/ing/ies/ied）替换为下划线，防泄底。
 */
export function maskWordInSentence(sentence, headword) {
  const src = String(sentence || '');
  const hw = String(headword || '').trim().toLowerCase();
  if (!src || !hw) return src;

  const forms = new Set([hw]);
  forms.add(hw + 's');
  forms.add(hw + 'es');
  forms.add(hw + 'ed');
  forms.add(hw + 'ing');
  if (hw.endsWith('e') && hw.length >= 3) {
    forms.add(hw.slice(0, -1) + 'ed');
    forms.add(hw.slice(0, -1) + 'ing');
  }
  if (hw.endsWith('y') && hw.length >= 3) {
    forms.add(hw.slice(0, -1) + 'ies');
    forms.add(hw.slice(0, -1) + 'ied');
  }
  if (hw.length >= 3 && /[^aeiou][aeiou][bdfglmnprt]$/.test(hw)) {
    const last = hw[hw.length - 1];
    forms.add(hw + last + 'ed');
    forms.add(hw + last + 'ing');
  }

  const sorted = [...forms].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const re = new RegExp(`(?<![A-Za-z])(?:${sorted.join('|')})(?![A-Za-z])`, 'gi');
  return src.replace(re, '______');
}

/**
 * 新词初学阶段标星（标记不熟）时，决定目标子态：
 * 仅在未完成、非只读且标星为 true 时，将 eval / confirm_known 推进到 learn_spell。
 */
export function resolveNewLearnStepOnStar(currentStep, { starred, answered = false, staticOnly = false } = {}) {
  const step = currentStep || 'eval';
  if (staticOnly || answered || !starred) return step;
  if (step === 'eval' || step === 'confirm_known') return 'learn_spell';
  return step;
}

/**
 * 汇总新词学习完成页统计。
 */
export function computeNewLearnSummary(questions, history) {
  const hist = Array.isArray(history) ? history : [];
  const qs = Array.isArray(questions) ? questions : [];
  const knownIds = new Set();
  const tracedIds = new Set();
  let checkTotal = 0;
  let checkCorrect = 0;

  for (const entry of hist) {
    if (!entry || !entry.q) continue;
    const cid = entry.q.card_id ?? entry.q.headword;
    if (entry.learnOutcome === 'known' && cid != null) {
      knownIds.add(cid);
    } else if (entry.learnOutcome === 'traced' && cid != null) {
      tracedIds.add(cid);
    }
    if (entry.q._learnCheck) {
      checkTotal++;
      if (entry.correct) checkCorrect++;
    }
  }

  const learnedSet = new Set([...knownIds, ...tracedIds]);
  const totalWords = learnedSet.size > 0
    ? learnedSet.size
    : new Set(qs.map((q) => q?.card_id ?? q?.headword).filter((x) => x != null)).size;

  return {
    totalWords,
    knownCount: knownIds.size,
    tracedCount: tracedIds.size,
    checkTotal,
    checkCorrect,
    checkPct: checkTotal > 0 ? Math.round((checkCorrect / checkTotal) * 100) : null,
  };
}
