import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Lightbulb, PenTool } from 'lucide-react';
import { evaluateSpelling, normOption } from '../../lib/format';
import { useApp } from '../../context/AppContext';
import SoundButton from '../SoundButton';
import TraceBox from '../TraceBox';
import NewLearnCard from './NewLearnCard';

function PromptRow({ text, withSpeak = false, replayKey = 'R' }) {
  if (!withSpeak) return <div className="q-prompt">{text}</div>;
  return (
    <div className="q-prompt-row">
      <div className="q-prompt">{text}</div>
      <SoundButton text={text} title={`朗读（按 ${replayKey}）`} />
    </div>
  );
}

function OptionsBlock({ q, isMock, disabled, chosenAnswer, onAnswer }) {
  const inlineMeaning = q.type === 'choice_word' || q.type === 'fill_blank' || q.type === 'synonym';
  const showTrans = disabled && !!q.option_trans;

  useEffect(() => {
    if (disabled) return;
    const onKey = (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
      if (document.querySelector('.modal-overlay') || document.querySelector('.cmdk-backdrop')) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= (q.options?.length || 0)) {
        e.preventDefault();
        const opt = q.options[n - 1];
        onAnswer(normOption(opt) === normOption(q.answer), undefined, { chosen: opt });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, q, onAnswer]);

  return (
    <>
      {disabled && q.type === 'fill_blank' && q.sentence_cn && (
        <p className="q-hint">{q.sentence_cn}</p>
      )}
      <div className="options">
        {(q.options || []).map((opt, idx) => {
          const isAnswer = normOption(opt) === normOption(q.answer);
          const isChosen = chosenAnswer != null && normOption(opt) === normOption(chosenAnswer);
          let cls = 'option';
          let animateProps = {};
          if (disabled) {
            if (isAnswer) {
              cls += ' correct';
              animateProps = isChosen ? { scale: [1, 1.025, 1] } : {};
            } else if (isChosen) {
              cls += ' wrong';
              animateProps = { x: [0, -5, 5, -3, 3, 0] };
            }
          }
          const tran = q.option_trans?.[opt];
          const isChosenWrong = disabled && !isAnswer && isChosen;

          return (
            <motion.button
              key={idx}
              type="button"
              className={cls}
              disabled={disabled}
              whileTap={!disabled ? { scale: 0.985 } : undefined}
              animate={animateProps}
              transition={{ duration: 0.28 }}
              onClick={() => {
                if (disabled) return;
                onAnswer(isAnswer, undefined, { chosen: opt });
              }}
            >
              <div className="opt-main">
                <span className="opt-key">{idx + 1}</span>
                <span className="opt-text">{opt}</span>
              </div>
              {inlineMeaning && showTrans && (
                <motion.span
                  className={`opt-in ${isChosenWrong ? 'warn' : 'show'}`}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  transition={{ duration: 0.2 }}
                >
                  {tran ? tran : <i>（暂无释义）</i>}
                </motion.span>
              )}
            </motion.button>
          );
        })}
      </div>
    </>
  );
}

function SpellingBlock({ q, isMock, answered, entry, onAnswer, onSpellWrong, submitActionRef }) {
  const { speak } = useApp();
  const [val, setVal] = useState(() => (answered && entry ? (entry.input ?? entry.chosen ?? '') : ''));
  const [usedHint, setUsedHint] = useState(false);
  const [usedTrace, setUsedTrace] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [traceDoneOnce, setTraceDoneOnce] = useState(false);
  const [status, setStatus] = useState(() => (answered && entry ? (entry.near ? 'near' : entry.correct ? 'correct' : 'wrong') : null)); // null | 'correct' | 'near' | 'wrong'
  const backspacesRef = useRef(0);
  const inputRef = useRef(null);
  const closeTimerRef = useRef(null);

  useEffect(() => {
    if (answered && entry) {
      setVal(entry.input ?? entry.chosen ?? '');
      setStatus(entry.near ? 'near' : entry.correct ? 'correct' : 'wrong');
      setTraceOpen(false);
      return;
    }
    setVal('');
    setUsedHint(false);
    setUsedTrace(false);
    setTraceOpen(false);
    setTraceDoneOnce(false);
    setStatus(null);
    backspacesRef.current = 0;
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      clearTimeout(t);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [q, answered, entry]);

  const submit = () => {
    if (answered || status !== null) return;
    const trimmed = val.trim();
    if (!trimmed) return;
    setTraceOpen(false);
    const { correct, variantMatched, near } = evaluateSpelling(trimmed, q.answer, q.type);

    setStatus(correct ? 'correct' : near ? 'near' : 'wrong');
    inputRef.current?.blur();

    onAnswer(correct || near, near ? 2 : undefined, {
      input: trimmed,
      near,
      variantMatched,
      backspaces: backspacesRef.current,
      usedHint,
      usedTrace,
    });

    if (!correct && !isMock && onSpellWrong) {
      onSpellWrong({
        target: q.answer,
        userInput: trimmed,
        near,
        isWordform: q.type === 'wordform',
        headword: q.headword,
      });
    }
  };

  useEffect(() => {
    if (!submitActionRef) return;
    submitActionRef.current = () => {
      if (!answered && status === null && !traceOpen) submit();
    };
    return () => { submitActionRef.current = null; };
  });

  const displayVal = status === 'wrong'
    ? `${val.trim()}  （正确${q.type === 'wordform' ? '词形' : ''}：${q.answer}）`
    : val;

  return (
    <>
      {!isMock && !traceOpen && (q.type === 'spelling' || q.type === 'wordform') && (
        <button
          type="button"
          className="filter-btn hint-btn"
          disabled={usedHint || answered}
          onClick={() => {
            setUsedHint(true);
            setTimeout(() => inputRef.current?.focus(), 20);
          }}
        >
          <Lightbulb size={13} /> {usedHint ? '已使用提示' : '看提示'}
        </button>
      )}
      {usedHint && !traceOpen && (
        <p className="q-hint">
          {q.type === 'spelling'
            ? `以 “${q.answer.slice(-1)}” 结尾，共 ${q.answer.length} 个字母`
            : `以 “${q.answer[0]}” 开头，共 ${q.answer.length} 个字母`}
        </p>
      )}

      {traceOpen && !isMock && q.type === 'spelling' && (
        <TraceBox
          target={q.answer}
          titlePrefix="跟写"
          hintText="逐字母跟写一遍，按 Esc 返回默写"
          onExit={() => {
            setTraceOpen(false);
            setTimeout(() => inputRef.current?.focus(), 30);
          }}
          onComplete={() => {
            setTraceDoneOnce(true);
            closeTimerRef.current = setTimeout(() => {
              setTraceOpen(false);
              setTimeout(() => inputRef.current?.focus(), 30);
            }, 850);
          }}
        />
      )}

      {!traceOpen && (
        <>
          <input
            ref={inputRef}
            type="text"
            className={`spell-input ${status || ''}`}
            placeholder="输入英文单词"
            autoComplete="off"
            spellCheck={false}
            disabled={answered || status !== null}
            value={displayVal}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
              if (e.key === 'Backspace' && !answered) backspacesRef.current++;
              if (e.key === 'Enter' && val.trim()) {
                e.preventDefault();
                submit();
              }
            }}
          />

          {status === 'near' && (
            <p className="spell-near-tip">
              接近正确，正确{q.type === 'wordform' ? '词形' : '拼写'}：<b>{q.answer}</b>
            </p>
          )}

          {!isMock && !answered && status === null && q.type === 'spelling' && (
            <button
              type="button"
              className="trace-link"
              onClick={() => {
                setUsedTrace(true);
                setVal('');
                setTraceOpen(true);
                speak(q.answer, { silent: true });
              }}
            >
              <PenTool size={13} /> {traceDoneOnce ? '再跟写一遍' : '不会拼？跟写一遍'}
            </button>
          )}

          <div className="row center" style={{ justifyContent: 'center' }}>
            <button
              type="button"
              className="primary"
              disabled={answered || status !== null || !val.trim()}
              onClick={submit}
            >
              提交
            </button>
          </div>
        </>
      )}

      {answered && q.sentence_cn && <p className="q-hint">{q.sentence_cn}</p>}
    </>
  );
}

