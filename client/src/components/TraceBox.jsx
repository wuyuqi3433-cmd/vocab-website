import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { traceStep } from '../lib/pure/trace';
import SoundButton from './SoundButton';

const IS_LETTER = /[A-Za-z]/;

function nextLetterIndex(target, from) {
  let i = from;
  while (i < target.length && !IS_LETTER.test(target[i])) i++;
  return i;
}

export default function TraceBox({
  target,
  titlePrefix = '跟写',
  hintText = '直接输入对应字母，按 Esc 退出',
  onComplete,
  onExit,
  autoFocus = true,
  captureGlobalKeys = true,
}) {
  const cleanTarget = useMemo(() => String(target || '').trim(), [target]);
  const totalLetters = useMemo(() => [...cleanTarget].filter((c) => IS_LETTER.test(c)).length, [cleanTarget]);
  const [cursor, setCursor] = useState(() => nextLetterIndex(cleanTarget, 0));
  const [wrongFlash, setWrongFlash] = useState(false);
  const [done, setDone] = useState(false);
  const [status, setStatus] = useState(hintText);
  const [shaking, setShaking] = useState(false);
  const inputRef = useRef(null);
  const wrongTimerRef = useRef(null);
  const shakeTimerRef = useRef(null);

  useEffect(() => {
    setCursor(nextLetterIndex(cleanTarget, 0));
    setWrongFlash(false);
    setDone(false);
    setStatus(hintText);
  }, [cleanTarget, hintText]);

  useEffect(() => {
    if (autoFocus && !done) {
      const t = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(t);
    }
  }, [autoFocus, done]);

  useEffect(() => () => {
    if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
  }, []);

  const typedCount = useMemo(() => {
    let n = 0;
    for (let i = 0; i < Math.min(cursor, cleanTarget.length); i++) {
      if (IS_LETTER.test(cleanTarget[i])) n++;
    }
    return n;
  }, [cursor, cleanTarget]);

  const handleChar = useCallback((ch) => {
    if (done) return;
    const res = traceStep(cleanTarget, cursor, ch);
    if (!res.ok) {
      setWrongFlash(true);
      const cur = nextLetterIndex(cleanTarget, cursor);
      if (cur < cleanTarget.length) setStatus(`应输入 “${cleanTarget[cur]}”`);
      setShaking(false);
      requestAnimationFrame(() => setShaking(true));
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = setTimeout(() => setShaking(false), 140);
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = setTimeout(() => setWrongFlash(false), 220);
      return;
    }
    if (wrongTimerRef.current) { clearTimeout(wrongTimerRef.current); wrongTimerRef.current = null; }
    setWrongFlash(false);
    setCursor(res.nextIndex);
    setStatus('');
    if (nextLetterIndex(cleanTarget, res.nextIndex) >= cleanTarget.length) {
      setDone(true);
      setStatus('✓ 跟写完成！');
      if (onComplete) onComplete();
    }
  }, [cleanTarget, cursor, done, onComplete]);

  useEffect(() => {
    if (!captureGlobalKeys || done) return;
    const onKey = (e) => {
      if (document.querySelector('.cmdk-backdrop')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.isComposing || e.keyCode === 229) {
        setStatus('检测到中文输入法，请切回英文键盘以逐字母跟写');
        return;
      }
      if (e.key === 'Escape') {
        if (onExit) { e.preventDefault(); e.stopPropagation(); onExit(); }
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        if (IS_LETTER.test(e.key)) handleChar(e.key);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [captureGlobalKeys, done, handleChar, onExit]);

  const currentIdx = nextLetterIndex(cleanTarget, cursor);

  return (
    <div
      className={`trace-box ${done ? 'done' : 'active'} ${shaking ? 'shake' : ''}`}
      onClick={(e) => {
        if (e.target.closest('button')) return;
        if (!done) inputRef.current?.focus();
      }}
    >
      <div className="trace-head">
        <p className="trace-title">{titlePrefix} · {typedCount} / {totalLetters}</p>
        <div className="trace-actions">
          <SoundButton text={cleanTarget} label="朗读" force className="trace-mini-btn" onClickExtra={() => !done && inputRef.current?.focus()} />
          {onExit && (
            <button type="button" className="trace-mini-btn" onClick={(e) => { e.stopPropagation(); onExit(); }}>
              退出
            </button>
          )}
        </div>
      </div>

      <div className="trace-word">
        {[...cleanTarget].map((ch, i) => {
          let cls = 'trace-char';
          if (!IS_LETTER.test(ch)) cls += ' sep';
          else if (i < cursor) cls += ' done';
          else if (i === currentIdx) cls += wrongFlash ? ' wrong' : ' current';
          return <span key={i} className={cls}>{ch}</span>;
        })}
      </div>

      <p className="trace-status q-hint">{status}</p>

      <input
        ref={inputRef}
        type="text"
        className="trace-input"
        disabled={done}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(e) => {
          if (e.nativeEvent?.isComposing) return;
          const val = e.target.value;
          e.target.value = '';
          for (const ch of val) {
            if (IS_LETTER.test(ch)) handleChar(ch);
          }
        }}
      />
    </div>
  );
}
