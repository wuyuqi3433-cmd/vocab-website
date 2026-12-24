import React, { useEffect, useRef, useState } from 'react';
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  arrow,
  FloatingArrow,
  FloatingPortal,
} from '@floating-ui/react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import SoundButton from './SoundButton';

export default function WordPopover() {
  const { popover, closeWordPopover, showWordDetail } = useApp();
  const arrowRef = useRef(null);
  const popRef = useRef(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [addBusy, setAddBusy] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open: !!popover,
    placement: 'bottom-start',
    strategy: 'fixed',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(10),
      flip({ fallbackPlacements: ['top-start', 'bottom-end', 'top-end'] }),
      shift({ padding: 12 }),
      arrow({ element: arrowRef }),
    ],
  });

  useEffect(() => {
    if (popover?.anchorEl) refs.setReference(popover.anchorEl);
  }, [popover, refs]);

  useEffect(() => {
    if (!popover?.word) {
      setData(null);
      setError(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    setData(null);
    api(`/api/lookup/${encodeURIComponent(popover.word)}`)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [popover?.word, popover?.token]);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e) => {
      if (popRef.current?.contains(e.target) || e.target === popover.anchorEl) return;
      closeWordPopover();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeWordPopover();
      }
    };
    const t = setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
    window.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [popover, closeWordPopover]);

  const inVocab = !!(data?.in_decks || []).some((x) => x.name === '生词本');
  const lines = data?.cn?.translation ? data.cn.translation.split('\n').filter(Boolean).slice(0, 3) : [];

  const handleOnline = async () => {
    if (!popover?.word || onlineBusy) return;
    setOnlineBusy(true);
    try {
      await api(`/api/lookup/${encodeURIComponent(popover.word)}/online`, { method: 'POST' });
      const fresh = await api(`/api/lookup/${encodeURIComponent(popover.word)}`);
      setData(fresh);
    } catch (err) {
      toast.info(err.message || '未查到释义');
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleAddVocab = async () => {
    if (!popover?.word || addBusy || inVocab) return;
    setAddBusy(true);
    try {
      const res = await api('/api/capture', {
        method: 'POST',
        body: JSON.stringify({ word: popover.word }),
      });
      setData((prev) => prev ? {
        ...prev,
        in_decks: [...(prev.in_decks || []), { name: '生词本', suspended: false }],
      } : prev);
      if (res.added) toast.success(`已将「${popover.word}」加入生词本`);
      else toast.info(`「${popover.word}」已在生词本中`);
    } catch (err) {
      toast.error(err.message || '加入生词本失败');
    } finally {
      setAddBusy(false);
    }
  };

  return (
    <FloatingPortal>
      <AnimatePresence>
        {popover && (
          <div
            ref={(node) => {
              refs.setFloating(node);
              popRef.current = node;
            }}
            style={{ ...floatingStyles, zIndex: 1350 }}
          >
            <motion.div
              className="word-popover"
              role="dialog"
              initial={{ opacity: 0, scale: 0.95, y: 4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 2 }}
              transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
              style={{ position: 'relative' }}
            >
              <FloatingArrow
                ref={arrowRef}
                context={context}
                className="wp-arrow"
                stroke="var(--border-strong)"
                strokeWidth={1}
              />
              <div className="wp-head">
                <div className="wp-word-wrap">
                  <span className="wp-word">{popover.word}</span>
                  <SoundButton text={popover.word} force title="朗读" />
                </div>
                <button type="button" className="wp-close" title="关闭 (Esc)" onClick={closeWordPopover}>×</button>
              </div>
              {loading && <p className="muted" style={{ fontSize: 12, margin: '4px 0' }}>查询释义中…</p>}
              {error && <p className="muted" style={{ fontSize: 12, margin: '4px 0' }}>查词失败，请检查本地服务</p>}
              {!loading && !error && data && (
                <div>
                  {data.cn?.phonetic && <p className="wp-phonetic">/{data.cn.phonetic}/</p>}
                  {lines.length > 0 ? (
                    lines.map((l, i) => <p key={i} className="wp-trans">{l}</p>)
                  ) : (
                    <p className="wp-trans muted">
                      本地词典暂无释义{' '}
                      <button type="button" className="link-btn" disabled={onlineBusy} onClick={handleOnline}>
                        {onlineBusy ? '查询中…' : '联网查词'}
                      </button>
                    </p>
                  )}
                  <div className="wp-actions">
                    <button
                      type="button"
                      className={`filter-btn ${inVocab ? 'done' : ''}`}
                      disabled={inVocab || addBusy}
                      onClick={handleAddVocab}
                    >
                      {inVocab ? '✓ 已在生词本' : '+ 生词本'}
                    </button>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        const w = popover.word;
                        closeWordPopover();
                        showWordDetail(w);
                      }}
                    >
                      完整词卡 →
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </FloatingPortal>
  );
}
