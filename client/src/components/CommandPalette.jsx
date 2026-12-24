import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpen,
  ClipboardCheck,
  Keyboard,
  Monitor,
  Moon,
  Search,
  Settings,
  Star,
  Sun,
  Target,
  Volume2,
  XCircle,
  Database,
  GraduationCap,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';

export default function CommandPalette() {
  const {
    commandOpen,
    setCommandOpen,
    decks,
    loadDecks,
    wrongSummary,
    loadWrongSummary,
    wrongDeckChooser,
    navigate,
    showWordDetail,
    openSettings,
    setShortcutHelpOpen,
    setTheme,
  } = useApp();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (commandOpen) {
      if (!decks.length) loadDecks();
      loadWrongSummary();
    } else {
      setQuery('');
      setResults([]);
      setSearching(false);
    }
  }, [commandOpen, decks.length, loadDecks, loadWrongSummary]);

  useEffect(() => {
    if (!commandOpen) return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      api(`/api/search?q=${encodeURIComponent(q)}&limit=18`)
        .then((res) => {
          if (!cancelled) setResults(Array.isArray(res?.words) ? res.words : []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [commandOpen, query]);

  useEffect(() => {
    if (!commandOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [commandOpen, setCommandOpen]);

  const run = (fn) => {
    setCommandOpen(false);
    fn();
  };

  const mockDecks = decks.filter((d) => (d.learned_words || 0) > 0);
  const wrongDecks = (wrongSummary?.by_deck || []).filter((x) => x.n > 0);
  const qLower = query.trim().toLowerCase();
  const hasQuery = qLower.length > 0;
  const matchQ = (text) => !hasQuery || String(text || '').toLowerCase().includes(qLower);

  const visibleDecks = (hasQuery ? decks : decks.slice(0, 8)).filter((d) => matchQ(d.name));
  const visibleMockDecks = (hasQuery ? mockDecks : mockDecks.slice(0, 4)).filter((d) => matchQ(`模拟考 ${d.name}`));
  const showWrongItem = wrongSummary.total > 0 && matchQ('进入错词巩固 错词本');

  const toolItems = [
    { value: 'settings-audio', label: '发音设置', keywords: '发音 音频 语速 口音 朗读', icon: Volume2, action: () => openSettings('audio') },
    { value: 'settings-goal', label: '每日目标', keywords: '目标 计划 打卡', icon: Target, action: () => openSettings('goal') },
    { value: 'settings-study', label: '考试与评分', keywords: '考试 倒计时 成绩 评分 评级', icon: GraduationCap, action: () => openSettings('study') },
    { value: 'settings-keys', label: '自定义快捷键', keywords: '快捷键 键位 键盘', icon: Keyboard, action: () => openSettings('keys') },
    { value: 'settings-backup', label: '备份与恢复', keywords: '备份 恢复 导入 导出 json csv', icon: Database, action: () => openSettings('backup') },
    { value: 'shortcut-help', label: '查看快捷键说明', keywords: '快捷键 帮助 说明', icon: Settings, action: () => setShortcutHelpOpen(true) },
  ].filter((t) => matchQ(`${t.label} ${t.keywords}`));

  const themeItems = [
    { value: 'theme-light', label: '切换到浅色模式', keywords: '浅色 亮色 主题 light', icon: Sun, mode: 'light' },
    { value: 'theme-dark', label: '切换到深色模式', keywords: '深色 暗色 黑夜 主题 dark', icon: Moon, mode: 'dark' },
    { value: 'theme-auto', label: '跟随系统主题', keywords: '跟随系统 自动 主题 auto', icon: Monitor, mode: 'auto' },
  ].filter((t) => matchQ(`${t.label} ${t.keywords}`));

  const hasLocalMatches = showWrongItem || visibleDecks.length > 0 || visibleMockDecks.length > 0 || toolItems.length > 0 || themeItems.length > 0;

  return createPortal(
    <AnimatePresence>
      {commandOpen && (
        <motion.div
          className="cmdk-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setCommandOpen(false);
          }}
        >
          <motion.div
            className="cmdk-card"
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.65 }}
          >
            <Command label="全局搜索与命令" shouldFilter={false}>
              <div className="cmdk-input-wrap">
                <Search size={16} />
                <Command.Input
                  autoFocus
                  className="cmdk-input"
                  value={query}
                  onValueChange={setQuery}
                  placeholder="搜索单词（中/英）、跳转词库或执行命令…"
                />
              </div>

              <Command.List className="cmdk-list">
                {searching && <div className="cmdk-empty">正在搜索词库…</div>}
                {!searching && hasQuery && results.length === 0 && !hasLocalMatches && (
                  <div className="cmdk-empty">未找到与「{query.trim()}」匹配的单词或命令</div>
                )}

                {hasQuery && results.length > 0 && (
                  <Command.Group heading="单词结果">
                    {results.map((w) => (
                      <Command.Item
                        key={w.headword}
                        value={`word-${w.headword}`}
                        className="cmdk-item"
                        onSelect={() => run(() => showWordDetail(w.headword))}
                      >
                        <div className="cmdk-item-left">
                          <div className="cmdk-word-main">
                            <span className="cmdk-word-head">{w.headword}</span>
                            {w.phonetic && <span className="cmdk-word-ph">/{w.phonetic}/</span>}
                            {w.translation && <span className="cmdk-word-trans">{w.translation}</span>}
                          </div>
                        </div>
                        <span className="cmdk-meta">
                          {w.starred && <Star size={12} fill="currentColor" style={{ color: 'var(--accent)' }} />}
                          {w.decks?.length > 0 ? w.decks[0] + (w.decks.length > 1 ? ` +${w.decks.length - 1}` : '') : '词典'}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}

                {(showWrongItem || visibleDecks.length > 0) && (
                  <Command.Group heading="快捷跳转">
                    {showWrongItem && (
                      <Command.Item
                        value="go-wrong-book"
                        className="cmdk-item"
                        onSelect={() => run(async () => {
                          if (wrongDecks.length === 1) {
                            navigate(`#/wrong/${wrongDecks[0].deck_id}`);
                          } else if (wrongDecks.length > 1) {
                            const deckId = await wrongDeckChooser(wrongDecks);
                            if (deckId) navigate(`#/wrong/${deckId}`);
                          } else {
                            navigate('#/');
                          }
                        })}
                      >
                        <span className="cmdk-item-left"><XCircle size={15} /> 进入错词巩固</span>
                        <span className="cmdk-meta">{wrongSummary.total} 词</span>
                      </Command.Item>
                    )}
                    {visibleDecks.map((d) => (
                      <Command.Item
                        key={d.id}
                        value={`deck-${d.name}`}
                        className="cmdk-item"
                        onSelect={() => run(() => navigate(`#/deck/${d.id}`))}
                      >
                        <span className="cmdk-item-left"><BookOpen size={15} /> {d.name}</span>
                        <span className="cmdk-meta">
                          {(d.expected_review ?? d.due_words) > 0
                            ? `${d.expected_review ?? d.due_words} 题待复习`
                            : `${d.total_words} 词`}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}

                {visibleMockDecks.length > 0 && (
                  <Command.Group heading="模拟考">
                    {visibleMockDecks.map((d) => (
                      <Command.Item
                        key={`mock-${d.id}`}
                        value={`mock-${d.name}`}
                        className="cmdk-item"
                        onSelect={() => run(() => navigate(`#/mock/${d.id}`))}
                      >
                        <span className="cmdk-item-left"><ClipboardCheck size={15} /> 模拟考 · {d.name}</span>
                        <span className="cmdk-meta">已学 {d.learned_words}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                )}

                {toolItems.length > 0 && (
                  <Command.Group heading="设置与工具">
                    {toolItems.map((t) => {
                      const Icon = t.icon;
                      return (
                        <Command.Item key={t.value} className="cmdk-item" value={t.value} onSelect={() => run(t.action)}>
                          <span className="cmdk-item-left"><Icon size={15} /> {t.label}</span>
                        </Command.Item>
                      );
                    })}
                  </Command.Group>
                )}

                {themeItems.length > 0 && (
                  <Command.Group heading="外观主题">
                    {themeItems.map((t) => {
                      const Icon = t.icon;
                      return (
                        <Command.Item key={t.value} className="cmdk-item" value={t.value} onSelect={() => run(() => setTheme(t.mode))}>
                          <span className="cmdk-item-left"><Icon size={15} /> {t.label}</span>
                        </Command.Item>
                      );
                    })}
                  </Command.Group>
                )}
              </Command.List>

              <div className="cmdk-footer">
                <span><kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 确认 · <kbd>Esc</kbd> 关闭</span>
                <span>输入中/英文即搜全库</span>
              </div>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
