// 评分纯函数（P0-2）：把「对=3 / 近似=2 / 错=1」细分为 1–4，交给 FSRS。
const SPELLING_KINDS = ['spelling', 'listening', 'wordform'];
const CHOICE_KINDS = ['choice_cn', 'choice_word', 'synonym', 'fill_blank'];
const DEFAULT_EASY_MS = 1200;

export function gradeAnswer(input) {
  try {
    const i = input || {};
    const correct = !!i.correct;
    const near = !!i.near;
    const kind = String(i.kind || '');
    const backspaces = Math.max(0, Math.floor(Number(i.backspaces) || 0));
    const usedHint = !!i.usedHint;
    const elapsedMs = Number(i.elapsedMs);
    let easyMs = Number(i.easyMs);
    if (!Number.isFinite(easyMs) || easyMs <= 0) easyMs = DEFAULT_EASY_MS;

    if (SPELLING_KINDS.indexOf(kind) >= 0) {
      if (near) return 2;
      if (!correct) return 1;
      if (!backspaces && !usedHint) return 4;
      return 3;
    }

    if (CHOICE_KINDS.indexOf(kind) >= 0) {
      if (!correct) return 1;
      if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < easyMs) return 4;
      return 3;
    }

    return correct ? 3 : 1;
  } catch {
    return input && input.correct ? 3 : 1;
  }
}
