import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { api } from '../../lib/api';
import { useApp } from '../../context/AppContext';
import SoundButton from '../SoundButton';
import ClickableSentence from '../ClickableSentence';
import Accordion from '../Accordion';

export default function WordDetailsPanel({ headword, showSpeak = true }) {
  const { showWordDetail, keyMap } = useApp();
  const replayKey = keyMap?.replay || 'R';
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!headword) return;
    let alive = true;
    setLoaded(false);
    setData(null);
    api(`/api/lookup/${encodeURIComponent(headword)}`)
      .then((d) => {
        if (alive) { setData(d); setLoaded(true); }
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });
    return () => { alive = false; };
  }, [headword]);

  if (!headword) return null;

  const rel = (data?.related || []).filter((r) => r.kind === 'relative' && r.tran).slice(0, 6);
  const syn = (data?.related || []).filter((r) => r.kind === 'synonym' && r.tran).slice(0, 4);

  return (
    <div style={{ width: '100%' }}>
      {showSpeak && (
        <SoundButton text={headword} label="朗读单词" className="result-speak" title={`朗读单词 (${replayKey})`} />
      )}
      {loaded && data && (
        <motion.div
          className="related-box"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        >
          {data.cn?.phonetic && (
            <p className="q-phonetic" style={{ marginBottom: 6 }}>/{data.cn.phonetic}/</p>
          )}
          {data.cn?.translation && data.cn.translation.split('\n').map((t, i) => (
            <p key={i} className="detail-trans" style={{ fontSize: 14, marginTop: 2 }}>{t}</p>
          ))}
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
              <p className="chart-title" style={{ marginTop: 12 }}>例句</p>
              {data.examples.slice(0, 2).map((ex, i) => (
                <p key={i} className="detail-example">
                  <ClickableSentence sentence={ex.sentence} highlightWord={headword} />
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
              <p className="chart-title" style={{ marginTop: 12 }}>同根词</p>
              <div>
                {rel.map((r, i) => (
                  <span
                    key={i}
                    className="rel-chip clickable"
                    title={r.tran || ''}
                    onClick={() => showWordDetail(r.word, r.tran || '')}
                  >
                    {r.word}{r.pos ? <> <i>{r.pos}</i></> : null}
                    <br />
                    <span className="muted" style={{ fontSize: 11 }}>{String(r.tran).split(/[；;，]/)[0]}</span>
                  </span>
                ))}
              </div>
            </>
          )}

          {syn.length > 0 && (
            <>
              <p className="chart-title" style={{ marginTop: 10 }}>近义词</p>
              <div>
                {syn.map((r, i) => (
                  <span
                    key={i}
                    className="rel-chip clickable"
                    title={r.tran || ''}
                    onClick={() => showWordDetail(r.word, r.tran || '')}
                  >
                    {r.word}
                    <br />
                    <span className="muted" style={{ fontSize: 11 }}>{String(r.tran).split(/[；;，]/)[0]}</span>
                  </span>
                ))}
              </div>
            </>
          )}

          {!data.cn?.translation && !data.examples?.length && !rel.length && !syn.length && (
            <p className="muted" style={{ fontSize: 13 }}>暂无详解数据</p>
          )}
        </motion.div>
      )}
    </div>
  );
}
