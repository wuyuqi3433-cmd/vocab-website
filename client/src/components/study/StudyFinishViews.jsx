import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { Check, CheckCircle2, Trophy, X, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { api, waitPendingReviews } from '../../lib/api';
import { fireWarmConfetti } from '../../lib/confetti';
import { fmtClock, fmtElapsed, TYPE_LABELS, TYPE_NAMES } from '../../lib/format';
import { useApp } from '../../context/AppContext';

export function FinishStudyView({ deckId, wordCount, pct, elapsedMs, wrongList, onReviewWrong, newLearnStats = null }) {
  const { navigate, showWordDetail } = useApp();

  useEffect(() => {
    const celebrate = newLearnStats
      ? ((newLearnStats.checkTotal === 0 && newLearnStats.totalWords > 0) || (newLearnStats.checkPct != null && newLearnStats.checkPct >= 85))
      : pct >= 85;
    if (celebrate) fireWarmConfetti();
  }, [pct, newLearnStats]);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
    >
      <div style={{ textAlign: 'center' }}>
        <motion.div
          initial={{ scale: 0.5, rotate: -10 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 18 }}
          style={{ display: 'inline-flex', color: 'var(--accent)', marginBottom: 6 }}
        >
          <Trophy size={40} strokeWidth={1.7} />
        </motion.div>
        <p className="q-prompt" style={{ marginTop: 4 }}>本轮完成！</p>
        {newLearnStats ? (
          <p className="q-hint" style={{ marginTop: 12 }}>
            共学 <NumberFlow value={newLearnStats.totalWords} /> 词 · 直接认识 <NumberFlow value={newLearnStats.knownCount} /> 词 · 跟写学习 <NumberFlow value={newLearnStats.tracedCount} /> 词
            {newLearnStats.checkTotal > 0 && newLearnStats.checkPct != null && (
              <> · 巩固正确率 <NumberFlow value={newLearnStats.checkPct} suffix="%" /></>
            )}
            {' '}· 用时 {fmtElapsed(elapsedMs)}
          </p>
        ) : (
          <p className="q-hint" style={{ marginTop: 12 }}>
            共 <NumberFlow value={wordCount} /> 词 · 正确率 <NumberFlow value={pct} suffix="%" /> · 用时 {fmtElapsed(elapsedMs)}
          </p>
        )}
        <div className="finish-actions">
          <button type="button" className="primary big" onClick={() => navigate(`#/study/${deckId}/new`)}>
            再学一批新词
          </button>
          <button type="button" className="big" onClick={() => navigate(`#/study/${deckId}/free`)}>
            自由复习一轮
          </button>
          <button type="button" className="big" onClick={() => navigate(`#/deck/${deckId}`)}>
            返回词库
          </button>
        </div>
      </div>

      {wrongList.length > 0 && (
        <div className="wrong-list">
          <p className="chart-title">
            <XCircle size={14} style={{ color: 'var(--wrong)' }} /> 本轮错词（{wrongList.length}）
          </p>
          <div id="wrong-items">
            {wrongList.map((w) => (
              <div key={w.card_id} className="wrong-item">
                <b className="word-click" onClick={() => showWordDetail(w.headword)}>{w.headword}</b>
                <span className="muted">{TYPE_NAMES[w.type] || w.type} · 错 {w.count || 1} 次</span>
              </div>
            ))}
          </div>
          <div className="row center" style={{ marginTop: 12, justifyContent: 'center' }}>
            <button type="button" className="primary" onClick={onReviewWrong}>
              只复习这 {wrongList.length} 个错词
            </button>
          </div>
        </div>
      )}
    </motion.div>
  );
}

