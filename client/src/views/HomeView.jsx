import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { ArrowRight, Plus, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { calcDeckProgress, fmtMinutes } from '../lib/format';
import { readSavedSession } from '../lib/session';
import { useApp } from '../context/AppContext';

const GOAL_RING_CIRC = 2 * Math.PI * 26;

function GoalRing({ value, target, label, isUnlimited = false, reviewedCount = 0 }) {
  const pct = target > 0 ? Math.min(1, value / target) : 0;
  const done = target > 0 && value >= target;
  const offset = GOAL_RING_CIRC * (1 - pct);

  if (isUnlimited) {
    return (
      <div className="goal-ring-wrap" title="今日复习进度">
        <div className="goal-ring-text">
          <b>不限</b>
          <span>已复习 <NumberFlow value={reviewedCount} /></span>
        </div>
      </div>
    );
  }

  return (
    <div className="goal-ring-wrap" title={`今日${label}进度`}>
      <svg className="goal-ring" width="76" height="76" viewBox="0 0 60 60">
        <circle className="goal-ring-bg" cx="30" cy="30" r="26" fill="none" strokeWidth="4" />
        <motion.circle
          className={`goal-ring-fg ${done ? 'done' : ''}`}
          cx="30"
          cy="30"
          r="26"
          fill="none"
          strokeWidth="4"
          strokeDasharray={GOAL_RING_CIRC}
          initial={{ strokeDashoffset: GOAL_RING_CIRC }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
        />
      </svg>
      <div className="goal-ring-text">
        <b><NumberFlow value={value} />/{target}</b>
        <span>{label}</span>
        {done && <span className="done-flag">✓ 已达成</span>}
      </div>
    </div>
  );
}

export default function HomeView() {
  const {
    decks,
    decksLoading,
    overview,
    goal,
    wrongSummary,
    refreshAllHomeData,
    navigate,
    openSettings,
    createDeckDialog,
    wrongDeckChooser,
    confirm,
    loadDecks,
  } = useApp();

  useEffect(() => {
    refreshAllHomeData();
  }, [refreshAllHomeData]);

  const savedSession = readSavedSession();
  const hasGoal = goal !== undefined && goal !== null;
  const hasWrong = (wrongSummary?.total || 0) > 0;
  const todayNew = overview?.today_new ?? 0;
  const todayReviewed = overview?.today_reviewed ?? 0;
  const totalReviews = overview?.total_reviews ?? 0;
  const durationMs = overview?.today_duration_ms || 0;
  const durationMinutes = durationMs >= 60000 ? Math.round(durationMs / 60000) : 0;

  const handleWrongGo = async () => {
    try {
      const data = await api('/api/wrong-book?status=active');
      if (!data.total) {
        toast.info('错词本已经清空了');
        refreshAllHomeData();
        return;
      }
      const byDeck = (data.by_deck || []).filter((x) => x.n > 0);
      if (byDeck.length === 1) {
        navigate(`#/wrong/${byDeck[0].deck_id}`);
        return;
      }
      const deckId = await wrongDeckChooser(byDeck);
      if (deckId) navigate(`#/wrong/${deckId}`);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleDeleteDeck = async (e, deck) => {
    e.stopPropagation();
    const ok = await confirm(`确定删除词库「${deck.name}」及其全部学习记录？`, { okText: '删除', danger: true });
    if (!ok) return;
    try {
      await api(`/api/decks/${deck.id}`, { method: 'DELETE' });
      toast.info(`已删除「${deck.name}」`);
      loadDecks();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <section id="view-home">
      <div className="home-bento">
        <div className="card" id="global-stats">
          <div className="stat-cards">
            <div className="stat-box">
              <span className="stat-num">
                {overview ? <NumberFlow value={overview.streak ?? 0} /> : '—'}
              </span>
              <span className="stat-label">连续打卡</span>
            </div>
            <div className="stat-box">
              <span className="stat-num">
                {overview ? (
                  <>
                    <NumberFlow value={todayNew} /> / <NumberFlow value={todayReviewed} />
                  </>
                ) : '—'}
              </span>
              <span className="stat-label">今日新学 / 复习</span>
            </div>
            <div className="stat-box">
              <span className="stat-num">
                {overview ? <NumberFlow value={overview.total_days ?? 0} /> : '—'}
              </span>
              <span className="stat-label">累计学习天数</span>
            </div>
            <div className="stat-box">
              <span className="stat-num">
                {!overview ? '—' : totalReviews > 999 ? (
                  <NumberFlow key="k" value={Number((totalReviews / 1000).toFixed(1))} suffix="k" />
                ) : (
                  <NumberFlow key="n" value={totalReviews} />
                )}
              </span>
              <span className="stat-label">总复习次数</span>
            </div>
            <div className="stat-box">
              <span className="stat-num">
                {!overview ? '—' : durationMs > 0 && durationMs < 60000
                  ? fmtMinutes(durationMs)
                  : <NumberFlow value={durationMinutes} suffix=" 分钟" />}
              </span>
              <span className="stat-label">今日学习时长</span>
            </div>
          </div>
        </div>

        {(hasGoal || hasWrong) && (
          <div className={`home-bento-row ${hasGoal && hasWrong ? '' : 'single'}`}>
            {hasGoal && (
              <div className="card" id="goal-card">
                <div className="goal-head">
                  <h3 style={{ margin: 0, fontSize: 18 }}>每日目标</h3>
                  <button type="button" className="filter-btn" onClick={() => openSettings('goal')}>
                    设置目标
                  </button>
                </div>
                <div className="goal-rings">
                  <GoalRing value={todayNew} target={goal.new} label="新学" />
                  <GoalRing
                    value={todayReviewed}
                    target={goal.review || 0}
                    label="复习"
                    isUnlimited={!goal.review}
                    reviewedCount={todayReviewed}
                  />
                </div>
              </div>
            )}

            {hasWrong && (
              <div
                className="card bento-wrong-card"
                id="wrong-card"
                tabIndex={0}
                onClick={handleWrongGo}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleWrongGo(); }
                }}
              >
                <div>
                  <h3>
                    <XCircle size={18} style={{ color: 'var(--wrong)' }} />
                    错词本
                    <span id="wrong-count" className="badge due"><NumberFlow value={wrongSummary.total} /></span>
                  </h3>
                </div>
                <button
                  type="button"
                  className="primary"
                  onClick={(e) => { e.stopPropagation(); handleWrongGo(); }}
                >
                  去巩固 →
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="deck-list-head">
        <h2>
          我的词库{' '}
          {decks.length > 0 && <span id="deck-total-badge" className="muted">共 {decks.length} 个</span>}
        </h2>
        <button type="button" className="filter-btn" onClick={() => createDeckDialog()}>
          <Plus size={14} /> 新建词库
        </button>
      </div>

      <div id="deck-list-wrap" className={`deck-list-wrap ${decksLoading && decks.length > 0 ? 'is-loading' : ''}`}>
        <div id="deck-list">
          {decksLoading && decks.length === 0 ? (
            [140, 120, 160, 130].map((w, i) => (
              <div key={i} className="card deck-item deck-skeleton" aria-hidden="true">
                <div className="deck-skel-left">
                  <div className="deck-skel-bar" style={{ width: w }} />
                  <div className="deck-skel-pill" />
                </div>
                <div className="deck-right">
                  <div className="deck-skel-ring" />
                </div>
              </div>
            ))
          ) : (
            decks.map((d, idx) => {
              const resumed = savedSession && savedSession.deckId === d.id && savedSession.mode === 'review'
                && savedSession.index < savedSession.questions.length ? savedSession : null;
              const expectQ = d.expected_review ?? d.due_words;
              const pct = calcDeckProgress(d);

              return (
                <motion.div
                  key={d.id}
                  className="card deck-item clickable"
                  tabIndex={0}
                  title="点击进入词库"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: Math.min(idx * 0.03, 0.24), ease: [0.16, 1, 0.3, 1] }}
                  onClick={() => navigate(`#/deck/${d.id}`)}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                      e.preventDefault();
                      navigate(`#/deck/${d.id}`);
                    }
                  }}
                >
                  <h3>
                    {d.name}
                    <span className="badge">{d.total_words} 词</span>
                    {resumed ? (
                      <span className="badge due">
                        {resumed.free ? '继续自由复习' : '继续复习'} · 第 {resumed.index + 1}/{resumed.questions.length} 题
                      </span>
                    ) : expectQ > 0 ? (
                      <span className="badge due">{expectQ} 题待复习</span>
                    ) : null}
                    {!d.is_system && (
                      <button
                        type="button"
                        className="delete-deck"
                        title="删除词库"
                        onClick={(e) => handleDeleteDeck(e, d)}
                      >
                        删除
                      </button>
                    )}
                  </h3>
                  <div className="deck-right">
                    <div className="ring" style={{ '--p': pct }}>
                      <span>{pct}%</span>
                    </div>
                    <span className="deck-enter">
                      <ArrowRight size={16} />
                    </span>
                  </div>
                </motion.div>
              );
            })
          )}
        </div>
        {decksLoading && decks.length > 0 && (
          <div className="deck-loading-overlay" aria-live="polite">
            <div className="deck-loading-panel">
              <div className="deck-loading-label">正在加载词库…</div>
              <div className="deck-loading-track"><div className="deck-loading-fill" /></div>
            </div>
          </div>
        )}
      </div>

      <div className="home-shortcuts home-footer-links">
        <span className="muted">设置与数据：</span>
        <button type="button" className="link-btn" onClick={() => openSettings('goal')}>每日目标</button>
        <span className="muted">·</span>
        <button type="button" className="link-btn" onClick={() => openSettings('study')}>考试与评分</button>
        <span className="muted">·</span>
        <button type="button" className="link-btn" onClick={() => openSettings('backup')}>备份与恢复</button>
        <span className="muted">·</span>
        <button type="button" className="link-btn" onClick={() => openSettings('keys')}>快捷键</button>
      </div>
    </section>
  );
}
