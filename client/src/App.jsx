import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useApp } from './context/AppContext';
import { resolveKeyIntent } from './lib/pure/keys';
import Header from './components/Header';
import FloatTopButton from './components/FloatTopButton';
import WordPopover from './components/WordPopover';
import WordDetailModal from './components/WordDetailModal';
import CommandPalette from './components/CommandPalette';
import SettingsModal from './components/SettingsModal';
import ShortcutHelpModal from './components/ShortcutHelpModal';
import GlobalDialogs from './components/GlobalDialogs';
import HomeView from './views/HomeView';
import DeckView from './views/DeckView';
import StudyView from './views/StudyView';

export default function App() {
  const {
    route,
    hasModal,
    popover,
    closeWordPopover,
    keyMap,
    setShortcutHelpOpen,
    wordDetail,
  } = useApp();

  // 全局非学习视图快捷键（如 ? 打开快捷键帮助）
  useEffect(() => {
    const onKey = (e) => {
      if (route.view === 'study' || route.view === 'wrong' || route.view === 'mock') return;
      if (!e || e.isComposing || e.keyCode === 229 || e.repeat || e.defaultPrevented) return;
      if (popover) {
        if (e.key === 'Escape') { e.preventDefault(); closeWordPopover(); }
        return;
      }
      const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
      const intent = resolveKeyIntent({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        inInput,
        hasModal,
        view: route.view === 'deck' ? 'view-deck' : 'view-home',
        answered: false,
        historyPos: null,
        keyMap,
      });
      if (intent === 'help') {
        e.preventDefault();
        setShortcutHelpOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route.view, hasModal, popover, closeWordPopover, keyMap, setShortcutHelpOpen]);

  const viewKey = route.view === 'deck'
    ? `deck-${route.deckId}`
    : (route.view === 'study' || route.view === 'wrong' || route.view === 'mock')
      ? `${route.view}-${route.deckId}-${route.mode || ''}`
      : 'home';

  return (
    <>
      <Header />
      <main>
        <AnimatePresence mode="wait">
          <motion.div
            key={viewKey}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            {route.view === 'home' && <HomeView />}
            {route.view === 'deck' && <DeckView deckId={route.deckId} />}
            {(route.view === 'study' || route.view === 'wrong' || route.view === 'mock') && (
              <StudyView route={route} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <FloatTopButton />
      <WordPopover />
      {wordDetail && <WordDetailModal />}
      <CommandPalette />
      <SettingsModal />
      <ShortcutHelpModal />
      <GlobalDialogs />
    </>
  );
}