export function FinishWrongRoundView({ deckId, roundWords, pct, elapsedMs }) {
  const { navigate, showWordDetail } = useApp();
  const [loading, setLoading] = useState(true);
  const [graduated, setGraduated] = useState([]);
  const [still, setStill] = useState([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      let items = [];
      try {
        await waitPendingReviews();
        const data = await api(`/api/wrong-book?status=all&deck_id=${deckId}`);
        items = data.items || [];
      } catch { /* ignore */ }
      if (!alive) return;
      const byWord = new Map(items.map((x) => [x.headword, x]));
      const g = roundWords.filter((h) => byWord.get(h)?.cleared_at);
      const s = roundWords.filter((h) => !byWord.get(h)?.cleared_at);
      setGraduated(g);
      setStill(s);
      setLoading(false);
      if (g.length > 0) fireWarmConfetti();
    })();
    return () => { alive = false; };
  }, [deckId, roundWords]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
    >
      <div style={{ textAlign: 'center' }}>
        <Trophy size={36} style={{ color: 'var(--accent)', marginBottom: 6 }} />
        <p className="q-prompt">本轮巩固完成！</p>
        <p className="q-hint" style={{ marginTop: 12 }}>
          <NumberFlow value={roundWords.length} /> 词 · 正确率 <NumberFlow value={pct} suffix="%" /> · 用时 {fmtElapsed(elapsedMs)}
        </p>
        {loading && <p className="muted">正在整理毕业情况…</p>}
      </div>

      {!loading && (
        <>
          <div className="wrong-round-group">
            <p className="chart-title"><CheckCircle2 size={14} style={{ color: 'var(--correct)' }} /> 已掌握 · {graduated.length}</p>
            {graduated.length > 0 ? (
              <div className="word-chips">
                {graduated.map((h) => (
                  <button key={h} type="button" className="word-chip" onClick={() => showWordDetail(h)}>{h}</button>
                ))}
              </div>
            ) : <p className="muted" style={{ fontSize: 13 }}>（无）</p>}
          </div>

          <div className="wrong-round-group">
            <p className="chart-title"><XCircle size={14} style={{ color: 'var(--wrong)' }} /> 待巩固 · {still.length}</p>
            {still.length > 0 ? (
              <div className="word-chips">
                {still.map((h) => (
                  <button key={h} type="button" className="word-chip" onClick={() => showWordDetail(h)}>{h}</button>
                ))}
              </div>
            ) : <p className="muted" style={{ fontSize: 13 }}>（无）</p>}
          </div>

          <div className="finish-actions">
            <button type="button" className="primary big" onClick={() => navigate(`#/wrong/${deckId}`)}>再来一轮</button>
            <button type="button" className="big" onClick={() => navigate(`#/deck/${deckId}`)}>返回词库</button>
          </div>
        </>
      )}
    </motion.div>
  );
}

export function MockIntroView({ deck, config, setConfig, onStart, onBack }) {
  return (
    <div className="mock-intro">
      <h2>模拟考 · {deck.name}</h2>
      <p className="muted" style={{ fontSize: 13, lineHeight: 1.7 }}>
        从已学的 {deck.learned_words || 0} 个词中随机抽题，不影响学习进度。
      </p>
      <p className="chart-title" style={{ marginTop: 16 }}>题数</p>
      <div className="mock-config">
        {[20, 40, 60].map((n) => (
          <button
            key={n}
            type="button"
            className={`filter-btn ${config.count === n ? 'active' : ''}`}
            onClick={() => setConfig((c) => ({ ...c, count: n }))}
          >
            {n} 题
          </button>
        ))}
      </div>
      <p className="chart-title">时长</p>
      <div className="mock-config">
        {[10, 20, 30].map((n) => (
          <button
            key={n}
            type="button"
            className={`filter-btn ${config.minutes === n ? 'active' : ''}`}
            onClick={() => setConfig((c) => ({ ...c, minutes: n }))}
          >
            {n} 分钟
          </button>
        ))}
      </div>
      <div className="mock-intro-actions">
        <button type="button" className="primary big" onClick={onStart}>开始模拟考</button>
        <button type="button" className="big" onClick={onBack}>返回词库</button>
      </div>
    </div>
  );
}

