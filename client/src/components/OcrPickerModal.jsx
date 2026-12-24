import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { toast } from 'sonner';
import { findBoxesInRect, resolveMarqueeAction, applyMarqueeSelection, collectSelectedWords } from '../lib/pure/ocrSelect';
import { useApp } from '../context/AppContext';
import AnimatedModal from './AnimatedModal';

const OCR_BASE_WIDTH = 680;

export default function OcrPickerModal({ open, pages, setPages, startPageIdx = 0, onClose, onFillWords, onImportNow }) {
  const { registerModal } = useApp();
  const [currentIdx, setCurrentIdx] = useState(startPageIdx);
  const [zoom, setZoom] = useState(100);
  const [zoomBeforeImgOnly, setZoomBeforeImgOnly] = useState(100);
  const [imageOnly, setImageOnly] = useState(false);
  const [hoverHint, setHoverHint] = useState('悬停单词可预览释义');
  const [importing, setImporting] = useState(false);
  const [marquee, setMarquee] = useState(null); // { x, y, w, h, action, hitSet }
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setCurrentIdx(Math.max(0, Math.min(startPageIdx, (pages?.length || 1) - 1)));
    setZoom(100);
    setImageOnly(false);
    setImporting(false);
    setMarquee(null);
    return registerModal();
  }, [open, startPageIdx, registerModal]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (imageOnly) {
          setImageOnly(false);
          setZoom(zoomBeforeImgOnly);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, imageOnly, zoomBeforeImgOnly, onClose]);

  const page = pages?.[currentIdx] || null;
  const selectedWords = useMemo(() => collectSelectedWords(pages || []), [pages]);

  const updateZoom = (next) => setZoom(Math.max(75, Math.min(200, next)));

  const toggleImageOnly = (flag) => {
    if (flag === imageOnly) return;
    setImageOnly(flag);
    if (flag) {
      setZoomBeforeImgOnly(zoom);
      setZoom(125);
    } else {
      setZoom(zoomBeforeImgOnly);
    }
  };

  const updatePageSelected = (pageIndex, nextSet) => {
    setPages((prev) => prev.map((p, idx) => (idx === pageIndex ? { ...p, selectedIds: nextSet } : p)));
  };

  const handleCanvasPointerDown = (e) => {
    if (e.button !== 0 || !page || !canvasRef.current) return;
    e.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const startY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const startBoxEl = e.target.closest('.ocr-word-box');
    const startBoxId = startBoxEl ? Number(startBoxEl.dataset.boxId) : null;

    let dragging = false;
    let lastHitIds = [];

    const onMove = (ev) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!dragging && Math.hypot(dx, dy) < 5) return;
      dragging = true;
      const curRect = canvasRef.current?.getBoundingClientRect();
      if (!curRect) return;
      const curX = Math.max(0, Math.min(curRect.width, ev.clientX - curRect.left));
      const curY = Math.max(0, Math.min(curRect.height, ev.clientY - curRect.top));
      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);
      const normRect = {
        x: x / curRect.width,
        y: y / curRect.height,
        w: w / curRect.width,
        h: h / curRect.height,
      };
      lastHitIds = findBoxesInRect(page.boxes, normRect);
      const action = resolveMarqueeAction(page.selectedIds, lastHitIds, 'auto');
      setMarquee({ x, y, w, h, action, hitSet: new Set(lastHitIds) });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setMarquee(null);
      if (dragging) {
        if (lastHitIds.length) {
          const { next } = applyMarqueeSelection(page.selectedIds, lastHitIds, 'auto');
          updatePageSelected(currentIdx, next);
        }
      } else if (startBoxId != null) {
        const next = new Set(page.selectedIds);
        if (next.has(startBoxId)) next.delete(startBoxId);
        else next.add(startBoxId);
        updatePageSelected(currentIdx, next);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const removeWordAcrossPages = (targetWord) => {
    setPages((prev) => prev.map((p) => {
      const next = new Set(p.selectedIds);
      for (const b of p.boxes) {
        if (b.word === targetWord) next.delete(b.id);
      }
      return { ...p, selectedIds: next };
    }));
  };

  const handleImportNow = async () => {
    if (!selectedWords.length || importing) return;
    setImporting(true);
    try {
      await onImportNow(selectedWords);
      onClose();
    } catch (err) {
      toast.error(err.message || '导入失败');
      setImporting(false);
    }
  };

  return (
    <AnimatedModal
      open={open && !!page}
      onClose={onClose}
      overlayClassName="ocr-overlay"
      cardClassName={`ocr-modal ${imageOnly ? 'image-only' : ''}`}
      disableEsc
      ariaLabel="图片选词"
    >
      {page && (
        <>
          <div className="ocr-modal-head">
            <div className="ocr-modal-title-wrap">
              <h3 className="ocr-modal-title">在图片中选择要导入的单词</h3>
              <span className="muted" style={{ fontSize: 13 }}>
                {pages.length > 1
                  ? `第 ${currentIdx + 1}/${pages.length} 张 · ${page.name} · 识别到 ${page.boxes.length} 处候选词`
                  : `${page.name} · 识别到 ${page.boxes.length} 处候选词`}
              </span>
            </div>
            <button type="button" className="ocr-modal-close" title="关闭 (Esc)" onClick={onClose}>×</button>
          </div>

          {pages.length > 1 && (
            <div className="ocr-page-tabs">
              {pages.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`filter-btn${idx === currentIdx ? ' active' : ''}`}
                  onClick={() => setCurrentIdx(idx)}
                >
                  第 {idx + 1} 张（已选 {p.selectedIds.size}/{p.boxes.length}）
                </button>
              ))}
            </div>
          )}

          <div className="ocr-modal-toolbar">
            <span className="ocr-toolbar-hint">点击单词选中/取消 · 按住左键拖动框选多选（框选已选词可取消）</span>
            <div className="ocr-toolbar-btns">
              <button type="button" className="filter-btn" onClick={() => updateZoom(zoom - 25)}>−</button>
              <span className="ocr-zoom-val">{zoom}%</span>
              <button type="button" className="filter-btn" onClick={() => updateZoom(zoom + 25)}>+</button>
              <button type="button" className="filter-btn" onClick={() => updateZoom(100)}>适应</button>
              <button type="button" className="filter-btn" onClick={() => toggleImageOnly(true)}>
                <Maximize2 size={13} /> 仅看图片
              </button>
              <button type="button" className="filter-btn" onClick={() => updatePageSelected(currentIdx, new Set(page.boxes.map((b) => b.id)))}>全选本图</button>
              <button
                type="button"
                className="filter-btn"
                onClick={() => {
                  const next = new Set();
                  for (const b of page.boxes) if (!page.selectedIds.has(b.id)) next.add(b.id);
                  updatePageSelected(currentIdx, next);
                }}
              >
                反选
              </button>
              <button type="button" className="filter-btn" onClick={() => updatePageSelected(currentIdx, new Set())}>清空本图</button>
            </div>
          </div>

          <div className="ocr-stage-viewport">
            <div
              ref={canvasRef}
              className="ocr-stage-canvas"
              style={{
                width: `${Math.round((OCR_BASE_WIDTH * zoom) / 100)}px`,
                maxWidth: zoom <= 100 ? '100%' : 'none',
              }}
              onPointerDown={handleCanvasPointerDown}
            >
              <img className="ocr-stage-img" src={page.dataUrl} alt="OCR 扫描图片" draggable={false} />
              <div className="ocr-boxes-layer">
                {page.boxes.map((b) => {
                  const isSel = page.selectedIds.has(b.id);
                  const hit = marquee?.hitSet?.has(b.id);
                  const cls = [
                    'ocr-word-box',
                    isSel ? 'selected' : '',
                    hit && marquee.action === 'add' ? 'in-marquee-add' : '',
                    hit && marquee.action === 'remove' ? 'in-marquee-remove' : '',
                  ].filter(Boolean).join(' ');
                  const hint = b.translation ? `${b.word} · ${b.translation}` : `${b.word}（导入时将自动联网查词）`;
                  return (
                    <div
                      key={b.id}
                      className={cls}
                      data-box-id={String(b.id)}
                      title={hint}
                      style={{
                        left: `${(b.box.x * 100).toFixed(3)}%`,
                        top: `${(b.box.y * 100).toFixed(3)}%`,
                        width: `${(b.box.w * 100).toFixed(3)}%`,
                        height: `${(b.box.h * 100).toFixed(3)}%`,
                      }}
                      onPointerEnter={() => setHoverHint(hint)}
                    />
                  );
                })}
              </div>
              {marquee && (
                <div
                  className={`ocr-marquee ${marquee.action === 'remove' ? 'removing' : ''}`}
                  style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
                />
              )}
            </div>
          </div>

          <div className="ocr-modal-footer">
            <div className="ocr-selected-strip">
              {selectedWords.length === 0 ? (
                <span className="muted">尚未选择单词：点击图片中的词框，或按住鼠标拖动框选</span>
              ) : (
                <>
                  <span className="muted" style={{ marginRight: 4 }}>已选 {selectedWords.length} 词：</span>
                  {selectedWords.map((w) => (
                    <span key={w} className="ocr-chip">
                      {w}
                      <button type="button" className="ocr-chip-del" title="移除" onClick={() => removeWordAcrossPages(w)}>×</button>
                    </span>
                  ))}
                </>
              )}
            </div>
            <div className="ocr-footer-row">
              <span className="ocr-hover-hint">{hoverHint}</span>
              <div className="ocr-footer-actions">
                <button type="button" className="filter-btn" onClick={onClose}>取消</button>
                <button
                  type="button"
                  className="filter-btn"
                  disabled={!selectedWords.length || importing}
                  onClick={() => {
                    onFillWords(selectedWords);
                    onClose();
                  }}
                >
                  填入输入框 ({selectedWords.length})
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!selectedWords.length || importing}
                  onClick={handleImportNow}
                >
                  {importing ? '导入并查词中…' : `直接导入词库 (${selectedWords.length})`}
                </button>
              </div>
            </div>
          </div>

          {imageOnly && (
            <div className="ocr-image-only-bar">
              <span className="muted">已选 {selectedWords.length} 词</span>
              <button type="button" className="filter-btn" onClick={() => updateZoom(zoom - 25)}>−</button>
              <span className="ocr-zoom-val">{zoom}%</span>
              <button type="button" className="filter-btn" onClick={() => updateZoom(zoom + 25)}>+</button>
              <button type="button" className="primary" onClick={() => toggleImageOnly(false)}>退出 (Esc)</button>
            </div>
          )}
        </>
      )}
    </AnimatedModal>
  );
}
