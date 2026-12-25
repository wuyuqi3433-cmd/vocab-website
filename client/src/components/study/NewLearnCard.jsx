import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, EyeOff, RotateCcw } from 'lucide-react';
import { evaluateSpelling } from '../../lib/format';
import { maskWordInSentence, resolveNewLearnStepOnStar } from '../../lib/pure/newLearn';
import { useApp } from '../../context/AppContext';
import SoundButton from '../SoundButton';
import ClickableSentence from '../ClickableSentence';
import TraceBox from '../TraceBox';
import WordDetailsPanel from './WordDetailsPanel';

export default function NewLearnCard({
  q,
  answered,
  entry,
  staticOnly = false,
  onKnownConfirm,
  onTracedComplete,
  onReplayStateChange,
  submitActionRef,
  starActionRef,
}) {
  const { speak, keyMap, hasModal, popover } = useApp();
  const replayKey = keyMap?.replay || 'R';
  const headword = q?.headword || q?.prompt || '';
  const cardIdentity = `${q?.card_id ?? ''}|${q?.word_id ?? ''}|${q?._pid ?? ''}|${headword}`;

  const [step, setStep] = useState(() => (
    !staticOnly && answered && entry?.learnOutcome === 'traced' ? 'traced_done' : 'eval'
  ));
  const [hideWord, setHideWord] = useState(false);
  const [blindVal, setBlindVal] = useState('');
  const [blindFeedback, setBlindFeedback] = useState(null); // null | { near, text }
  const [replayingTrace, setReplayingTrace] = useState(false);
  const [replaySeq, setReplaySeq] = useState(0);

  const confirmEnteredAtRef = useRef(0);
  const blindInputRef = useRef(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const latestRef = useRef({
    answered,
    learnOutcome: entry?.learnOutcome,
    staticOnly,
    speak,
    onReplayStateChange,
  });
  latestRef.current = {
    answered,
    learnOutcome: entry?.learnOutcome,
    staticOnly,
    speak,
    onReplayStateChange,
  };

  const notifyReplay = useCallback((active) => {
    setReplayingTrace(active);
    if (onReplayStateChange) onReplayStateChange(active);
  }, [onReplayStateChange]);

  // 仅在题目身份切换（或 staticOnly/headword 变更）时重置子态，避免标星克隆 q 对象导致重问
  useEffect(() => {
    const latest = latestRef.current;
    if (staticOnly) {
      setReplayingTrace(false);
      if (latest.onReplayStateChange) latest.onReplayStateChange(false);
      return;
    }
    const nextStep = latest.answered && latest.learnOutcome === 'traced' ? 'traced_done' : 'eval';
    setStep(nextStep);
    setHideWord(false);
    setBlindVal('');
    setBlindFeedback(null);
    setReplayingTrace(false);
    if (latest.onReplayStateChange) latest.onReplayStateChange(false);
    if (nextStep === 'eval' && headword) {
      latest.speak(headword, { silent: true });
    }
  }, [cardIdentity, staticOnly, headword]);

  // 恢复已答状态时单向同步为 traced_done，绝不反向回退到 eval
  useEffect(() => {
    if (!staticOnly && answered && entry?.learnOutcome === 'traced') {
      setStep((prev) => (prev === 'traced_done' ? prev : 'traced_done'));
    }
  }, [staticOnly, answered, entry?.learnOutcome]);

  // 切到隐藏单词默写时自动聚焦输入框
  useEffect(() => {
    if (step === 'learn_spell' && hideWord && !staticOnly) {
      const t = setTimeout(() => blindInputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [step, hideWord, staticOnly]);

  const enterConfirmKnown = useCallback(() => {
    confirmEnteredAtRef.current = Date.now();
    setStep('confirm_known');
  }, []);

  const enterLearnSpell = useCallback(() => {
    if (document.activeElement?.tagName === 'BUTTON') {
      document.activeElement.blur();
    }
    setHideWord(false);
    setBlindVal('');
    setBlindFeedback(null);
    setStep('learn_spell');
  }, []);

  const handleStarMarked = useCallback(() => {
    const curStep = stepRef.current;
    const latest = latestRef.current;
    const next = resolveNewLearnStepOnStar(curStep, {
      starred: true,
      answered: latest.answered,
      staticOnly: latest.staticOnly,
    });
    if (next !== curStep && next === 'learn_spell') {
      enterLearnSpell();
    }
  }, [enterLearnSpell]);

  useEffect(() => {
    if (!starActionRef) return;
    starActionRef.current = staticOnly ? null : handleStarMarked;
    return () => { starActionRef.current = null; };
  }, [starActionRef, staticOnly, handleStarMarked]);

  const submitBlind = useCallback(() => {
    if (step !== 'learn_spell' || !hideWord) return;
    const trimmed = blindVal.trim();
    if (!trimmed) return;
    const { correct, near, variantMatched } = evaluateSpelling(trimmed, headword, 'spelling');
    if (correct) {
      setBlindFeedback(null);
      blindInputRef.current?.blur();
      speak(headword, { silent: true });
      setStep('traced_done');
      if (onTracedComplete) onTracedComplete({ blindMode: true, variantMatched });
      return;
    }
    setBlindFeedback({
      near,
      text: near
        ? `接近正确，正确拼写：${headword}，请再试一次`
        : `拼写有误，正确拼写：${headword}，请再试一次或切回跟写`,
    });
    blindInputRef.current?.focus();
    blindInputRef.current?.select?.();
  }, [step, hideWord, blindVal, headword, speak, onTracedComplete]);

  // 绑定 submitActionRef 供 StudyView 统一处理 Enter 提交
  useEffect(() => {
    if (!submitActionRef) return;
    if (step === 'learn_spell' && hideWord && !staticOnly) {
      submitActionRef.current = submitBlind;
      return () => { submitActionRef.current = null; };
    }
    submitActionRef.current = null;
  }, [step, hideWord, staticOnly, submitActionRef, submitBlind]);

  // eval 与 confirm_known 子态的键盘快捷键（1/2/Space/Enter）
  useEffect(() => {
    if (staticOnly || (step !== 'eval' && step !== 'confirm_known')) return;
    const onKey = (e) => {
      if (!e || e.isComposing || e.keyCode === 229 || e.repeat || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (hasModal || popover) return;
      if (document.querySelector('.modal-overlay') || document.querySelector('.cmdk-backdrop')) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;

      if (step === 'eval') {
        if (e.key === '1') {
          e.preventDefault();
          e.stopPropagation();
          enterConfirmKnown();
        } else if (e.key === '2') {
          e.preventDefault();
          e.stopPropagation();
          enterLearnSpell();
        }
        return;
      }

      if (step === 'confirm_known') {
        if (e.key === '2') {
          e.preventDefault();
          e.stopPropagation();
          enterLearnSpell();
        } else if (e.key === '1' || e.key === ' ' || e.key === 'Enter') {
          if (Date.now() - confirmEnteredAtRef.current < 250) return;
          e.preventDefault();
          e.stopPropagation();
          if (onKnownConfirm) onKnownConfirm();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [staticOnly, step, hasModal, popover, enterConfirmKnown, enterLearnSpell, onKnownConfirm]);

  if (!q) return null;

  // 历史回看只读态
  if (staticOnly) {
    return (
      <div className="new-learn-card">
        <div className="q-prompt-row">
          <div className="q-prompt">{headword}</div>
          <SoundButton text={headword} title={`朗读（按 ${replayKey}）`} />
        </div>
        {q.phonetic && <p className="q-phonetic">/{q.phonetic}/</p>}
      </div>
    );
  }

  const transLines = String(q.translation || '').split('\n').filter(Boolean);
  const maskedSentence = q.example?.sentence ? maskWordInSentence(q.example.sentence, headword) : '';

  return (
    <div className="new-learn-card">
      {/* 头部：隐藏单词默写时隐去英文词形，其余状态正常显示 */}
      {!(step === 'learn_spell' && hideWord) ? (
        <>
          <div className="q-prompt-row">
            <div className="q-prompt">{headword}</div>
            <SoundButton text={headword} title={`朗读（按 ${replayKey}）`} />
          </div>
          {q.phonetic && <p className="q-phonetic">/{q.phonetic}/</p>}
        </>
      ) : (
        <div className="q-prompt-row">
          <span className="q-hint" style={{ margin: 0 }}>
            首字母 <b>{headword[0] || ''}</b> · 共 <b>{headword.length}</b> 个字母
          </span>
          <SoundButton text={headword} label="朗读发音" title={`朗读（按 ${replayKey} / Alt+${replayKey}）`} force />
        </div>
      )}

      {/* 子态 1：初见自评 */}
      {step === 'eval' && (
        <motion.div
          className="new-learn-eval"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          <p className="q-hint">看到这个词，你认识吗？</p>
          <div className="new-learn-choices">
            <button
              type="button"
              className="new-learn-choice-btn know"
              onClick={enterConfirmKnown}
            >
              <span className="opt-key">1</span>
              <span>认识</span>
            </button>
            <button
              type="button"
              className="new-learn-choice-btn unknown"
              onClick={enterLearnSpell}
            >
              <span className="opt-key">2</span>
              <span>不认识</span>
            </button>
          </div>
        </motion.div>
      )}

      {/* 子态 2：释义轻确认（可反悔） */}
      {step === 'confirm_known' && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="new-learn-confirm-bar">
            <p className="q-hint" style={{ margin: 0 }}>核对释义，确认记对了吗？</p>
            <div className="new-learn-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  if (Date.now() - confirmEnteredAtRef.current < 250) return;
                  if (onKnownConfirm) onKnownConfirm();
                }}
              >
                <Check size={15} /> 记对了，下一个
              </button>
              <button
                type="button"
                className="filter-btn"
                onClick={enterLearnSpell}
              >
                其实记错了，去学一遍
              </button>
            </div>
          </div>
          <WordDetailsPanel headword={headword} showSpeak={false} />
        </motion.div>
      )}

      {/* 子态 3：看释义 + 跟写 / 隐藏单词默写 */}
      {step === 'learn_spell' && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="new-learn-meaning">
            {transLines.map((line, i) => (
              <p key={i} className="new-learn-trans">{line}</p>
            ))}
            {q.example?.sentence && (
              <p className="detail-example" style={{ marginTop: 10, marginBottom: 0 }}>
                {hideWord ? (
                  <span>{maskedSentence}</span>
                ) : (
                  <ClickableSentence sentence={q.example.sentence} highlightWord={headword} />
                )}
                {q.example.sentence_cn && (
                  <>
                    <br />
                    <span className="muted">{q.example.sentence_cn}</span>
                  </>
                )}
              </p>
            )}
          </div>

          <div className="new-learn-spell-toolbar">
            <button
              type="button"
              className="filter-btn"
              onClick={() => {
                setHideWord((prev) => !prev);
                setBlindFeedback(null);
              }}
            >
              {hideWord ? <><Eye size={13} /> 切回照着跟写</> : <><EyeOff size={13} /> 隐藏单词默写</>}
            </button>
          </div>

          {!hideWord ? (
            <TraceBox
              target={headword}
              titlePrefix="跟写一遍"
              hintText="逐字母敲一遍记住拼写"
              captureGlobalKeys={!hasModal && !popover}
              onComplete={() => {
                speak(headword, { silent: true });
                setStep('traced_done');
                if (onTracedComplete) onTracedComplete({ blindMode: false });
              }}
            />
          ) : (
            <div className="new-learn-blind">
              <input
                ref={blindInputRef}
                type="text"
                className={`spell-input ${blindFeedback ? (blindFeedback.near ? 'near' : 'wrong') : ''}`}
                placeholder="凭印象拼写该单词"
                autoComplete="off"
                spellCheck={false}
                value={blindVal}
                onChange={(e) => setBlindVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    submitBlind();
                  }
                }}
              />
              {blindFeedback && (
                <p className="spell-near-tip" style={{ color: blindFeedback.near ? 'var(--warn-text)' : 'var(--wrong)' }}>
                  {blindFeedback.text}
                </p>
              )}
              <div className="row center" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="primary"
                  disabled={!blindVal.trim()}
                  onClick={submitBlind}
                >
                  提交
                </button>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* 子态 4：跟写/默写完成，提供再跟写一遍（详解与「下一个」由 StudyView 统一渲染） */}
      {step === 'traced_done' && (
        <div className="new-learn-replay-wrap">
          {!replayingTrace ? (
            <button
              type="button"
              className="filter-btn"
              onClick={() => {
                setReplaySeq((n) => n + 1);
                notifyReplay(true);
              }}
            >
              <RotateCcw size={13} /> 再跟写一遍
            </button>
          ) : (
            <TraceBox
              key={replaySeq}
              target={headword}
              titlePrefix="再跟写一遍"
              hintText="逐字母跟写一遍，按 Esc 结束"
              captureGlobalKeys={!hasModal && !popover}
              onExit={() => notifyReplay(false)}
              onComplete={() => {
                speak(headword, { silent: true });
                notifyReplay(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
