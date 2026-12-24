// 图片 OCR 可视化选词纯逻辑
export function rectsIntersect(a, b) {
  if (!a || !b) return false;
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

export function findBoxesInRect(boxes, rect) {
  if (!Array.isArray(boxes) || !rect) return [];
  const hits = [];
  for (let i = 0; i < boxes.length; i++) {
    const item = boxes[i];
    if (item && item.box && rectsIntersect(item.box, rect)) {
      hits.push(item.id);
    }
  }
  return hits;
}

export function resolveMarqueeAction(selectedIds, hitIds, mode) {
  if (!Array.isArray(hitIds) || !hitIds.length) return 'none';
  if (mode === 'add' || mode === 'remove') return mode;
  let allSelected = true;
  for (let i = 0; i < hitIds.length; i++) {
    if (!selectedIds.has(hitIds[i])) {
      allSelected = false;
      break;
    }
  }
  return allSelected ? 'remove' : 'add';
}

export function applyMarqueeSelection(selectedIds, hitIds, mode) {
  const next = new Set(selectedIds);
  const action = resolveMarqueeAction(next, hitIds, mode || 'auto');
  if (action === 'add') {
    for (let i = 0; i < hitIds.length; i++) next.add(hitIds[i]);
  } else if (action === 'remove') {
    for (let j = 0; j < hitIds.length; j++) next.delete(hitIds[j]);
  }
  return { next, action };
}

export function collectSelectedWords(pages) {
  const seen = new Set();
  const words = [];
  if (!Array.isArray(pages)) return words;
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    if (!page || !Array.isArray(page.boxes) || !page.selectedIds) continue;
    for (let i = 0; i < page.boxes.length; i++) {
      const b = page.boxes[i];
      if (!page.selectedIds.has(b.id)) continue;
      const w = String(b.word || '').trim().toLowerCase();
      if (!w || seen.has(w)) continue;
      seen.add(w);
      words.push(w);
    }
  }
  return words;
}
