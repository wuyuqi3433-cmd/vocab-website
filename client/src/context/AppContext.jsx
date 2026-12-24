import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, waitPendingReviews } from '../lib/api';
import { loadAudioSettings, saveAudioSettings, refreshVoice, speak as audioSpeak } from '../lib/audio';
import { KeyBindings } from '../lib/pure/keys';
import { createActivityTimer } from '../lib/pure/timer';
import { cleanStaleSession } from '../lib/session';

const AppContext = createContext(null);
const SHORTCUTS_KEY = 'vocab-shortcuts';
let navSeq = 0;

function parseHash(hash) {
  const h = hash || '#/';
  const navId = ++navSeq;
  const mock = h.match(/^#\/mock\/(\d+)/);
  if (mock) return { view: 'mock', deckId: Number(mock[1]), hash: h, navId };
  const wrong = h.match(/^#\/wrong\/(\d+)/);
  if (wrong) return { view: 'wrong', deckId: Number(wrong[1]), hash: h, navId };
  const study = h.match(/^#\/study\/(\d+)\/(new|review|free)(?:\/([a-z0-9]+))?(?:\/(\d+))?/);
  if (study) {
    const [, deckId, mode, g3, g4] = study;
    return {
      view: 'study',
      deckId: Number(deckId),
      mode,
      count: mode !== 'free' && g3 && /^\d+$/.test(g3) ? Number(g3) : null,
      scope: mode === 'free' ? (g3 || null) : null,
      freeCount: mode === 'free' && g4 ? Number(g4) : null,
      hash: h,
      navId,
    };
  }
  const deck = h.match(/^#\/deck\/(\d+)/);
  if (deck) return { view: 'deck', deckId: Number(deck[1]), hash: h, navId };
  return { view: 'home', hash: '#/', navId };
}

function loadStoredKeyMap() {
  try {
    return KeyBindings.sanitizeKeyMap(JSON.parse(localStorage.getItem(SHORTCUTS_KEY) || 'null'));
  } catch {
    return { ...KeyBindings.DEFAULT_KEY_MAP };
  }
}

function applyThemeToDom(mode) {
  const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function AppProvider({ children }) {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  const [theme, setThemeState] = useState(() => localStorage.getItem('theme') || 'auto');

  const [decks, setDecks] = useState([]);
  const [decksLoading, setDecksLoading] = useState(false);
  const [overview, setOverview] = useState(null);
  const [goal, setGoal] = useState(undefined); // undefined=未加载, null=未设置
  const [exam, setExam] = useState(null);
  const [examRecords, setExamRecords] = useState([]);
  const [grading, setGrading] = useState({ detailed: true, easyMs: 1200 });
  const [wrongSummary, setWrongSummary] = useState({ total: 0, by_deck: [] });
  const [audio, setAudio] = useState(() => loadAudioSettings());
  const [keyMap, setKeyMapState] = useState(() => loadStoredKeyMap());
  const [starred, setStarred] = useState(() => new Set());
  const [idlePaused, setIdlePaused] = useState(false);

  // 弹窗与浮层状态
  const [wordDetail, setWordDetail] = useState(null); // { headword, fallbackTran }
  const [settingsTab, setSettingsTab] = useState(null); // null | 'audio' | 'goal' | 'study' | 'keys' | 'backup'
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [popover, setPopover] = useState(null); // { anchorEl, word }
  const [customModalCount, setCustomModalCount] = useState(0); // 供 StudyView 内局部弹窗登记（OCR/跟写纠错）

  // 跨组件同步回调（DeckView / StudyView 可订阅）
  const starListenersRef = useRef(new Set());
  const studyGuardRef = useRef(null); // () => Promise<boolean> 返回 true 允许离开
  const skipResumeRef = useRef(false);
  const deckLoadSeqRef = useRef(0);
  const studyTimerRef = useRef(null);

  if (!studyTimerRef.current) {
    studyTimerRef.current = createActivityTimer({
      idleMs: 180000,
      onPause: () => setIdlePaused(true),
      onResume: () => setIdlePaused(false),
    });
  }

  // ---------- 主题 ----------
  const setTheme = useCallback((mode) => {
    const m = mode === 'light' || mode === 'dark' ? mode : 'auto';
    localStorage.setItem('theme', m);
    setThemeState(m);
    applyThemeToDom(m);
  }, []);

  useEffect(() => {
    applyThemeToDom(theme);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if ((localStorage.getItem('theme') || 'auto') === 'auto') applyThemeToDom('auto');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  // ---------- 路由 ----------
  const navigate = useCallback((hash) => {
    setPopover(null);
    if (window.location.hash === hash) {
      setRoute(parseHash(hash));
    } else {
      window.location.hash = hash;
    }
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!window.location.hash) window.history.replaceState(null, '', '#/');
    const onHash = () => {
      setPopover(null);
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // ---------- 数据刷新 ----------
  const loadDecks = useCallback(async () => {
    const seq = ++deckLoadSeqRef.current;
    setDecksLoading(true);
    try {
      await waitPendingReviews();
      cleanStaleSession();
      const list = await api('/api/decks');
      if (seq !== deckLoadSeqRef.current) return [];
      list.sort((a, b) => {
        const ta = a.last_studied || '';
        const tb = b.last_studied || '';
        if (ta !== tb) return tb.localeCompare(ta);
        return (b.learned_words || 0) - (a.learned_words || 0) || a.name.localeCompare(b.name);
      });
      setDecks(list);
      return list;
    } catch (e) {
      if (seq === deckLoadSeqRef.current) toast.error('词库加载失败：' + e.message);
      return [];
    } finally {
      if (seq === deckLoadSeqRef.current) setDecksLoading(false);
    }
  }, []);

  const loadGlobalStats = useCallback(async () => {
    try {
      const s = await api('/api/stats/overview');
      setOverview(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  const loadGoal = useCallback(async () => {
    try {
      const g = await api('/api/goal');
      setGoal(g);
      return g;
    } catch {
      setGoal(null);
      return null;
    }
  }, []);

  const loadExam = useCallback(async () => {
    try {
      const ex = await api('/api/exam');
      setExam(ex);
      return ex;
    } catch {
      setExam(null);
      return null;
    }
  }, []);

  const loadExamRecords = useCallback(async () => {
    try {
      const data = await api('/api/exam/records');
      const list = Array.isArray(data?.records) ? data.records : [];
      setExamRecords(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const loadGrading = useCallback(async () => {
    try {
      const g = await api('/api/grading');
      setGrading(g);
      return g;
    } catch {
      setGrading({ detailed: true, easyMs: 1200 });
      return null;
    }
  }, []);

  const loadWrongSummary = useCallback(async () => {
    try {
      const data = await api('/api/wrong-book?status=active');
      setWrongSummary({ total: data.total || 0, by_deck: data.by_deck || [] });
      return data;
    } catch {
      setWrongSummary({ total: 0, by_deck: [] });
      return { total: 0, by_deck: [] };
    }
  }, []);

  const refreshAllHomeData = useCallback(() => {
    loadDecks();
    loadGlobalStats();
    loadWrongSummary();
    loadExam();
    loadGrading();
    loadGoal();
  }, [loadDecks, loadGlobalStats, loadWrongSummary, loadExam, loadGrading, loadGoal]);

  useEffect(() => {
    loadExam();
    loadGrading();
    loadGoal();
  }, [loadExam, loadGrading, loadGoal]);

  // ---------- 发音 & 快捷键 ----------
  const updateAudio = useCallback((patch) => {
    setAudio((prev) => {
      const next = { ...prev, ...patch };
      saveAudioSettings(next);
      if (patch.accent) refreshVoice(next.accent);
      return next;
    });
  }, []);

  const speak = useCallback((text, opts = {}) => {
    audioSpeak(text, {
      ...opts,
      settings: audio,
      onWarn: (msg) => toast.info(msg),
    });
  }, [audio]);

  const saveKeyMap = useCallback((km) => {
    const sanitized = KeyBindings.sanitizeKeyMap(km);
    setKeyMapState(sanitized);
    try { localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(sanitized)); } catch { /* ignore */ }
  }, []);

  // ---------- 标星跨视图同步 ----------
  const subscribeStarChange = useCallback((fn) => {
    starListenersRef.current.add(fn);
    return () => starListenersRef.current.delete(fn);
  }, []);

  const syncStarredByHeadword = useCallback((headword, isStarred) => {
    const flag = !!isStarred;
    starListenersRef.current.forEach((fn) => fn(headword, flag));
  }, []);

  const updateCardStarredSet = useCallback((cardId, isStarred) => {
    if (!cardId) return;
    setStarred((prev) => {
      const has = prev.has(cardId);
      if (has === !!isStarred) return prev;
      const next = new Set(prev);
      if (isStarred) next.add(cardId);
      else next.delete(cardId);
      return next;
    });
  }, []);

  const mergeStarredFromCards = useCallback((items) => {
    if (!Array.isArray(items)) return;
    setStarred((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const q of items) {
        if (!q || !q.card_id || typeof q.starred !== 'boolean') continue;
        if (q.starred && !next.has(q.card_id)) { next.add(q.card_id); changed = true; }
        else if (!q.starred && next.has(q.card_id)) { next.delete(q.card_id); changed = true; }
      }
      return changed ? next : prev;
    });
  }, []);

  // ---------- 学习空闲暂停监听 ----------
  useEffect(() => {
    const timer = studyTimerRef.current;
    const isActiveStudy = () => route.view === 'study' || route.view === 'wrong';
    const onActivity = () => {
      if (isActiveStudy()) timer.recordActivity();
    };
    const evts = ['keydown', 'pointerdown', 'input', 'touchstart'];
    evts.forEach((ev) => document.addEventListener(ev, onActivity, { passive: true, capture: true }));
    const onVis = () => {
      if (!document.hidden && isActiveStudy()) timer.checkIdle();
    };
    document.addEventListener('visibilitychange', onVis);
    const id = setInterval(() => {
      if (isActiveStudy()) timer.checkIdle();
    }, 5000);
    return () => {
      evts.forEach((ev) => document.removeEventListener(ev, onActivity, { capture: true }));
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(id);
    };
  }, [route.view]);

  useEffect(() => {
    if (route.view !== 'study' && route.view !== 'wrong') setIdlePaused(false);
  }, [route.view]);

  // ---------- Promise 化全局弹窗 ----------
  const openDialog = useCallback((cfg) => new Promise((resolve) => {
    setDialog({ ...cfg, resolve });
  }), []);

  const closeDialog = useCallback((value) => {
    setDialog((cur) => {
      if (cur && typeof cur.resolve === 'function') cur.resolve(value);
      return null;
    });
  }, []);

  const confirm = useCallback((message, opts = {}) => (
    openDialog({ type: 'confirm', message, okText: opts.okText || '确定', cancelText: opts.cancelText || '取消', danger: !!opts.danger })
  ), [openDialog]);

  const editDialog = useCallback((title, value = '') => (
    openDialog({ type: 'edit', title, value })
  ), [openDialog]);

  const numberDialog = useCallback((title, defaultValue = 20, opts = {}) => (
    openDialog({ type: 'number', title, defaultValue, ...opts })
  ), [openDialog]);

  const freeReviewDialog = useCallback(() => (
    openDialog({ type: 'free' })
  ), [openDialog]);

  const reviewFirstDialog = useCallback((dueCount) => (
    openDialog({ type: 'reviewFirst', dueCount })
  ), [openDialog]);

  const wrongDeckChooser = useCallback((list) => (
    openDialog({ type: 'wrongChooser', list })
  ), [openDialog]);

  const createDeckDialog = useCallback(() => (
    openDialog({ type: 'createDeck' })
  ), [openDialog]);

  const restoreDialog = useCallback((info) => (
    openDialog({ type: 'restore', info })
  ), [openDialog]);

  // ---------- 词卡 & Popover ----------
  const showWordDetail = useCallback((headword, fallbackTran = '') => {
    setPopover(null);
    setWordDetail({ headword, fallbackTran, key: Date.now() });
  }, []);

  const openWordPopover = useCallback((anchorEl, rawWord) => {
    const word = String(rawWord || '').toLowerCase().trim().replace(/^'+|'+$/g, '');
    if (!word) return;
    setPopover((prev) => {
      if (prev && prev.anchorEl === anchorEl) return null;
      return { anchorEl, word, token: Date.now() };
    });
  }, []);

  const closeWordPopover = useCallback(() => setPopover(null), []);

  // ---------- 全局 ⌘K / Ctrl+K 命令面板 ----------
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hasModal = !!(wordDetail || settingsTab || commandOpen || shortcutHelpOpen || dialog || customModalCount > 0);
  const registerModal = useCallback(() => {
    setCustomModalCount((c) => c + 1);
    return () => setCustomModalCount((c) => Math.max(0, c - 1));
  }, []);

  const value = useMemo(() => ({
    route,
    navigate,
    theme,
    setTheme,
    decks,
    decksLoading,
    loadDecks,
    overview,
    loadGlobalStats,
    goal,
    setGoal,
    loadGoal,
    exam,
    loadExam,
    examRecords,
    setExamRecords,
    loadExamRecords,
    grading,
    setGrading,
    loadGrading,
    wrongSummary,
    loadWrongSummary,
    refreshAllHomeData,
    audio,
    updateAudio,
    speak,
    keyMap,
    saveKeyMap,
    starred,
    setStarred,
    updateCardStarredSet,
    mergeStarredFromCards,
    syncStarredByHeadword,
    subscribeStarChange,
    studyTimer: studyTimerRef.current,
    idlePaused,
    setIdlePaused,
    studyGuardRef,
    skipResumeRef,
    wordDetail,
    setWordDetail,
    showWordDetail,
    settingsTab,
    setSettingsTab,
    openSettings: (tab = 'audio') => setSettingsTab(tab),
    commandOpen,
    setCommandOpen,
    shortcutHelpOpen,
    setShortcutHelpOpen,
    dialog,
    closeDialog,
    confirm,
    editDialog,
    numberDialog,
    freeReviewDialog,
    reviewFirstDialog,
    wrongDeckChooser,
    createDeckDialog,
    restoreDialog,
    popover,
    openWordPopover,
    closeWordPopover,
    hasModal,
    registerModal,
  }), [
    route, navigate, theme, setTheme,
    decks, decksLoading, loadDecks,
    overview, loadGlobalStats,
    goal, loadGoal,
    exam, loadExam,
    examRecords, loadExamRecords,
    grading, loadGrading,
    wrongSummary, loadWrongSummary,
    refreshAllHomeData,
    audio, updateAudio, speak,
    keyMap, saveKeyMap,
    starred, updateCardStarredSet, mergeStarredFromCards, syncStarredByHeadword, subscribeStarChange,
    idlePaused,
    wordDetail, showWordDetail,
    settingsTab, commandOpen, shortcutHelpOpen,
    dialog, closeDialog, confirm, editDialog, numberDialog, freeReviewDialog, reviewFirstDialog, wrongDeckChooser, createDeckDialog, restoreDialog,
    popover, openWordPopover, closeWordPopover,
    hasModal, registerModal,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
