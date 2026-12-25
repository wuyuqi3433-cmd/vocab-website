import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { ArrowLeft, ArrowRight, CheckCircle2, Star, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { api, flushPendingHistoryReviews, submitReviewRequest, trackReviewPromise, waitPendingReviews } from '../lib/api';
import { fmtClock, pickRandom, TYPE_LABELS } from '../lib/format';
import { gradeAnswer } from '../lib/pure/grade';
import { resolveKeyIntent } from '../lib/pure/keys';
import { mockScore } from '../lib/pure/mock';
import { computeNewLearnSummary, insertConsolidationQuestion, mergeDurationData } from '../lib/pure/newLearn';
import { cleanStaleSession, clearSession, isSameLocalDay, readSavedSession, saveSessionData } from '../lib/session';
import { useApp } from '../context/AppContext';
import QuestionBody from '../components/study/QuestionBody';
import WordDetailsPanel from '../components/study/WordDetailsPanel';
import SpellCorrectModal from '../components/SpellCorrectModal';
import { FinishStudyView, FinishWrongRoundView, MockIntroView, MockResultView } from '../components/study/StudyFinishViews';

export default function StudyView({ route }) {
  const {
    navigate,
    grading,
    audio,
    keyMap,
    speak,
    starred,
    updateCardStarredSet,
    mergeStarredFromCards,
    syncStarredByHeadword,
    subscribeStarChange,
    studyTimer,
    idlePaused,
    studyGuardRef,
    skipResumeRef,
    confirm,
    numberDialog,
    freeReviewDialog,
    setShortcutHelpOpen,
    popover,
    closeWordPopover,
    hasModal,
  } = useApp();

  const deckId = route.deckId;
  const routeKind = route.view; // 'study' | 'wrong' | 'mock'
  const isMock = routeKind === 'mock';
  const isWrongMode = routeKind === 'wrong';

  const [phase, setPhase] = useState('loading'); // loading | mockIntro | active | done | mockDone
  const [mode, setMode] = useState('new'); // new | review | wrong | mock
  const [freeFlag, setFreeFlag] = useState(false);
  const [scope, setScope] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState([]);
  const [historyPos, setHistoryPos] = useState(null);
  const [answeredCurrent, setAnsweredCurrent] = useState(false);
  const [correctCount, setCorrectCount] = useState(0);
  const [totalAttempts, setTotalAttempts] = useState(0);
  const [wrongList, setWrongList] = useState([]);
  const [sessionStartedAt, setSessionStartedAt] = useState(null);
  const [direction, setDirection] = useState(1); // 1=forward, -1=back
  const [spellModalInfo, setSpellModalInfo] = useState(null);

  // Mock state
  const [mockDeck, setMockDeck] = useState(null);
  const [mockConfig, setMockConfig] = useState({ count: 40, minutes: 20 });
  const [mockAnswers, setMockAnswers] = useState([]);
  const [mockDeadline, setMockDeadline] = useState(0);
  const [mockStartedAt, setMockStartedAt] = useState(0);
  const [mockLeftMs, setMockLeftMs] = useState(0);
  const [mockResultData, setMockResultData] = useState(null);

  const shownAtRef = useRef(null);
  const advanceCreatedAtRef = useRef(0);
  const submitActionRef = useRef(null);
  const starActionRef = useRef(null);
  const starBusyRef = useRef(false);
  const masterBusyRef = useRef(false);
  const replayingTraceRef = useRef(false);
  const stateRef = useRef({});
  const mockTimerRef = useRef(null);

  stateRef.current = {
    phase, mode, freeFlag, scope, questions, index, history, historyPos,
    answeredCurrent, correctCount, totalAttempts, wrongList, sessionStartedAt,
    mockAnswers, mockDeadline, mockStartedAt, deckId,
  };

  const persistSession = useCallback((override = {}) => {
    const s = { ...stateRef.current, ...override };
    if (s.mode === 'wrong' || s.mode === 'mock' || isMock || isWrongMode) return;
    if (!s.questions?.length) return;
    saveSessionData({
      deckId: s.deckId,
      mode: s.mode,
      free: !!s.freeFlag,
      scope: s.scope || null,
      questions: s.questions,
      index: s.index,
      correctCount: s.correctCount,
      totalAttempts: s.totalAttempts,
      wrongList: s.wrongList,
      history: s.history,
      answeredCurrent: !!s.answeredCurrent,
      sessionStartedAt: s.sessionStartedAt || null,
      sessionSegments: studyTimer ? studyTimer.exportSegments() : [],
    });
  }, [isMock, isWrongMode, studyTimer]);

  const stopMockTimer = useCallback(() => {
    if (mockTimerRef.current) { clearInterval(mockTimerRef.current); mockTimerRef.current = null; }
  }, []);

  const finishMock = useCallback((reason = 'manual') => {
    if (stateRef.current.phase !== 'active') return;
    stopMockTimer();
    const s = stateRef.current;
    const finishedAt = Date.now();
    const usedMs = Math.max(0, Math.min(s.mockDeadline || finishedAt, finishedAt) - (s.mockStartedAt || finishedAt));
    const score = mockScore(s.questions, s.mockAnswers);
    setAnsweredCurrent(false);
    setHistoryPos(null);
    setMockResultData({ score, usedMs, reason });
    setPhase('mockDone');
  }, [stopMockTimer]);

  const handleReplayStateChange = useCallback((active) => {
    const wasActive = replayingTraceRef.current;
    replayingTraceRef.current = !!active;
    if (wasActive && !active) {
      advanceCreatedAtRef.current = Date.now();
    }
  }, []);

  const resolveConsolidationPlaceholder = useCallback((placeholder, options = {}) => {
    const { isRetry = false, excludeType = '' } = options;
    const pid = placeholder._pid;
    const qs = new URLSearchParams({ types: 'choice_cn,choice_word' });
    if (excludeType) qs.set('exclude', excludeType);
    return api(`/api/words/${placeholder.word_id}/question?${qs.toString()}`)
      .catch(() => api(`/api/words/${placeholder.word_id}/question${excludeType ? `?exclude=${encodeURIComponent(excludeType)}` : ''}`))
      .then((nq) => {
        if (!nq) throw new Error('empty question');
        setQuestions((prev) => {
          const updated = prev.map((item) => (
            item._pid === pid
              ? {
                card_id: placeholder.card_id,
                word_id: placeholder.word_id,
                headword: placeholder.headword,
                starred: !!placeholder.starred,
                hard: !!placeholder.hard,
                ...nq,
                _learnCheck: true,
                _retried: !!isRetry,
                _learnDurationMs: placeholder._learnDurationMs || 0,
                _learnDurationSlices: placeholder._learnDurationSlices || null,
              }
              : item
          ));
          stateRef.current.questions = updated;
          if (stateRef.current.phase === 'active') persistSession({ questions: updated });
          return updated;
        });
      })
      .catch(() => {
        // 无法生成巩固题：移除占位题；若为首轮巩固则按困难直接落库兜底，避免卡死或丢进度
        setQuestions((prev) => {
          const updated = prev.filter((item) => item._pid !== pid);
          stateRef.current.questions = updated;
          if (stateRef.current.phase === 'active') persistSession({ questions: updated });
          return updated;
        });
        if (!isRetry) {
          const p = submitReviewRequest({
            cardId: placeholder.card_id,
            rating: 2,
            qtype: '',
            durationMs: placeholder._learnDurationMs || 0,
            durationSlices: placeholder._learnDurationSlices || undefined,
          }).catch(() => {});
          trackReviewPromise(p);
        }
      });
  }, [persistSession]);

  const startMockTimer = useCallback((deadline) => {
    stopMockTimer();
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      setMockLeftMs(left);
      if (left <= 0 && stateRef.current.phase === 'active') finishMock('timeout');
    };
    tick();
    mockTimerRef.current = setInterval(tick, 500);
  }, [stopMockTimer, finishMock]);

  useEffect(() => () => stopMockTimer(), [stopMockTimer]);

  // 订阅词卡弹窗内标星变化
  useEffect(() => subscribeStarChange((headword, flag) => {
    setQuestions((qs) => qs.map((q) => {
      if (q?.headword === headword) {
        if (q.card_id) updateCardStarredSet(q.card_id, flag);
        return { ...q, starred: flag };
      }
      return q;
    }));
  }), [subscribeStarChange, updateCardStarredSet]);

  // 初始化会话
  useEffect(() => {
    let alive = true;
    stopMockTimer();
    setSpellModalInfo(null);
    setHistoryPos(null);
    setDirection(1);
    setMockResultData(null);

    const loadSession = async () => {
      setPhase('loading');
      if (routeKind === 'mock') {
        try {
          const list = await api('/api/decks');
          const d = list.find((x) => x.id === deckId);
          if (!alive) return;
          if (!d) { toast.error('词库不存在'); navigate('#/'); return; }
          setMode('mock');
          setMockDeck(d);
          setPhase('mockIntro');
        } catch (e) {
          toast.error('无法打开模拟考：' + e.message);
          navigate('#/');
        }
        return;
      }

      if (routeKind === 'wrong') {
        try {
          await waitPendingReviews();
          const data = await api(`/api/wrong-book/quiz?deck_id=${deckId}&count=30`);
          if (!alive) return;
          if (!data.questions?.length) {
            toast.info('这个词库暂时没有可巩固的错词');
            navigate(`#/deck/${deckId}`);
            return;
          }
          setMode('wrong');
          setFreeFlag(false);
          setScope(null);
          setQuestions(data.questions);
          mergeStarredFromCards(data.questions);
          setIndex(0);
          setHistory([]);
          setAnsweredCurrent(false);
          setCorrectCount(0);
          setTotalAttempts(0);
          setWrongList([]);
          const now = Date.now();
          setSessionStartedAt(now);
          studyTimer.startSession([]);
          studyTimer.startQuestion();
          shownAtRef.current = performance.now();
          setPhase('active');
        } catch (e) {
          toast.error('无法开始错词巩固：' + e.message);
          navigate(`#/deck/${deckId}`);
        }
        return;
      }

      // 普通 study 路由：new | review | free
      const wantMode = route.mode === 'new' ? 'new' : 'review';
      const wantFree = route.mode === 'free';
      let chosenScope = route.scope || null;
      let newLimit = route.count || null;

      if (!skipResumeRef.current) {
        cleanStaleSession();
        const saved = readSavedSession();
        if (saved && saved.deckId === deckId && saved.index < saved.questions.length) {
          const sameKind = saved.mode === wantMode && !!saved.free === wantFree;
          if (sameKind) {
            const ok = await confirm(
              `检测到上次未完成的${saved.mode === 'review' ? '复习' : '学习'}（第 ${saved.index + 1}/${saved.questions.length} 题）\n要继续吗？`,
              { okText: '继续', cancelText: '重新开始' }
            );
            if (!alive) return;
            if (ok) {
              setMode(saved.mode || 'new');
              setFreeFlag(!!saved.free);
              setScope(saved.scope || null);
              setQuestions(saved.questions);
              mergeStarredFromCards(saved.questions);
              setIndex(saved.index || 0);
              setCorrectCount(saved.correctCount || 0);
              setTotalAttempts(saved.totalAttempts || 0);
              setWrongList(saved.wrongList || []);
              const hist = Array.isArray(saved.history) ? saved.history : [];
              setHistory(hist);
              const restoredAns = !!saved.answeredCurrent && hist.length > 0 && hist[hist.length - 1].index === (saved.index || 0);
              setAnsweredCurrent(restoredAns);
              if (restoredAns) advanceCreatedAtRef.current = Date.now() - 400;
              const sameDay = isSameLocalDay(saved.savedAt);
              setSessionStartedAt(saved.sessionStartedAt && sameDay ? saved.sessionStartedAt : Date.now());
              studyTimer.startSession(sameDay && Array.isArray(saved.sessionSegments) ? saved.sessionSegments : []);
              if (!restoredAns) {
                studyTimer.startQuestion();
                shownAtRef.current = performance.now();
              }
              setPhase('active');
              flushPendingHistoryReviews(hist, () => persistSession());
              // 恢复会话时补拉尚未解析的新词巩固占位题
              for (const item of saved.questions) {
                if (item && item._learnCheck && item.type === 'new_learn' && item._pid) {
                  resolveConsolidationPlaceholder(item, {
                    isRetry: !!item._retried,
                    excludeType: item._excludeType || '',
                  });
                }
              }
              return;
            }
            clearSession();
          }
        }
      }
      skipResumeRef.current = false;

      if (wantFree && !chosenScope) {
        const opts = await freeReviewDialog();
        if (!alive) return;
        if (!opts) { navigate(`#/deck/${deckId}`); return; }
        chosenScope = opts.scope;
      }

      if (wantMode === 'new' && !newLimit) {
        const decksList = await api('/api/decks').catch(() => []);
        const d = decksList.find((x) => x.id === deckId);
        const available = d?.new_words ?? null;
        if (available === 0) {
          const missing = d?.new_missing_dict || 0;
          toast.info(missing > 0
            ? `剩余 ${missing} 个新词缺少中文释义无法出题，请先在下方词表补全、移出或删除`
            : '该词库的新词已全部学完');
          navigate(`#/deck/${deckId}`);
          return;
        }
        const picked = await numberDialog('本次学习几个新词？', 20, { available });
        if (!alive) return;
        if (picked == null) { navigate(`#/deck/${deckId}`); return; }
        newLimit = picked;
      }

      try {
        await waitPendingReviews();
        let url = `/api/decks/${deckId}/quiz?mode=${wantMode}`;
        if (wantFree) url += `&free=1&scope=${chosenScope || 'all'}&count=${route.freeCount || 30}`;
        if (wantMode === 'new') url += `&extra=1&newLimit=${newLimit}`;
        const data = await api(url);
        if (!alive) return;
        if (!data.questions?.length) {
          if (wantMode === 'review') toast.info(wantFree ? '这个词库还没有符合条件的内容可复习' : '当前没有待复习的单词');
          else if ((data.new_remaining ?? 1) === 0) {
            const missing = data.new_missing_dict || 0;
            toast.info(missing > 0 ? `剩余 ${missing} 个新词缺少中文释义无法出题` : '该词库的新词已全部学完');
          } else toast.info('当前没有可学习的单词');
          navigate(`#/deck/${deckId}`);
          return;
        }
        setMode(wantMode);
        setFreeFlag(wantFree);
        setScope(wantFree ? (chosenScope || 'all') : null);
        setQuestions(data.questions);
        mergeStarredFromCards(data.questions);
        setIndex(0);
        setHistory([]);
        setAnsweredCurrent(false);
        setCorrectCount(0);
        setTotalAttempts(0);
        setWrongList([]);
        setSessionStartedAt(Date.now());
        studyTimer.startSession([]);
        studyTimer.startQuestion();
        shownAtRef.current = performance.now();
        setPhase('active');
        saveSessionData({
          deckId,
          mode: wantMode,
          free: wantFree,
          scope: wantFree ? (chosenScope || 'all') : null,
          questions: data.questions,
          index: 0,
          correctCount: 0,
          totalAttempts: 0,
          wrongList: [],
          history: [],
          answeredCurrent: false,
          sessionStartedAt: Date.now(),
          sessionSegments: [],
        });
      } catch (e) {
        toast.error('无法开始学习：' + e.message);
        navigate(`#/deck/${deckId}`);
      }
    };

    loadSession();
    return () => { alive = false; };
  }, [deckId, routeKind, route.mode, route.count, route.scope, route.freeCount, route.navId]);

  // 顶栏点击回首页时的守卫
  useEffect(() => {
    studyGuardRef.current = async () => {
      if (phase !== 'active') return true;
      if (isMock) {
        stopMockTimer();
        const ok = await confirm('确定放弃本次模拟考？', { okText: '放弃' });
        if (!ok) { startMockTimer(stateRef.current.mockDeadline); return false; }
        return true;
      }
      const msg = isWrongMode ? '确定退出错词巩固？' : '确定退出学习？进度已自动保存。';
      return confirm(msg, { okText: '退出' });
    };
    return () => { studyGuardRef.current = null; };
  }, [phase, isMock, isWrongMode, confirm, stopMockTimer, startMockTimer, studyGuardRef]);

  const handleAbort = useCallback(async () => {
    if (isMock) {
      if (phase !== 'active') { navigate(`#/deck/${deckId}`); return; }
      stopMockTimer();
      const ok = await confirm('确定放弃本次模拟考？', { okText: '放弃' });
      if (!ok) { startMockTimer(stateRef.current.mockDeadline); return; }
      navigate(`#/deck/${deckId}`);
      return;
    }
    if (phase === 'active') {
      const msg = isWrongMode ? '确定退出错词巩固？' : '确定退出学习？进度已自动保存。';
      const ok = await confirm(msg, { okText: '退出' });
      if (!ok) return;
      skipResumeRef.current = true;
    }
    navigate(`#/deck/${deckId}`);
  }, [isMock, isWrongMode, phase, deckId, navigate, confirm, stopMockTimer, startMockTimer, skipResumeRef]);

  const startMockExam = async () => {
    try {
      const data = await api(`/api/decks/${deckId}/mock?count=${mockConfig.count}`);
      if (!data.questions?.length) { toast.info('先学一批新词再来模考'); return; }
      if (data.note) toast.info(data.note);
      const started = Date.now();
      const deadline = started + mockConfig.minutes * 60 * 1000;
      setMode('mock');
      setQuestions(data.questions);
      mergeStarredFromCards(data.questions);
      setIndex(0);
      setCorrectCount(0);
      setTotalAttempts(0);
      setWrongList([]);
      setHistory([]);
      setHistoryPos(null);
      setAnsweredCurrent(false);
      setMockAnswers([]);
      setMockStartedAt(started);
      setMockDeadline(deadline);
      setPhase('active');
      shownAtRef.current = performance.now();
      startMockTimer(deadline);
    } catch (e) {
      toast.error('组卷失败：' + e.message);
    }
  };

  const confirmSubmitMock = async () => {
    const answeredCount = mockAnswers.filter((a) => a && a.answered !== false).length;
    const rem = questions.length - answeredCount;
    const ok = await confirm(rem > 0 ? `还有 ${rem} 题未作答，确定交卷？` : '确定交卷并查看成绩？', { okText: '交卷' });
    if (ok) finishMock('manual');
  };

  const toggleStarCurrent = useCallback(async (q) => {
    if (!q?.card_id || isMock || starBusyRef.current) return;
    starBusyRef.current = true;
    const next = !starred.has(q.card_id);
    const curIdx = stateRef.current.index;
    try {
      await api(`/api/cards/${q.card_id}/star`, {
        method: 'POST',
        body: JSON.stringify({ starred: next }),
      });
      updateCardStarredSet(q.card_id, next);
      setQuestions((qs) => {
        const updated = qs.map((item) => (item?.card_id === q.card_id ? { ...item, starred: next } : item));
        stateRef.current.questions = updated;
        if (stateRef.current.phase === 'active') persistSession({ questions: updated });
        return updated;
      });
      if (next) toast.success('已标记不熟');
      else toast.info('已取消标记');
      if (next) {
        const s = stateRef.current;
        const activeQ = s.questions[s.index];
        if (
          s.historyPos == null &&
          !s.answeredCurrent &&
          s.index === curIdx &&
          activeQ?.card_id === q.card_id &&
          activeQ?.type === 'new_learn' &&
          !activeQ?._learnCheck &&
          typeof starActionRef.current === 'function'
        ) {
          starActionRef.current();
        }
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      starBusyRef.current = false;
    }
  }, [isMock, starred, updateCardStarredSet, persistSession]);

  const nextQuestion = useCallback((questionsOverride) => {
    closeWordPopover();
    replayingTraceRef.current = false;
    setDirection(1);
    setHistoryPos(null);
    const s = stateRef.current;
    const activeQs = Array.isArray(questionsOverride) ? questionsOverride : s.questions;
    const nextIdx = s.index + 1;
    if (nextIdx >= activeQs.length) {
      if (isMock) { finishMock('done'); return; }
      clearSession();
      setPhase('done');
      return;
    }
    setIndex(nextIdx);
    setAnsweredCurrent(false);
    shownAtRef.current = performance.now();
    if (!isMock) {
      studyTimer.startQuestion();
      persistSession({ questions: activeQs, index: nextIdx, answeredCurrent: false });
      flushPendingHistoryReviews(s.history, () => persistSession());
    }
  }, [closeWordPopover, isMock, finishMock, studyTimer, persistSession]);

  const markMasteredCurrent = useCallback(async (q) => {
    if (!q?.card_id || isMock || masterBusyRef.current) return;
    masterBusyRef.current = true;
    const hw = q.headword;
    const cid = q.card_id;
    try {
      await api(`/api/cards/${cid}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ suspended: 1, sync: true }),
      });
      const curIdx = stateRef.current.index;
      const nextQuestions = stateRef.current.questions.filter((item, i) => i <= curIdx || item?.headword !== hw);
      stateRef.current.questions = nextQuestions;
      setQuestions(nextQuestions);
      toast.success(`已将「${hw}」标为已掌握，后续不再出现`, {
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await api(`/api/cards/${cid}/suspend`, {
                method: 'POST',
                body: JSON.stringify({ suspended: 0, sync: true }),
              });
              toast.info(`已恢复「${hw}」学习`);
            } catch (e) {
              toast.error(e.message);
            }
          },
        },
      });
      nextQuestion(nextQuestions);
    } catch (e) {
      toast.error(e.message || '操作失败');
    } finally {
      masterBusyRef.current = false;
    }
  }, [isMock, nextQuestion]);

  const addPracticeQuestions = useCallback((q, baseIdx) => {
    const retryPh = { ...q, _retried: true, _pid: `r-${Date.now()}-${Math.random()}` };
    const reinPh = q.hard ? { ...q, _reinforced: true, _pid: `h-${Date.now()}-${Math.random()}` } : null;

    const nextQuestions = [...stateRef.current.questions];
    const at1 = Math.min(baseIdx + 4, nextQuestions.length);
    nextQuestions.splice(at1, 0, retryPh);
    if (reinPh && nextQuestions.length >= 7) {
      const at2 = Math.min(baseIdx + 7, nextQuestions.length);
      nextQuestions.splice(at2, 0, reinPh);
    }
    stateRef.current.questions = nextQuestions;
    setQuestions(nextQuestions);

    const retryP = api(`/api/words/${q.word_id}/question?exclude=${encodeURIComponent(q.type)}`)
      .then((nq) => {
        if (nq) {
          setQuestions((prev) => {
            const updated = prev.map((item) => (
              item._pid === retryPh._pid
                ? { card_id: q.card_id, word_id: q.word_id, headword: q.headword, hard: !!q.hard, ...nq, _retried: true }
                : item
            ));
            stateRef.current.questions = updated;
            if (stateRef.current.phase === 'active') persistSession({ questions: updated });
            return updated;
          });
        }
        return nq;
      })
      .catch(() => null);

    if (reinPh) {
      retryP.then((retryQ) => {
        const ex = retryQ?.type ? `${q.type},${retryQ.type}` : q.type;
        return api(`/api/words/${q.word_id}/question?exclude=${encodeURIComponent(ex)}`);
      }).then((nq) => {
        setQuestions((prev) => {
          const updated = !nq
            ? prev.filter((item) => item._pid !== reinPh._pid)
            : prev.map((item) => (
              item._pid === reinPh._pid
                ? { card_id: q.card_id, word_id: q.word_id, headword: q.headword, hard: !!q.hard, ...nq, _reinforced: true }
                : item
            ));
          stateRef.current.questions = updated;
          if (stateRef.current.phase === 'active') persistSession({ questions: updated });
          return updated;
        });
      }).catch(() => {
        setQuestions((prev) => {
          const updated = prev.filter((item) => item._pid !== reinPh._pid);
          stateRef.current.questions = updated;
          if (stateRef.current.phase === 'active') persistSession({ questions: updated });
          return updated;
        });
      });
    }

    return nextQuestions;
  }, [persistSession]);

  const handleNewLearnKnown = useCallback(() => {
    const s = stateRef.current;
    if (s.answeredCurrent || s.historyPos != null || isMock) return;
    const q = s.questions[s.index];
    if (!q || q.type !== 'new_learn') return;

    let duration = 0;
    let durationSlices = null;
    if (studyTimer) {
      const tRes = studyTimer.finishQuestion();
      duration = tRes.durationMs;
      if (Array.isArray(tRes.slices) && tRes.slices.length >= 2) durationSlices = tRes.slices;
    }

    const entry = {
      index: s.index,
      q: { ...q },
      correct: true,
      learnOutcome: 'known',
      rating: 4,
      submitQtype: '',
      duration,
      duration_slices: durationSlices,
      at: Date.now(),
    };
    const nextHist = [...s.history, entry];
    stateRef.current.history = nextHist;
    setHistory(nextHist);

    const p = submitReviewRequest({
      cardId: q.card_id,
      rating: 4,
      qtype: '',
      durationMs: duration,
      durationSlices,
    }).then((data) => {
      if (data?.auto_unstarred) {
        updateCardStarredSet(q.card_id, false);
        syncStarredByHeadword(q.headword, false);
        setQuestions((prev) => {
          const updated = prev.map((item) => (item?.headword === q.headword ? { ...item, starred: false } : item));
          stateRef.current.questions = updated;
          if (stateRef.current.phase === 'active') persistSession({ questions: updated });
          return updated;
        });
        toast.success(`「${q.headword}」已掌握，自动取消不熟标记`);
      }
      delete entry.pending;
      persistSession();
    }).catch(() => {
      entry.pending = true;
      persistSession();
    });
    trackReviewPromise(p);

    nextQuestion();
  }, [isMock, studyTimer, updateCardStarredSet, syncStarredByHeadword, persistSession, nextQuestion]);

  const handleNewLearnTraced = useCallback(({ blindMode = false, variantMatched = false } = {}) => {
    const s = stateRef.current;
    if (s.answeredCurrent || s.historyPos != null || isMock) return;
    const q = s.questions[s.index];
    if (!q || q.type !== 'new_learn') return;

    let learnDurationMs = 0;
    let learnDurationSlices = null;
    if (studyTimer) {
      const tRes = studyTimer.finishQuestion();
      learnDurationMs = tRes.durationMs;
      if (Array.isArray(tRes.slices) && tRes.slices.length >= 2) learnDurationSlices = tRes.slices;
    }

    setAnsweredCurrent(true);
    advanceCreatedAtRef.current = Date.now();

    const entry = {
      index: s.index,
      q: { ...q },
      correct: true,
      learnOutcome: 'traced',
      blindMode: !!blindMode,
      variantMatched: !!variantMatched,
      duration: learnDurationMs,
      duration_slices: learnDurationSlices,
      at: Date.now(),
    };
    const nextHist = [...s.history, entry];
    stateRef.current.history = nextHist;
    setHistory(nextHist);

    const placeholder = {
      ...q,
      _learnCheck: true,
      _retried: false,
      _pid: `lc-${Date.now()}-${Math.random()}`,
      _learnDurationMs: learnDurationMs,
      _learnDurationSlices: learnDurationSlices,
    };
    const nextQuestions = insertConsolidationQuestion(s.questions, s.index, placeholder, 4);
    stateRef.current.questions = nextQuestions;
    setQuestions(nextQuestions);

    persistSession({
      questions: nextQuestions,
      answeredCurrent: true,
      history: nextHist,
    });

    resolveConsolidationPlaceholder(placeholder, { isRetry: false });
  }, [isMock, studyTimer, persistSession, resolveConsolidationPlaceholder]);

  const handleAnswer = useCallback((correct, ratingOverride, meta = {}) => {
    const s = stateRef.current;
    if (s.answeredCurrent || s.historyPos != null) return;
    const q = s.questions[s.index];
    if (!q) return;

    let elapsedMs = null;
    let duration = 0;
    let durationSlices = null;
    if (!isMock && studyTimer) {
      const tRes = studyTimer.finishQuestion();
      elapsedMs = tRes.rawElapsedMs;
      duration = tRes.durationMs;
      if (Array.isArray(tRes.slices) && tRes.slices.length >= 2) durationSlices = tRes.slices;
    } else if (shownAtRef.current != null) {
      elapsedMs = Math.max(0, Math.round(performance.now() - shownAtRef.current));
      duration = Math.min(180000, Math.max(150, elapsedMs));
    }
    shownAtRef.current = null;

    const isLearnCheck = !!q._learnCheck;
    if (isLearnCheck && !q._retried) {
      const merged = mergeDurationData(q._learnDurationMs, q._learnDurationSlices, duration, durationSlices);
      duration = merged.durationMs;
      durationSlices = merged.durationSlices;
    }

    const near = !!meta.near;
    const backspaces = Math.max(0, Number(meta.backspaces) || 0);
    const usedHint = !!meta.usedHint;
    const usedTrace = !!meta.usedTrace;
    const detailed = !!(grading && grading.detailed);
    let rating;
    if (isLearnCheck) {
      // 新词巩固：答对按困难(2)排 1-2 天首复、不进错词本；答错按重来(1)明天复习并进错词本
      rating = correct ? 2 : 1;
    } else if (near) {
      rating = 2;
    } else if (ratingOverride != null) {
      rating = ratingOverride;
    } else if (detailed) {
      rating = gradeAnswer({ correct, near: false, backspaces, usedHint, elapsedMs, kind: q.type, easyMs: grading.easyMs });
    } else {
      rating = correct ? 3 : 1;
    }
    if (!isLearnCheck && usedTrace && rating > 2) rating = 2;

    const submitQtype = isLearnCheck ? '' : q.type;
    const wrongType = isLearnCheck ? q.type : undefined;

    const nextAttempts = s.totalAttempts + 1;
    const nextCorrect = s.correctCount + (correct ? 1 : 0);
    setTotalAttempts(nextAttempts);
    setCorrectCount(nextCorrect);
    setAnsweredCurrent(true);
    advanceCreatedAtRef.current = Date.now();

    let nextWrong = s.wrongList;
    if (!correct && !isMock) {
      const exist = s.wrongList.find((x) => x.card_id === q.card_id);
      if (exist) nextWrong = s.wrongList.map((x) => (x.card_id === q.card_id ? { ...x, count: (x.count || 1) + 1 } : x));
      else nextWrong = [...s.wrongList, { card_id: q.card_id, word_id: q.word_id, headword: q.headword, type: q.type, count: 1 }];
      setWrongList(nextWrong);
    }

    const praise = correct ? pickRandom(['回答正确！', '太棒了！', '完全正确！']) : '';

    if (isMock) {
      setMockAnswers((prev) => {
        const copy = prev.slice();
        copy[s.index] = {
          answered: true, correct, near, variantMatched: !!meta.variantMatched, praise, type: q.type, headword: q.headword,
          chosen: meta.chosen ?? meta.input ?? null, answer: q.answer,
        };
        return copy;
      });
    }

    const entry = {
      index: s.index,
      q: { ...q },
      correct,
      praise,
      rating,
      submitQtype,
      wrongType,
      duration,
      duration_slices: durationSlices,
      chosen: meta.chosen ?? null,
      input: meta.input ?? null,
      near,
      variantMatched: !!meta.variantMatched,
      ratingMeta: { backspaces, usedHint, usedTrace, elapsedMs, near },
      at: Date.now(),
    };

    let nextHist = s.history;
    if (!isMock) {
      nextHist = [...s.history, entry];
      setHistory(nextHist);

      let nextQuestions = s.questions;
      const firstAttempt = !q._retried && !q._reinforced;
      if (firstAttempt && !correct) {
        if (isLearnCheck) {
          // 巩固题答错仅补练 1 次轻量识别题，不因 hard 再插加固题
          const retryPh = {
            ...q,
            type: 'new_learn',
            _learnCheck: true,
            _retried: true,
            _excludeType: q.type,
            _pid: `lcr-${Date.now()}-${Math.random()}`,
            _learnDurationMs: 0,
            _learnDurationSlices: null,
          };
          nextQuestions = insertConsolidationQuestion(s.questions, s.index, retryPh, 4);
          stateRef.current.questions = nextQuestions;
          setQuestions(nextQuestions);
          resolveConsolidationPlaceholder(retryPh, { isRetry: true, excludeType: q.type });
        } else {
          nextQuestions = addPracticeQuestions(q, s.index);
        }
      }

      const p = submitReviewRequest({
        cardId: q.card_id,
        rating,
        qtype: submitQtype,
        wrongType,
        durationMs: duration,
        durationSlices,
        usedTrace,
      }).then((data) => {
        if (data?.auto_unstarred) {
          updateCardStarredSet(q.card_id, false);
          syncStarredByHeadword(q.headword, false);
          setQuestions((prev) => {
            const updated = prev.map((item) => (item?.headword === q.headword ? { ...item, starred: false } : item));
            stateRef.current.questions = updated;
            if (stateRef.current.phase === 'active') persistSession({ questions: updated });
            return updated;
          });
          toast.success(`「${q.headword}」已掌握，自动取消不熟标记`);
        }
        delete entry.pending;
        persistSession();
      }).catch(() => {
        entry.pending = true;
        persistSession();
      });
      trackReviewPromise(p);

      persistSession({
        questions: nextQuestions,
        answeredCurrent: true,
        correctCount: nextCorrect,
        totalAttempts: nextAttempts,
        wrongList: nextWrong,
        history: nextHist,
      });
    }

    if (correct && audio?.autoPlay && q.type !== 'listening') {
      const word = q.headword || q.answer;
      if (word) speak(word, { silent: true });
    }
  }, [isMock, studyTimer, grading, audio, speak, addPracticeQuestions, resolveConsolidationPlaceholder, updateCardStarredSet, syncStarredByHeadword, persistSession]);

  // 全局学习页快捷键
  useEffect(() => {
    const onKey = (e) => {
      if (phase !== 'active') return;
      if (!e || e.isComposing || e.keyCode === 229 || e.repeat || e.defaultPrevented) return;
      if (popover) {
        if (e.key === 'Escape') { e.preventDefault(); closeWordPopover(); }
        return;
      }
      const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');

      if (historyPos != null && !hasModal && !inInput && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        if (e.key === 'ArrowLeft' && historyPos > 0) { setDirection(-1); setHistoryPos(historyPos - 1); }
        else if (e.key === 'ArrowRight' && historyPos < history.length - 1) { setDirection(1); setHistoryPos(historyPos + 1); }
        return;
      }

      const intent = resolveKeyIntent({
        key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
        inInput, hasModal, view: 'view-study', answered: answeredCurrent, historyPos, keyMap,
      });
      if (!intent) return;
      e.preventDefault();

      const curQ = historyPos != null ? history[historyPos]?.q : questions[index];
      switch (intent) {
        case 'next':
          if (!replayingTraceRef.current && Date.now() - advanceCreatedAtRef.current >= 350) nextQuestion();
          break;
        case 'submit':
          if (typeof submitActionRef.current === 'function') submitActionRef.current();
          break;
        case 'star':
          if (!isMock && curQ) toggleStarCurrent(curQ);
          break;
        case 'master':
          if (!isMock && historyPos == null && curQ) markMasteredCurrent(curQ);
          break;
        case 'replay':
          if (!curQ) break;
          if (historyPos == null && !answeredCurrent && !['listening', 'choice_cn', 'synonym', 'new_learn'].includes(curQ.type)) break;
          if (curQ.type === 'listening') speak(curQ.answer, { force: true });
          else speak(curQ.headword || curQ.answer, { force: true });
          break;
        case 'help':
          setShortcutHelpOpen(true);
          break;
        case 'close':
          if (document.activeElement?.blur) document.activeElement.blur();
          break;
        case 'back':
          if (historyPos != null) { setDirection(1); setHistoryPos(null); }
          else handleAbort();
          break;
        case 'exit':
          handleAbort();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    phase, popover, closeWordPopover, historyPos, history, hasModal, answeredCurrent,
    keyMap, questions, index, isMock, nextQuestion, toggleStarCurrent, markMasteredCurrent,
    speak, setShortcutHelpOpen, handleAbort,
  ]);

  const handleReviewWrongOnly = async () => {
    const qs = (await Promise.all(
      wrongList.map((w) => api(`/api/words/${w.word_id}/question`).catch(() => null))
    )).filter(Boolean);
    if (!qs.length) { toast.error('错词暂时无法组卷，请稍后再试'); return; }
    setMode('review');
    setQuestions(qs);
    mergeStarredFromCards(qs);
    setIndex(0);
    setCorrectCount(0);
    setTotalAttempts(0);
    setWrongList([]);
    setHistory([]);
    setHistoryPos(null);
    setAnsweredCurrent(false);
    setFreeFlag(false);
    setScope(null);
    setSessionStartedAt(Date.now());
    studyTimer.startSession([]);
    studyTimer.startQuestion();
    shownAtRef.current = performance.now();
    setPhase('active');
  };

  const activeEntry = historyPos != null
    ? history[historyPos]
    : (answeredCurrent && history.length > 0 && history[history.length - 1].index === index
      ? history[history.length - 1]
      : null);
  const currentQ = historyPos != null ? activeEntry?.q : questions[index];
  const isLast = index + 1 >= questions.length;
  const progressPct = phase === 'done' || phase === 'mockDone'
    ? 100
    : phase === 'mockIntro' || !questions.length
      ? 0
      : Math.min(100, (((historyPos != null ? activeEntry?.index || 0 : index) + (answeredCurrent && historyPos == null ? 1 : 0)) / questions.length) * 100);

  const stageKey = phase === 'active'
    ? (historyPos != null ? `hist-${historyPos}` : `q-${index}`)
    : phase;

  const backLabel = isMock
    ? (phase === 'active' ? '放弃模考' : '返回词库')
    : phase === 'done'
      ? '返回词库'
      : isWrongMode
        ? '结束巩固'
        : '结束学习';

  const masterKey = keyMap?.master || 'M';
  const elapsedMs = studyTimer ? studyTimer.getSessionElapsedMs() : (sessionStartedAt ? Date.now() - sessionStartedAt : 0);
  const pct = Math.round((correctCount / Math.max(totalAttempts, 1)) * 100);
  const wordCount = new Set(questions.map((q) => q.card_id)).size;
  const newLearnStats = phase === 'done' && mode === 'new' ? computeNewLearnSummary(questions, history) : null;
  const isUnresolvedLearnCheck = !!(currentQ && currentQ._learnCheck && currentQ.type === 'new_learn');

  return (
    <section id="view-study">
      <div className="study-top-bar">
        <button type="button" className="back" id="study-back" onClick={handleAbort}>
          <ArrowLeft size={15} /> {backLabel}
        </button>
        {idlePaused && phase === 'active' && !isMock && (
          <span id="study-idle-badge" className="idle-badge">已暂停计时 · 任意操作继续</span>
        )}
        <button
          type="button"
          id="shortcut-help-btn"
          className="filter-btn shortcut-help-btn"
          title="快捷键 (?)"
          onClick={() => setShortcutHelpOpen(true)}
        >
          ?
        </button>
      </div>

      <div className="progress-bar">
        <motion.div
          id="progress-fill"
          initial={{ width: 0 }}
          animate={{ width: `${progressPct}%` }}
          transition={{ type: 'spring', stiffness: 260, damping: 32 }}
        />
      </div>

      <p id="study-progress" className="muted center study-progress-text">
        {phase === 'mockIntro' && '模拟考'}
        {phase === 'mockDone' && '已交卷'}
        {phase === 'done' && '完成'}
        {phase === 'loading' && '准备中…'}
        {phase === 'active' && questions.length > 0 && (
          historyPos != null
            ? <>回看 <NumberFlow value={(activeEntry?.index ?? 0) + 1} /> / {questions.length}</>
            : <><NumberFlow value={index + 1} /> / {questions.length}</>
        )}
      </p>

      {isMock && phase === 'active' && (
        <div id="mock-bar" className="mock-bar">
          <span id="mock-timer" className={`mock-timer ${mockLeftMs <= 60000 ? 'warn' : ''}`}>
            {fmtClock(mockLeftMs)}
          </span>
          <button type="button" className="filter-btn" onClick={confirmSubmitMock}>交卷</button>
        </div>
      )}

      <div id="question-area" className="card question-card">
        {phase === 'loading' && <p className="muted center" style={{ padding: '40px 0' }}>正在组卷…</p>}

        {phase === 'mockIntro' && mockDeck && (
          <MockIntroView
            deck={mockDeck}
            config={mockConfig}
            setConfig={setMockConfig}
            onStart={startMockExam}
            onBack={() => navigate(`#/deck/${deckId}`)}
          />
        )}

        {phase === 'mockDone' && mockResultData && (
          <MockResultView
            score={mockResultData.score}
            usedMs={mockResultData.usedMs}
            reason={mockResultData.reason}
            questions={questions}
            answers={mockAnswers}
            onAgain={startMockExam}
            onConfig={() => setPhase('mockIntro')}
            onBack={() => navigate(`#/deck/${deckId}`)}
          />
        )}

        {phase === 'done' && !isWrongMode && (
          <FinishStudyView
            deckId={deckId}
            wordCount={wordCount}
            pct={pct}
            elapsedMs={elapsedMs}
            wrongList={wrongList}
            onReviewWrong={handleReviewWrongOnly}
            newLearnStats={newLearnStats}
          />
        )}

        {phase === 'done' && isWrongMode && (
          <FinishWrongRoundView
            deckId={deckId}
            roundWords={[...new Set(questions.map((q) => q.headword))]}
            pct={pct}
            elapsedMs={elapsedMs}
          />
        )}

        {phase === 'active' && currentQ && (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={stageKey}
              className="q-stage"
              initial={{ opacity: 0, x: direction > 0 ? 22 : -22 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction > 0 ? -18 : 18 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {historyPos != null && (
                <div className="history-nav">
                  <button
                    type="button"
                    className="filter-btn"
                    disabled={historyPos === 0}
                    onClick={() => { setDirection(-1); setHistoryPos(historyPos - 1); }}
                  >
                    ← 更早
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => { setDirection(1); setHistoryPos(null); }}
                  >
                    返回当前题（第 {index + 1} 题）
                  </button>
                  <button
                    type="button"
                    className="filter-btn"
                    disabled={historyPos >= history.length - 1}
                    onClick={() => { setDirection(1); setHistoryPos(historyPos + 1); }}
                  >
                    更晚 →
                  </button>
                </div>
              )}

              <div className="q-header">
                <p className={`q-type${currentQ._learnCheck ? ' is-check' : ''}`}>
                  {currentQ._learnCheck
                    ? (isUnresolvedLearnCheck
                      ? (currentQ._retried ? '巩固补练' : '巩固测验')
                      : `${currentQ._retried ? '巩固补练' : '巩固测验'} · ${TYPE_LABELS[currentQ.type] || currentQ.type}`)
                    : (TYPE_LABELS[currentQ.type] || currentQ.type)}
                </p>
                {currentQ.card_id && !isMock && (
                  <div className="q-header-actions">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.92 }}
                      className={`star-btn ${starred.has(currentQ.card_id) ? 'on' : ''}`}
                      onClick={() => toggleStarCurrent(currentQ)}
                    >
                      <Star size={14} fill={starred.has(currentQ.card_id) ? 'currentColor' : 'none'} />
                      {starred.has(currentQ.card_id) ? ' 已标记不熟' : ' 标记不熟'}
                    </motion.button>
                    {historyPos == null && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.92 }}
                        className="master-btn"
                        title={`标为已掌握并在后续跳过（按 ${masterKey}）`}
                        onClick={() => markMasteredCurrent(currentQ)}
                      >
                        <CheckCircle2 size={14} /> 已掌握
                      </motion.button>
                    )}
                  </div>
                )}
              </div>

              {!isMock && historyPos == null && (
                (answeredCurrent ? history.length >= 2 : history.length >= 1) && (
                  <div className="history-nav">
                    <button
                      type="button"
                      className="filter-btn"
                      onClick={() => {
                        setDirection(-1);
                        setHistoryPos(answeredCurrent ? history.length - 2 : history.length - 1);
                      }}
                    >
                      ← 上一个单词
                    </button>
                  </div>
                )
              )}

              {isUnresolvedLearnCheck ? (
                <p className="muted center" style={{ padding: '44px 0' }}>正在生成巩固题…</p>
              ) : (
                <>
                  <QuestionBody
                    q={currentQ}
                    isMock={isMock}
                    answered={answeredCurrent}
                    entry={activeEntry || (isMock && answeredCurrent ? mockAnswers[index] : null)}
                    staticOnly={historyPos != null}
                    onAnswer={handleAnswer}
                    onSpellWrong={(info) => setSpellModalInfo(info)}
                    onNewLearnKnown={handleNewLearnKnown}
                    onNewLearnTraced={handleNewLearnTraced}
                    onReplayStateChange={handleReplayStateChange}
                    submitActionRef={submitActionRef}
                    starActionRef={starActionRef}
                  />

                  {(answeredCurrent || historyPos != null) && (
                    <>
                      {(() => {
                        if (currentQ.type === 'new_learn') {
                          const outcome = activeEntry?.learnOutcome;
                          if (outcome === 'known') {
                            return (
                              <motion.p
                                className="q-result ok"
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.2 }}
                              >
                                <CheckCircle2 size={16} /> 认识（已跳过初学，排入远期复习）
                              </motion.p>
                            );
                          }
                          return (
                            <motion.p
                              className="q-result ok"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ duration: 0.2 }}
                            >
                              <CheckCircle2 size={16} /> {activeEntry?.blindMode ? '默写通过！' : '跟写完成！'}
                              <br />
                              <span className="muted" style={{ fontSize: 13 }}>
                                {historyPos != null ? '已看释义并完成拼写' : '稍后将插入 1 道巩固测验'}
                              </span>
                            </motion.p>
                          );
                        }

                        const isOk = historyPos != null
                          ? !!activeEntry?.correct
                          : isMock
                            ? !!mockAnswers[index]?.correct
                            : !!activeEntry?.correct;
                        const isNear = !!(activeEntry?.near || (isMock && mockAnswers[index]?.near));
                        const isVariant = !!(activeEntry?.variantMatched || (isMock && mockAnswers[index]?.variantMatched));
                        const praiseText = activeEntry?.praise || (isMock ? mockAnswers[index]?.praise : null) || '回答正确！';
                        return (
                          <motion.p
                            className={`q-result ${isOk ? 'ok' : 'no'}`}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2 }}
                          >
                            {isOk ? (
                              <>
                                <CheckCircle2 size={16} />{' '}
                                {historyPos != null ? '回答正确' : praiseText}
                              </>
                            ) : (
                              <>
                                <XCircle size={16} /> 答错了，正确答案是：<b>{currentQ.answer}</b>
                              </>
                            )}
                            {currentQ._learnCheck && (
                              <>
                                <br />
                                <span className="muted" style={{ fontSize: 13 }}>
                                  {isOk
                                    ? '巩固通过，已安排 1–2 天后首次复习'
                                    : (currentQ._retried ? '已收录错词本，明天继续复习' : '已收录错词本，稍后将补练 1 次')}
                                </span>
                              </>
                            )}
                            {isOk && isVariant && (
                              <>
                                <br />
                                <span className="muted" style={{ fontSize: 13 }}>英美拼法均正确（词表拼写：{currentQ.answer}）</span>
                              </>
                            )}
                            {isNear && (
                              <>
                                <br />
                                <span className="muted" style={{ fontSize: 13 }}>接近正确</span>
                              </>
                            )}
                          </motion.p>
                        );
                      })()}

                      {historyPos == null && (
                        <button
                          type="button"
                          className="primary next-btn"
                          onClick={() => {
                            if (Date.now() - advanceCreatedAtRef.current >= 350) nextQuestion();
                          }}
                        >
                          {isMock ? (isLast ? '查看成绩' : '下一题') : (isLast ? '查看结果' : '下一个')}{' '}
                          <ArrowRight size={15} />
                        </button>
                      )}

                      <WordDetailsPanel headword={currentQ.headword} showSpeak={currentQ.type !== 'new_learn'} />
                    </>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <SpellCorrectModal
        info={spellModalInfo}
        onClose={() => {
          setSpellModalInfo(null);
          advanceCreatedAtRef.current = Date.now();
        }}
      />
    </section>
  );
}
