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
    if (commandOpen && !decks.length) loadDecks();
    if (!commandOpen) {
      setQuery('');
      setResults([]);
      setSearching(false);
    }
  }, [commandOpen, decks.length, loadDecks]);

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
            <Command label="全局搜索与命令" shouldFilter={!query.trim()}>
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
                {!searching && query.trim() && results.length === 0 && (
                  <div className="cmdk-empty">未找到与「{query.trim()}」匹配的单词</div>
                )}

                {query.trim() && results.length > 0 && (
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

                {!query.trim() && (
                  <>
                    <Command.Group heading="快捷跳转">
                      {wrongSummary.total > 0 && (
                        <Command.Item
                          value="go-wrong-book"
                          className="cmdk-item"
                          onSelect={() => run(() => {
                            if (wrongDecks.length === 1) navigate(`#/wrong/${wrongDecks[0].deck_id}`);
                            else navigate('#/');
                          })}
                        >
                          <span className="cmdk-item-left"><XCircle size={15} /> 进入错词巩固</span>
                          <span className="cmdk-meta">{wrongSummary.total} 词</span>
                        </Command.Item>
                      )}
                      {decks.slice(0, 8).map((d) => (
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

                    {mockDecks.length > 0 && (
                      <Command.Group heading="模拟考">
                        {mockDecks.slice(0, 4).map((d) => (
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

                    <Command.Group heading="设置与工具">
                      <Command.Item className="cmdk-item" value="settings-audio" onSelect={() => run(() => openSettings('audio'))}>
                        <span className="cmdk-item-left"><Volume2 size={15} /> 发音设置</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="settings-goal" onSelect={() => run(() => openSettings('goal'))}>
                        <span className="cmdk-item-left"><Target size={15} /> 每日目标</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="settings-study" onSelect={() => run(() => openSettings('study'))}>
                        <span className="cmdk-item-left"><GraduationCap size={15} /> 考试与评分</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="settings-keys" onSelect={() => run(() => openSettings('keys'))}>
                        <span className="cmdk-item-left"><Keyboard size={15} /> 自定义快捷键</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="settings-backup" onSelect={() => run(() => openSettings('backup'))}>
                        <span className="cmdk-item-left"><Database size={15} /> 备份与恢复</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="shortcut-help" onSelect={() => run(() => setShortcutHelpOpen(true))}>
                        <span className="cmdk-item-left"><Settings size={15} /> 查看快捷键说明</span>
                      </Command.Item>
                    </Command.Group>

                    <Command.Group heading="外观主题">
                      <Command.Item className="cmdk-item" value="theme-light" onSelect={() => run(() => setTheme('light'))}>
                        <span className="cmdk-item-left"><Sun size={15} /> 切换到浅色模式</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="theme-dark" onSelect={() => run(() => setTheme('dark'))}>
                        <span className="cmdk-item-left"><Moon size={15} /> 切换到深色模式</span>
                      </Command.Item>
                      <Command.Item className="cmdk-item" value="theme-auto" onSelect={() => run(() => setTheme('auto'))}>
                        <span className="cmdk-item-left"><Monitor size={15} /> 跟随系统主题</span>
                      </Command.Item>
                    </Command.Group>
                  </>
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
