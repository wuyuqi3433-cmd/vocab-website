// 图片 OCR 可视化选词纯逻辑：矩形相交判定、框选批量增删与跨图去重汇总。
// 独立成 classic script，挂 window.OcrSelect；同时兼容 CommonJS，便于 Node 单测。
(function (root) {
  'use strict';

  function rectsIntersect(a, b) {
    if (!a || !b) return false;
    return (
      a.x < b.x + b.w &&
      a.x + a.w > b.x &&
      a.y < b.y + b.h &&
      a.y + a.h > b.y
    );
  }

  function findBoxesInRect(boxes, rect) {
    if (!Array.isArray(boxes) || !rect) return [];
    var hits = [];
    for (var i = 0; i < boxes.length; i++) {
      var item = boxes[i];
      if (item && item.box && rectsIntersect(item.box, rect)) {
        hits.push(item.id);
      }
    }
    return hits;
  }

  // 判断当前框选应执行“加入”还是“取消”：当框内所有候选词均已选中时执行取消，否则批量选中
  function resolveMarqueeAction(selectedIds, hitIds, mode) {
    if (!Array.isArray(hitIds) || !hitIds.length) return 'none';
    if (mode === 'add' || mode === 'remove') return mode;
    var allSelected = true;
    for (var i = 0; i < hitIds.length; i++) {
      if (!selectedIds.has(hitIds[i])) {
        allSelected = false;
        break;
      }
    }
    return allSelected ? 'remove' : 'add';
  }

  function applyMarqueeSelection(selectedIds, hitIds, mode) {
    var next = new Set(selectedIds);
    var action = resolveMarqueeAction(next, hitIds, mode || 'auto');
    if (action === 'add') {
      for (var i = 0; i < hitIds.length; i++) next.add(hitIds[i]);
    } else if (action === 'remove') {
      for (var j = 0; j < hitIds.length; j++) next.delete(hitIds[j]);
    }
    return { next: next, action: action };
  }

  // 汇总多张图片中所有已选框对应的唯一单词（按出现顺序去重）
  function collectSelectedWords(pages) {
    var seen = new Set();
    var words = [];
    if (!Array.isArray(pages)) return words;
    for (var p = 0; p < pages.length; p++) {
      var page = pages[p];
      if (!page || !Array.isArray(page.boxes) || !page.selectedIds) continue;
      for (var i = 0; i < page.boxes.length; i++) {
        var b = page.boxes[i];
        if (!page.selectedIds.has(b.id)) continue;
        var w = String(b.word || '').trim().toLowerCase();
        if (!w || seen.has(w)) continue;
        seen.add(w);
        words.push(w);
      }
    }
    return words;
  }

  var api = {
    rectsIntersect: rectsIntersect,
    findBoxesInRect: findBoxesInRect,
    resolveMarqueeAction: resolveMarqueeAction,
    applyMarqueeSelection: applyMarqueeSelection,
    collectSelectedWords: collectSelectedWords,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.OcrSelect = api;
})(typeof window !== 'undefined' ? window : globalThis);
