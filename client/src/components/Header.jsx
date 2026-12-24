import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { Monitor, Moon, Search, Settings, Sun } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getDailyQuote } from '../lib/quotes';
import { examDaysLeft } from '../lib/format';
import Tooltip from './Tooltip';

const THEME_MODES = [
  { id: 'light', icon: Sun, label: '浅色' },
  { id: 'dark', icon: Moon, label: '深色' },
  { id: 'auto', icon: Monitor, label: '跟随系统' },
];

export default function Header() {
  const { theme, setTheme, exam, openSettings, setCommandOpen, navigate, route, studyGuardRef } = useApp();
  const quote = useMemo(() => getDailyQuote(), []);
  const daysLeft = exam?.date ? examDaysLeft(exam.date) : null;

  const onHomeClick = async () => {
    if ((route.view === 'study' || route.view === 'wrong' || route.view === 'mock') && studyGuardRef.current) {
      const ok = await studyGuardRef.current();
      if (!ok) return;
    }
    navigate('#/');
  };

  return (
    <header>
      <button type="button" id="app-title" title="点击返回首页" onClick={onHomeClick}>
        <img className="brand-icon" src="/icon-64.png?v=20261219c" alt="" width="28" height="28" />
        <span>百词斩</span>
      </button>

      <p id="daily-quote" title={quote}>{quote}</p>

      <div className="header-right">
        {exam && daysLeft != null && daysLeft >= 0 && (
          <Tooltip content={`${exam.subject} · ${exam.date}`}>
            <span id="exam-countdown" className="exam-chip" onClick={() => openSettings('study')} style={{ cursor: 'pointer' }}>
              {daysLeft > 0 ? (
                <>
                  距离 {exam.subject} 还有 <NumberFlow value={daysLeft} /> 天
                </>
              ) : (
                `${exam.subject} 今天开考`
              )}
            </span>
          </Tooltip>
        )}

        <button
          type="button"
          className="cmdk-trigger"
          onClick={() => setCommandOpen(true)}
          title="全局搜索与命令 (⌘K)"
        >
          <Search size={13} strokeWidth={2} />
          <span className="cmdk-trigger-label">搜索</span>
          <kbd>⌘K</kbd>
        </button>

        <Tooltip content="设置">
          <button
            id="audio-settings-btn"
            className="header-icon-btn"
            type="button"
            aria-label="设置"
            onClick={() => openSettings('audio')}
          >
            <Settings size={17} strokeWidth={1.85} />
          </button>
        </Tooltip>

        <div className="theme-seg" role="group" aria-label="主题模式">
          {THEME_MODES.map((m) => {
            const Icon = m.icon;
            const active = theme === m.id;
            return (
              <Tooltip key={m.id} content={m.label} delay={250}>
                <button
                  type="button"
                  className={`theme-seg-btn ${active ? 'active' : ''}`}
                  aria-label={m.label}
                  aria-pressed={active}
                  onClick={() => setTheme(m.id)}
                >
                  {active && (
                    <motion.span
                      layoutId="theme-pill"
                      className="theme-seg-pill"
                      transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                    />
                  )}
                  <Icon size={13} strokeWidth={1.9} />
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>
    </header>
  );
}
