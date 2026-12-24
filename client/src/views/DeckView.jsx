import React, { useCallback, useEffect, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { ArrowLeft, Clipboard, Edit3, Play, Repeat, RotateCcw, XCircle, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { api, waitPendingReviews } from '../lib/api';
import { cleanStaleSession, clearSession, getSavedSession } from '../lib/session';
import { useApp } from '../context/AppContext';
import ImportCard from '../components/deck/ImportCard';
import DeckCharts from '../components/deck/DeckCharts';
import WordTable from '../components/deck/WordTable';

export default function DeckView({ deckId }) {
  const {
    navigate,
    goal,
    overview,
    loadGlobalStats,
    loadGoal,
    showWordDetail,
    editDialog,
    freeReviewDialog,
    reviewFirstDialog,
    subscribeStarChange,
  } = useApp();

  const [deck, setDeck] = useState(null);
  const [words, setWords] = useState([]);
  const [wrongCount, setWrongCount] = useState(0);
  const [todayWords, setTodayWords] = useState({ new: [], reviewed: [] });
  const [previewCount, setPreviewCount] = useState(null);
  const [chartsKey, setChartsKey] = useState(0);

  const loadDeckHeader = useCallback(async () => {
    await waitPendingReviews();
    cleanStaleSession();
    const list = await api('/api/decks');
    const found = list.find((x) => x.id === deckId);
    if (!found) {
      toast.error('词库不存在');
      navigate('#/');
      return null;
    }
    setDeck(found);
    return found;
  }, [deckId, navigate]);

  const loadWrongCount = useCallback(async () => {
    try {
      const data = await api(`/api/wrong-book?status=active&deck_id=${deckId}`);
      setWrongCount(data.total || 0);
    } catch {
      setWrongCount(0);
    }
  }, [deckId]);

  const loadToday = useCallback(async () => {
    try {
      const t = await api(`/api/decks/${deckId}/today`);
      setTodayWords({ new: t.new || [], reviewed: t.reviewed || [] });
    } catch {
      setTodayWords({ new: [], reviewed: [] });
    }
  }, [deckId]);

  const loadWordsList = useCallback(async () => {
    try {
      const list = await api(`/api/decks/${deckId}/words`);
      setWords(Array.isArray(list) ? list : []);
    } catch (e) {
      toast.error('单词列表加载失败：' + e.message);
    }
  }, [deckId]);

  useEffect(() => {
    let alive = true;
    setPreviewCount(null);
    loadDeckHeader().then((d) => {
      if (!alive || !d) return;
      loadWordsList();
      loadToday();
      loadWrongCount();
      loadGlobalStats();
      loadGoal();
      const saved = getSavedSession(deckId);
      const savedReview = saved && saved.mode === 'review' ? saved : null;
      const expectQ = d.expected_review ?? d.due_words ?? 0;
      if (!savedReview && (expectQ > 0 || (d.due_words || 0) > 0)) {
        api(`/api/decks/${deckId}/quiz?mode=review&preview=1`)
          .then((pv) => { if (alive) setPreviewCount(pv.count); })
          .catch(() => {});
      }
    });
    return () => { alive = false; };
  }, [deckId, loadDeckHeader, loadWordsList, loadToday, loadWrongCount, loadGlobalStats, loadGoal]);

  // 订阅词卡内标星变化，原地同步词表
  useEffect(() => subscribeStarChange((headword, isStarred) => {
    setWords((list) => list.map((w) => (w.headword === headword ? { ...w, starred: isStarred ? 1 : 0 } : w)));
  }), [subscribeStarChange]);

  const handleRename = async () => {
    if (!deck || deck.is_system) return;
    const name = await editDialog(`重命名「${deck.name}」`, deck.name);
    if (name === null || name === deck.name) return;
    try {
      await api(`/api/decks/${deckId}/rename`, {
        method: 'PUT',
        body: JSON.stringify({ name }),
      });
      toast.success('已重命名');
      loadDeckHeader();
    } catch (e) {
      toast.error(e.message);
    }
  };

  if (!deck) {
    return (
      <section id="view-deck">
        <button type="button" className="back" onClick={() => navigate('#/')}>
          <ArrowLeft size={15} /> 返回
        </button>
        <div className="card deck-skeleton" style={{ height: 96 }} />
      </section>
    );
  }

  const savedAll = getSavedSession(deckId);
  const saved = savedAll && (savedAll.mode === 'new' || savedAll.mode === 'review') ? savedAll : null;
  const savedReview = saved && saved.mode === 'review' && !saved.free ? saved : null;
  const savedFree = saved && saved.mode === 'review' && !!saved.free ? saved : null;
  const savedNew = saved && saved.mode === 'new' ? saved : null;
  const expectQ = previewCount != null ? previewCount : (deck.expected_review ?? deck.due_words ?? 0);
  const hasReviewWork = !!savedReview || (previewCount === 0 ? false : (expectQ > 0 || (deck.due_words || 0) > 0));
  const missingDict = deck.new_missing_dict || 0;

  const startNew = async () => {
    if (savedNew) { navigate(`#/study/${deckId}/new`); return; }
    if ((deck.due_words || 0) > 0) {
      const act = await reviewFirstDialog(deck.due_words);
      if (act === 'review') navigate(`#/study/${deckId}/review`);
      else if (act === 'new') navigate(`#/study/${deckId}/new`);
      return;
    }
    navigate(`#/study/${deckId}/new`);
  };

  const startFree = async () => {
    const opts = await freeReviewDialog();
    if (!opts) return;
    navigate(`#/study/${deckId}/free/${opts.scope}`);
  };

  return (
    <section id="view-deck">
      <button type="button" className="back" onClick={() => navigate('#/')}>
        <ArrowLeft size={15} /> 返回
      </button>

      <div className="deck-head">
        <h2 id="deck-title">
          {deck.name}{' '}
          {deck.is_system ? <span className="badge">系统词库</span> : null}
        </h2>
        {!deck.is_system && (
          <button type="button" className="filter-btn" onClick={handleRename}>
            <Edit3 size={13} /> 重命名
          </button>
        )}
      </div>

      <div id="deck-stats" className="stats-row">
        <span>共 <NumberFlow value={deck.total_words || 0} /> 词</span>
        <span>已学 <NumberFlow value={deck.learned_words || 0} /></span>
        <span>待复习 <NumberFlow value={deck.due_words || 0} /></span>
        <span>新词 <NumberFlow value={deck.new_words ?? Math.max(0, deck.total_words - deck.learned_words)} /></span>
        {missingDict > 0 && (
          <span className="stat-warn" title="在下方词表筛选「缺释义」可补全、移出或删除">
            缺释义 {missingDict}
          </span>
        )}
      </div>

      {!deck.is_system && (
        <ImportCard
          deckId={deckId}
          onImported={() => {
            loadDeckHeader();
            loadWordsList();
            loadWrongCount();
            setChartsKey((k) => k + 1);
          }}
        />
      )}

      <div className="study-actions">
        {hasReviewWork && (
          <button
            type="button"
            className="primary big"
            onClick={() => navigate(`#/study/${deckId}/review`)}
          >
            <Repeat size={16} />{' '}
            {savedReview
              ? `继续复习（第 ${savedReview.index + 1}/${savedReview.questions.length} 题）`
              : `复习（${expectQ} 题）`}
          </button>
        )}
        {wrongCount > 0 && (
          <button type="button" className="big" onClick={() => navigate(`#/wrong/${deckId}`)}>
            <XCircle size={16} /> 错词巩固（{wrongCount}）
          </button>
        )}
        {(!!savedFree || (!hasReviewWork && (deck.learned_words || 0) > 0)) && (
          <button
            type="button"
            className="big"
            onClick={() => {
              if (savedFree) navigate(`#/study/${deckId}/free/${savedFree.scope || 'all'}`);
              else startFree();
            }}
          >
            <Zap size={16} />{' '}
            {savedFree
              ? `继续自由复习（第 ${savedFree.index + 1}/${savedFree.questions.length} 题）`
              : '自由复习'}
          </button>
        )}
        <button
          type="button"
          className={`${hasReviewWork ? '' : 'primary '}big`}
          onClick={startNew}
        >
          <Play size={16} />{' '}
          {savedNew
            ? `继续学习（第 ${savedNew.index + 1}/${savedNew.questions.length} 题）`
            : '学习新词'}
        </button>
        {saved && (
          <button
            type="button"
            className="big"
            onClick={() => {
              const target = saved.free
                ? `#/study/${deckId}/free`
                : `#/study/${deckId}/${saved.mode === 'review' ? 'review' : 'new'}`;
              clearSession();
              navigate(target);
            }}
          >
            <RotateCcw size={16} /> 重新开始
          </button>
        )}
        {(deck.learned_words || 0) > 0 && (
          <button type="button" className="big" onClick={() => navigate(`#/mock/${deckId}`)}>
            <Clipboard size={16} /> 模拟考
          </button>
        )}
      </div>

      {(todayWords.new.length > 0 || todayWords.reviewed.length > 0) && (
        <div className="card" id="deck-today-card">
          <h3>今日学习记录</h3>
          {goal && (
            <p className="chart-title">
              今日目标：新学 {overview?.today_new ?? 0}/{goal.new} · 复习{' '}
              {goal.review ? `${overview?.today_reviewed ?? 0}/${goal.review}` : `${overview?.today_reviewed ?? 0}（不限）`}
            </p>
          )}
          {todayWords.new.length > 0 && (
            <>
              <p className="chart-title"><Zap size={13} /> 本词库今日新学 {todayWords.new.length} 个单词</p>
              <div className="word-chips">
                {todayWords.new.map((w) => (
                  <button key={w} type="button" className="word-chip" onClick={() => showWordDetail(w)}>
                    {w}
                  </button>
                ))}
              </div>
            </>
          )}
          {todayWords.reviewed.length > 0 && (
            <>
              <p className="chart-title"><Repeat size={13} /> 本词库今日复习 {todayWords.reviewed.length} 个单词</p>
              <div className="word-chips">
                {todayWords.reviewed.map((w) => (
                  <button key={w} type="button" className="word-chip" onClick={() => showWordDetail(w)}>
                    {w}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <DeckCharts key={`${deckId}-${chartsKey}`} deckId={deckId} />

      <WordTable
        deckId={deckId}
        words={words}
        setWords={setWords}
        isSystem={!!deck.is_system}
        onChanged={({ reloadWords }) => {
          if (reloadWords) loadWordsList();
          loadDeckHeader();
          loadWrongCount();
        }}
      />
    </section>
  );
}
