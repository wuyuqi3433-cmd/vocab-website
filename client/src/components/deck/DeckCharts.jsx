import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { api } from '../../lib/api';
import { fmtDate, TYPE_NAMES } from '../../lib/format';
import Tooltip from '../Tooltip';

export default function DeckCharts({ deckId }) {
  const [heat, setHeat] = useState([]);
  const [hasData, setHasData] = useState(null);
  const [forecast, setForecast] = useState([]);
  const [durationDays, setDurationDays] = useState([]);
  const [accuracy, setAccuracy] = useState([]);
  const [retention, setRetention] = useState([]);
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth() + 1);
  const [calDays, setCalDays] = useState({});

  useEffect(() => {
    let alive = true;
    setHasData(null);
    api(`/api/stats/heatmap?deck_id=${deckId}`)
      .then(async (h) => {
        if (!alive) return;
        const ok = Array.isArray(h) && h.some((r) => r.n > 0);
        setHeat(h || []);
        setHasData(ok);
        if (!ok) return;
        const [fc, dur, acc, ret] = await Promise.all([
          api(`/api/decks/${deckId}/forecast`).catch(() => []),
          api(`/api/stats/duration?deck_id=${deckId}`).catch(() => ({ days: [] })),
          api(`/api/decks/${deckId}/accuracy`).catch(() => []),
          api(`/api/decks/${deckId}/retention`).catch(() => []),
        ]);
        if (!alive) return;
        setForecast(fc || []);
        setDurationDays(Array.isArray(dur?.days) ? dur.days : []);
        setAccuracy(acc || []);
        setRetention(ret || []);
      })
      .catch(() => {
        if (alive) setHasData(false);
      });
    return () => { alive = false; };
  }, [deckId]);

  useEffect(() => {
    if (!hasData) return;
    let alive = true;
    api(`/api/stats/calendar?deck_id=${deckId}&year=${calYear}&month=${calMonth}`)
      .then((d) => { if (alive) setCalDays(d?.days || {}); })
      .catch(() => { if (alive) setCalDays({}); });
    return () => { alive = false; };
  }, [deckId, calYear, calMonth, hasData]);

  if (hasData === null) return null;

  if (!hasData) {
    return (
      <div className="card" id="deck-stats-card">
        <h3>学习数据</h3>
        <div className="muted center" style={{ padding: '28px 0' }}>
          先学一轮，这里就会出现你的学习数据
        </div>
      </div>
    );
  }

  // 热力图：对齐到周一开始，共 12 周
  const heatMap = Object.fromEntries(heat.map((r) => [r.d, r.n]));
  const heatMax = Math.max(1, ...heat.map((r) => r.n));
  const today = new Date();
  const heatStart = new Date(today);
  heatStart.setDate(heatStart.getDate() - 83);
  while (heatStart.getDay() !== 1) heatStart.setDate(heatStart.getDate() - 1);
  const heatCells = [];
  for (let d = new Date(heatStart); d <= today; d.setDate(d.getDate() + 1)) {
    const key = fmtDate(d);
    const n = heatMap[key] || 0;
    let level = 0;
    if (n > 0) level = 1;
    if (n >= heatMax * 0.34) level = 2;
    if (n >= heatMax * 0.67) level = 3;
    heatCells.push({ key, n, level });
  }

  // 月历
  const calMax = Math.max(1, ...Object.values(calDays));
  const first = new Date(calYear, calMonth - 1, 1);
  const daysInMonth = new Date(calYear, calMonth, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const calRows = Math.ceil((offset + daysInMonth) / 7);
  const todayKey = fmtDate(new Date());

  // 预测 & 时长
  const fcMax = Math.max(1, ...forecast.map((b) => b.count || 0));
  const durTotal = durationDays.reduce((a, x) => a + (x.ms || 0), 0);
  const durMax = Math.max(1, ...durationDays.map((x) => x.ms || 0));

  return (
    <div className="card" id="deck-stats-card">
      <h3>学习数据</h3>
      <div id="charts-body">
        <div className="chart-cols">
          <div className="chart-block">
            <p className="chart-title">近 12 周学习热力图</p>
            <div id="heatmap" className="heatmap">
              {heatCells.map((c) => (
                <Tooltip key={c.key} content={`${c.key}：${c.n} 次`} delay={40}>
                  <span className={`heat-cell lv${c.level}`} />
                </Tooltip>
              ))}
            </div>
          </div>

          <div className="chart-block">
            <div className="cal-fit">
              <p className="chart-title">
                学习日历{' '}
                <button
                  type="button"
                  id="cal-prev"
                  className="filter-btn letter-btn"
                  onClick={() => {
                    if (calMonth === 1) { setCalMonth(12); setCalYear((y) => y - 1); }
                    else setCalMonth((m) => m - 1);
                  }}
                >
                  ‹
                </button>{' '}
                <span id="cal-label">{calYear} 年 {calMonth} 月</span>{' '}
                <button
                  type="button"
                  id="cal-next"
                  className="filter-btn letter-btn"
                  onClick={() => {
                    if (calMonth === 12) { setCalMonth(1); setCalYear((y) => y + 1); }
                    else setCalMonth((m) => m + 1);
                  }}
                >
                  ›
                </button>
              </p>
              <div
                id="calendar"
                className="calendar"
                style={{ gridTemplateRows: `12px repeat(${calRows}, 1fr)` }}
              >
                {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                  <span key={w} className="cal-head">{w}</span>
                ))}
                {Array.from({ length: offset }).map((_, i) => <span key={`e-${i}`} />)}
                {Array.from({ length: daysInMonth }).map((_, idx) => {
                  const day = idx + 1;
                  const key = fmtDate(new Date(calYear, calMonth - 1, day));
                  const n = calDays[key] || 0;
                  const level = n === 0 ? 'zero' : n < calMax / 3 ? 'lv1' : n < (calMax * 2) / 3 ? 'lv2' : 'lv3';
                  return (
                    <Tooltip key={key} content={`${key}：${n} 次`} delay={40}>
                      <span className={`cal-day ${level} ${key === todayKey ? 'today' : ''}`}>
                        {day}
                      </span>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="chart-block">
          <p className="chart-title">未来 7 天复习量预测</p>
          <div className="forecast chart-hover-group">
            {forecast.map((b, i) => {
              const targetH = Math.round(((b.count || 0) / fcMax) * 64);
              return (
                <Tooltip key={b.label || i} content={`${b.label}：${b.count} 个词到期`} delay={30}>
                  <div className="fc-col">
                    <span className="fc-num">{b.count || ''}</span>
                    <motion.div
                      className="fc-bar"
                      initial={{ height: 0 }}
                      animate={{ height: targetH }}
                      transition={{ duration: 0.45, delay: i * 0.04, ease: [0.16, 1, 0.3, 1] }}
                    />
                    <span className="fc-label">{b.label}</span>
                  </div>
                </Tooltip>
              );
            })}
          </div>
        </div>

        {durTotal > 0 && (
          <div className="chart-block">
            <p className="chart-title">近 14 天学习时长（分钟）</p>
            <div id="duration-chart" className="forecast chart-hover-group">
              {durationDays.map((x, i) => {
                const mins = Math.round((x.ms || 0) / 6000) / 10;
                const h = Math.round(((x.ms || 0) / durMax) * 64);
                const [, mm, dd] = x.date.split('-');
                const label = `${Number(mm)}/${Number(dd)}`;
                const numTxt = x.ms ? (x.ms < 60000 ? '<1' : Math.round(x.ms / 60000)) : '';
                const tip = `${x.date}：${mins >= 0.1 ? `${mins} 分钟` : (x.ms ? '<1 分钟' : '0 分钟')}`;
                return (
                  <Tooltip key={x.date} content={tip} delay={30}>
                    <div className="fc-col">
                      <span className="fc-num">{numTxt}</span>
                      <motion.div
                        className="fc-bar"
                        initial={{ height: 0 }}
                        animate={{ height: h }}
                        transition={{ duration: 0.42, delay: i * 0.025, ease: [0.16, 1, 0.3, 1] }}
                      />
                      <span className="fc-label">{label}</span>
                    </div>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        )}

        <div className="chart-cols">
          <div className="chart-block">
            <p className="chart-title">题型正确率</p>
            <div className="accuracy">
              {accuracy.length === 0 ? (
                <p className="muted">暂无数据，先学习一轮</p>
              ) : (
                accuracy.map((r) => (
                  <Tooltip key={r.type} content={`${TYPE_NAMES[r.type] || r.type}：${r.correct_rate}%`} delay={40}>
                    <div className="acc-row">
                      <span className="acc-name">{TYPE_NAMES[r.type] || r.type}</span>
                      <div className="acc-track">
                        <motion.div
                          className={`acc-fill ${r.correct_rate >= 80 ? 'good' : r.correct_rate >= 60 ? 'mid' : 'low'}`}
                          initial={{ width: 0 }}
                          animate={{ width: `${r.correct_rate}%` }}
                          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </div>
                      <span className="acc-val">{r.correct_rate}%</span>
                    </div>
                  </Tooltip>
                ))
              )}
            </div>
          </div>

          <div className="chart-block">
            <p className="chart-title">记忆保持度</p>
            <div className="retention">
              {!retention.some((b) => b.count) ? (
                <p className="muted">暂无数据，先学习一轮</p>
              ) : (
                retention.map((b) => {
                  const v = b.avg_retention;
                  return (
                    <Tooltip key={b.label} content={`${b.label}：${b.count} 个词`} delay={40}>
                      <div className="ret-row">
                        <span className="acc-name">{b.label}</span>
                        <div className="acc-track">
                          <motion.div
                            className={`acc-fill ${v == null ? '' : v >= 70 ? 'good' : v >= 40 ? 'mid' : 'low'}`}
                            initial={{ width: 0 }}
                            animate={{ width: `${v ?? 0}%` }}
                            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </div>
                        <span className="acc-val">{v == null ? '—' : `${v}%`}</span>
                      </div>
                    </Tooltip>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