export default function QuestionBody({
  q,
  isMock,
  answered,
  entry,
  staticOnly = false,
  onAnswer,
  onSpellWrong,
  onNewLearnKnown,
  onNewLearnTraced,
  onReplayStateChange,
  submitActionRef,
  starActionRef,
}) {
  const { speak, keyMap } = useApp();
  const replayKey = keyMap?.replay || 'R';

  // 进入即自动朗读（仅交互态；new_learn 由 NewLearnCard 自行按子态控制朗读）
  useEffect(() => {
    if (staticOnly || answered || !q || q.type === 'new_learn') return;
    if (q.type === 'listening') speak(q.answer, { silent: true });
    else if (q.type === 'choice_cn' || q.type === 'synonym') speak(q.prompt, { silent: true });
  }, [q, staticOnly, answered, speak]);

  if (!q) return null;

  if (q.type === 'new_learn') {
    return (
      <NewLearnCard
        q={q}
        answered={answered}
        entry={entry}
        staticOnly={staticOnly}
        onKnownConfirm={onNewLearnKnown}
        onTracedComplete={onNewLearnTraced}
        onReplayStateChange={onReplayStateChange}
        submitActionRef={submitActionRef}
        starActionRef={starActionRef}
      />
    );
  }

  const isChoice = q.type === 'choice_cn' || q.type === 'choice_word' || q.type === 'fill_blank' || q.type === 'synonym';

  return (
    <div>
      {q.type === 'choice_cn' && (
        <>
          <PromptRow text={q.prompt} withSpeak replayKey={replayKey} />
          {q.phonetic && <p className="q-phonetic">/{q.phonetic}/</p>}
        </>
      )}
      {q.type === 'choice_word' && <PromptRow text={q.prompt} />}
      {q.type === 'fill_blank' && (
        <>
          <PromptRow text={q.prompt} />
          {q.hint && <p className="q-hint">提示：{q.hint}</p>}
        </>
      )}
      {q.type === 'spelling' && (
        <>
          <PromptRow text={q.prompt} />
          {q.hint && <p className="q-hint">首字母：{q.hint}</p>}
        </>
      )}
      {q.type === 'synonym' && (
        <>
          <PromptRow text={q.prompt} withSpeak replayKey={replayKey} />
          {q.phonetic && <p className="q-phonetic">/{q.phonetic}/</p>}
          {q.hint && <p className="q-hint">释义：{q.hint}</p>}
        </>
      )}
      {q.type === 'wordform' && (
        <>
          <PromptRow text={q.prompt} />
          {q.hint && <p className="q-hint">提示：{q.hint}</p>}
        </>
      )}
      {q.type === 'listening' && (
        <>
          {q.hint && <p className="q-hint">释义：{q.hint}</p>}
          <div className="row center" style={{ justifyContent: 'center' }}>
            <SoundButton
              text={q.answer}
              label="播放发音"
              title={`重听发音（${replayKey} / Alt+${replayKey}）`}
              force
            />
          </div>
        </>
      )}

      {isChoice ? (
        <OptionsBlock
          q={q}
          isMock={isMock}
          disabled={staticOnly || answered}
          chosenAnswer={entry?.chosen ?? null}
          onAnswer={onAnswer || (() => {})}
        />
      ) : staticOnly ? (
        <div className="history-answer">
          {q.type === 'fill_blank' && q.sentence_cn && <p className="q-hint">句意：{q.sentence_cn}</p>}
          你的答案：<b className={entry?.correct ? 'ok' : 'no'}>{entry?.input || '（未记录）'}</b>
          <br />
          正确答案：<b>{q.answer}</b>
        </div>
      ) : (
        <SpellingBlock
          q={q}
          isMock={isMock}
          answered={answered}
          entry={entry}
          onAnswer={onAnswer}
          onSpellWrong={onSpellWrong}
          submitActionRef={submitActionRef}
        />
      )}
    </div>
  );
}
