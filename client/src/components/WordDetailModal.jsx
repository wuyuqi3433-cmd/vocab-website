import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Star } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import AnimatedModal from './AnimatedModal';
import SoundButton from './SoundButton';
import ClickableSentence from './ClickableSentence';
import Accordion from './Accordion';

export default function WordDetailModal() {
  const { wordDetail, setWordDetail, popover, closeWordPopover, syncStarredByHeadword } = useApp();
  const [history, setHistory] = useState([]);
  const [current, setCurrent] = useState(null); // { headword, fallbackTran }
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (!wordDetail) {
      setHistory([]);
      setCurrent(null);
      setData(null);
      setError(false);
      return;
    }
    setHistory([]);
    setCurrent({ headword: wordDetail.headword, fallbackTran: wordDetail.fallbackTran || '' });
  }, [wordDetail]);

  useEffect(() => {
    if (!current?.headword) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    setData(null);
    api(`/api/lookup/${encodeURIComponent(current.headword)}`)
      .then((d) => {
        if (!cancelled) {
          setData(d);
          if (scrollRef.current) {
            const card = scrollRef.current.closest('.modal-card');
            if (card) card.scrollTop = 0;
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [current?.headword]);

  const close = () => {
    closeWordPopover();
    setWordDetail(null);
  };

  useEffect(() => {
    if (!wordDetail) return;
    const onKey = (e) => {
      if (popover) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeWordPopover();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (
        e.key === 'Backspace' &&
        history.length > 0 &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const prev = history[history.length - 1];
        setHistory((h) => h.slice(0, -1));
        setCurrent(prev);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [wordDetail, popover, history, closeWordPopover]);

  const pushWord = (word, fallbackTran = '') => {
    if (!current) return;
    setHistory((h) => [...h, current]);
    setCurrent({ headword: word, fallbackTran });
  };

  const popWord = () => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setCurrent(prev);
  };

  const toggleStar = async () => {
    if (!data) return;
    const next = !data.starred;
    try {
      await api('/api/words/star', {
        method: 'POST',
        body: JSON.stringify({ headword: data.headword, starred: next }),
      });
      setData((prev) => (prev ? { ...prev, starred: next } : prev));
      syncStarredByHeadword(data.headword, next);
      if (next) toast.success('已标记不熟');
      else toast.info('已取消标记');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const rel = (data?.related || []).filter((r) => r.kind === 'relative').slice(0, 6);
  const syn = (data?.related || []).filter((r) => r.kind === 'synonym').slice(0, 4);
  const cn = data?.cn;

  return (
    <AnimatedModal
      open={!!wordDetail}
      onClose={close}
      cardClassName="wide"
      disableEsc
      ariaLabel={current?.headword || '单词详情'}
    >
      <div ref={scrollRef}>
        {loading && <p className="muted" style={{ fontSize: 13 }}>加载中…</p>}
        {error && (
          <>
            <p className="modal-message">加载失败，请确认百词斩服务已启动。</p>
            <div className="modal-actions">
              <button type="button" className="modal-btn ok primary" onClick={close}>关闭</button>
            </div>
          </>
        )}
        {!loading && !error && data && (
          <>
            {history.length > 0 && (
              <button type="button" className="wd-back" onClick={popWord}>
                <ArrowLeft size={14} /> 返回
              </button>
            )}
            <div className="word-detail-head">
              <span className="q-prompt" style={{ fontSize: 30, margin: 0 }}>{data.headword}</span>
              <SoundButton text={data.headword} force title="朗读" />
              <button
                type="button"
                className={`star-btn ${data.starred ? 'on' : ''}`}
                onClick={toggleStar}
              >
                <Star size={14} fill={data.starred ? 'currentColor' : 'none'} />
                {data.starred ? ' 已标记不熟' : ' 标记不熟'}
              </button>
            </div>

            {cn?.phonetic && <p className="q-phonetic">/{cn.phonetic}/</p>}
            {cn?.translation ? (
              cn.translation.split('\n').map((t, i) => (
                <p key={i} className="detail-trans">{t}</p>
              ))
            ) : current?.fallbackTran ? (
              <p className="detail-trans">{current.fallbackTran}</p>
            ) : (
              <p className="muted">暂无中文释义</p>
            )}

            {Array.isArray(data.in_decks) && data.in_decks.length > 0 && (
              <p className="detail-decks">
                所在词本：
                {data.in_decks.map((x, i) => (
                  <span key={i} className={`deck-chip${x.suspended ? ' suspended' : ''}`}>
                    {x.name}{x.suspended ? '（已移出）' : ''}
                  </span>
                ))}
              </p>
            )}

            {Array.isArray(data.examples) && data.examples.length > 0 && (
              <>
                <p className="chart-title" style={{ marginTop: 16 }}>例句</p>
                {data.examples.map((ex, i) => (
                  <p key={i} className="detail-example">
                    <ClickableSentence sentence={ex.sentence} highlightWord={data.headword} />
                    {ex.sentence_cn && (
                      <>
                        <br />
                        <span className="muted">{ex.sentence_cn}</span>
                      </>
                    )}
                  </p>
                ))}
              </>
            )}

            {Array.isArray(data.phrases) && data.phrases.length > 0 && (
              <Accordion title="短语搭配">
                <div className="phrase-grid">
                  {data.phrases.slice(0, 8).map((p, i) => (
                    <div key={i} className="phrase-row">
                      <span className="phrase-en">{p.p || ''}</span>
                      {p.t && <span className="phrase-cn muted">{p.t}</span>}
                    </div>
                  ))}
                </div>
              </Accordion>
            )}

            {data.etymology && (
              <Accordion title="词源">
                <p className="detail-etymology">{data.etymology}</p>
              </Accordion>
            )}

            {rel.length > 0 && (
              <>
                <p className="chart-title" style={{ marginTop: 16 }}>同根词</p>
                <div>
                  {rel.map((r, i) => (
                    <span
                      key={i}
                      className="rel-chip clickable"
                      title={r.tran || ''}
                      onClick={() => pushWord(r.word, r.tran || '')}
                    >
                      {r.word}{r.pos ? <> <i>{r.pos}</i></> : null}
                    </span>
                  ))}
                </div>
              </>
            )}

            {syn.length > 0 && (
              <>
                <p className="chart-title" style={{ marginTop: 16 }}>近义词</p>
                <div>
                  {syn.map((r, i) => (
                    <span
                      key={i}
                      className="rel-chip clickable"
                      title={r.tran || ''}
                      onClick={() => pushWord(r.word, r.tran || '')}
                    >
                      {r.word}
                    </span>
                  ))}
                </div>
              </>
            )}

            <div className="modal-actions">
              <button type="button" className="modal-btn ok primary" onClick={close}>关闭</button>
            </div>
          </>
        )}
      </div>
    </AnimatedModal>
  );
}