export function MockResultView({ score, usedMs, reason, questions, answers, onAgain, onConfig, onBack }) {
  const { showWordDetail } = useApp();
  const [addingWrong, setAddingWrong] = useState(false);
  const [addedWrong, setAddedWrong] = useState(false);
  const [starringWrong, setStarringWrong] = useState(false);
  const [starredWrong, setStarredWrong] = useState(false);

  const pct = Math.round(score.accuracy * 100);
  const wrongHeads = [];
  questions.forEach((q, i) => {
    const a = answers[i];
    const ok = !!(a && a.correct === true);
    if (!ok && q.headword && !wrongHeads.includes(q.headword)) wrongHeads.push(q.headword);
  });

  const handleAddWrong = async () => {
    if (addingWrong || addedWrong || !wrongHeads.length) return;
    setAddingWrong(true);
    try {
      for (const h of wrongHeads) {
        await api(`/api/wrong-book/${encodeURIComponent(h)}/add`, {
          method: 'POST',
          body: JSON.stringify({ last_type: 'mock' }),
        });
      }
      setAddedWrong(true);
      toast.success(`已加入错词本（${wrongHeads.length} 词）`);
    } catch (e) {
      toast.error('收录失败：' + e.message);
    } finally {
      setAddingWrong(false);
    }
  };

  const handleStarWrong = async () => {
    if (starringWrong || starredWrong || !wrongHeads.length) return;
    setStarringWrong(true);
    try {
      for (const h of wrongHeads) {
        await api('/api/words/star', {
          method: 'POST',
          body: JSON.stringify({ headword: h, starred: true }),
        });
      }
      setStarredWrong(true);
      toast.success(`已标星 ${wrongHeads.length} 个错词`);
    } catch (e) {
      toast.error('标星失败：' + e.message);
    } finally {
      setStarringWrong(false);
    }
  };

  const subNote = `${reason === 'timeout' ? '时间到，试卷已自动提交。' : ''}${score.unanswered ? `有 ${score.unanswered} 题未作答。` : ''}`;

  return (
    <div className="mock-result">
      <h2>模拟考成绩</h2>
      {subNote && <p className="muted" style={{ fontSize: 13 }}>{subNote}</p>}
      <div className="mock-result-summary">
        <div><b><NumberFlow value={score.correct} /></b><span className="muted"> / {score.total} 题正确</span></div>
        <div><b><NumberFlow value={pct} suffix="%" /></b><span className="muted"> 正确率</span></div>
        <div><b>{fmtClock(usedMs)}</b><span className="muted"> 用时</span></div>
      </div>

      <p className="chart-title" style={{ marginTop: 16 }}>按题型</p>
      <table className="mock-table">
        <thead><tr><th>题型</th><th>题数</th><th>正确</th><th>正确率</th></tr></thead>
        <tbody>
          {Object.keys(score.byType).map((t) => {
            const v = score.byType[t];
            const p = v.total ? Math.round((v.correct / v.total) * 100) : 0;
            return (
              <tr key={t}>
                <td>{TYPE_LABELS[t] || t}</td>
                <td>{v.total}</td>
                <td>{v.correct}</td>
                <td>{p}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="chart-title" style={{ marginTop: 20 }}>逐题回顾</p>
      <div style={{ overflowX: 'auto' }}>
        <table className="mock-table">
          <thead>
            <tr>
              <th>#</th>
              <th>单词</th>
              <th className="hide-mobile">题型</th>
              <th>你的答案</th>
              <th>正确答案</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {questions.map((q, i) => {
              const a = answers[i];
              const ans = a && a.answered !== false ? (a.chosen ?? '') : '';
              const ok = !!(a && a.correct === true);
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    <button type="button" className="mock-word" onClick={() => showWordDetail(q.headword)}>
                      {q.headword}
                    </button>
                  </td>
                  <td className="hide-mobile">{TYPE_LABELS[q.type] || q.type}</td>
                  <td className={ok ? 'ans-ok' : 'ans-wrong'}>
                    {ans === '' ? <span className="muted">未答</span> : String(ans)}
                  </td>
                  <td>{String(q.answer ?? '')}</td>
                  <td>
                    <span className={ok ? 'ans-ok' : 'ans-wrong'}>
                      {ok ? <Check size={14} /> : <X size={14} />}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {wrongHeads.length > 0 && (
        <div className="mock-wrong-actions">
          <button
            type="button"
            className="filter-btn"
            disabled={addingWrong || addedWrong}
            onClick={handleAddWrong}
          >
            {addedWrong ? '已加入错词本' : addingWrong ? '处理中…' : `错题加入错词本（${wrongHeads.length}）`}
          </button>
          <button
            type="button"
            className="filter-btn"
            disabled={starringWrong || starredWrong}
            onClick={handleStarWrong}
          >
            {starredWrong ? '已标星' : starringWrong ? '处理中…' : `错题一键标星（${wrongHeads.length}）`}
          </button>
        </div>
      )}

      <div className="mock-intro-actions">
        <button type="button" className="primary big" onClick={onAgain}>再来一套</button>
        <button type="button" className="big" onClick={onConfig}>调整配置</button>
        <button type="button" className="big" onClick={onBack}>返回词库</button>
      </div>
    </div>
  );
}
