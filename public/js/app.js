/* ---------- state ---------- */
const state = {
  starred: new Set(),
  currentDeck: null,
  currentDeckIsSystem: false,
  questions: [],
  index: 0,
  correctCount: 0,
  // 已答题目历史（"上一个单词"回看用；只读回看不会重新计分）
  history: [],
  // 当前是否停在历史回看视图（null = 正在答当前题）
  historyPos: null,
  // 当前题是否已作答（作答后进入结果态，此时不允许回看，避免丢失结果态）
  answeredCurrent: false,
  // 进行中的复习提交（开新会话/刷新计数前先等它们落库，避免题数竞态）
  pendingReviews: [],
  // 当前题开始展示的时间（performance.now），用于计算作答耗时（P1-5）
  shownAt: null,
  // 本轮学习会话开始时间（毫秒时间戳），完成页「本轮用时」用它计算
  sessionStartedAt: null,
  // 评分方式（P0-2）：{detailed, easyMs}；默认详细评级开启
  grading: { detailed: true, easyMs: 1200 },
  // 每日目标（P1-7）：未加载=undefined；无目标=null；{new,review}
  goal: undefined,
  // 最近一次 /stats/overview 结果（今日新学/复习数字唯一来源）
  overview: null,
  // 模拟考（P1-8）：不写 review_log / 不改 cards 调度
  mockDeckId: null,
  mockConfig: { count: 40, minutes: 20 },
  mockAnswers: [],
  mockStartedAt: 0,
  mockDeadline: 0,
  mockFinished: false,
  // 当前输入题的提交动作（P0-4 快捷键用；无输入题时为 null）
  submitAction: null,
  // 考试倒计时与词库词表缓存
  exam: null,
  // 考试记录（手动添加 / 到期自动归档），与倒计时互相独立
  examRecords: [],
  deckWords: [],
  deckWordsDeckId: null,
  wordSearch: '',
  wordPageLimit: 100,
  keyMap: null,
};

const $ = (sel) => document.querySelector(sel);
const api = async (url, opts) => {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
};

/* ---------- 图标（内联 SVG 线性图标，跟随文字颜色，替代 emoji） ---------- */
const _svg = (paths, fill) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  stack: '<path d="m12 2 10 6-10 6L2 8Z"/><path d="m2 12.5 10 6 10-6"/><path d="m2 17 10 6 10-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  'arrow-left': '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  'arrow-up': '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  'check-circle': '<circle cx="12" cy="12" r="10"/><polyline points="16 9 10.5 14.5 8 12"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  trophy: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v6a5 5 0 0 1-10 0V4Z"/><path d="M7 5H4a1 1 0 0 0-1 1c0 1.66 1.57 3 3.5 3H7"/><path d="M17 5h3a1 1 0 0 1 1 1c0 1.66-1.57 3-3.5 3H17"/>',
  edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  lightbulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
};
// 填充态图标（如已标星的实心星）
const uiIcon = (name, filled = false) => ICONS[name] ? _svg(ICONS[name], filled) : '';
// 静态 HTML 里的 <i data-icon="..."> 占位符，脚本加载后统一填充
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML = uiIcon(el.dataset.icon);
});

/* ---------- Toast 通知（替代浏览器 alert）---------- */
function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  const iconName = type === 'success' ? 'check-circle' : type === 'error' ? 'x-circle' : 'info';
  t.innerHTML = `<span class="toast-icon">${uiIcon(iconName)}</span><span>${escapeHtml(message)}</span>`;
  container.appendChild(t);
  setTimeout(() => {
    t.classList.add('leaving');
    setTimeout(() => t.remove(), 300);
  }, 3200);
}

/* ---------- 数字输入对话框 ---------- */
// available：该词库当前可学的上限（剩余新词数），默认值与范围都不会超过它
function showNumberDialog(title, defaultValue = 10, { quick = [5, 10, 20], min = 1, max = 200, available = null } = {}) {
  const cap = Number.isFinite(available) && available > 0 ? Math.min(available, max) : max;
  const def = Math.max(min, Math.min(defaultValue, cap));
  const quickOpts = [...new Set([...quick.filter((n) => n <= cap), cap])].sort((a, b) => a - b);
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <p class="modal-message">${escapeHtml(title)}</p>
        <div class="num-quick">${quickOpts.map((n) => `<button type="button" class="filter-btn letter-btn${n === def ? ' active' : ''}" data-n="${n}">${n}</button>`).join('')}</div>
        <input type="number" class="modal-input" min="${min}" max="${cap}" value="${def}">
        ${Number.isFinite(available) ? `<p class="muted" style="font-size:12px;margin-top:6px">剩余 ${available} 个新词</p>` : ''}
        <div class="modal-actions">
          <button class="modal-btn cancel">取消</button>
          <button class="modal-btn ok primary">开始</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('.modal-input');
    setTimeout(() => { input.focus(); input.select(); }, 50);
    // 快捷按钮：仅填入输入框，等用户确认，不直接开始
    const syncQuick = () => overlay.querySelectorAll('.num-quick .filter-btn')
      .forEach((b) => b.classList.toggle('active', b.dataset.n === String(input.value)));
    overlay.querySelectorAll('.num-quick .filter-btn').forEach((b) => {
      b.onclick = () => { input.value = b.dataset.n; syncQuick(); input.focus(); };
    });
    input.oninput = syncQuick;

    const done = (val) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(val);
    };
    const save = () => {
      const n = Number(input.value);
      if (!Number.isFinite(n) || n < min) { input.classList.add('wrong'); input.focus(); return; }
      done(Math.min(Math.round(n), cap));
    };
    const onKey = (e) => {
      if (e.repeat) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); }
    };
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.querySelector('.ok').onclick = () => save();
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
    window.addEventListener('keydown', onKey, true);
  });
}

/* ---------- 单词详情弹窗（只读）---------- */
function phrasesAndEtymologyHtml(d) {
  let html = '';
  if (Array.isArray(d.phrases) && d.phrases.length) {
    html += `<details class="detail-fold"><summary>短语搭配</summary><div class="phrase-grid">${d.phrases.slice(0, 8).map((p) =>
      `<div class="phrase-row"><span class="phrase-en">${escapeHtml(p.p || '')}</span>${p.t ? `<span class="phrase-cn muted">${escapeHtml(p.t)}</span>` : ''}</div>`).join('')}</div></details>`;
  }
  if (d.etymology) {
    html += `<details class="detail-fold"><summary>词源</summary><p class="detail-etymology">${escapeHtml(d.etymology)}</p></details>`;
  }
  return html;
}

function syncStarredByHeadword(headword, starred) {
  const flag = !!starred;
  let deckChanged = false;
  for (const w of state.deckWords) {
    if (w && w.headword === headword) {
      w.starred = flag ? 1 : 0;
      if (w.card_id) {
        if (flag) state.starred.add(w.card_id);
        else state.starred.delete(w.card_id);
      }
      deckChanged = true;
    }
  }
  if (deckChanged && !$('#view-deck').hidden && state.currentDeck === state.deckWordsDeckId) {
    renderWordTable();
  }
  let studyTouched = false;
  for (const item of state.questions) {
    if (item && item.headword === headword) {
      item.starred = flag;
      if (item.card_id) {
        if (flag) state.starred.add(item.card_id);
        else state.starred.delete(item.card_id);
      }
      studyTouched = true;
    }
  }
  for (const entry of state.history) {
    if (entry?.q && entry.q.headword === headword) {
      entry.q.starred = flag;
      if (entry.q.card_id) {
        if (flag) state.starred.add(entry.q.card_id);
        else state.starred.delete(entry.q.card_id);
      }
      studyTouched = true;
    }
  }
  if (!$('#view-study').hidden) {
    const activeQ = state.historyPos != null
      ? state.history[state.historyPos]?.q
      : state.questions[state.index];
    if (activeQ && activeQ.headword === headword) {
      const sb = document.querySelector('#question-area .star-btn');
      if (sb) {
        sb.classList.toggle('on', flag);
        sb.innerHTML = flag ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
      }
    }
    if (studyTouched && state.mode !== 'mock' && state.mode !== 'wrong') saveSession();
  }
}

/* ---------- 例句点词即查 & 一键收入生词本 ---------- */
function isExWordMatch(tokLow, targetLow) {
  if (!tokLow || !targetLow) return false;
  if (tokLow === targetLow) return true;
  if (tokLow === targetLow + 's' || tokLow === targetLow + 'es' || tokLow === targetLow + 'ed' || tokLow === targetLow + 'ing') return true;
  if (targetLow.endsWith('e') && (tokLow === targetLow.slice(0, -1) + 'ing' || tokLow === targetLow.slice(0, -1) + 'ed')) return true;
  if (targetLow.endsWith('y') && (tokLow === targetLow.slice(0, -1) + 'ies' || tokLow === targetLow.slice(0, -1) + 'ied')) return true;
  return false;
}

function renderClickableSentence(sentence, highlightWord) {
  const hw = String(highlightWord || '').toLowerCase().trim();
  return String(sentence || '').replace(/([A-Za-z]+(?:'[A-Za-z]+)?)|([^A-Za-z]+)/g, (_, w, sep) => {
    if (w) {
      const low = w.toLowerCase();
      const hl = isExWordMatch(low, hw) ? ' ex-hl' : '';
      return `<span class="ex-word${hl}" data-ex-word="${escapeHtml(low)}" role="button" tabindex="0">${escapeHtml(w)}</span>`;
    }
    return escapeHtml(sep);
  });
}

let wordPopover = null;
let wordPopoverToken = 0;

function closeWordPopover() {
  if (!wordPopover) return;
  if (wordPopover._cleanup) wordPopover._cleanup();
  wordPopover.remove();
  wordPopover = null;
}

function positionWordPopover(pop, anchorEl) {
  const rect = anchorEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 300;
  const ph = pop.offsetHeight || 160;
  let left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - pw - 12));
  let top = rect.bottom + 8;
  if (top + ph > window.innerHeight - 12 && rect.top - ph - 8 >= 12) {
    top = rect.top - ph - 8;
  } else {
    top = Math.min(top, Math.max(12, window.innerHeight - ph - 12));
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function openWordPopover(anchorEl, rawWord) {
  const word = String(rawWord || '').toLowerCase().trim().replace(/^'+|'+$/g, '');
  if (!word) return;
  if (wordPopover && wordPopover._anchor === anchorEl) {
    closeWordPopover();
    return;
  }
  closeWordPopover();
  const token = ++wordPopoverToken;
  const pop = document.createElement('div');
  pop.className = 'word-popover';
  pop.setAttribute('role', 'dialog');
  pop._anchor = anchorEl;
  pop.innerHTML = `
    <div class="wp-head">
      <div class="wp-word-wrap">
        <span class="wp-word">${escapeHtml(word)}</span>
        <button type="button" class="speak-btn" id="wp-speak" title="朗读">${uiIcon('volume')}</button>
      </div>
      <button type="button" class="wp-close" id="wp-close" title="关闭 (Esc)">×</button>
    </div>
    <p class="muted" id="wp-body" style="font-size:12px;margin:4px 0">查询释义中…</p>`;
  document.body.appendChild(pop);
  wordPopover = pop;
  positionWordPopover(pop, anchorEl);

  const onDocDown = (e) => {
    if (!pop.isConnected) return;
    if (pop.contains(e.target) || e.target === anchorEl) return;
    closeWordPopover();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeWordPopover();
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 0);
  window.addEventListener('keydown', onKey, true);
  pop._cleanup = () => {
    document.removeEventListener('pointerdown', onDocDown, true);
    window.removeEventListener('keydown', onKey, true);
  };

  pop.querySelector('#wp-close').onclick = closeWordPopover;
  pop.querySelector('#wp-speak').onclick = () => speak(word, { force: true });

  const renderData = (d) => {
    if (!pop.isConnected || wordPopoverToken !== token) return;
    const inVocab = !!(d.in_decks || []).some((x) => x.name === '生词本');
    const lines = d.cn?.translation ? d.cn.translation.split('\n').filter(Boolean).slice(0, 3) : [];
    let bodyHtml = '';
    if (d.cn?.phonetic) bodyHtml += `<p class="wp-phonetic">/${escapeHtml(d.cn.phonetic)}/</p>`;
    if (lines.length) {
      bodyHtml += lines.map((l) => `<p class="wp-trans">${escapeHtml(l)}</p>`).join('');
    } else {
      bodyHtml += `<p class="wp-trans muted">本地词典暂无释义 <button type="button" class="link-btn" id="wp-online">联网查词</button></p>`;
    }
    bodyHtml += `
      <div class="wp-actions">
        <button type="button" class="filter-btn ${inVocab ? 'done' : ''}" id="wp-add" ${inVocab ? 'disabled' : ''}>
          ${inVocab ? '✓ 已在生词本' : '+ 生词本'}
        </button>
        <button type="button" class="link-btn" id="wp-detail">完整词卡 →</button>
      </div>`;
    const bodyEl = pop.querySelector('#wp-body');
    if (bodyEl) bodyEl.outerHTML = `<div id="wp-body">${bodyHtml}</div>`;
    else {
      const wrap = pop.querySelector('#wp-body-wrap') || pop;
      wrap.insertAdjacentHTML('beforeend', `<div id="wp-body">${bodyHtml}</div>`);
    }
    positionWordPopover(pop, anchorEl);

    const onlineBtn = pop.querySelector('#wp-online');
    if (onlineBtn) onlineBtn.onclick = async () => {
      onlineBtn.disabled = true;
      onlineBtn.textContent = '查询中…';
      try {
        await api(`/api/lookup/${encodeURIComponent(word)}/online`, { method: 'POST' });
        const fresh = await api(`/api/lookup/${encodeURIComponent(word)}`);
        renderData(fresh);
      } catch (err) {
        onlineBtn.disabled = false;
        onlineBtn.textContent = '联网查词';
        showToast(err.message || '未查到释义', 'info');
      }
    };

    const addBtn = pop.querySelector('#wp-add');
    if (addBtn && !inVocab) addBtn.onclick = async () => {
      addBtn.disabled = true;
      try {
        const res = await api('/api/capture', { method: 'POST', body: JSON.stringify({ word }) });
        addBtn.classList.add('done');
        addBtn.textContent = '✓ 已在生词本';
        showToast(res.added ? `已将「${word}」加入生词本` : `「${word}」已在生词本中`, res.added ? 'success' : 'info');
      } catch (err) {
        addBtn.disabled = false;
        showToast(err.message || '加入生词本失败', 'error');
      }
    };

    const detailBtn = pop.querySelector('#wp-detail');
    if (detailBtn) detailBtn.onclick = () => {
      const parentModal = anchorEl.closest('.modal-overlay');
      closeWordPopover();
      if (parentModal && parentModal._history) loadDetailInto(parentModal, word);
      else showWordDetail(word);
    };
  };

  api(`/api/lookup/${encodeURIComponent(word)}`).then(renderData).catch(() => {
    if (!pop.isConnected || wordPopoverToken !== token) return;
    const b = pop.querySelector('#wp-body');
    if (b) b.textContent = '查词失败，请检查本地服务';
  });
}

document.addEventListener('click', (e) => {
  const el = e.target.closest?.('.ex-word');
  if (!el) return;
  const sel = window.getSelection ? String(window.getSelection()).trim() : '';
  if (sel) return;
  e.preventDefault();
  e.stopPropagation();
  openWordPopover(el, el.dataset.exWord);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target?.classList?.contains('ex-word') ? e.target : null;
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  openWordPopover(el, el.dataset.exWord);
});

function showWordDetail(headword, fallbackTran) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay._history = []; // 词卡跳转历史，供"返回"按钮逐级回退
  overlay.innerHTML = `
    <div class="modal-card wide" role="dialog" aria-modal="true">
      <p class="muted" style="font-size:13px">加载中…</p>
    </div>`;
  document.body.appendChild(overlay);
  loadDetailInto(overlay, headword, fallbackTran);
}

// 将某单词的详情渲染进指定弹窗（点击相关词时原地切换，不叠加弹窗）
// fallbackTran：词典缺失时使用词书自带的相关词释义
// isBack：由"返回"按钮触发时不记录历史
function loadDetailInto(overlay, headword, fallbackTran, isBack = false) {
  overlay.firstElementChild.innerHTML = '<p class="muted" style="font-size:13px">加载中…</p>';

  // 导航栈：前进 → 压入当前词；返回 → 调用方已弹出
  if (!isBack && overlay._current) {
    overlay._history.push({ w: overlay._current, tr: overlay._currentTran || '' });
  }
  overlay._current = headword;
  overlay._currentTran = fallbackTran || '';

  const close = () => { closeWordPopover(); if (overlay._onKey) window.removeEventListener('keydown', overlay._onKey, true); overlay.remove(); };
  const onKey = (e) => {
    if (wordPopover) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWordPopover(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Backspace' && overlay._history.length &&
             !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) {
      // Backspace 逐级返回（输入框内不拦截）
      e.preventDefault(); e.stopPropagation();
      const prev = overlay._history.pop();
      loadDetailInto(overlay, prev.w, prev.tr, true);
    }
  };
  if (overlay._onKey) window.removeEventListener('keydown', overlay._onKey, true);
  overlay._onKey = onKey;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  window.addEventListener('keydown', onKey, true);

  api(`/api/lookup/${encodeURIComponent(headword)}`).then((d) => {
    const cn = d.cn;
    const backBtn = overlay._history.length
      ? `<button class="wd-back">${uiIcon('arrow-left')} 返回</button>`
      : '';
    let html = `${backBtn}<div class="word-detail-head">
        <span class="q-prompt" style="font-size:30px;margin:0">${escapeHtml(d.headword)}</span>
        <button class="speak-btn" onclick="speak('${jsStr(d.headword)}')">${uiIcon('volume')}</button>
        <button class="star-btn ${d.starred ? 'on' : ''}" id="wd-star">${d.starred ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`}</button>
      </div>`;
    if (cn?.phonetic) html += `<p class="q-phonetic">/${escapeHtml(cn.phonetic)}/</p>`;
    if (cn?.translation) {
      html += cn.translation.split('\n').map((t) =>
        `<p class="detail-trans">${escapeHtml(t)}</p>`).join('');
    } else if (fallbackTran) {
      html += `<p class="detail-trans">${escapeHtml(fallbackTran)}</p>`;
    } else {
      html += '<p class="muted">暂无中文释义</p>';
    }
    html += deckBadgesHtml(d);
    if (d.examples?.length) {
      html += `<p class="chart-title" style="margin-top:16px">例句</p>`;
      html += d.examples.map((ex) =>
        `<p class="detail-example">${renderClickableSentence(ex.sentence, d.headword)}${ex.sentence_cn ? `<br><span class="muted">${escapeHtml(ex.sentence_cn)}</span>` : ''}</p>`).join('');
    }
    html += phrasesAndEtymologyHtml(d);
    if (d.related?.length) {
      const rel = d.related.filter((r) => r.kind === 'relative').slice(0, 6);
      if (rel.length) {
        html += `<p class="chart-title" style="margin-top:16px">同根词</p>` + rel.map((r) =>
          `<span class="rel-chip clickable" title="${escapeHtml(r.tran || '')}" data-w="${escapeHtml(r.word)}" data-tr="${escapeHtml(r.tran || '')}" onclick="loadDetailInto(this.closest('.modal-overlay'), this.dataset.w, this.dataset.tr)">${escapeHtml(r.word)}${r.pos ? ` <i>${escapeHtml(r.pos)}</i>` : ''}</span>`).join('');
      }
      const syn = d.related.filter((r) => r.kind === 'synonym').slice(0, 4);
      if (syn.length) {
        html += `<p class="chart-title" style="margin-top:16px">近义词</p>` + syn.map((r) =>
          `<span class="rel-chip clickable" title="${escapeHtml(r.tran || '')}" data-w="${escapeHtml(r.word)}" data-tr="${escapeHtml(r.tran || '')}" onclick="loadDetailInto(this.closest('.modal-overlay'), this.dataset.w, this.dataset.tr)">${escapeHtml(r.word)}</span>`).join('');
      }
    }
    html += `<div class="modal-actions"><button class="modal-btn ok primary" id="wd-close">关闭</button></div>`;
    overlay.firstElementChild.innerHTML = html;
    overlay.querySelector('#wd-close').onclick = close;
    overlay.querySelector('#wd-star').onclick = async function () {
      const next = !this.classList.contains('on');
      try {
        await api('/api/words/star', {
          method: 'POST',
          body: JSON.stringify({ headword: d.headword, starred: next }),
        });
        syncStarredByHeadword(d.headword, next);
        this.classList.toggle('on', next);
        this.innerHTML = next ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
        showToast(next ? '已标记不熟' : '已取消标记', next ? 'success' : 'info');
      } catch (e) { showToast(e.message, 'error'); }
    };
    const back = overlay.querySelector('.wd-back');
    if (back) back.onclick = () => {
      const prev = overlay._history.pop();
      loadDetailInto(overlay, prev.w, prev.tr, true);
    };
    overlay.firstElementChild.scrollTop = 0; // 每次切词回到卡顶
  }).catch(() => {
    overlay.firstElementChild.innerHTML =
      `<p class="modal-message">加载失败，请确认百词斩服务已启动。</p>
       <div class="modal-actions"><button class="modal-btn ok primary" id="wd-close">关闭</button></div>`;
    overlay.querySelector('#wd-close').onclick = close;
  });
}

/* ---------- 自建确认框 ---------- */
function showConfirm(message, { okText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <p class="modal-message">${escapeHtml(message)}</p>
        <div class="modal-actions">
          <button class="modal-btn cancel">${escapeHtml(cancelText)}</button>
          <button class="modal-btn ok primary ${danger ? 'danger' : ''}">${escapeHtml(okText)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const done = (val) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.repeat) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); }
    };
    overlay.querySelector('.cancel').onclick = () => done(false);
    overlay.querySelector('.ok').onclick = () => done(true);
    overlay.onclick = (e) => { if (e.target === overlay) done(false); };
    window.addEventListener('keydown', onKey, true);
  });
}

/* ---------- 自建编辑对话框（替代浏览器 prompt）---------- */
function showEditDialog(title, value = '') {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <p class="modal-message">${escapeHtml(title)}</p>
        <textarea class="modal-input" rows="3"></textarea>
        <div class="modal-actions">
          <button class="modal-btn cancel">取消</button>
          <button class="modal-btn ok primary">保存</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('.modal-input');
    input.value = value;
    setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 50);

    const done = (val) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(val);
    };
    const save = () => {
      const v = input.value.trim();
      if (!v) { input.classList.add('wrong'); input.focus(); return; }
      done(v);
    };
    const onKey = (e) => {
      if (e.repeat) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); save(); }
    };
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.querySelector('.ok').onclick = () => save();
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
    window.addEventListener('keydown', onKey, true);
  });
}

/* ---------- 每日格言 ---------- */
const QUOTES = [
  { t: 'Learning never exhausts the mind.', a: 'Leonardo da Vinci' },
  { t: 'Well begun is half done.', a: 'Aristotle' },
  { t: 'It always seems impossible until it is done.', a: 'Nelson Mandela' },
  { t: 'The best way out is always through.', a: 'Robert Frost' },
  { t: 'What we learn with pleasure we never forget.', a: 'Alfred Mercier' },
  { t: 'One language sets you in a corridor for life.', a: 'Frank Smith' },
  { t: 'Don’t watch the clock; do what it does. Keep going.', a: 'Sam Levenson' },
  { t: 'You miss 100% of the shots you don’t take.', a: 'Wayne Gretzky' },
  { t: 'Per aspera ad astra.', a: 'Latin Proverb' },
  { t: 'Fall seven times, stand up eight.', a: 'Japanese Proverb' },
  { t: 'Knowledge is power.', a: 'Francis Bacon' },
  { t: 'Reading is to the mind what exercise is to the body.', a: 'Richard Steele' },
  { t: 'Practice is the best of all instructors.', a: 'Publilius Syrus' },
  { t: 'Step by step one goes very far.', a: 'Spanish Proverb' },
  { t: 'He who has a why to live can bear almost any how.', a: 'Friedrich Nietzsche' },
  { t: 'Knowing is not enough; we must apply.', a: 'Johann Wolfgang von Goethe' },
  { t: 'The journey of a thousand miles begins with a single step.', a: 'Laozi' },
  { t: 'A room without books is like a body without a soul.', a: 'Cicero' },
  { t: 'To have another language is to possess a second soul.', a: 'Charlemagne' },
  { t: 'Patience is bitter, but its fruit is sweet.', a: 'Jean-Jacques Rousseau' },
  { t: 'Do what you can, with what you have, where you are.', a: 'Theodore Roosevelt' },
  { t: 'We must use time as a tool, not as a couch.', a: 'John F. Kennedy' },
  { t: 'An investment in knowledge pays the best interest.', a: 'Benjamin Franklin' },
  { t: 'He who knows patience knows peace.', a: 'Chinese Proverb' },
  { t: 'No man is free who is not master of himself.', a: 'Epictetus' },
  { t: 'In the middle of difficulty lies opportunity.', a: 'Albert Einstein' },
  { t: 'Action is the foundational key to all success.', a: 'Pablo Picasso' },
  { t: 'Words are the dress of thoughts.', a: 'Samuel Johnson' },
  { t: 'Language is the road map of a culture.', a: 'Rita Mae Brown' },
  { t: 'Start where you are. Use what you have. Do what you can.', a: 'Arthur Ashe' },
  { t: 'Diligence is the mother of good fortune.', a: 'Miguel de Cervantes' },
  { t: 'The roots of education are bitter, but the fruit is sweet.', a: 'Aristotle' },
  { t: 'By failing to prepare, you are preparing to fail.', a: 'Benjamin Franklin' },
  { t: 'Simplicity is the ultimate sophistication.', a: 'Clare Boothe Luce' },
  { t: 'He who opens a school door, closes a prison.', a: 'Victor Hugo' },
  { t: 'What you do today can improve all your tomorrows.', a: 'Ralph Marston' },
  { t: 'Smooth seas do not make skillful sailors.', a: 'African Proverb' },
];

function renderDailyQuote() {
  const el = $('#daily-quote');
  if (!el) return;
  const start = new Date(new Date().getFullYear(), 0, 0);
  const dayOfYear = Math.floor((Date.now() - start) / 86400000);
  const q = QUOTES[dayOfYear % QUOTES.length];
  el.textContent = `“${q.t}”${q.a ? ` — ${q.a}` : ''}`;
  el.title = el.textContent;
}

/* ---------- theme（三态：浅色 / 深色 / 跟随系统） ---------- */
const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
// 系统主题变化时，仅当处于"跟随系统"模式才实时切换
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (localStorage.getItem('theme') === 'auto') applyTheme();
});

function applyTheme() {
  document.documentElement.dataset.theme = systemDark() ? 'dark' : 'light';
}
function setTheme(mode) {
  localStorage.setItem('theme', mode);
  if (mode === 'auto') applyTheme();
  else document.documentElement.dataset.theme = mode;
  $('#theme-select').value = mode;
}
function initTheme() {
  setTheme(localStorage.getItem('theme') || 'auto');
}
$('#theme-select').onchange = (e) => setTheme(e.target.value);

/* ---------- views & hash 路由 ---------- */
const VIEWS = ['view-home', 'view-deck', 'view-study'];
function showView(id) {
  closeWordPopover();
  VIEWS.forEach((v) => {
    const el = document.getElementById(v);
    el.hidden = v !== id;
    if (v === id) replayAnim(el, 'view-enter');
  });
  if (id !== 'view-study') updateIdleBadge(false);
  // 视图共用一个滚动容器：切换后回到顶部，避免从短页面返回长页面时停在页尾
  window.scrollTo(0, 0);
  const fn = document.getElementById('float-nav');
  if (fn) fn.hidden = true;
}
function showHome() { loadDecks(); loadGlobalStats(); loadWrongBookSummary(); loadExam(); loadGradingSettings(); loadGoal(); showView('view-home'); }
// 重触发轻量入场动画
function replayAnim(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// Hash 路由：#/ 首页 · #/deck/:id 词库 · #/study/:deckId/:mode[/:count] 学习
// 刷新/前进/后退/分享链接均可恢复对应视图
function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function leaveStudyCleanup() {
  cancelOptionKeys();
  cancelTraceKeys();
  cancelAdvance();
  cleanupHistoryKeys();
  stopMockTimer();
  state.historyPos = null;
  state.submitAction = null;
}

function route() {
  const h = location.hash || '#/';
  leaveStudyCleanup();
  // 离开模拟考时清理模式标记（刷新即退出，不恢复）
  if (state.mode === 'mock' && !/^#\/mock\//.test(h)) {
    state.mode = null;
  }
  // #/mock/:deckId 模拟考
  const mock = h.match(/^#\/mock\/(\d+)/);
  // #/wrong/:deckId 错词巩固
  const wrong = h.match(/^#\/wrong\/(\d+)/);
  // #/study/:deck/new[/:count] · #/study/:deck/review · #/study/:deck/free[/:scope][/:count]
  const study = h.match(/^#\/study\/(\d+)\/(new|review|free)(?:\/([a-z0-9]+))?(?:\/(\d+))?/);
  const deck = h.match(/^#\/deck\/(\d+)/);
  if (mock) enterMock(Number(mock[1]));
  else if (wrong) enterWrongBook(Number(wrong[1]));
  else if (study) {
    const [, deckId, mode, g3, g4] = study;
    if (mode === 'free') enterStudy(Number(deckId), 'free', null, g3, g4 ? Number(g4) : null);
    else enterStudy(Number(deckId), mode, g3 && /^\d+$/.test(g3) ? Number(g3) : null);
  }
  else {
    state.mode = null;
    if (deck) openDeckView(Number(deck[1])).catch((e) => { console.error('[openDeckView] 打开词库失败:', e); showToast('打开词库失败：' + e.message, 'error'); showHome(); });
    else showHome();
  }
}

// 需要真实加载词库的入口都走 navigate；openDeck 仅是导航包装
function openDeck(id) { navigate(`#/deck/${id}`); }

/* ---------- F. 全局统计 ---------- */
// 首页学习时长格式：0 → 0 分钟；<1 分钟；其余取整分钟
function fmtMinutes(ms) {
  if (!ms || ms <= 0) return '0 分钟';
  if (ms < 60000) return '<1 分钟';
  return `${Math.round(ms / 60000)} 分钟`;
}
// 完成页用时格式：X 分 Y 秒
function fmtElapsed(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(total / 60)} 分 ${total % 60} 秒`;
}

/* ---------- 评分方式（P0-2） ---------- */
async function loadGradingSettings() {
  try {
    state.grading = await api('/api/grading');
  } catch (_) {
    state.grading = { detailed: true, easyMs: 1200 };
  }
  renderGradingToggle();
}

function renderGradingToggle(root = document) {
  const btn = root.querySelector('#grading-toggle');
  if (!btn) return;
  const on = !!(state.grading && state.grading.detailed);
  btn.textContent = on ? '已开启' : '已关闭';
  btn.classList.toggle('active', on);
}

async function loadGlobalStats() {
  try {
    const s = await api('/api/stats/overview');
    $('#gs-streak').textContent = s.streak;
    $('#gs-today').textContent = `${s.today_new ?? 0} / ${s.today_reviewed ?? 0}`;
    $('#gs-days').textContent = s.total_days;
    $('#gs-reviews').textContent = s.total_reviews > 999 ? (s.total_reviews / 1000).toFixed(1) + 'k' : s.total_reviews;
    $('#gs-duration').textContent = fmtMinutes(s.today_duration_ms || 0);
    state.overview = s; // 今日新学/复习的唯一来源（P1-7 目标环也用它）
    renderGoalCard();
  } catch (_) { /* ignore */ }
}

/* ---------- 每日目标（P1-7）：展示与提醒，不截断队列 ---------- */
const GOAL_RING_CIRC = 2 * Math.PI * 26;
async function loadGoal() {
  try {
    state.goal = await api('/api/goal');
  } catch (_) {
    state.goal = null;
  }
  renderGoalCard();
}

async function ensureGoalLoaded() {
  if (state.goal === undefined) {
    try { state.goal = await api('/api/goal'); } catch (_) { state.goal = null; }
  }
  if (!state.overview) {
    try { state.overview = await api('/api/stats/overview'); } catch (_) { /* ignore */ }
  }
}

function setGoalRing(ringId, numId, doneId, value, target) {
  const ring = document.getElementById(ringId);
  const num = document.getElementById(numId);
  const done = document.getElementById(doneId);
  if (!ring || !num) return;
  const pct = target > 0 ? Math.min(1, value / target) : 0;
  ring.style.strokeDasharray = `${GOAL_RING_CIRC}`;
  ring.style.strokeDashoffset = `${GOAL_RING_CIRC * (1 - pct)}`;
  ring.classList.toggle('done', target > 0 && value >= target);
  num.textContent = `${value}/${target}`;
  if (done) done.hidden = !(target > 0 && value >= target);
}

function renderGoalCard() {
  const card = document.getElementById('goal-card');
  if (!card) return;
  if (state.goal === undefined) { card.hidden = true; return; } // 还没加载
  if (state.goal === null) { card.hidden = true; return; }      // 没设置目标
  card.hidden = false;
  const ov = state.overview || {};
  const todayNew = ov.today_new ?? 0;
  const todayReviewed = ov.today_reviewed ?? 0;
  setGoalRing('goal-new-ring', 'goal-new-num', 'goal-new-done', todayNew, state.goal.new);
  const reviewSvg = document.getElementById('goal-review-svg');
  const reviewNum = document.getElementById('goal-review-num');
  const reviewLabel = document.getElementById('goal-review-label');
  const reviewDone = document.getElementById('goal-review-done');
  if (!state.goal.review) {
    // 复习目标为 0 = 不限：不画进度环，只显示已复习数
    if (reviewSvg) reviewSvg.hidden = true;
    if (reviewNum) reviewNum.textContent = '不限';
    if (reviewLabel) reviewLabel.textContent = `已复习 ${todayReviewed}`;
    if (reviewDone) reviewDone.hidden = true;
  } else {
    if (reviewSvg) reviewSvg.hidden = false;
    if (reviewLabel) reviewLabel.textContent = '复习';
    setGoalRing('goal-review-ring', 'goal-review-num', 'goal-review-done', todayReviewed, state.goal.review);
  }
}

const goalSettingsBtn = document.getElementById('goal-settings-btn');
if (goalSettingsBtn) goalSettingsBtn.onclick = () => openSettings('goal');

/* ---------- 错词本：首页入口 ---------- */
// 首页错词本卡片：N = 全库 active 错词数（按 headword 去重，跨词库只算一次）
async function loadWrongBookSummary() {
  const card = $('#wrong-card');
  try {
    const data = await api('/api/wrong-book?status=active');
    if (!data.total) { card.hidden = true; return; }
    card.hidden = false;
    $('#wrong-count').textContent = data.total;
  } catch { card.hidden = true; }
}

$('#wrong-card').onclick = (e) => {
  if (e.target && e.target.closest && e.target.closest('button')) return;
  $('#wrong-go').click();
};
$('#wrong-card').onkeydown = (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#wrong-go').click(); }
};
$('#wrong-card').tabIndex = 0;

$('#wrong-go').onclick = async () => {
  try {
    const data = await api('/api/wrong-book?status=active');
    if (!data.total) { showToast('错词本已经清空了', 'info'); loadWrongBookSummary(); return; }
    const byDeck = (data.by_deck || []).filter((x) => x.n > 0);
    if (byDeck.length === 1) return navigate(`#/wrong/${byDeck[0].deck_id}`);
    const deckId = await showWrongDeckChooser(byDeck);
    if (deckId) navigate(`#/wrong/${deckId}`);
  } catch (e) { showToast(e.message, 'error'); }
};

// 多个词库都有错词时，让用户选一个词库去巩固
function showWrongDeckChooser(list) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:460px">
        <p class="modal-message">选择要巩固的词库</p>
        <div class="free-scopes">
          ${list.map((x) => `
            <button type="button" class="free-scope" data-id="${x.deck_id}">
              <b>${escapeHtml(x.deck_name)}</b><span class="muted">${x.n} 个错词</span>
            </button>`).join('')}
        </div>
        <div class="modal-actions"><button type="button" class="modal-btn cancel">取消</button></div>
      </div>`;
    document.body.appendChild(overlay);
    const done = (v) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    overlay.querySelectorAll('.free-scope').forEach((b) => { b.onclick = () => done(Number(b.dataset.id)); });
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
    window.addEventListener('keydown', onKey, true);
  });
}

// 词库页：今日学习/复习的具体单词
async function loadDeckToday(deckId) {
  const card = $('#deck-today-card');
  const newEl = $('#today-new-list');
  const revEl = $('#today-review-list');
  try {
    const t = await api(`/api/decks/${deckId}/today`);
    const render = (el, words) => {
      el.innerHTML = words.map((w) =>
        `<button class="word-chip" onclick="showWordDetail('${jsStr(w)}')">${escapeHtml(w)}</button>`
      ).join('');
    };
    render(newEl, t.new);
    render(revEl, t.reviewed);
  // 每日目标行（P1-7）：数字与首页/overview 同源
  await ensureGoalLoaded();
  const goalLine = document.getElementById('today-goal-line');
  if (goalLine) {
    if (state.goal) {
      const x = state.overview?.today_new ?? 0;
      const z = state.overview?.today_reviewed ?? 0;
      goalLine.textContent = `今日目标：新学 ${x}/${state.goal.new} · 复习 ${state.goal.review ? `${z}/${state.goal.review}` : `${z}（不限）`}`;
      goalLine.hidden = false;
    } else {
      goalLine.hidden = true;
    }
  }
  $('#today-new-title').innerHTML = t.new.length ? `${uiIcon('zap')} 本词库今日新学 ${t.new.length} 个单词` : '';
  $('#today-rev-title').innerHTML = t.reviewed.length ? `${uiIcon('repeat')} 本词库今日复习 ${t.reviewed.length} 个单词` : '';
    $('#today-empty').hidden = !!(t.new.length || t.reviewed.length);
    card.hidden = !(t.new.length || t.reviewed.length);
  } catch {
    card.hidden = true;
  }
}

/* ---------- decks ---------- */
let deckLoadSeq = 0;

function renderDeckSkeletons(list) {
  const widths = [140, 120, 160, 130];
  list.innerHTML = widths.map((w) => `
    <div class="card deck-item deck-skeleton" aria-hidden="true">
      <div class="deck-skel-left">
        <div class="deck-skel-bar" style="width:${w}px"></div>
        <div class="deck-skel-pill"></div>
      </div>
      <div class="deck-right">
        <div class="deck-skel-ring"></div>
      </div>
    </div>`).join('');
}

function setDeckLoading(active) {
  const wrap = $('#deck-list-wrap');
  const overlay = $('#deck-loading-overlay');
  if (wrap) wrap.classList.toggle('is-loading', active);
  if (overlay) overlay.hidden = !active;
}

function calcDeckProgress(d) {
  const learned = Number(d?.learned_words) || 0;
  const remaining = (Number(d?.new_words) || 0) + (Number(d?.new_missing_dict) || 0);
  const denom = learned + remaining;
  if (denom <= 0) return 0;
  if (remaining === 0) return 100;
  return Math.min(99, Math.round((learned / denom) * 100));
}

async function loadDecks() {
  const seq = ++deckLoadSeq;
  const list = $('#deck-list');
  const hadRealCards = list && list.querySelector('.deck-item:not(.deck-skeleton)');
  let delayTimer = null;

  if (!hadRealCards && list) {
    renderDeckSkeletons(list);
    setDeckLoading(true);
  } else {
    // 已有卡片时延迟 100ms 再浮现模糊进度条，避免快速刷新产生闪烁
    delayTimer = setTimeout(() => {
      if (seq === deckLoadSeq) setDeckLoading(true);
    }, 100);
  }

  try {
    await settlePendingReviews(); // 等未落库的复习提交完成，再取最新到期队列
    cleanStaleSession();
    const decks = await api('/api/decks');
    if (seq !== deckLoadSeq) return;
    const totalBadge = $('#deck-total-badge');
    if (totalBadge) totalBadge.textContent = `共 ${decks.length} 个`;
    const savedSession = readSavedSession();
    // 按最近预习/复习时间倒序排列（最新学过的词库排最前），未学过的按已学数与名称排后
    decks.sort((a, b) => {
      const ta = a.last_studied || '';
      const tb = b.last_studied || '';
      if (ta !== tb) return tb.localeCompare(ta);
      return (b.learned_words || 0) - (a.learned_words || 0) || a.name.localeCompare(b.name);
    });
    list.innerHTML = '';
    for (const d of decks) {
      // 有未完成的复习会话时，首页徽章与词库页按钮/进入后都用同一份"第 X/Y 题"口径
      const resumed = savedSession && savedSession.deckId === d.id && savedSession.mode === 'review'
        && savedSession.index < savedSession.questions.length ? savedSession : null;
      const badgeHtml = resumed
        ? `<span class="badge due">继续复习 · 第 ${resumed.index + 1}/${resumed.questions.length} 题</span>`
        : ((d.expected_review ?? d.due_words) > 0
          ? `<span class="badge due">${d.expected_review ?? d.due_words} 题待复习</span>`
          : '');
      const pct = calcDeckProgress(d);
      const div = document.createElement('div');
      div.className = 'card deck-item clickable';
      div.tabIndex = 0;
      div.title = '点击进入词库';
      div.innerHTML = `
        <h3>${escapeHtml(d.name)}
          <span class="badge">${d.total_words} 词</span>
          ${badgeHtml}
          ${!d.is_system ? `<button class="delete-deck" data-id="${d.id}" title="删除词库">删除</button>` : ''}
        </h3>
        <div class="deck-right">
          <div class="ring" style="--p:${pct}">
            <span>${pct}%</span>
          </div>
          <span class="deck-enter">${uiIcon('arrow-right')}</span>
        </div>`;
      div.onclick = () => openDeck(d.id);
      div.onkeydown = (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === div) {
          e.preventDefault();
          openDeck(d.id);
        }
      };
      const del = div.querySelector('.delete-deck');
      if (del) del.onclick = async (e) => {
        e.stopPropagation(); // 防止触发进入词库
        if (!(await showConfirm(`确定删除词库「${d.name}」及其全部学习记录？`, { okText: '删除', danger: true }))) return;
        await api(`/api/decks/${d.id}`, { method: 'DELETE' });
        showToast(`已删除「${d.name}」`, 'info');
        loadDecks();
      };
      list.appendChild(div);
    }
  } catch (e) {
    if (seq === deckLoadSeq) showToast('词库加载失败：' + e.message, 'error');
  } finally {
    if (delayTimer) clearTimeout(delayTimer);
    if (seq === deckLoadSeq) setDeckLoading(false);
  }
}

/* 新建词库弹窗：不依赖首页静态表单节点，缺失时也不会抛错 */
function openCreateDeckDialog() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" style="max-width:420px">
      <p class="modal-message">新建词库</p>
      <input type="text" id="modal-deck-name" class="modal-input" placeholder="词库名称，如：高考词汇" autocomplete="off" style="margin-top:12px">
      <div class="modal-actions">
        <button type="button" class="modal-btn cancel">取消</button>
        <button type="button" class="modal-btn ok primary">创建</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const input = overlay.querySelector('#modal-deck-name');
  const okBtn = overlay.querySelector('.modal-btn.ok');
  const cancelBtn = overlay.querySelector('.modal-btn.cancel');
  let submitting = false;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
  };

  const submit = async () => {
    if (submitting) return;
    const name = input.value.trim();
    if (!name) {
      showToast('请输入词库名称', 'error');
      input.focus();
      return;
    }
    // 提交中禁用按钮，防止连点重复创建
    submitting = true;
    okBtn.disabled = true;
    cancelBtn.disabled = true;
    okBtn.textContent = '创建中…';
    try {
      await api('/api/decks', { method: 'POST', body: JSON.stringify({ name }) });
      close();
      showToast(`已创建「${name}」`, 'success');
      loadDecks();
    } catch (e) {
      submitting = false;
      okBtn.disabled = false;
      cancelBtn.disabled = false;
      okBtn.textContent = '创建';
      showToast(e.message, 'error');
      if (!closed) input.focus();
    }
  };

  const onKey = (e) => {
    if (e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };

  cancelBtn.onclick = close;
  okBtn.onclick = submit;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  window.addEventListener('keydown', onKey, true);
  setTimeout(() => { if (!closed) { input.focus(); input.select(); } }, 30);
}

const openCreateDeckBtn = $('#open-create-deck');
if (openCreateDeckBtn) openCreateDeckBtn.onclick = openCreateDeckDialog;

$('#import-backup').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (settingsOverlay && typeof settingsOverlay._close === 'function') settingsOverlay._close();
  if (!(await showConfirm(`从「${file.name}」恢复数据？\n现有进度不会被覆盖，只会补全缺失的单词和进度。`, { okText: '导入' }))) return;
  try {
    const csv = await file.text();
    const r = await api('/api/import/csv', { method: 'POST', body: JSON.stringify({ csv }) });
    showToast(`导入完成：新建 ${r.decks_created} 个词库、${r.words_added} 个单词，恢复 ${r.cards_updated} 条进度，补全 ${r.definitions_filled} 条释义`, 'success');
    loadDecks();
    loadGlobalStats();
  } catch (err) {
    showToast('导入失败：' + err.message, 'error');
  }
};

/* ---------- 完整备份 / 恢复（JSON，P1-6） ---------- */
// 恢复方式选择弹窗：展示备份统计 + 冲突预览，返回 'merge' | 'replace' | null
function showRestoreDialog(info) {
  return new Promise((resolve) => {
    const c = info.counts || {};
    const cf = info.conflicts || {};
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:540px">
        <p class="modal-message">恢复备份</p>
        <p class="q-hint" style="font-size:13px;margin-top:6px">备份包含 ${c.decks ?? 0} 个词库 / ${c.words ?? 0} 个单词 / ${c.cards ?? 0} 张卡片 / ${c.review_log ?? 0} 条复习记录${c.wrong_book ? ` / ${c.wrong_book} 个错词` : ''}。</p>
        <p class="muted" style="font-size:12px">本地已存在：同名词库 ${cf.same_deck_names ?? 0} 个、同名单词 ${cf.existing_words ?? 0} 个、已有卡片 ${cf.existing_cards ?? 0} 张、重复复习记录 ${cf.duplicate_reviews ?? 0} 条。</p>
        <p class="q-hint" style="font-size:13px;margin-top:12px"><b>合并导入</b>：保留现有数据，补充缺失部分（推荐）。<br><b>覆盖恢复</b>：清空本地数据后按备份还原。</p>
        <div class="modal-actions" style="flex-wrap:wrap">
          <button type="button" class="modal-btn cancel">取消</button>
          <button type="button" class="modal-btn" data-mode="replace">覆盖恢复</button>
          <button type="button" class="modal-btn ok primary" data-mode="merge">合并导入</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const done = (v) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    window.addEventListener('keydown', onKey, true);
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => done(b.dataset.mode); });
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
  });
}

$('#restore-backup').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (settingsOverlay && typeof settingsOverlay._close === 'function') settingsOverlay._close();
  if (file.size > 50 * 1024 * 1024) {
    return showToast('备份文件超过 50MB，请拆分备份或改用 sqlite3 数据库备份', 'error');
  }
  let payload;
  try { payload = JSON.parse(await file.text()); }
  catch (_) { return showToast('不是有效的 JSON 备份文件', 'error'); }
  try {
    const info = await api('/api/backup/preview', { method: 'POST', body: JSON.stringify(payload) });
    if (!info.ok) return showToast(info.error || '备份文件校验失败', 'error');
    const mode = await showRestoreDialog(info);
    if (!mode) return;
    const r = await api(`/api/backup/import?mode=${mode}`, { method: 'POST', body: JSON.stringify(payload) });
    if (mode === 'replace') clearSession();
    showToast(`已${mode === 'replace' ? '覆盖恢复' : '合并导入'}`, 'success');
    loadDecks(); loadGlobalStats(); loadWrongBookSummary(); loadExam(); loadGradingSettings(); loadGoal();
  } catch (err) {
    showToast('恢复失败：' + err.message, 'error');
  }
};

/* ---------- deck detail ---------- */
function applyDeckHeader(d) {
  const id = d.id;
  state.currentDeckIsSystem = !!d.is_system;
  state.dueCount = d.due_words || 0;
  // 按钮区：到期复习优先（FSRS 节奏）；有到期词时不显示自由复习，
  // 复习清零后它才会出现；有未完成会话时主按钮变"继续学习"（原题原进度）
  // 注意：错词巩固会话（mode='wrong'）不跨刷新恢复，这里只认 new/review 两种会话
  const savedAll = getSavedSession(id);
  const saved = savedAll && (savedAll.mode === 'new' || savedAll.mode === 'review') ? savedAll : null;
  // 注意：这里必须是「会话对象或 null」，不能写成布尔值——renderDeckStats 需要读 questions.length
  const savedReview = saved && saved.mode === 'review' ? saved : null;
  const savedNew = saved && saved.mode === 'new' ? saved : null;
  const reviewBtn = $('#start-review');
  const startBtn = $('#start-study');
  const restartBtn = $('#restart-study');
  const mockBtn = $('#start-mock');

  const expectQ = d.expected_review ?? state.dueCount;
  // 有待复习题（含"到期词为 0 但有星标加练"）就显示复习按钮
  const hasReviewWork = expectQ > 0 || state.dueCount > 0 || !!savedReview;
  reviewBtn.hidden = !hasReviewWork;
  reviewBtn.classList.toggle('primary', hasReviewWork);
  startBtn.classList.toggle('primary', !hasReviewWork);
  if (mockBtn) mockBtn.hidden = !(d.learned_words > 0);

  if (savedReview) {
    reviewBtn.innerHTML = `${uiIcon('repeat')} 继续复习（第 ${saved.index + 1}/${saved.questions.length} 题）`;
    reviewBtn.dataset.resume = '1';
  } else {
    reviewBtn.innerHTML = `${uiIcon('repeat')} 复习（${expectQ} 题）`;
    reviewBtn.dataset.resume = '';
    reviewBtn.dataset.expect = String(expectQ);
    if (hasReviewWork) {
      api(`/api/decks/${id}/quiz?mode=review&preview=1`)
        .then((pv) => {
          // 守卫：已切换到别的词库/已变成"继续复习"/按钮已隐藏时，丢弃过期回调（防串词库数字）
          if (state.currentDeck !== id || reviewBtn.dataset.resume === '1' || reviewBtn.hidden) return;
          reviewBtn.innerHTML = `${uiIcon('repeat')} 复习（${pv.count} 题）`;
          reviewBtn.dataset.expect = String(pv.count);
          if (pv.count === 0) {
            // 有到期词但一道题都组不出来（极端边界）：隐藏复习按钮，交给自由复习，主按钮回落到新词学习
            reviewBtn.hidden = true;
            reviewBtn.classList.remove('primary');
            startBtn.classList.add('primary');
            $('#start-free').hidden = false;
          }
          // 统计行的"预计题数"同步校正为真实队列长度，避免与按钮数字不一致
          renderDeckStats({ ...d, expected_review: pv.count });
        })
        .catch(() => {}); // 预览失败保留 /api/decks 的值
    }
  }
  $('#start-free').hidden = hasReviewWork;

  // 学习按钮：有未完成的新词会话时原地变"继续学习"
  if (savedNew) {
    startBtn.innerHTML = `${uiIcon('play')} 继续学习（第 ${saved.index + 1}/${saved.questions.length} 题）`;
    startBtn.dataset.resume = '1';
  } else {
    startBtn.innerHTML = `${uiIcon('play')} 学习新词`;
    startBtn.dataset.resume = '';
  }
  restartBtn.hidden = !saved;
  restartBtn.dataset.mode = saved ? (saved.mode === 'review' ? 'review' : 'new') : '';
  // 已学（含跨词库同步）与本库真正复习过的分开呈现，避免数字虚高的误解
  renderDeckStats(d, savedReview);
}

async function refreshDeckHeaderStats(deckId) {
  try {
    const decks = await api('/api/decks');
    const d = decks.find((x) => x.id === deckId);
    if (!d || state.currentDeck !== deckId) return;
    applyDeckHeader(d);
    loadDeckWrongCount(deckId);
  } catch { /* ignore */ }
}

async function openDeckView(id) {
  await settlePendingReviews(); // 与首页同源：先等复习提交落库，再取当前队列
  cleanStaleSession();
  const decks = await api('/api/decks');
  const d = decks.find((x) => x.id === id);
  if (!d) { showToast('词库不存在', 'error'); return showHome(); }
  state.currentDeck = id;
  state.currentDeckIsSystem = !!d.is_system;
  $('#deck-title').innerHTML = d.is_system
    ? `${escapeHtml(d.name)} <span class="badge">系统词库</span>`
    : escapeHtml(d.name);
  $('#import-card').hidden = !!d.is_system;
  $('#rename-deck').hidden = !!d.is_system;
  resetImportOcrState();
  // 每次进入词库，词表筛选、字母与搜索重置
  document.querySelectorAll('#word-filters .filter-btn')
    .forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
  document.querySelectorAll('#letter-filters .letter-btn')
    .forEach((b) => b.classList.toggle('active', b.dataset.letter === ''));
  state.wordSearch = '';
  state.wordPageLimit = 100;
  const searchInput = $('#word-search');
  const searchClear = $('#word-search-clear');
  if (searchInput) searchInput.value = '';
  if (searchClear) searchClear.hidden = true;

  loadDeckToday(id);
  const wrongBtn = $('#start-wrong');
  wrongBtn.hidden = true; // 先隐藏，等本库错词数回来再决定
  wrongBtn.innerHTML = `${uiIcon('x-circle')} 错词巩固`;
  loadDeckWrongCount(id);

  applyDeckHeader(d);

  try {
    await loadWords(id);
  } catch (e) {
    // 词表异常不应让整个词库页打不开：保留词库/学习入口，提示后继续
    console.error('[openDeckView] 词表加载失败:', e);
    showToast('单词列表加载失败：' + e.message, 'error');
  }
  loadDeckCharts(id);
  showView('view-deck');
}

// 词库页「错词巩固（N）」按钮：N 与该库错词队列同源（active + 可练习卡）
async function loadDeckWrongCount(deckId) {
  const btn = $('#start-wrong');
  if (!btn) return;
  try {
    const data = await api(`/api/wrong-book?status=active&deck_id=${deckId}`);
    if (state.currentDeck !== deckId) return; // 快速切词库时丢弃过期回调
    if (!data.total) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.innerHTML = `${uiIcon('x-circle')} 错词巩固（${data.total}）`;
  } catch { btn.hidden = true; }
}

$('#start-wrong').onclick = () => {
  if (state.currentDeck) navigate(`#/wrong/${state.currentDeck}`);
};

function syncStarredFromQuestions(questions) {
  if (!Array.isArray(questions)) return;
  for (const q of questions) {
    if (!q || !q.card_id || typeof q.starred !== 'boolean') continue;
    if (q.starred) state.starred.add(q.card_id);
    else state.starred.delete(q.card_id);
  }
}

// 进入错词巩固：#/wrong/:deckId（复用学习视图与答题流程；评分照常提交）
async function enterWrongBook(deckId) {
  state.currentDeck = deckId;
  try {
    await settlePendingReviews();
    const data = await api(`/api/wrong-book/quiz?deck_id=${deckId}&count=30`);
    if (!data.questions.length) {
      showToast('这个词库暂时没有可巩固的错词', 'info');
      return openDeck(deckId);
    }
    state.mode = 'wrong';
    state.free = false;
    state.scope = null;
    state.questions = data.questions;
    syncStarredFromQuestions(state.questions);
    state.index = 0;
    state.correctCount = 0;
    state.totalAttempts = 0;
    state.wrongList = [];
    state.history = [];
    state.historyPos = null;
    state.answeredCurrent = false;
    state.sessionStartedAt = Date.now();
    if (studyTimer) studyTimer.startSession([]);
    $('#study-back').innerHTML = `${uiIcon('x-circle')} 结束巩固`;
    showView('view-study');
    renderQuestion();
  } catch (e) {
    showToast('无法开始错词巩固：' + e.message, 'error');
    openDeck(deckId);
  }
}

async function loadWords(deckId) {
  const words = await api(`/api/decks/${deckId}/words`);
  state.deckWords = words;
  state.deckWordsDeckId = deckId;
  state.starred = new Set(words.filter((w) => w.starred).map((w) => w.card_id));
  renderWordTable();
}

function renderWordTable() {
  const words = state.deckWords || [];
  const tbody = $('#word-table tbody');
  const filter = $('#word-filters .active')?.dataset.filter || 'all';
  const letter = $('#letter-filters .active')?.dataset.letter || '';
  const query = (state.wordSearch || '').trim().toLowerCase();
  const now = new Date().toLocaleString('sv-SE').replace('T', ' ');
  const today = now.slice(0, 10);

  // 排序：待复习 → 不熟 → 新词 → 已学（按到期时间）→ 已移出
  const rank = (w) => {
    if (w.suspended) return 4;
    if (w.starred || (w.lapses >= 2 && w.repetitions > 0)) return 0;
    if (!w.repetitions) return 1;
    return w.due_date && w.due_date.slice(0, 10) <= today ? -1 : 2;
  };
  const sorted = [...words].sort((a, b) => rank(a) - rank(b) || a.headword.localeCompare(b.headword));

  const matched = [];
  for (const w of sorted) {
    if (query && !w.headword.toLowerCase().includes(query)) continue;
    if (letter && !w.headword.startsWith(letter)) continue;
    // 「缺释义」筛选：独立于学习状态的维度
    if (filter === 'nodict' && w.has_dict) continue;
    let status;
    let cat;
    if (w.suspended) { status = '已移出学习'; cat = 'suspended'; }
    else if (w.starred) { status = `${uiIcon('star', true)} 标记不熟${w.lapses ? ` · 错 ${w.lapses} 次` : ''}`; cat = 'starred'; }
    else if (w.lapses >= 2) { status = `不熟 · 错 ${w.lapses} 次`; cat = 'shaky'; }
    else if (!w.repetitions) { status = '新词'; cat = 'new'; }
    else {
      const dueSoon = w.due_date && w.due_date.slice(0, 10) <= today;
      cat = dueSoon ? 'due' : 'learned';
      status = dueSoon ? '待复习' : `已学 · 下次 ${w.due_date?.slice(0, 10)}`;
    }
    if (filter !== 'all' && filter !== 'nodict' && filter !== cat) continue;
    matched.push({ w, status });
  }

  const limit = Math.max(100, state.wordPageLimit || 100);
  const shown = matched.slice(0, limit);
  const frag = document.createDocumentFragment();
  if (!shown.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td colspan="3" class="muted center" style="padding:24px 12px">没有符合条件的单词</td>';
    frag.appendChild(tr);
  }
  for (const { w, status } of shown) {
    const tr = document.createElement('tr');
    const missingBadge = !w.has_dict
      ? ` <span class="badge warn-badge" data-w="${escapeHtml(w.headword)}" data-id="${w.id}" title="点击查询释义">缺释义</span>`
      : '';
    const deleteBtnHtml = !state.currentDeckIsSystem
      ? `<button class="delete-word" data-id="${w.id}" title="从本词库删除该单词">删除</button>`
      : '';
    tr.innerHTML = `
      <td style="${w.suspended ? 'opacity:0.45' : ''}">
        <span class="word-click">${w.starred ? uiIcon('star', true) + ' ' : ''}${escapeHtml(w.headword)}</span>${missingBadge}
      </td>
      <td class="muted">${status}</td>
      <td class="word-actions"><button class="suspend-word" data-card="${w.card_id}" data-suspended="${w.suspended ? 1 : 0}">${w.suspended ? uiIcon('rotate-ccw') + ' 恢复' : uiIcon('x') + ' 移出'}</button>${deleteBtnHtml}</td>`;
    tr.querySelector('.word-click').onclick = () => showWordDetail(w.headword);
    const badge = tr.querySelector('.warn-badge');
    if (badge) badge.onclick = async () => {
      // 先尝试联网查询；查不到再让用户手动补充
      badge.textContent = '查询中…';
      try {
        const r = await api(`/api/words/${badge.dataset.id}/lookup-online`, { method: 'POST' });
        showToast(`已联网查到「${badge.dataset.w}」的释义`, 'success');
        await loadWords(state.currentDeck);
        refreshDeckHeaderStats(state.currentDeck);
        return r;
      } catch (_) { /* 落到手动补充 */ }
      badge.textContent = '缺释义';
      const tran = await showEditDialog(
        `未能联网查到「${badge.dataset.w}」，请手动补充中文释义（每行一条，如 n. 苹果）`, '');
      if (tran === null || !tran.trim()) return;
      try {
        await api(`/api/words/${badge.dataset.id}/translation`, {
          method: 'PUT',
          body: JSON.stringify({ translation: tran.trim() }),
        });
        showToast('释义已补充', 'success');
        await loadWords(state.currentDeck);
        refreshDeckHeaderStats(state.currentDeck);
      } catch (e) { showToast(e.message, 'error'); }
    };
    tr.querySelector('.suspend-word').onclick = async (e) => {
      const btn = e.currentTarget;
      const next = btn.dataset.suspended === '1' ? 0 : 1;
      btn.disabled = true;
      try {
        await api(`/api/cards/${btn.dataset.card}/suspend`, {
          method: 'POST',
          body: JSON.stringify({ suspended: next }),
        });
        w.suspended = next;
        renderWordTable();
        refreshDeckHeaderStats(state.currentDeck);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, 'error');
      }
    };
    const delWordBtn = tr.querySelector('.delete-word');
    if (delWordBtn) delWordBtn.onclick = async () => {
      if (!(await showConfirm(`确定从当前词库删除「${w.headword}」及其在本词库的学习记录？`, { okText: '删除', danger: true }))) return;
      delWordBtn.disabled = true;
      try {
        await api(`/api/words/${w.id}`, { method: 'DELETE' });
        state.deckWords = (state.deckWords || []).filter((item) => item.id !== w.id);
        state.starred.delete(w.card_id);
        const saved = readSavedSession();
        if (saved && saved.deckId === state.currentDeck && Array.isArray(saved.questions)) {
          const origIdx = Number(saved.index) || 0;
          let removedBefore = 0;
          const nextQ = saved.questions.filter((q, idx) => {
            const remove = q && q.word_id === w.id;
            if (remove && idx < origIdx) removedBefore++;
            return !remove;
          });
          if (!nextQ.length || origIdx - removedBefore >= nextQ.length) {
            clearSession();
          } else if (nextQ.length !== saved.questions.length) {
            saved.questions = nextQ;
            saved.index = origIdx - removedBefore;
            localStorage.setItem(SESSION_KEY, JSON.stringify(saved));
          }
        }
        renderWordTable();
        refreshDeckHeaderStats(state.currentDeck);
        showToast(`已删除「${w.headword}」`, 'info');
      } catch (err) {
        delWordBtn.disabled = false;
        showToast(err.message, 'error');
      }
    };
    frag.appendChild(tr);
  }
  tbody.innerHTML = '';
  tbody.appendChild(frag);

  const countBadge = $('#word-count-badge');
  if (countBadge) {
    if (!words.length) countBadge.textContent = '';
    else if (matched.length < words.length) countBadge.textContent = `（${matched.length} / ${words.length} 词）`;
    else countBadge.textContent = `（${words.length} 词）`;
  }
  const moreWrap = $('#word-table-more');
  const moreBtn = $('#word-load-more');
  if (moreWrap && moreBtn) {
    const rest = matched.length - shown.length;
    moreWrap.hidden = rest <= 0;
    if (rest > 0) moreBtn.textContent = `加载更多（还有 ${rest} 词）`;
  }

  // 「缺释义」筛选按钮：仅当本词库存在缺释义的词时显示，并附数量
  const nodictBtn = document.querySelector('#word-filters .filter-btn[data-filter="nodict"]');
  if (nodictBtn) {
    const missing = words.filter((w) => !w.has_dict).length;
    nodictBtn.hidden = missing === 0;
    nodictBtn.textContent = missing ? `缺释义 ${missing}` : '缺释义';
  }
}

let importOcrState = null;

function resetImportOcrState() {
  importOcrState = null;
  const bar = $('#import-ocr-bar');
  const raw = $('#import-ocr-raw');
  const imgInput = $('#import-image');
  if (bar) bar.hidden = true;
  if (raw) { raw.hidden = true; raw.textContent = ''; }
  if (imgInput) imgInput.value = '';
  const toggleBtn = $('#import-ocr-toggle-raw');
  if (toggleBtn) toggleBtn.textContent = '查看识别原文';
  const fileInput = $('#import-file');
  const statusEl = $('#import-file-name');
  if (statusEl && (!fileInput || !fileInput.files.length)) {
    statusEl.textContent = '未选择文件';
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i.test(file.name || '');
}

function parseImportLines(text) {
  return String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function mergeWordsIntoTextarea(newWords) {
  const ta = $('#import-text');
  const existing = parseImportLines(ta.value);
  const seen = new Set(existing.map((w) => w.toLowerCase()));
  let added = 0;
  for (const w of newWords) {
    const key = w.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      existing.push(w);
      added++;
    }
  }
  ta.value = existing.join('\n');
  return added;
}

function renderImportOcrBar() {
  const bar = $('#import-ocr-bar');
  const summary = $('#import-ocr-summary');
  const reopenBtn = $('#import-ocr-reopen');
  const rawEl = $('#import-ocr-raw');
  if (!bar || !importOcrState || !importOcrState.pages?.length) {
    if (bar) bar.hidden = true;
    return;
  }
  const pages = importOcrState.pages;
  const totalBoxes = pages.reduce((s, p) => s + p.boxes.length, 0);
  const selectedWords = window.OcrSelect.collectSelectedWords(pages);
  bar.hidden = false;
  if (totalBoxes === 0) {
    summary.textContent = `已扫描 ${pages.length} 张图片，未识别到可选英文单词`;
  } else if (selectedWords.length > 0) {
    summary.textContent = `已扫描 ${pages.length} 张图片（共 ${totalBoxes} 处候选），当前已选 ${selectedWords.length} 个单词`;
  } else {
    summary.textContent = `已扫描 ${pages.length} 张图片（共 ${totalBoxes} 处候选），尚未选词`;
  }
  if (reopenBtn) reopenBtn.hidden = totalBoxes === 0;
  if (rawEl) {
    rawEl.textContent = pages.map((p) => p.rawText).filter(Boolean).join('\n---\n') || '（未识别到文本内容）';
  }
}

function formatImportToast(r) {
  const missing = r.missing || [];
  const filled = r.auto_filled || 0;
  if (missing.length) {
    const shown = missing.slice(0, 5).join('、') + (missing.length > 5 ? ` 等 ${missing.length} 个` : '');
    const filledPart = filled ? `（已自动补全 ${filled} 词释义）` : '';
    return { text: `导入 ${r.imported} 词${filledPart}，${missing.length} 词未查到释义：${shown}`, type: 'error' };
  }
  if (filled > 0) {
    return { text: `成功导入 ${r.imported} 个单词（已自动联网补全 ${filled} 个释义）`, type: 'success' };
  }
  return { text: `成功导入 ${r.imported} 个单词`, type: 'success' };
}

async function importWordsToCurrentDeck(words) {
  const r = await api(`/api/decks/${state.currentDeck}/words`, {
    method: 'POST',
    body: JSON.stringify({ words }),
  });
  const msg = formatImportToast(r);
  showToast(msg.text, msg.type);
  $('#import-text').value = '';
  $('#import-file').value = '';
  $('#import-file-name').textContent = '未选择文件';
  resetImportOcrState();
  openDeck(state.currentDeck);
}

// 可视化 OCR 选词弹窗：居中卡片展示原图 + 逐词高亮框，支持点击切换、拖动框选多选与“仅看图片（125%）”放大
function openOcrPickerModal(pages, startPageIdx = 0) {
  if (!pages || !pages.length) return;
  const OCR_BASE_WIDTH = 680; // 类似 Word 100% 页面阅读宽度，125% 约为 850px
  let currentIdx = Math.max(0, Math.min(startPageIdx, pages.length - 1));
  let zoom = 100;
  let zoomBeforeImageOnly = 100;
  let imageOnly = false;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay ocr-overlay';
  overlay.innerHTML = `
    <div class="modal-card ocr-modal" id="ocr-modal-card" role="dialog" aria-modal="true" aria-label="图片选词">
      <div class="ocr-modal-head">
        <div class="ocr-modal-title-wrap">
          <h3 class="ocr-modal-title">在图片中选择要导入的单词</h3>
          <span class="muted" id="ocr-modal-meta" style="font-size:13px"></span>
        </div>
        <button type="button" class="ocr-modal-close" id="ocr-modal-close" title="关闭 (Esc)">×</button>
      </div>
      <div class="ocr-page-tabs" id="ocr-page-tabs" hidden></div>
      <div class="ocr-modal-toolbar">
        <span class="ocr-toolbar-hint">点击单词选中/取消 · 按住左键拖动框选多选（框选已选词可取消）</span>
        <div class="ocr-toolbar-btns">
          <button type="button" class="filter-btn" id="ocr-zoom-out" title="缩小">−</button>
          <span class="ocr-zoom-val" id="ocr-zoom-val">100%</span>
          <button type="button" class="filter-btn" id="ocr-zoom-in" title="放大">+</button>
          <button type="button" class="filter-btn" id="ocr-zoom-fit" title="恢复 100%">适应</button>
          <button type="button" class="filter-btn" id="ocr-image-only-btn" title="隐藏工具栏，仅保留整屏图片">${uiIcon('maximize')} 仅看图片</button>
          <button type="button" class="filter-btn" id="ocr-select-all">全选本图</button>
          <button type="button" class="filter-btn" id="ocr-select-invert">反选</button>
          <button type="button" class="filter-btn" id="ocr-select-clear">清空本图</button>
        </div>
      </div>
      <div class="ocr-stage-viewport" id="ocr-stage-viewport">
        <div class="ocr-stage-canvas" id="ocr-stage-canvas">
          <img class="ocr-stage-img" id="ocr-stage-img" alt="OCR 扫描图片" draggable="false">
          <div class="ocr-boxes-layer" id="ocr-boxes-layer"></div>
          <div class="ocr-marquee" id="ocr-marquee" hidden></div>
        </div>
      </div>
      <div class="ocr-modal-footer">
        <div class="ocr-selected-strip" id="ocr-selected-strip"></div>
        <div class="ocr-footer-row">
          <span class="ocr-hover-hint" id="ocr-hover-hint">悬停单词可预览释义</span>
          <div class="ocr-footer-actions">
            <button type="button" class="filter-btn" id="ocr-cancel">取消</button>
            <button type="button" class="filter-btn" id="ocr-fill-input" disabled>填入输入框 (0)</button>
            <button type="button" class="primary" id="ocr-import-now" disabled>直接导入词库 (0)</button>
          </div>
        </div>
      </div>
      <div class="ocr-image-only-bar" id="ocr-image-only-bar" hidden>
        <span class="muted" id="ocr-float-count">已选 0 词</span>
        <button type="button" class="filter-btn" id="ocr-float-zoom-out" title="缩小">−</button>
        <span class="ocr-zoom-val" id="ocr-float-zoom-val">125%</span>
        <button type="button" class="filter-btn" id="ocr-float-zoom-in" title="放大">+</button>
        <button type="button" class="primary" id="ocr-exit-image-only">退出 (Esc)</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const modalCardEl = overlay.querySelector('#ocr-modal-card');
  const metaEl = overlay.querySelector('#ocr-modal-meta');
  const tabsEl = overlay.querySelector('#ocr-page-tabs');
  const canvasEl = overlay.querySelector('#ocr-stage-canvas');
  const imgEl = overlay.querySelector('#ocr-stage-img');
  const boxesEl = overlay.querySelector('#ocr-boxes-layer');
  const marqueeEl = overlay.querySelector('#ocr-marquee');
  const stripEl = overlay.querySelector('#ocr-selected-strip');
  const hoverEl = overlay.querySelector('#ocr-hover-hint');
  const zoomValEl = overlay.querySelector('#ocr-zoom-val');
  const fillBtn = overlay.querySelector('#ocr-fill-input');
  const importNowBtn = overlay.querySelector('#ocr-import-now');
  const imageOnlyBar = overlay.querySelector('#ocr-image-only-bar');
  const floatCountEl = overlay.querySelector('#ocr-float-count');
  const floatZoomValEl = overlay.querySelector('#ocr-float-zoom-val');

  function updateZoom(nextZoom) {
    zoom = Math.max(75, Math.min(200, nextZoom));
    zoomValEl.textContent = `${zoom}%`;
    if (floatZoomValEl) floatZoomValEl.textContent = `${zoom}%`;
    canvasEl.style.width = `${Math.round((OCR_BASE_WIDTH * zoom) / 100)}px`;
    canvasEl.style.maxWidth = zoom <= 100 ? '100%' : 'none';
  }

  const setImageOnly = (flag) => {
    const next = Boolean(flag);
    if (next === imageOnly) return;
    imageOnly = next;
    modalCardEl.classList.toggle('image-only', imageOnly);
    imageOnlyBar.hidden = !imageOnly;
    if (imageOnly) {
      zoomBeforeImageOnly = zoom;
      updateZoom(125); // 对齐 Word 125% 舒适阅读宽度，不铺满整屏
    } else {
      updateZoom(zoomBeforeImageOnly);
    }
  };

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    renderImportOcrBar();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (imageOnly) setImageOnly(false);
      else close();
    }
  };
  window.addEventListener('keydown', onKey);
  overlay.querySelector('#ocr-modal-close').onclick = close;
  overlay.querySelector('#ocr-cancel').onclick = close;
  overlay.querySelector('#ocr-image-only-btn').onclick = () => setImageOnly(true);
  overlay.querySelector('#ocr-exit-image-only').onclick = () => setImageOnly(false);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  updateZoom(100);
  overlay.querySelector('#ocr-zoom-out').onclick = () => updateZoom(zoom - 25);
  overlay.querySelector('#ocr-zoom-in').onclick = () => updateZoom(zoom + 25);
  overlay.querySelector('#ocr-zoom-fit').onclick = () => updateZoom(100);
  overlay.querySelector('#ocr-float-zoom-out').onclick = () => updateZoom(zoom - 25);
  overlay.querySelector('#ocr-float-zoom-in').onclick = () => updateZoom(zoom + 25);

  function renderTabs() {
    if (pages.length <= 1) {
      tabsEl.hidden = true;
      return;
    }
    tabsEl.hidden = false;
    tabsEl.innerHTML = pages.map((p, idx) => {
      const n = p.selectedIds.size;
      return `<button type="button" class="filter-btn${idx === currentIdx ? ' active' : ''}" data-page="${idx}">第 ${idx + 1} 张（已选 ${n}/${p.boxes.length}）</button>`;
    }).join('');
    tabsEl.querySelectorAll('button[data-page]').forEach((btn) => {
      btn.onclick = () => {
        currentIdx = Number(btn.dataset.page);
        renderCurrentPage();
      };
    });
  }

  function renderSelectionUi() {
    const page = pages[currentIdx];
    boxesEl.querySelectorAll('.ocr-word-box').forEach((el) => {
      const id = Number(el.dataset.boxId);
      el.classList.toggle('selected', page.selectedIds.has(id));
    });
    renderTabs();

    const selectedWords = window.OcrSelect.collectSelectedWords(pages);
    const n = selectedWords.length;
    fillBtn.disabled = n === 0;
    importNowBtn.disabled = n === 0;
    fillBtn.textContent = `填入输入框 (${n})`;
    importNowBtn.textContent = `直接导入词库 (${n})`;
    if (floatCountEl) floatCountEl.textContent = `已选 ${n} 词`;

    if (!n) {
      stripEl.innerHTML = '<span class="muted">尚未选择单词：点击图片中的词框，或按住鼠标拖动框选</span>';
    } else {
      stripEl.innerHTML = `<span class="muted" style="margin-right:4px">已选 ${n} 词：</span>` + selectedWords.map((w) =>
        `<span class="ocr-chip">${escapeHtml(w)}<button type="button" class="ocr-chip-del" data-word="${escapeHtml(w)}" title="移除">×</button></span>`
      ).join('');
      stripEl.querySelectorAll('.ocr-chip-del').forEach((btn) => {
        btn.onclick = () => {
          const targetWord = btn.dataset.word;
          for (const p of pages) {
            for (const b of p.boxes) {
              if (b.word === targetWord) p.selectedIds.delete(b.id);
            }
          }
          renderSelectionUi();
        };
      });
    }
  }

  function renderCurrentPage() {
    const page = pages[currentIdx];
    metaEl.textContent = pages.length > 1
      ? `第 ${currentIdx + 1}/${pages.length} 张 · ${page.name} · 识别到 ${page.boxes.length} 处候选词`
      : `${page.name} · 识别到 ${page.boxes.length} 处候选词`;
    imgEl.src = page.dataUrl;
    boxesEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const b of page.boxes) {
      const el = document.createElement('div');
      el.className = 'ocr-word-box' + (page.selectedIds.has(b.id) ? ' selected' : '');
      el.dataset.boxId = String(b.id);
      el.style.left = `${(b.box.x * 100).toFixed(3)}%`;
      el.style.top = `${(b.box.y * 100).toFixed(3)}%`;
      el.style.width = `${(b.box.w * 100).toFixed(3)}%`;
      el.style.height = `${(b.box.h * 100).toFixed(3)}%`;
      const hint = b.translation ? `${b.word} · ${b.translation}` : `${b.word}（导入时将自动联网查词）`;
      el.title = hint;
      el.addEventListener('pointerenter', () => { hoverEl.textContent = hint; });
      frag.appendChild(el);
    }
    boxesEl.appendChild(frag);
    renderSelectionUi();
  }

  overlay.querySelector('#ocr-select-all').onclick = () => {
    const page = pages[currentIdx];
    for (const b of page.boxes) page.selectedIds.add(b.id);
    renderSelectionUi();
  };
  overlay.querySelector('#ocr-select-invert').onclick = () => {
    const page = pages[currentIdx];
    for (const b of page.boxes) {
      if (page.selectedIds.has(b.id)) page.selectedIds.delete(b.id);
      else page.selectedIds.add(b.id);
    }
    renderSelectionUi();
  };
  overlay.querySelector('#ocr-select-clear').onclick = () => {
    pages[currentIdx].selectedIds.clear();
    renderSelectionUi();
  };

  // 点击单选 + 拖动框选多选（支持从空白处或词框上直接拖动）
  canvasEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const page = pages[currentIdx];
    const rect = canvasEl.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const startY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const startBoxEl = e.target.closest('.ocr-word-box');
    const startBoxId = startBoxEl ? Number(startBoxEl.dataset.boxId) : null;

    let dragging = false;
    let lastHitIds = [];

    const clearMarqueePreview = () => {
      marqueeEl.hidden = true;
      marqueeEl.classList.remove('removing');
      boxesEl.querySelectorAll('.in-marquee-add, .in-marquee-remove').forEach((el) => {
        el.classList.remove('in-marquee-add', 'in-marquee-remove');
      });
    };

    const onMove = (ev) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!dragging && Math.hypot(dx, dy) < 5) return;
      dragging = true;

      const curRect = canvasEl.getBoundingClientRect();
      const curX = Math.max(0, Math.min(curRect.width, ev.clientX - curRect.left));
      const curY = Math.max(0, Math.min(curRect.height, ev.clientY - curRect.top));
      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);

      marqueeEl.hidden = false;
      marqueeEl.style.left = `${x}px`;
      marqueeEl.style.top = `${y}px`;
      marqueeEl.style.width = `${w}px`;
      marqueeEl.style.height = `${h}px`;

      const normRect = {
        x: x / curRect.width,
        y: y / curRect.height,
        w: w / curRect.width,
        h: h / curRect.height,
      };
      lastHitIds = window.OcrSelect.findBoxesInRect(page.boxes, normRect);
      const action = window.OcrSelect.resolveMarqueeAction(page.selectedIds, lastHitIds, 'auto');
      marqueeEl.classList.toggle('removing', action === 'remove');

      const hitSet = new Set(lastHitIds);
      boxesEl.querySelectorAll('.ocr-word-box').forEach((el) => {
        const id = Number(el.dataset.boxId);
        const hit = hitSet.has(id);
        el.classList.toggle('in-marquee-add', hit && action === 'add');
        el.classList.toggle('in-marquee-remove', hit && action === 'remove');
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      clearMarqueePreview();

      if (dragging) {
        if (lastHitIds.length) {
          const { next } = window.OcrSelect.applyMarqueeSelection(page.selectedIds, lastHitIds, 'auto');
          page.selectedIds = next;
          renderSelectionUi();
        }
      } else if (startBoxId != null) {
        if (page.selectedIds.has(startBoxId)) page.selectedIds.delete(startBoxId);
        else page.selectedIds.add(startBoxId);
        renderSelectionUi();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  fillBtn.onclick = () => {
    const words = window.OcrSelect.collectSelectedWords(pages);
    if (!words.length) return;
    const added = mergeWordsIntoTextarea(words);
    const totalNow = parseImportLines($('#import-text').value).length;
    const statusEl = $('#import-file-name');
    if (statusEl) statusEl.textContent = `已从图片选入 ${words.length} 词（输入框共 ${totalNow} 词）`;
    showToast(`已将 ${added} 个新选单词填入输入框`, 'success');
    close();
  };

  importNowBtn.onclick = async () => {
    const words = window.OcrSelect.collectSelectedWords(pages);
    if (!words.length) return;
    importNowBtn.disabled = true;
    fillBtn.disabled = true;
    importNowBtn.textContent = '导入并查词中…';
    try {
      await importWordsToCurrentDeck(words);
      close();
    } catch (err) {
      showToast(err.message || '导入失败', 'error');
      importNowBtn.disabled = false;
      fillBtn.disabled = false;
      importNowBtn.textContent = `直接导入词库 (${words.length})`;
    }
  };

  renderCurrentPage();
}

async function recognizeImportImages(files) {
  const list = Array.from(files || []).filter(isImageFile);
  if (!list.length) return showToast('请选择有效的图片文件（PNG / JPG / WEBP / HEIC）', 'error');
  if (list.length > 10) return showToast('单次最多同时识别 10 张图片', 'error');

  const label = $('#import-image-label');
  const importBtn = $('#import-btn');
  const statusEl = $('#import-file-name');
  if (label) label.classList.add('disabled');
  if (importBtn) importBtn.disabled = true;

  const newPages = [];
  let lastErr = null;

  try {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (statusEl) {
        statusEl.textContent = list.length > 1
          ? `正在扫描第 ${i + 1}/${list.length} 张图片…`
          : `正在扫描图片「${f.name || '剪贴板图片'}」…`;
      }
      try {
        const dataUrl = await readFileAsDataUrl(f);
        const r = await api('/api/ocr/words', {
          method: 'POST',
          body: JSON.stringify({ image: dataUrl }),
        });
        const boxes = Array.isArray(r.boxes) ? r.boxes : [];
        newPages.push({
          name: f.name || `剪贴板图片 ${i + 1}`,
          dataUrl,
          boxes,
          rawText: r.raw_text || '',
          selectedIds: new Set(), // 默认不预选，由用户点击或框选确认
        });
      } catch (err) {
        lastErr = err;
      }
    }

    if (newPages.length > 0) {
      const prevPages = importOcrState?.pages || [];
      const startIdx = prevPages.length;
      const mergedPages = [...prevPages, ...newPages];
      importOcrState = { pages: mergedPages };
      renderImportOcrBar();

      const newBoxCount = newPages.reduce((s, p) => s + p.boxes.length, 0);
      if (statusEl) {
        statusEl.textContent = `已扫描 ${mergedPages.length} 张图片，请在弹窗中点击或框选单词`;
      }
      if (lastErr) {
        showToast(`部分图片扫描失败：${lastErr.message}`, 'error');
      }
      if (newBoxCount === 0) {
        showToast('图片中未识别到可选英文单词，可点击「查看识别原文」检查', 'error');
      } else {
        openOcrPickerModal(mergedPages, startIdx);
      }
    } else if (lastErr) {
      if (statusEl) statusEl.textContent = '图片扫描失败';
      showToast('图片扫描失败：' + lastErr.message, 'error');
    }
  } finally {
    if (label) label.classList.remove('disabled');
    if (importBtn) importBtn.disabled = false;
    const imgInput = $('#import-image');
    if (imgInput) imgInput.value = '';
  }
}

$('#import-file').onchange = (e) => {
  $('#import-file-name').textContent = e.target.files[0]?.name || '未选择文件';
};

$('#import-image').onchange = (e) => {
  const files = e.target.files;
  if (files && files.length) recognizeImportImages(files);
};

$('#import-ocr-reopen').onclick = () => {
  if (!importOcrState?.pages?.length) return;
  openOcrPickerModal(importOcrState.pages, 0);
};

$('#import-ocr-toggle-raw').onclick = () => {
  const rawEl = $('#import-ocr-raw');
  const btn = $('#import-ocr-toggle-raw');
  if (!rawEl) return;
  rawEl.hidden = !rawEl.hidden;
  if (btn) btn.textContent = rawEl.hidden ? '查看识别原文' : '收起识别原文';
};

$('#import-ocr-clear').onclick = () => {
  $('#import-text').value = '';
  $('#import-file').value = '';
  $('#import-file-name').textContent = '未选择文件';
  resetImportOcrState();
};

// 支持在导入卡片内直接粘贴截图或拖拽图片/TXT 文件
const importCardEl = $('#import-card');
if (importCardEl) {
  importCardEl.addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (!imgs.length) return;
    e.preventDefault();
    recognizeImportImages(imgs);
  });

  importCardEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    importCardEl.classList.add('drag-over');
  });
  importCardEl.addEventListener('dragleave', (e) => {
    if (!importCardEl.contains(e.relatedTarget)) importCardEl.classList.remove('drag-over');
  });
  importCardEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    importCardEl.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const imgs = files.filter(isImageFile);
    const txts = files.filter((f) => /\.txt$/i.test(f.name || '') || f.type === 'text/plain');
    if (txts.length) {
      let txtContent = '';
      for (const f of txts) txtContent += '\n' + await f.text();
      const lines = parseImportLines(txtContent);
      mergeWordsIntoTextarea(lines);
      $('#import-file-name').textContent = txts.map((f) => f.name).join('、');
    }
    if (imgs.length) await recognizeImportImages(imgs);
  });
}

$('#import-btn').onclick = async () => {
  const btn = $('#import-btn');
  let text = $('#import-text').value;
  const file = $('#import-file').files[0];
  if (file) text += '\n' + await file.text();
  if (!text.trim()) return showToast('请输入、选择文件或上传图片', 'error');
  btn.disabled = true;
  btn.textContent = '导入并查词中…';
  try {
    const r = await api(`/api/decks/${state.currentDeck}/words`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    const msg = formatImportToast(r);
    showToast(msg.text, msg.type);
    $('#import-text').value = '';
    $('#import-file').value = '';
    $('#import-file-name').textContent = '未选择文件';
    resetImportOcrState();
    openDeck(state.currentDeck);
  } catch (e) { showToast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '导入'; }
};

/* ---------- word filters & search ---------- */
document.querySelectorAll('#word-filters .filter-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('#word-filters .filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.wordPageLimit = 100;
    if (state.currentDeck) renderWordTable();
  };
});

const wordSearchInput = $('#word-search');
const wordSearchClear = $('#word-search-clear');
if (wordSearchInput) {
  wordSearchInput.oninput = () => {
    state.wordSearch = wordSearchInput.value;
    state.wordPageLimit = 100;
    if (wordSearchClear) wordSearchClear.hidden = !wordSearchInput.value;
    if (state.currentDeck) renderWordTable();
  };
}
if (wordSearchClear) {
  wordSearchClear.onclick = () => {
    state.wordSearch = '';
    state.wordPageLimit = 100;
    if (wordSearchInput) { wordSearchInput.value = ''; wordSearchInput.focus(); }
    wordSearchClear.hidden = true;
    if (state.currentDeck) renderWordTable();
  };
}
const wordLoadMoreBtn = $('#word-load-more');
if (wordLoadMoreBtn) {
  wordLoadMoreBtn.onclick = () => {
    state.wordPageLimit = (state.wordPageLimit || 100) + 100;
    renderWordTable();
  };
}

// letter filter: 全部 + A-Z
(function initLetterFilters() {
  const wrap = $('#letter-filters');
  const mk = (label, value) => {
    const b = document.createElement('button');
    b.className = 'filter-btn letter-btn' + (value === '' ? ' active' : '');
    b.textContent = label;
    b.dataset.letter = value;
    b.onclick = () => {
      wrap.querySelectorAll('.letter-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.wordPageLimit = 100;
      if (state.currentDeck) renderWordTable();
    };
    wrap.appendChild(b);
  };
  mk('A-Z', '');
  for (let i = 0; i < 26; i++) mk(String.fromCharCode(65 + i), String.fromCharCode(97 + i));
})();

/* ---------- study ---------- */
const TYPE_LABELS = {
  choice_cn: '看词选义',
  choice_word: '看义选词',
  fill_blank: '例句填空',
  spelling: '拼写挑战',
  synonym: '同义词辨析',
  wordform: '词形变化',
  listening: '听音拼写',
};

/* ---------- 词库统计行 ---------- */
// 已学含跨词库同步，本库复习过单列，避免数字虚高的误解
function renderDeckStats(d) {
  const missing = d.new_missing_dict || 0;
  $('#deck-stats').innerHTML = `
    <span>共 ${d.total_words} 词</span>
    <span>已学 ${d.learned_words}</span>
    <span>待复习 ${d.due_words}</span>
    <span>新词 ${d.new_words ?? Math.max(0, d.total_words - d.learned_words)}</span>${
    missing > 0
      ? `<span class="stat-warn" title="在下方词表筛选「缺释义」可补全、移出或删除">缺释义 ${missing}</span>`
      : ''}`;
}

async function openDeckRefreshStats() {
  const decks = await api('/api/decks');
  const d = decks.find((x) => x.id === state.currentDeck);
  if (d) renderDeckStats(d);
}

/* ---------- A/D/E/C. 词库图表 ---------- */
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth() + 1;

async function loadDeckCharts(deckId) {
  try {
    const heat = await api(`/api/stats/heatmap?deck_id=${deckId}`);
    // 整体空态：这个词库还没有任何学习记录 → 隐藏全部图表，只留一句提示
    const hasData = heat.some((r) => r.n > 0);
    $('#charts-body').hidden = !hasData;
    $('#charts-empty').hidden = hasData;
    if (!hasData) return;
    renderHeatmap(heat);
    await renderCalendar(deckId);
    const fc = await api(`/api/decks/${deckId}/forecast`);
    renderForecast(fc);
    const dur = await api(`/api/stats/duration?deck_id=${deckId}`);
    renderDurationChart(dur);
    const acc = await api(`/api/decks/${deckId}/accuracy`);
    renderAccuracy(acc);
    const ret = await api(`/api/decks/${deckId}/retention`);
    renderRetention(ret);
  } catch (_) { /* ignore */ }
}

async function renderCalendar(deckId) {
  const el = $('#calendar');
  $('#cal-label').textContent = `${calYear} 年 ${calMonth} 月`;
  try {
    const data = await api(`/api/stats/calendar?deck_id=${deckId}&year=${calYear}&month=${calMonth}`);
    const days = data.days || {};
    const max = Math.max(1, ...Object.values(days));
    const first = new Date(calYear, calMonth - 1, 1);
    const daysInMonth = new Date(calYear, calMonth, 0).getDate();
    const todayKey = fmtDate(new Date());

    let html = ['一', '二', '三', '四', '五', '六', '日'].map((d) => `<span class="cal-head">${d}</span>`).join('');
    const offset = (first.getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) html += '<span></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const key = fmtDate(new Date(calYear, calMonth - 1, d));
      const n = days[key] || 0;
      const level = n === 0 ? 'zero' : n < max / 3 ? 'lv1' : n < (max * 2) / 3 ? 'lv2' : 'lv3';
      html += `<span class="cal-day ${level} ${key === todayKey ? 'today' : ''}" title="${key}：${n} 次">${d}</span>`;
    }
    // 按月自适行高：当月占几周（4/5/6 行）就分几行，行高等分剩余空间，
    // 使任意月份日期区底部都精确落在 138px 处，与热力图底对齐
    const rows = Math.ceil((offset + daysInMonth) / 7);
    el.style.gridTemplateRows = `12px repeat(${rows}, 1fr)`;
    el.innerHTML = html;
  } catch (_) { el.innerHTML = ''; }
}

$('#cal-prev').onclick = () => {
  calMonth--; if (calMonth < 1) { calMonth = 12; calYear--; }
  if (state.currentDeck) renderCalendar(state.currentDeck);
};
$('#cal-next').onclick = () => {
  calMonth++; if (calMonth > 12) { calMonth = 1; calYear++; }
  if (state.currentDeck) renderCalendar(state.currentDeck);
};

function renderHeatmap(data) {
  const el = $('#heatmap');
  el.innerHTML = '';
  const map = Object.fromEntries(data.map((r) => [r.d, r.n]));
  const max = Math.max(1, ...data.map((r) => r.n));
  const today = new Date();
  const cells = [];
  // 对齐到周一开始，共 12 周
  const start = new Date(today);
  start.setDate(start.getDate() - 83);
  while (start.getDay() !== 1) start.setDate(start.getDate() - 1);

  for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
    const key = fmtDate(d);
    const n = map[key] || 0;
    let level = 0;
    if (n > 0) level = 1;
    if (n >= max * 0.34) level = 2;
    if (n >= max * 0.67) level = 3;
    cells.push(`<span class="heat-cell lv${level}" title="${key}：${n} 次"></span>`);
  }
  el.innerHTML = cells.join('');
}

function renderForecast(buckets) {
  const el = $('#forecast');
  const max = Math.max(1, ...buckets.map((b) => b.count));
  el.innerHTML = buckets.map((b) => `
    <div class="fc-col" title="${b.label}：${b.count} 个词到期">
      <span class="fc-num">${b.count || ''}</span>
      <div class="fc-bar" style="height:${Math.round((b.count / max) * 64)}px"></div>
      <span class="fc-label">${b.label}</span>
    </div>`).join('');
}

// 词库页「近 14 天学习时长」迷你柱状图（复用 .forecast 样式；全为 0 时整块隐藏）
function renderDurationChart(data) {
  const block = $('#duration-block');
  const el = $('#duration-chart');
  if (!block || !el) return;
  const days = Array.isArray(data?.days) ? data.days : [];
  const total = days.reduce((a, x) => a + (x.ms || 0), 0);
  if (!total) { block.hidden = true; el.innerHTML = ''; return; }
  block.hidden = false;
  const max = Math.max(1, ...days.map((x) => x.ms || 0));
  el.innerHTML = days.map((x) => {
    const mins = Math.round((x.ms || 0) / 6000) / 10; // 分钟（保留 1 位小数，仅用于标题）
    const h = Math.round(((x.ms || 0) / max) * 64);
    const [, mm, dd] = x.date.split('-');
    const label = `${Number(mm)}/${Number(dd)}`;
    const numTxt = x.ms ? (x.ms < 60000 ? '<1' : Math.round(x.ms / 60000)) : '';
    return `<div class="fc-col" title="${x.date}：${mins >= 0.1 ? mins + ' 分钟' : (x.ms ? '<1 分钟' : '0 分钟')}">
      <span class="fc-num">${numTxt}</span>
      <div class="fc-bar" style="height:${h}px"></div>
      <span class="fc-label">${label}</span>
    </div>`;
  }).join('');
}

const TYPE_NAMES = { choice_cn: '看词选义', choice_word: '看义选词', fill_blank: '例句填空', spelling: '拼写', synonym: '同义词辨析', wordform: '词形变化', listening: '听音拼写' };
function renderAccuracy(rows) {
  const el = $('#accuracy');
  if (!rows.length) { el.innerHTML = '<p class="muted">暂无数据，先学习一轮</p>'; return; }
  el.innerHTML = rows.map((r) => `
    <div class="acc-row">
      <span class="acc-name">${TYPE_NAMES[r.type] || r.type}</span>
      <div class="acc-track"><div class="acc-fill ${r.correct_rate >= 80 ? 'good' : r.correct_rate >= 60 ? 'mid' : 'low'}"
        style="width:${r.correct_rate}%"></div></div>
      <span class="acc-val">${r.correct_rate}%</span>
    </div>`).join('');
}

function renderRetention(buckets) {
  const el = $('#retention');
  if (!buckets.some((b) => b.count)) { el.innerHTML = '<p class="muted">暂无数据，先学习一轮</p>'; return; }
  el.innerHTML = buckets.map((b) => {
    const v = b.avg_retention;
    return `<div class="ret-row" title="${b.count} 个词">
      <span class="acc-name">${b.label}</span>
      <div class="acc-track"><div class="acc-fill ${v == null ? '' : v >= 70 ? 'good' : v >= 40 ? 'mid' : 'low'}"
        style="width:${v ?? 0}%"></div></div>
      <span class="acc-val">${v == null ? '—' : v + '%'}</span>
    </div>`;
  }).join('');
}

function fmtDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- 未完成学习会话 ----------
// 纯读取：不产生副作用（首页会遍历所有词库，不能在这里删别人家的会话）
function readSavedSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!s || !Array.isArray(s.questions) || !s.questions.length) return null;
    return s;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function isSameLocalDay(ts) {
  if (!ts) return false;
  const d = new Date(ts);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

// 复习会话只保留当天的：跨天的旧队列与"今日待复习"口径不同，继续用它只会让数字打架
function cleanStaleSession() {
  const s = readSavedSession();
  if (!s) return;
  if (s.index >= s.questions.length) { localStorage.removeItem(SESSION_KEY); return; }
  if (s.mode === 'review' && !isSameLocalDay(s.savedAt)) localStorage.removeItem(SESSION_KEY);
}

// 读取某词库的未完成会话（不删除其他词库的会话；清理交给 cleanStaleSession）
function getSavedSession(deckId) {
  const s = readSavedSession();
  if (!s || s.deckId !== deckId || s.index >= s.questions.length) return null;
  return s;
}

// 正在进行中的复习提交：开始新会话/刷新题数前先等它们入库，避免缓存失效造成的数字竞态
async function settlePendingReviews() {
  await flushPendingReviews(); // 先补发之前失败的评分，再等本次进行中的提交
  const list = state.pendingReviews.slice();
  if (!list.length) return;
  try { await Promise.allSettled(list); } catch {}
  state.pendingReviews = state.pendingReviews.filter((p) => !list.includes(p));
}

$('#start-study').onclick = () => {
  // 有未完成的新词会话：直接原样恢复（题目与进度不变）
  if ($('#start-study').dataset.resume) return resumeSaved();
  // 有待复习时先提示
  if (state.dueCount > 0) return promptReviewFirst();
  navigate(`#/study/${state.currentDeck}/new`);
};
$('#start-mock').onclick = () => navigate(`#/mock/${state.currentDeck}`);
$('#restart-study').onclick = () => {
  const mode = $('#restart-study').dataset.mode === 'review' ? 'review' : 'new';
  clearSession();
  navigate(`#/study/${state.currentDeck}/${mode}`);
};
$('#start-review').onclick = () => {
  // 有未完成的复习会话：原样恢复
  if ($('#start-review').dataset.resume) return resumeSaved();
  navigate(`#/study/${state.currentDeck}/review`);
};
$('#start-free').onclick = async () => {
  const opts = await showFreeReviewDialog();
  if (!opts) return;
  navigate(`#/study/${state.currentDeck}/free/${opts.scope}`);
};

$('#rename-deck').onclick = async () => {
  const decks = await api('/api/decks');
  const cur = decks.find((x) => x.id === state.currentDeck);
  if (!cur || cur.is_system) return;
  const name = await showEditDialog(`重命名「${cur.name}」`, cur.name);
  if (name === null || name === cur.name) return;
  try {
    await api(`/api/decks/${state.currentDeck}/rename`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    });
    showToast('已重命名', 'success');
    openDeck(state.currentDeck);
  } catch (e) { showToast(e.message, 'error'); }
};

async function promptReviewFirst() {
  const action = await new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:440px">
        <p class="modal-message">当前有 ${state.dueCount} 个单词待复习，建议先复习。</p>
        <div class="modal-actions" style="flex-wrap:wrap">
          <button type="button" class="modal-btn cancel">取消</button>
          <button type="button" class="modal-btn" data-act="new">仍要学新词</button>
          <button type="button" class="modal-btn ok primary" data-act="review">去复习（推荐）</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const done = (v) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.repeat) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done('review'); }
    };
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.querySelector('[data-act="new"]').onclick = () => done('new');
    overlay.querySelector('[data-act="review"]').onclick = () => done('review');
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
    window.addEventListener('keydown', onKey, true);
  });
  if (action === 'review') navigate(`#/study/${state.currentDeck}/review`);
  else if (action === 'new') navigate(`#/study/${state.currentDeck}/new`);
}

// 学习路由入口：#/study/:deckId/new|review|free[...]
async function enterStudy(deckId, mode, count, scope, freeCount) {
  state.currentDeck = deckId;
  // 刷新/重进时恢复未完成会话（一题没答也原样恢复）。
  // 只在"同一个词库 + 同一种模式（新词/复习）+ 同一种复习类型（普通/自由）"时提示恢复，
  // 避免点了"复习"却恢复成上次的"学习新词"会话，导致题数对不上。
  if (!skipResumePrompt) {
    cleanStaleSession();
    const sess = readSavedSession();
    if (sess && sess.deckId === deckId && sess.index < sess.questions.length) {
      const wantMode = mode === 'new' ? 'new' : 'review';
      const wantFree = mode === 'free';
      const sameKind = sess.mode === wantMode && !!sess.free === wantFree;
      if (sameKind) {
        const resume = await showConfirm(
          `检测到上次未完成的${sess.mode === 'review' ? '复习' : '学习'}（第 ${sess.index + 1}/${sess.questions.length} 题）\n要继续吗？`,
          { okText: '继续', cancelText: '重新开始' }
        );
        if (resume) return resumeSaved();
        localStorage.removeItem(SESSION_KEY);
      }
    }
  }
  if (mode === 'free') {
    // 未指定范围时弹内容选择（完成页/刷新直达场景）
    if (!scope) {
      const opts = await showFreeReviewDialog();
      if (!opts) return openDeck(deckId);
      scope = opts.scope;
    }
    return startStudy('review', { free: true, scope, count: freeCount || 30 });
  }
  // 新词学习：每次由用户选择数量，默认 20（不足则取剩余量），上限为剩余新词数
  if (mode === 'new' && !count) {
    const decks = await api('/api/decks').catch(() => []);
    const d = decks.find((x) => x.id === deckId);
    const available = d?.new_words ?? null;
    if (available === 0) {
      const missing = d?.new_missing_dict || 0;
      showToast(
        missing > 0
          ? `剩余 ${missing} 个新词缺少中文释义无法出题，请先在下方词表补全、移出或删除`
          : '该词库的新词已全部学完',
        'info'
      );
      return openDeck(deckId);
    }
    count = await showNumberDialog('本次学习几个新词？', 20, { available });
    if (count == null) return openDeck(deckId); // 取消 → 回词库页
  }
  if (mode === 'new') return startStudy('new', { extra: true, newLimit: count });
  return startStudy('review');
}

async function startStudy(mode, opts = {}) {
  try {
    state.mode = mode;
    state.free = !!opts.free;
    state.scope = opts.free ? (opts.scope || 'all') : null;
    // 上一轮还有复习提交在飞时先等它落库：否则队列缓存可能恰好在"取题"时失效重建，
    // 造成按钮数字与进入后的题数不一致
    await settlePendingReviews();
    let url = `/api/decks/${state.currentDeck}/quiz?mode=${mode}`;
    if (opts.free) url += `&free=1&scope=${opts.scope || 'all'}&count=${opts.count || 30}`;
    if (opts.extra) url += `&extra=1&newLimit=${opts.newLimit}`;
    const data = await api(url);
    if (!data.questions.length) {
      if (mode === 'review') {
        showToast(opts.free ? '这个词库还没有符合条件的内容可复习' : '当前没有待复习的单词', 'info');
        return openDeck(state.currentDeck);
      }
      if ((data.new_remaining ?? 1) === 0) {
        const missing = data.new_missing_dict || 0;
        showToast(
          missing > 0
            ? `剩余 ${missing} 个新词缺少中文释义无法出题，请先在下方词表补全、移出或删除`
            : '该词库的新词已全部学完',
          'info'
        );
        return openDeck(state.currentDeck);
      }
      showToast('当前没有可学习的单词', 'info');
      return openDeck(state.currentDeck);
    }
    state.questions = data.questions;
    syncStarredFromQuestions(state.questions);
    state.index = 0;
    state.correctCount = 0;
    state.totalAttempts = 0;
    state.wrongList = [];
    state.history = [];
    state.historyPos = null;
    state.answeredCurrent = false;
    state.sessionStartedAt = Date.now();
    if (studyTimer) studyTimer.startSession([]);
    $('#study-back').innerHTML = `${uiIcon('arrow-left')} 结束学习`;
    showView('view-study');
    renderQuestion();
  } catch (e) {
    showToast('无法开始学习：' + e.message, 'error');
  }
}

/* ---------- 自由复习内容选择弹窗（类型 + 数量一步完成） ---------- */
const FREE_SCOPES = [
  { key: 'all', name: '全部已学词', desc: '最久没见的优先' },
  { key: 'starred', name: '标星 / 不熟词', desc: '标星或易错的词' },
  { key: 'today', name: '今日新学的词', desc: '今天刚学的词' },
  { key: 'week', name: '最近 7 天学的词', desc: '近一周新学的词' },
];

function showFreeReviewDialog() {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:440px">
        <p class="modal-message">自由复习 · 选择内容（每轮 30 词）</p>
        <div class="free-scopes">
          ${FREE_SCOPES.map((s, i) => `
            <button type="button" class="free-scope ${i === 0 ? 'active' : ''}" data-scope="${s.key}">
              <b>${s.name}</b><span class="muted">${s.desc}</span>
            </button>`).join('')}
        </div>
        <div class="modal-actions">
          <button class="modal-btn cancel">取消</button>
          <button class="modal-btn ok primary">开始</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    let scope = 'all';
    const scopeBtns = [...overlay.querySelectorAll('.free-scope')];
    scopeBtns.forEach((b) => {
      b.onclick = () => {
        scope = b.dataset.scope;
        scopeBtns.forEach((x) => x.classList.toggle('active', x === b));
      };
    });

    const done = (val) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.repeat) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done({ scope }); }
    };
    overlay.querySelector('.cancel').onclick = () => done(null);
    overlay.querySelector('.ok').onclick = () => done({ scope });
    overlay.onclick = (e) => { if (e.target === overlay) done(null); };
    window.addEventListener('keydown', onKey, true);
  });
}

/* ---------- 学习进度持久化 ---------- */
const SESSION_KEY = 'vocab-study-session';

function saveSession() {
  // 错词巩固按"轮"进行，不写进跨刷新恢复的会话，避免与复习/新词会话串口径
  if (state.mode === 'wrong') return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      deckId: state.currentDeck,
      mode: state.mode || 'new',
      free: !!state.free,
      scope: state.scope || null,
      questions: state.questions,
      index: state.index,
      correctCount: state.correctCount,
      totalAttempts: state.totalAttempts,
      wrongList: state.wrongList,
      history: state.history,
      answeredCurrent: !!state.answeredCurrent,
      sessionStartedAt: state.sessionStartedAt || null,
      sessionSegments: studyTimer ? studyTimer.exportSegments() : [],
      savedAt: Date.now(),
    }));
  } catch {}
}
function clearSession() { localStorage.removeItem(SESSION_KEY); }

async function resumeSaved() {
  let s;
  try { s = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return; }
  if (!s || !s.questions?.length) return;
  state.currentDeck = s.deckId;
  state.mode = s.mode || 'new';
  state.free = !!s.free;
  state.scope = s.scope || null;
  state.questions = s.questions;
  syncStarredFromQuestions(state.questions);
  state.index = s.index || 0;
  state.correctCount = s.correctCount || 0;
  state.totalAttempts = s.totalAttempts || 0;
  state.wrongList = s.wrongList || [];
  state.history = Array.isArray(s.history) ? s.history : [];
  state.historyPos = null;
  state.answeredCurrent = !!s.answeredCurrent;
  const sameDay = isSameLocalDay(s.savedAt);
  state.sessionStartedAt = (s.sessionStartedAt && sameDay) ? s.sessionStartedAt : Date.now();
  if (studyTimer) studyTimer.startSession(sameDay && Array.isArray(s.sessionSegments) ? s.sessionSegments : []);
  $('#study-back').innerHTML = `${uiIcon('arrow-left')} 结束学习`;
  showView('view-study');
  // 同步 URL 到学习路由（replaceState 不触发路由循环）
  // 自由复习会话要回到 free 路由（否则刷新后 sameKind 不匹配、丢了"继续复习"入口）
  const routePath = s.mode === 'review'
    ? (s.free ? `free/${s.scope || 'all'}` : 'review')
    : 'new';
  history.replaceState(null, '', `#/study/${s.deckId}/${routePath}`);
  flushPendingReviews(); // 上次退出时若有评分提交失败，恢复会话时补发
  // 若退出时当前题已作答，恢复结果态（避免重复作答/重复提交评分）
  if (state.answeredCurrent && state.history.length && state.history[state.history.length - 1].index === state.index) {
    renderAnsweredCurrent();
  } else {
    renderQuestion();
  }
}

let skipResumePrompt = false;

async function abortStudy() {
  if (state.mode === 'mock') return abortMock();
  cancelAdvance();
  cancelOptionKeys();
  cancelTraceKeys();
  const wasHistory = state.historyPos !== null;
  cleanupHistoryKeys();
  state.historyPos = null;
  const done = state.index >= state.questions.length;
  const isWrongMode = state.mode === 'wrong';
  const msg = isWrongMode
    ? '确定退出错词巩固？'
    : '确定退出学习？进度已自动保存。';
  if (!done && !(await showConfirm(msg, { okText: '退出' }))) {
    if (wasHistory) backToCurrentQuestion(); // 取消退出后回到当前题（避免停留在历史回看视图）
    return;
  }
  // 刚主动退出，不要立刻又弹"继续学习"
  skipResumePrompt = true;
  openDeck(state.currentDeck);
}

/* ---------- 模拟考（P1-8）：组卷/倒计时/成绩单 ---------- */
let mockTimerId = null;
let mockAutoSubmitId = null;

function stopMockTimer() {
  if (mockTimerId) { clearInterval(mockTimerId); mockTimerId = null; }
  if (mockAutoSubmitId) { clearTimeout(mockAutoSubmitId); mockAutoSubmitId = null; }
}

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil((ms || 0) / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function updateMockTimer() {
  const el = document.getElementById('mock-timer');
  if (!el || !state.mockDeadline) return;
  const left = Math.max(0, state.mockDeadline - Date.now());
  el.textContent = fmtClock(left);
  el.classList.toggle('warn', left <= 60000);
  if (left <= 0 && !state.mockFinished) finishMockExam('timeout');
}

function startMockTimer() {
  stopMockTimer();
  updateMockTimer();
  mockTimerId = setInterval(updateMockTimer, 500);
}

function mockTypeLabel(t) { return TYPE_LABELS[t] || t; }

async function enterMock(deckId) {
  try {
    const decks = await api('/api/decks');
    const d = decks.find((x) => x.id === deckId);
    if (!d) { showToast('词库不存在', 'error'); return showHome(); }
    stopMockTimer();
    state.mockDeckId = deckId;
    state.currentDeck = deckId;
    state.mode = 'mock';
    state.mockFinished = false;
    state.mockStartedAt = 0;
    state.mockDeadline = 0;
    state.mockAnswers = [];
    state.questions = [];
    state.index = 0;
    state.answeredCurrent = false;
    showView('view-study');
    $('#study-back').innerHTML = `${uiIcon('arrow-left')} 返回词库`;
    const bar = document.getElementById('mock-bar');
    if (bar) bar.hidden = true;
    $('#progress-fill').style.width = '0%';
    $('#study-progress').textContent = '模拟考';
    renderMockIntro(d);
  } catch (e) {
    showToast('无法打开模拟考：' + e.message, 'error');
    showHome();
  }
}

function renderMockIntro(deck) {
  const area = $('#question-area');
  area.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'mock-intro';
  box.innerHTML = `
    <h2>模拟考 · ${escapeHtml(deck.name)}</h2>
    <p class="muted" style="font-size:13px;line-height:1.7">从已学的 ${deck.learned_words || 0} 个词中随机抽题，不影响学习进度。</p>
    <p class="chart-title" style="margin-top:16px">题数</p>
    <div class="mock-config" id="mock-count-opts">
      ${[20, 40, 60].map((n) => `<button type="button" class="filter-btn ${state.mockConfig.count === n ? 'active' : ''}" data-count="${n}">${n} 题</button>`).join('')}
    </div>
    <p class="chart-title">时长</p>
    <div class="mock-config" id="mock-minute-opts">
      ${[10, 20, 30].map((n) => `<button type="button" class="filter-btn ${state.mockConfig.minutes === n ? 'active' : ''}" data-minutes="${n}">${n} 分钟</button>`).join('')}
    </div>
    <div class="mock-intro-actions">
      <button type="button" class="primary big" id="mock-start-btn">开始模拟考</button>
      <button type="button" class="big" id="mock-back-btn">返回词库</button>
    </div>`;
  area.appendChild(box);
  box.querySelectorAll('#mock-count-opts [data-count]').forEach((b) => {
    b.onclick = () => {
      state.mockConfig.count = Number(b.dataset.count);
      box.querySelectorAll('#mock-count-opts [data-count]').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  box.querySelectorAll('#mock-minute-opts [data-minutes]').forEach((b) => {
    b.onclick = () => {
      state.mockConfig.minutes = Number(b.dataset.minutes);
      box.querySelectorAll('#mock-minute-opts [data-minutes]').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  box.querySelector('#mock-start-btn').onclick = () => startMockExam(deck.id);
  box.querySelector('#mock-back-btn').onclick = () => {
    stopMockTimer();
    state.mode = null;
    openDeck(deck.id);
  };
}

async function startMockExam(deckId) {
  try {
    const data = await api(`/api/decks/${deckId}/mock?count=${state.mockConfig.count}`);
    if (!data.questions || !data.questions.length) {
      showToast('先学一批新词再来模考', 'info');
      return;
    }
    if (data.note) showToast(data.note, 'info');
    state.mockDeckId = deckId;
    state.currentDeck = deckId;
    state.mode = 'mock';
    state.questions = data.questions;
    syncStarredFromQuestions(state.questions);
    state.index = 0;
    state.correctCount = 0;
    state.totalAttempts = 0;
    state.wrongList = [];
    state.history = [];
    state.historyPos = null;
    state.answeredCurrent = false;
    state.mockAnswers = [];
    state.mockFinished = false;
    state.mockStartedAt = Date.now();
    state.mockDeadline = state.mockStartedAt + state.mockConfig.minutes * 60 * 1000;
    $('#study-back').innerHTML = `${uiIcon('arrow-left')} 放弃模考`;
    const bar = document.getElementById('mock-bar');
    if (bar) bar.hidden = false;
    startMockTimer();
    renderQuestion();
  } catch (e) {
    showToast('组卷失败：' + e.message, 'error');
  }
}

async function abortMock() {
  stopMockTimer();
  // 开始页/已交卷：直接返回词库
  if (!state.mockStartedAt || state.mockFinished) {
    state.mode = null;
    return openDeck(state.mockDeckId);
  }
  const ok = await showConfirm('确定放弃本次模拟考？', { okText: '放弃' });
  if (!ok) { startMockTimer(); return; }
  state.mode = null;
  state.mockStartedAt = 0;
  openDeck(state.mockDeckId);
}

async function confirmSubmitMock() {
  if (state.mode !== 'mock' || state.mockFinished) return;
  const answered = state.mockAnswers.filter((a) => a && a.answered !== false).length;
  const remaining = state.questions.length - answered;
  const msg = remaining > 0
    ? `还有 ${remaining} 题未作答，确定交卷？`
    : '确定交卷并查看成绩？';
  if (!(await showConfirm(msg, { okText: '交卷' }))) return;
  finishMockExam('manual');
}

function finishMockExam(reason = 'done') {
  if (state.mode !== 'mock' || state.mockFinished) return;
  state.mockFinished = true;
  stopMockTimer();
  const finishedAt = Date.now();
  const usedMs = Math.max(0, Math.min(state.mockDeadline || finishedAt, finishedAt) - state.mockStartedAt);
  const score = (typeof window.mockScore === 'function')
    ? window.mockScore(state.questions, state.mockAnswers)
    : {
      total: state.questions.length,
      correct: state.correctCount,
      answered: state.mockAnswers.filter(Boolean).length,
      unanswered: state.questions.length - state.mockAnswers.filter(Boolean).length,
      accuracy: state.questions.length ? state.correctCount / state.questions.length : 0,
      byType: {},
    };
  state.answeredCurrent = false;
  state.historyPos = null;
  const bar = document.getElementById('mock-bar');
  if (bar) bar.hidden = true;
  $('#study-back').innerHTML = `${uiIcon('arrow-left')} 返回词库`;
  $('#progress-fill').style.width = '100%';
  $('#study-progress').textContent = '已交卷';
  renderMockResult(score, usedMs, reason);
}

function renderMockResult(score, usedMs, reason) {
  const area = $('#question-area');
  area.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'mock-result';
  const pct = Math.round(score.accuracy * 100);
  const typeRows = Object.keys(score.byType).map((t) => {
    const v = score.byType[t];
    const p = v.total ? Math.round(v.correct / v.total * 100) : 0;
    return `<tr><td>${escapeHtml(mockTypeLabel(t))}</td><td>${v.total}</td><td>${v.correct}</td><td>${p}%</td></tr>`;
  }).join('');
  const wrongHeads = [];
  const rows = state.questions.map((q, i) => {
    const a = state.mockAnswers[i];
    const ans = a && a.answered !== false ? (a.chosen ?? '') : '';
    const ok = !!(a && a.correct === true);
    if (!ok && q.headword && !wrongHeads.includes(q.headword)) wrongHeads.push(q.headword);
    const your = ans === '' ? '<span class="muted">未答</span>' : escapeHtml(String(ans));
    return `<tr>
      <td>${i + 1}</td>
      <td><button type="button" class="mock-word" data-w="${escapeHtml(q.headword)}">${escapeHtml(q.headword)}</button></td>
      <td class="hide-mobile">${escapeHtml(mockTypeLabel(q.type))}</td>
      <td class="${ok ? 'ans-ok' : 'ans-wrong'}">${your}</td>
      <td>${escapeHtml(String(q.answer ?? ''))}</td>
      <td><span class="${ok ? 'ans-ok' : 'ans-wrong'}">${ok ? uiIcon('check') : uiIcon('x')}</span></td>
    </tr>`;
  }).join('');
  const subNote = `${reason === 'timeout' ? '时间到，试卷已自动提交。' : ''}${score.unanswered ? `有 ${score.unanswered} 题未作答。` : ''}`;
  wrap.innerHTML = `
    <h2>模拟考成绩</h2>
    ${subNote ? `<p class="muted" style="font-size:13px">${subNote}</p>` : ''}
    <div class="mock-result-summary">
      <div><b>${score.correct}</b><span class="muted"> / ${score.total} 题正确</span></div>
      <div><b>${pct}%</b><span class="muted"> 正确率</span></div>
      <div><b>${fmtClock(usedMs)}</b><span class="muted"> 用时</span></div>
    </div>
    <p class="chart-title" style="margin-top:16px">按题型</p>
    <table class="mock-table"><thead><tr><th>题型</th><th>题数</th><th>正确</th><th>正确率</th></tr></thead><tbody>${typeRows}</tbody></table>
    <p class="chart-title" style="margin-top:20px">逐题回顾</p>
    <div style="overflow-x:auto"><table class="mock-table"><thead><tr><th>#</th><th>单词</th><th class="hide-mobile">题型</th><th>你的答案</th><th>正确答案</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div id="mock-wrong-actions"></div>
    <div class="mock-intro-actions">
      <button type="button" class="primary big" id="mock-again-btn">再来一套</button>
      <button type="button" class="big" id="mock-config-btn">调整配置</button>
      <button type="button" class="big" id="mock-deck-btn">返回词库</button>
    </div>`;
  area.appendChild(wrap);
  wrap.querySelectorAll('.mock-word').forEach((b) => {
    b.onclick = () => showWordDetail(b.dataset.w);
  });
  wrap.querySelector('#mock-again-btn').onclick = () => startMockExam(state.mockDeckId);
  wrap.querySelector('#mock-config-btn').onclick = () => enterMock(state.mockDeckId);
  wrap.querySelector('#mock-deck-btn').onclick = () => {
    stopMockTimer();
    state.mode = null;
    openDeck(state.mockDeckId);
  };
  // 错题操作：加入错词本 / 一键标星（仅在成绩单点击时执行，发生在交卷之后）
  if (wrongHeads.length) {
    const slot = wrap.querySelector('#mock-wrong-actions');
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'filter-btn';
    addBtn.textContent = `错题加入错词本（${wrongHeads.length}）`;
    addBtn.onclick = async () => {
      addBtn.disabled = true;
      addBtn.textContent = '处理中…';
      try {
        for (const h of wrongHeads) {
          await api(`/api/wrong-book/${encodeURIComponent(h)}/add`, { method: 'POST', body: JSON.stringify({ last_type: 'mock' }) });
        }
        addBtn.textContent = '已加入错词本';
        showToast(`已加入错词本（${wrongHeads.length} 词）`, 'success');
      } catch (e) {
        addBtn.disabled = false;
        addBtn.textContent = `错题加入错词本（${wrongHeads.length}）`;
        showToast('收录失败：' + e.message, 'error');
      }
    };
    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = 'filter-btn';
    starBtn.textContent = `错题一键标星（${wrongHeads.length}）`;
    starBtn.onclick = async () => {
      starBtn.disabled = true;
      starBtn.textContent = '处理中…';
      try {
        for (const h of wrongHeads) {
          await api('/api/words/star', { method: 'POST', body: JSON.stringify({ headword: h, starred: true }) });
        }
        starBtn.textContent = '已标星';
        showToast(`已标星 ${wrongHeads.length} 个错词`, 'success');
      } catch (e) {
        starBtn.disabled = false;
        starBtn.textContent = `错题一键标星（${wrongHeads.length}）`;
        showToast('标星失败：' + e.message, 'error');
      }
    };
    slot.appendChild(addBtn);
    slot.appendChild(starBtn);
    slot.className = 'mock-wrong-actions';
  }
}

const mockSubmitBtn = document.getElementById('mock-submit');
if (mockSubmitBtn) mockSubmitBtn.onclick = () => confirmSubmitMock();

function renderQuestion() {
  closeWordPopover();
  cancelOptionKeys(); // 清理上一题残留的数字键监听（正常路径已在作答时清理，此处兜底）
  cancelTraceKeys();
  cleanupHistoryKeys();
  state.historyPos = null;
  state.answeredCurrent = false;
  state.submitAction = null;
  const isMock = state.mode === 'mock';
  if (!isMock) {
    saveSession();
    flushPendingReviews(); // 顺带补发之前失败的评分（不阻塞渲染）；模拟考不补发、不写会话
  }
  const q = state.questions[state.index];
  const area = $('#question-area');
  $('#progress-fill').style.width = `${(state.index / state.questions.length) * 100}%`;
  $('#study-progress').textContent = `${state.index + 1} / ${state.questions.length}`;

  area.innerHTML = '';
  replayAnim(area, 'view-enter');
  const qHeader = document.createElement('div');
  qHeader.className = 'q-header';
  const typeEl = document.createElement('p');
  typeEl.className = 'q-type';
  typeEl.textContent = TYPE_LABELS[q.type] || q.type;
  qHeader.appendChild(typeEl);
  // 标星 + 一键已掌握（跳过）
  if (q.card_id && !isMock) {
    const actions = document.createElement('div');
    actions.className = 'q-header-actions';
    const starBtn = document.createElement('button');
    starBtn.className = 'star-btn' + (state.starred.has(q.card_id) ? ' on' : '');
    starBtn.innerHTML = state.starred.has(q.card_id) ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
    starBtn.onclick = () => toggleStar(q, starBtn);
    actions.appendChild(starBtn);

    const masterKey = (state.keyMap && state.keyMap.master) || 'M';
    const masterBtn = document.createElement('button');
    masterBtn.className = 'master-btn';
    masterBtn.title = `标为已掌握并在后续跳过（按 ${masterKey}）`;
    masterBtn.innerHTML = `${uiIcon('check-circle')} 已掌握`;
    masterBtn.onclick = () => markMastered(q, masterBtn);
    actions.appendChild(masterBtn);
    qHeader.appendChild(actions);
  }
  area.appendChild(qHeader);
  // 回看入口：答过的可以只读回看（不会重新计分、不会重复提交复习）；模拟考不提供
  if (!isMock) addHistoryNav(area, state.history.length - 1);

  if (q.type === 'choice_cn') {
    addPrompt(area, q.prompt, true, 'q-prompt', true);
    addPhonetic(area, q.phonetic);
    renderOptions(area, q);
  } else if (q.type === 'choice_word') {
    addPrompt(area, q.prompt, false);
    renderOptions(area, q);
  } else if (q.type === 'fill_blank') {
    addPrompt(area, q.prompt, true, 'q-prompt');
    if (q.hint) addHint(area, `提示：${q.hint}`);
    renderOptions(area, q);
  } else if (q.type === 'spelling') {
    addPrompt(area, q.prompt, false, 'q-prompt');
    addHint(area, `首字母：${q.hint}`);
    renderSpelling(area, q);
  } else if (q.type === 'synonym') {
    // 同义词辨析：显示单词+音标，从 4 个英文选项中选最接近的同义词
    addPrompt(area, q.prompt, true, 'q-prompt', true);
    addPhonetic(area, q.phonetic);
    if (q.hint) addHint(area, `释义：${q.hint}`);
    renderOptions(area, q);
  } else if (q.type === 'wordform') {
    // 词形变化：例句挖空 + 词基提示，直接输入正确词形
    addPrompt(area, q.prompt, true, 'q-prompt');
    if (q.hint) addHint(area, `提示：${q.hint}`);
    renderSpelling(area, q);
  } else if (q.type === 'listening') {
    // 听音拼写：给出中文释义 + 发音，凭听音写出单词（雅思听力"听音写词"）
    if (q.hint) addHint(area, `释义：${q.hint}`);
    renderListening(area, q);
  }
  // 渲染完成后再记开始时间：作答耗时 = 本次展示 → 提交（历史回看不进入此函数，不计时）
  state.shownAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if (studyTimer && !isMock) studyTimer.startQuestion();
}

// 听音拼写：朗读按钮 + 输入框（复用拼写提交逻辑）
function renderListening(area, q) {
  const row = document.createElement('div');
  row.className = 'row center';
  row.style.justifyContent = 'center';
  const playBtn = document.createElement('button');
  playBtn.className = 'speak-btn';
  playBtn.title = '重听发音（Alt+R）';
  playBtn.innerHTML = `${uiIcon('volume')} 播放发音`;
  playBtn.onclick = () => speak(q.answer);
  row.appendChild(playBtn);
  area.appendChild(row);
  speak(q.answer, { silent: true }); // 进入即自动朗读
  renderSpelling(area, q);
}

function updateCardStarredLocal(cardId, starred) {
  if (starred) state.starred.add(cardId);
  else state.starred.delete(cardId);
  for (const item of state.questions) {
    if (item && item.card_id === cardId) item.starred = !!starred;
  }
  for (const entry of state.history) {
    if (entry?.q && entry.q.card_id === cardId) entry.q.starred = !!starred;
  }
  if (state.mode !== 'mock' && state.mode !== 'wrong') saveSession();
}

// 标星/取消标星当前单词
async function toggleStar(q, btn) {
  const next = !state.starred.has(q.card_id);
  try {
    await api(`/api/cards/${q.card_id}/star`, {
      method: 'POST',
      body: JSON.stringify({ starred: next }),
    });
    updateCardStarredLocal(q.card_id, next);
    btn.classList.toggle('on', next);
    btn.innerHTML = next ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
    showToast(next ? '已标记不熟' : '已取消标记', next ? 'success' : 'info');
  } catch (e) { showToast(e.message, 'error'); }
}

function addPrompt(parent, text, isEn, cls = 'q-prompt', withSpeak = false, autoSpeak = true) {
  const p = document.createElement('div');
  p.className = cls;
  p.textContent = text;
  if (withSpeak && isEn) {
    const row = document.createElement('div');
    row.className = 'q-prompt-row';
    row.appendChild(p);
    const btn = document.createElement('button');
    btn.className = 'speak-btn';
    btn.innerHTML = uiIcon('volume');
    btn.title = '朗读（按 R）';
    btn.onclick = () => speak(text);
    row.appendChild(btn);
    parent.appendChild(row);
    if (autoSpeak) speak(text, { silent: true }); // 自动朗读（失败不弹提示）
  } else {
    parent.appendChild(p);
  }
}
function addPhonetic(parent, ph) {
  if (!ph) return;
  const p = document.createElement('p');
  p.className = 'q-phonetic';
  p.textContent = `/${ph}/`;
  parent.appendChild(p);
}
function addHint(parent, text) {
  const p = document.createElement('p');
  p.className = 'q-hint';
  p.textContent = text;
  parent.appendChild(p);
}

function renderOptions(area, q) {
  const wrap = document.createElement('div');
  wrap.className = 'options';
  let answered = false;
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\s*；\s*/g, ';').replace(/\s*;\s*/g, ';').replace(/\s*、\s*/g, ';');
  const isChoiceWord = q.type === 'choice_word';
  const isFillBlank = q.type === 'fill_blank';
  const inlineMeaning = isChoiceWord || isFillBlank || q.type === 'synonym';
  const items = [];
  const buttons = [];
  // 统一的作答入口：点击与键盘 1-4 共用
  const select = (opt, btn) => {
    if (answered) return;
    answered = true;
    cancelOptionKeys(); // 作答后立即卸载键盘监听
    const correct = norm(opt) === norm(q.answer);
    btn.classList.add(correct ? 'correct' : 'wrong');
    if (!correct) {
      [...wrap.querySelectorAll('.option')].find((b) => b.dataset.word === q.answer)?.classList.add('correct');
    }
    // 展开释义：例句填空/看义选词/同义词辨析——答完后四个选项的释义全部展示（不遗漏任何单词）；
    // 被误选的词用警示色标出
    if (q.option_trans) {
      for (const it of items) {
        const isChosenWrong = !correct && it.opt === opt;
        const tran = q.option_trans[it.opt];
        it.el.innerHTML = `${tran ? escapeHtml(tran) : '<i>（暂无释义）</i>'}`;
        it.el.classList.add(isChosenWrong ? 'warn' : 'show');
      }
    }
    // 例句填空：答完后在句子下方展示中文翻译
    if (isFillBlank && q.sentence_cn) {
      const cn = document.createElement('p');
      cn.className = 'q-hint';
      cn.textContent = q.sentence_cn;
      wrap.parentNode.insertBefore(cn, wrap);
    }
    finishAnswer(q, correct, area, undefined, { chosen: opt });
  };
  q.options.forEach((opt, idx) => {
    const btn = document.createElement('button');
    btn.className = 'option';
    btn.dataset.word = opt;
    const mainRow = document.createElement('div');
    mainRow.className = 'opt-main';
    mainRow.innerHTML = `<span class="opt-key">${idx + 1}</span><span class="opt-text">${escapeHtml(opt)}</span>`;
    btn.appendChild(mainRow);
    let meaningIn = null;
    if (inlineMeaning) {
      // 释义显示在选项框内部（默认隐藏）
      meaningIn = document.createElement('span');
      meaningIn.className = 'opt-in';
      btn.appendChild(meaningIn);
      items.push({ opt, el: meaningIn });
    }
    btn.onclick = () => select(opt, btn);
    buttons.push(btn);
    wrap.appendChild(btn);
  });
  area.appendChild(wrap);
  // 键盘 1-4 快捷选择（不显示任何提示）：输入框聚焦或有弹窗时忽略
  const onKey = (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
    if (document.querySelector('.modal-overlay')) return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= buttons.length) {
      e.preventDefault();
      select(q.options[n - 1], buttons[n - 1]);
    }
  };
  window.addEventListener('keydown', onKey);
  optionKeyCleanup = () => window.removeEventListener('keydown', onKey);
}

let optionKeyCleanup = null;
function cancelOptionKeys() {
  if (optionKeyCleanup) { optionKeyCleanup(); optionKeyCleanup = null; }
}

let traceKeyCleanup = null;
function cancelTraceKeys() {
  if (traceKeyCleanup) { traceKeyCleanup(); traceKeyCleanup = null; }
}

function renderSpelling(area, q) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'spell-input';
  input.placeholder = '输入英文单词';
  input.autocomplete = 'off';
  input.spellcheck = false;
  let backspaces = 0;   // 退格次数（详细评级用）
  let usedHint = false; // 是否点过 .hint-btn
  let usedTrace = false; // 是否用过「跟写」（P2-9，本题 rating 上限记「难」）
  let hintBtn = null;
  let traceLink = null;

  // 拼写/词形：可选提示按钮（模拟考不提供提示）
  if (state.mode !== 'mock' && (q.type === 'spelling' || q.type === 'wordform')) {
    hintBtn = document.createElement('button');
    hintBtn.type = 'button';
    hintBtn.className = 'filter-btn hint-btn';
    hintBtn.innerHTML = `${uiIcon('lightbulb')} 看提示`;
    hintBtn.onclick = () => {
      if (usedHint) return;
      usedHint = true;
      hintBtn.disabled = true;
      hintBtn.textContent = '已使用提示';
      const p = document.createElement('p');
      p.className = 'q-hint';
      p.textContent = q.type === 'spelling'
        ? `以 “${q.answer.slice(-1)}” 结尾，共 ${q.answer.length} 个字母`
        : `以 “${q.answer[0]}” 开头，共 ${q.answer.length} 个字母`;
      area.insertBefore(p, input);
      setTimeout(() => input.focus(), 20);
    };
    area.appendChild(hintBtn);
  }
  area.appendChild(input);
  setTimeout(() => input.focus(), 50);

  const row = document.createElement('div');
  row.className = 'row center';
  row.style.justifyContent = 'center';
  const submitBtn = document.createElement('button');
  submitBtn.className = 'primary';
  submitBtn.textContent = '提交';
  submitBtn.onclick = () => { if (!input.disabled && input.value.trim()) submit(); };
  row.appendChild(submitBtn);

  const restoreSubmitAction = () => {
    state.submitAction = () => { if (!input.disabled && input.value.trim()) submit(); };
  };

  // P2-9 跟写辅助（仅拼写题；听力/词形与模拟考不提供）：原地逐字母描摹 → 收起答案 → 独立默写
  if (state.mode !== 'mock' && q.type === 'spelling') {
    const target = String(q.answer || '').trim();
    const isLetter = (ch) => /[A-Za-z]/.test(ch);
    const totalLetters = [...target].filter(isLetter).length;
    const nextLetter = (from) => {
      let i = from;
      while (i < target.length && !isLetter(target[i])) i++;
      return i;
    };
    const countLettersBefore = (idx) => {
      let n = 0;
      for (let i = 0; i < Math.min(idx, target.length); i++) if (isLetter(target[i])) n++;
      return n;
    };
    let cursor = 0;
    let wrongFlash = false;
    let wrongTimer = null;
    let completeTimer = null;

    const traceBox = document.createElement('div');
    traceBox.className = 'trace-box';
    traceBox.hidden = true;

    const headEl = document.createElement('div');
    headEl.className = 'trace-head';
    const traceTitle = document.createElement('p');
    traceTitle.className = 'trace-title';
    const actionsEl = document.createElement('div');
    actionsEl.className = 'trace-actions';
    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'trace-mini-btn';
    speakBtn.innerHTML = `${uiIcon('volume')} 朗读`;
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'trace-mini-btn';
    exitBtn.textContent = '退出';
    actionsEl.appendChild(speakBtn);
    actionsEl.appendChild(exitBtn);
    headEl.appendChild(traceTitle);
    headEl.appendChild(actionsEl);

    const wordEl = document.createElement('div');
    wordEl.className = 'trace-word';
    const statusEl = document.createElement('p');
    statusEl.className = 'trace-status q-hint';
    const traceInput = document.createElement('input');
    traceInput.type = 'text';
    traceInput.className = 'trace-input';
    traceInput.autocomplete = 'off';
    traceInput.autocapitalize = 'off';
    traceInput.spellcheck = false;

    traceBox.appendChild(headEl);
    traceBox.appendChild(wordEl);
    traceBox.appendChild(statusEl);
    traceBox.appendChild(traceInput);
    area.insertBefore(traceBox, input);

    const renderTrace = () => {
      const current = nextLetter(cursor);
      const typedCount = countLettersBefore(cursor);
      traceTitle.textContent = `跟写 · ${typedCount} / ${totalLetters}`;
      wordEl.innerHTML = '';
      for (let i = 0; i < target.length; i++) {
        const ch = target[i];
        const span = document.createElement('span');
        span.className = 'trace-char';
        if (!isLetter(ch)) { span.classList.add('sep'); span.textContent = ch; }
        else if (i < cursor) { span.classList.add('done'); span.textContent = ch; }
        else if (i === current) {
          span.classList.add('current');
          if (wrongFlash) span.classList.add('wrong');
          span.textContent = ch;
        } else span.textContent = ch;
        wordEl.appendChild(span);
      }
      if (!wrongFlash && current < target.length) {
        statusEl.textContent = '';
      }
    };

    const closeTrace = (focusMain = false) => {
      cancelTraceKeys();
      traceBox.hidden = true;
      traceBox.classList.remove('active', 'done', 'shake');
      traceInput.disabled = false;
      traceInput.blur();
      if (hintBtn) hintBtn.hidden = false;
      input.hidden = false;
      row.hidden = false;
      if (traceLink) {
        traceLink.innerHTML = `${uiIcon('pen')} 再跟写一遍`;
        traceLink.hidden = false;
      }
      restoreSubmitAction();
      if (focusMain && !input.disabled && area.isConnected) setTimeout(() => input.focus(), 20);
    };

    const shakeTrace = () => {
      traceBox.classList.remove('shake');
      void traceBox.offsetWidth;
      traceBox.classList.add('shake');
      setTimeout(() => traceBox.classList.remove('shake'), 120);
    };

    const completeTrace = () => {
      statusEl.textContent = '✓ 跟写完成，试着自己拼一遍';
      traceBox.classList.remove('active');
      traceBox.classList.add('done');
      traceInput.disabled = true;
      completeTimer = setTimeout(() => {
        completeTimer = null;
        closeTrace(true);
      }, 900);
    };

    const handleTraceChar = (ch) => {
      if (traceBox.hidden || traceInput.disabled) return;
      const r = (typeof window.traceStep === 'function') ? window.traceStep(target, cursor, ch) : { ok: false };
      if (!r.ok) {
        wrongFlash = true;
        if (wrongTimer) clearTimeout(wrongTimer);
        renderTrace();
        const cur = nextLetter(cursor);
        if (cur < target.length) statusEl.textContent = `应输入 “${target[cur]}”`;
        shakeTrace();
        wrongTimer = setTimeout(() => {
          wrongTimer = null;
          wrongFlash = false;
          if (!traceBox.hidden && !traceInput.disabled) renderTrace();
        }, 220);
        return;
      }
      if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
      wrongFlash = false;
      cursor = r.nextIndex;
      renderTrace();
      if (nextLetter(cursor) >= target.length) completeTrace();
    };

    const onTraceKey = (e) => {
      if (traceBox.hidden || traceInput.disabled) return;
      if (document.querySelector('.modal-overlay')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.isComposing || e.keyCode === 229) {
        statusEl.textContent = '检测到中文输入法，请切回英文键盘以逐字母跟写';
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTrace(true); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); return; }
      if (e.key.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        if (isLetter(e.key)) handleTraceChar(e.key);
      }
    };

    const openTrace = () => {
      if (input.disabled) return;
      usedTrace = true;
      input.value = '';
      input.blur();
      input.hidden = true;
      row.hidden = true;
      if (hintBtn) hintBtn.hidden = true;
      if (traceLink) traceLink.hidden = true;
      state.submitAction = null;

      cursor = 0;
      wrongFlash = false;
      traceInput.disabled = false;
      traceBox.classList.remove('done', 'shake');
      traceBox.classList.add('active');
      traceBox.hidden = false;
      renderTrace();
      speak(target, { silent: true });

      cancelTraceKeys();
      window.addEventListener('keydown', onTraceKey, true);
      traceKeyCleanup = () => {
        window.removeEventListener('keydown', onTraceKey, true);
        if (completeTimer) { clearTimeout(completeTimer); completeTimer = null; }
        if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
      };
      setTimeout(() => { if (!traceBox.hidden && !traceInput.disabled) traceInput.focus(); }, 20);
    };

    traceBox.onclick = (e) => {
      if (e.target && e.target.closest('button')) return;
      if (!traceInput.disabled) traceInput.focus();
    };
    speakBtn.onclick = (e) => {
      e.stopPropagation();
      speak(target, { force: true });
      if (!traceInput.disabled) traceInput.focus();
    };
    exitBtn.onclick = (e) => {
      e.stopPropagation();
      closeTrace(true);
    };
    traceInput.oninput = (e) => {
      if (e && e.isComposing) return;
      const val = traceInput.value;
      traceInput.value = '';
      if (!val) return;
      for (const ch of val) {
        if (isLetter(ch)) handleTraceChar(ch);
      }
    };

    traceLink = document.createElement('button');
    traceLink.type = 'button';
    traceLink.className = 'trace-link';
    traceLink.innerHTML = `${uiIcon('pen')} 不会拼？跟写一遍`;
    traceLink.onclick = openTrace;
    area.appendChild(traceLink);
  }
  // 记录退格次数（输入法组合过程忽略）
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Backspace' && !input.disabled) backspaces++;
  });

  area.appendChild(row);

  const submit = () => {
    if (input.disabled) return;
    cancelTraceKeys();
    if (traceLink) traceLink.hidden = true;
    const val = input.value.trim();
    // 容错：大小写、首尾空格/标点、弯引号差异不算错；支持英美拼写互认
    const normSpell = (s) => s.toLowerCase().trim()
      .replace(/[''`]/g, "'").replace(/[.,!?;:、。！？；：]+$/g, '');
    const sv = window.SpellingVariants;
    const normIn = normSpell(val);
    const normAns = normSpell(q.answer);
    const exact = normIn === normAns;
    const variantMatched = !exact && !!(sv && sv.isSpellingVariant(normIn, normAns));
    const correct = exact || variantMatched;
    // 轻微拼写错误（个别字母拼错）：不算不熟，直接纠正，按"困难"记录；
    // 词形变化只容忍 1 个字符的笔误——更宽的容错会把"错误词形"（important/importance）误判为接近正确
    const canonDist = sv
      ? Math.min(editDistance(normIn, normAns), editDistance(sv.canonicalSpelling(normIn), sv.canonicalSpelling(normAns)))
      : editDistance(normIn, normAns);
    const maxNear = Math.max(1, Math.floor(normAns.replace(/[^a-z'-]/gi, '').length * 0.25));
    const near = !correct && (q.type === 'wordform'
      ? canonDist === 1
      : (isNearMiss(normIn, normAns) || (canonDist > 0 && canonDist <= maxNear)));
    input.disabled = true;
    submitBtn.disabled = true;
    input.blur();
    if (correct) {
      input.classList.add('correct');
    } else if (near) {
      input.value = `${val}`;
      input.classList.add('near');
      const tip = document.createElement('p');
      tip.className = 'spell-near-tip';
      tip.innerHTML = q.type === 'wordform'
        ? `接近正确，正确词形：<b>${escapeHtml(q.answer)}</b>`
        : `接近正确，正确拼写：<b>${escapeHtml(q.answer)}</b>`;
      input.insertAdjacentElement('afterend', tip);
    } else {
      input.value = `${val}  （正确${q.type === 'wordform' ? '词形' : ''}：${q.answer}）`;
      input.classList.add('wrong');
    }
    if (q.sentence_cn) {
      const cn = document.createElement('p');
      cn.className = 'q-hint';
      cn.textContent = q.sentence_cn;
      area.appendChild(cn);
    }
    finishAnswer(q, correct || near, area, near ? 2 : undefined, { input: val, near, variantMatched, backspaces, usedHint, usedTrace });
    if (!correct && state.mode !== 'mock') {
      openSpellCorrectModal({
        target: q.answer,
        userInput: val,
        near,
        isWordform: q.type === 'wordform',
        headword: q.headword,
      });
    }
  };
  input.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && input.value.trim()) submit();
  };
  // 快捷键 Enter → 触发本题提交（已提交/禁用时安全 no-op）
  state.submitAction = () => { if (!input.disabled && input.value.trim()) submit(); };
}

// 拼写错误 / 轻微拼写错误纠正弹窗：弹出跟写一遍以强化肌肉记忆
function openSpellCorrectModal({ target, userInput, near, isWordform }) {
  const letters = [...String(target || '')].filter((ch) => /[A-Za-z]/.test(ch)).length;
  if (!letters) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay spell-correct-modal';
  overlay.innerHTML = `
    <div class="modal-card settings-modal-card" role="dialog" aria-modal="true" style="max-width:520px">
      <p class="modal-message" style="margin-bottom:4px">${near ? '接近正确 · 跟写一遍巩固拼写' : '拼写有误 · 跟写一遍记住正确拼写'}</p>
      <div class="spell-diff">
        <span>你的输入：<del>${escapeHtml(userInput || '（空）')}</del></span>
        <button type="button" class="speak-btn" id="sc-speak" title="朗读">${uiIcon('volume')} 朗读</button>
      </div>
      <div class="trace-box active" id="sc-trace-box">
        <div class="trace-head">
          <p class="trace-title" id="sc-title">跟写${isWordform ? '词形' : ''} · 0 / ${letters}</p>
        </div>
        <div class="trace-word" id="sc-word"></div>
        <p class="trace-status q-hint" id="sc-status">直接输入对应字母，按 Esc 跳过</p>
        <input type="text" class="trace-input" id="sc-input" autocomplete="off" autocapitalize="off" spellcheck="false">
      </div>
      <div class="modal-actions">
        <button type="button" class="modal-btn cancel" id="sc-skip">跳过 (Esc)</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const box = overlay.querySelector('#sc-trace-box');
  const titleEl = overlay.querySelector('#sc-title');
  const wordEl = overlay.querySelector('#sc-word');
  const statusEl = overlay.querySelector('#sc-status');
  const traceInput = overlay.querySelector('#sc-input');
  let cursor = 0;
  let closed = false;
  let autoCloseTimer = null;

  const advanceCursor = () => {
    while (cursor < target.length && !/[A-Za-z]/.test(target[cursor])) cursor++;
  };
  advanceCursor();

  const render = (wrongAt = -1) => {
    const doneCount = [...target.slice(0, cursor)].filter((c) => /[A-Za-z]/.test(c)).length;
    titleEl.textContent = `跟写${isWordform ? '词形' : ''} · ${doneCount} / ${letters}`;
    wordEl.innerHTML = '';
    for (let i = 0; i < target.length; i++) {
      const ch = target[i];
      const span = document.createElement('span');
      span.className = 'trace-char';
      span.textContent = ch;
      if (!/[A-Za-z]/.test(ch)) span.classList.add('sep');
      else if (i < cursor) span.classList.add('done');
      else if (i === cursor) span.classList.add(wrongAt === i ? 'wrong' : 'current');
      wordEl.appendChild(span);
    }
  };
  render();

  const close = () => {
    if (closed) return;
    closed = true;
    if (autoCloseTimer) clearTimeout(autoCloseTimer);
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (advanceState) advanceState.createdAt = Date.now();
  };

  const triggerShake = () => {
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
    setTimeout(() => box.classList.remove('shake'), 120);
  };

  const handleChar = (ch) => {
    if (closed || traceInput.disabled) return;
    const r = (typeof window.traceStep === 'function') ? window.traceStep(target, cursor, ch) : { ok: false };
    if (r.ok) {
      cursor = r.nextIndex;
      render();
      if (cursor >= target.length) {
        box.classList.remove('active');
        box.classList.add('done');
        traceInput.disabled = true;
        statusEl.textContent = '✓ 跟写完成！';
        speak(target, { silent: true });
        autoCloseTimer = setTimeout(close, 450);
      }
    } else if (typeof ch === 'string' && ch.length === 1 && /[A-Za-z]/.test(ch)) {
      triggerShake();
      render(cursor);
      setTimeout(() => { if (!closed && !traceInput.disabled) render(); }, 120);
    }
  };

  const onKey = (e) => {
    if (closed || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key && e.key.length === 1 && /[A-Za-z]/.test(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      handleChar(e.key);
    }
  };

  window.addEventListener('keydown', onKey, true);
  overlay.querySelector('#sc-speak').onclick = () => { speak(target, { force: true }); if (!traceInput.disabled) traceInput.focus(); };
  overlay.querySelector('#sc-skip').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  box.onclick = () => { if (!traceInput.disabled) traceInput.focus(); };
  traceInput.oninput = (e) => {
    if (e.isComposing) return;
    const val = traceInput.value;
    traceInput.value = '';
    for (const ch of val) handleChar(ch);
  };
  setTimeout(() => { if (!closed && !traceInput.disabled) traceInput.focus(); }, 20);
}

// ---------- 答错补练 / 加固题（动态追加） ----------
// 队列本身在服务端只含"到期词 + 星标混入词"，题数在进入时是固定的；
// 作答时只有答错才会追加练习（普通词 +1 道补练，极度不熟词再 +1 道加固），
// 因此总题数只会增加、不会减少，"首页/按钮/进入后"三处数字完全一致。
function insertPracticePlaceholder(q, offset, flag) {
  const at = Math.min(state.index + offset, state.questions.length);
  const placeholder = { ...q, [flag]: true };
  state.questions.splice(at, 0, placeholder);
  return placeholder;
}

function replacePracticeQuestion(placeholder, q, nq, flag) {
  if (!nq) return false;
  const idx = state.questions.indexOf(placeholder);
  if (idx < 0) return false;
  state.questions[idx] = {
    card_id: q.card_id, word_id: q.word_id, headword: q.headword,
    hard: !!q.hard, ...nq, [flag]: true,
  };
  return true;
}

function removePracticePlaceholder(placeholder) {
  const idx = state.questions.indexOf(placeholder);
  if (idx >= 0) state.questions.splice(idx, 1);
}

function addPracticeQuestions(q) {
  // 1) 答错补练：换题型，插到 4 题之后（同步占位 → 立即反映到总题数）
  const retryPh = insertPracticePlaceholder(q, 4, '_retried');
  let count = 1;
  const retryPromise = api(`/api/words/${q.word_id}/question?exclude=${encodeURIComponent(q.type)}`)
    .then((nq) => { replacePracticeQuestion(retryPh, q, nq, '_retried'); return nq; })
    .catch(() => null); // 拉题失败时保留原题占位兜底
  // 2) 加固题：极度不熟词（标星/错≥2）再追加一道与首题、补练题都不同的题型
  if (q.hard && state.questions.length >= 7) {
    const reinPh = insertPracticePlaceholder(q, 7, '_reinforced');
    count = 2;
    retryPromise.then((retryQ) => {
      const ex = retryQ?.type ? `${q.type},${retryQ.type}` : q.type;
      return api(`/api/words/${q.word_id}/question?exclude=${encodeURIComponent(ex)}`);
    }).then((nq) => {
      if (!replacePracticeQuestion(reinPh, q, nq, '_reinforced')) removePracticePlaceholder(reinPh);
    }).catch(() => removePracticePlaceholder(reinPh));
  }
  return count;
}

// 提交复习评分（fire-and-forget + keepalive：关页/刷新也能送达；
// 记入 pendingReviews，开新会话/刷新计数前会等待落库；失败的历史条目标记 pending，后续补发）
function submitReview(q, rating, area, entry = null) {
  const p = fetch(`/api/cards/${q.card_id}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rating,
      qtype: q.type,
      duration_ms: entry?.duration || 0,
      duration_slices: entry?.duration_slices || undefined,
      used_trace: entry?.ratingMeta?.usedTrace ? 1 : 0,
    }),
    keepalive: true,
  }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then((data) => {
    // 标星词连对 3 次（评分≥3）服务端自动摘星：同步本地状态、按钮褪回未标星样式
    if (data?.auto_unstarred) {
      updateCardStarredLocal(q.card_id, false);
      const sb = area.querySelector('.star-btn');
      if (sb) {
        sb.classList.remove('on');
        sb.innerHTML = `${uiIcon('star')} 标记不熟`;
      }
      showToast(`「${q.headword}」已掌握，自动取消不熟标记`, 'success');
    }
    if (entry) delete entry.pending;
  }).catch(() => {
    if (entry) entry.pending = true; // 网络/服务中断时稍后补发，避免这次评分丢失导致明日仍到期
  });
  state.pendingReviews.push(p);
  p.finally(() => {
    const i = state.pendingReviews.indexOf(p);
    if (i >= 0) state.pendingReviews.splice(i, 1);
  });
}

// 补发此前提交失败的复习评分（例如答题瞬间服务端正好重启）
let flushingReviews = false;
async function flushPendingReviews() {
  const entries = state.history.filter((e) => e && e.pending && e.q);
  if (!entries.length || flushingReviews) return;
  flushingReviews = true;
  try {
    for (const entry of entries) {
      try {
        const r = await fetch(`/api/cards/${entry.q.card_id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rating: entry.rating,
            qtype: entry.q.type,
            duration_ms: entry.duration || 0,
            duration_slices: entry.duration_slices || undefined,
          }),
          keepalive: true,
        });
        if (r.ok) delete entry.pending;
        else if (r.status >= 400 && r.status < 500) delete entry.pending; // 4xx 重试也不会成功，放弃
      } catch { /* 下次再试 */ }
    }
  } finally {
    flushingReviews = false;
  }
}

// 朗读 + 详解（音标/完整释义/例句/同根近义词）；isStale 用于竞态防护
function appendWordDetails(area, q, isStale) {
  if (!q.headword) return;
  const speakBtn = document.createElement('button');
  speakBtn.className = 'speak-btn result-speak';
  speakBtn.innerHTML = `${uiIcon('volume')} 朗读单词`;
  speakBtn.onclick = () => speak(q.headword);
  area.appendChild(speakBtn);

  api(`/api/lookup/${encodeURIComponent(q.headword)}`).then((d) => {
    // 竞态防护：请求返回时若已翻到下一页，丢弃这次结果
    if (isStale?.() || !area.isConnected) return;
    const box = document.createElement('div');
    box.className = 'related-box';
    let html = '';
    // 完整释义（分行）
    if (d.cn?.phonetic) html += `<p class="q-phonetic" style="margin-bottom:6px">/${escapeHtml(d.cn.phonetic)}/</p>`;
    if (d.cn?.translation) {
      html += d.cn.translation.split('\n').map((t) =>
        `<p class="detail-trans" style="font-size:14px;margin-top:2px">${escapeHtml(t)}</p>`).join('');
    }
    html += deckBadgesHtml(d);
    // 例句（带中文翻译，最多 2 句，单词可点击即查）
    if (d.examples?.length) {
      html += `<p class="chart-title" style="margin-top:12px">例句</p>` + d.examples.slice(0, 2).map((ex) =>
        `<p class="detail-example">${renderClickableSentence(ex.sentence, q.headword)}${ex.sentence_cn ? `<br><span class="muted">${escapeHtml(ex.sentence_cn)}</span>` : ''}</p>`).join('');
    }
    // 短语搭配 / 词源（P2-10）：默认收起；无数据不渲染整块
    html += phrasesAndEtymologyHtml(d);
    // 同根/近义词：只保留词典里有释义的词，避免出现过偏或无释义词
    const rel = (d.related || []).filter((r) => r.kind === 'relative' && r.tran).slice(0, 6);
    const syn = (d.related || []).filter((r) => r.kind === 'synonym' && r.tran).slice(0, 4);
    const chip = (r, withPos) =>
      `<span class="rel-chip clickable" title="${escapeHtml(r.tran || '')}" data-w="${escapeHtml(r.word)}" data-tr="${escapeHtml(r.tran || '')}" onclick="showWordDetail(this.dataset.w, this.dataset.tr)">${escapeHtml(r.word)}${withPos && r.pos ? ` <i>${escapeHtml(r.pos)}</i>` : ''}<br><span class="muted" style="font-size:11px">${escapeHtml(String(r.tran).split(/[；;，]/)[0])}</span></span>`;
    if (rel.length) html += `<p class="chart-title" style="margin-top:12px">同根词</p>` + rel.map((r) => chip(r, true)).join('');
    if (syn.length) html += `<p class="chart-title" style="margin-top:10px">近义词</p>` + syn.map((r) => chip(r, false)).join('');
    box.innerHTML = html || '<p class="muted" style="font-size:13px">暂无详解数据</p>';
    area.appendChild(box);
  }).catch(() => {});
}

function finishAnswer(q, correct, area, ratingOverride, meta = {}) {
  state.answeredCurrent = true;
  const isMock = state.mode === 'mock';
  // 原始答题耗时（未夹取）：优先走带空闲暂停与跨日切分的活动计时器；模考或降级回退 performance.now()
  let elapsedMs = null;
  let duration = 0;
  let durationSlices = null;
  if (!isMock && studyTimer) {
    const tRes = studyTimer.finishQuestion();
    elapsedMs = tRes.rawElapsedMs;
    duration = tRes.durationMs;
    if (Array.isArray(tRes.slices) && tRes.slices.length >= 2) durationSlices = tRes.slices;
  } else if (state.shownAt != null) {
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    elapsedMs = Math.max(0, Math.round(now - state.shownAt));
    duration = Math.min(180000, Math.max(150, elapsedMs));
  }
  state.shownAt = null;

  // 评分（P0-2）：详细评级交给 gradeAnswer 纯函数；关闭开关/异常时退回旧规则
  const near = !!meta.near;
  const backspaces = Math.max(0, Number(meta.backspaces) || 0);
  const usedHint = !!meta.usedHint;
  const usedTrace = !!meta.usedTrace;
  const detailed = !!(state.grading && state.grading.detailed) && typeof window.gradeAnswer === 'function';
  let rating;
  if (near) rating = 2; // 近似拼写（拼写/词形）固定记「难」
  else if (ratingOverride != null) rating = ratingOverride;
  else if (detailed) {
    rating = window.gradeAnswer({
      correct,
      near: false,
      backspaces,
      usedHint,
      elapsedMs,
      kind: q.type,
      easyMs: state.grading.easyMs,
    });
  } else rating = correct ? 3 : 1;
  // P2-9：用过跟写的题最高只记「难」，避免虚高
  if (usedTrace && rating > 2) rating = 2;
  const ratingMeta = { backspaces, usedHint, usedTrace, elapsedMs, near };
  state.totalAttempts = (state.totalAttempts || 0) + 1;
  if (correct) state.correctCount++;
  else if (!isMock) {
    // 错词记录（含本轮内答错次数）；模拟考不进入学习轮次的错词统计
    const w = state.wrongList.find((x) => x.card_id === q.card_id);
    if (w) w.count = (w.count || 1) + 1;
    else state.wrongList.push({ card_id: q.card_id, word_id: q.word_id, headword: q.headword, type: q.type, count: 1 });
  }
  // 模拟考只记录作答（用于成绩单），不写 history / 不提交 review
  if (isMock) {
    state.mockAnswers[state.index] = {
      answered: true, correct, near, variantMatched: !!meta.variantMatched,
      type: q.type, headword: q.headword,
      chosen: meta.chosen ?? meta.input ?? null,
      answer: q.answer,
    };
  }
  // 记录已答历史：供"上一个单词"只读回看（不重新计分、不重复提交）
  const entry = {
    index: state.index,
    q: { ...q },
    correct,
    rating,
    duration, // 提交耗时（补发时沿用，不重新计时）
    duration_slices: durationSlices,
    chosen: meta.chosen ?? null,
    input: meta.input ?? null,
    near: !!meta.near,
    variantMatched: !!meta.variantMatched,
    ratingMeta,
    at: Date.now(),
  };
  if (!isMock) state.history.push(entry);
  // 答错加练：只在"本题第一次作答"时追加，补练题/加固题本身答错不再套娃（模拟考不追加）
  const firstAttempt = !q._retried && !q._reinforced;
  if (!isMock && firstAttempt && !correct) addPracticeQuestions(q);

  // 提交评分（不再有"答对就撤加固题"的逻辑——那会让总题数越答越少）；模拟考绝不提交
  if (!isMock) submitReview(q, rating, area, entry);

  const result = document.createElement('p');
  result.className = `q-result ${correct ? 'ok' : 'no'}`;
  result.innerHTML = correct
    ? `${uiIcon('check-circle')} ${pickRandom(['回答正确！', '太棒了！', '完全正确！'])}`
    : `${uiIcon('x-circle')} 答错了，正确答案是：<b>${escapeHtml(q.answer)}</b>`;
  if (correct && meta.variantMatched) {
    result.innerHTML += `<br><span class="muted" style="font-size:13px">英美拼法均正确（词表拼写：${escapeHtml(q.answer)}）</span>`;
  }
  area.appendChild(result);

  // 答对后自动朗读（设置项，默认关闭；听力题渲染时已自动播放，不重复）
  if (correct && state.audio && state.audio.autoPlay && q.type !== 'listening') {
    const word = q.headword || q.answer;
    if (word) speak(word, { silent: true });
  }

  const isLast = state.index + 1 >= state.questions.length;
  const nextBtn = document.createElement('button');
  nextBtn.className = 'primary next-btn';
  nextBtn.innerHTML = (isMock ? (isLast ? '查看成绩' : '下一题') : (isLast ? '查看结果' : '下一个')) + ' ' + uiIcon('arrow-right');
  area.appendChild(nextBtn);

  // 详解：记录发起时的题号，翻页后返回的结果直接丢弃（防串题）
  const askedAt = state.index;
  appendWordDetails(area, q, () => state.index !== askedAt);

  if (!isMock) saveSession(); // 立即持久化作答历史/新增补练题（刷新或退出后可恢复结果态）；模拟考不落盘
  armAdvance(nextBtn);
}

// 结果态的"下一个"：按钮点击与全局快捷键（Enter/Space）共用；
// 保留 350ms 防误触（刚答完立刻按回车不翻页）
let advanceState = null;

function armAdvance(btn) {
  const createdAt = Date.now();
  const st = { createdAt };
  st.fire = () => {
    if (advanceState !== st) return;
    advanceState = null;
    nextQuestion();
  };
  btn.onclick = () => { if (Date.now() - createdAt >= 350) st.fire(); };
  advanceState = st;
}

function cancelAdvance() { advanceState = null; }

/* ---------- 快捷键（P0-4 + 自定义快捷键 + 一键已掌握） ---------- */
let shortcutPanel = null;

async function markMastered(q, btn) {
  if (!q || !q.card_id || state.mode === 'mock' || markMastered._busy) return;
  markMastered._busy = true;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/cards/${q.card_id}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ suspended: 1, sync: true }),
    });
    if (q.headword) {
      for (const w of state.deckWords) {
        if (w && w.headword === q.headword) w.suspended = 1;
      }
      // 清除当前队列后续对同一个词的补练/加固题
      for (let i = state.questions.length - 1; i > state.index; i--) {
        if (state.questions[i]?.headword === q.headword) state.questions.splice(i, 1);
      }
    }
    if (state.mode !== 'mock' && state.mode !== 'wrong') saveSession();
    showToast(`已将「${q.headword}」标为已掌握，后续不再出现`, 'success');
    cancelAdvance();
    cancelOptionKeys();
    cancelTraceKeys();
    nextQuestion();
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast(e.message || '操作失败', 'error');
  } finally {
    markMastered._busy = false;
  }
}

function openShortcutPanel() {
  if (shortcutPanel) return shortcutPanel;
  const km = state.keyMap || (window.KeyBindings && window.KeyBindings.DEFAULT_KEY_MAP) || {
    next: 'Space', star: 'S', replay: 'R', master: 'M', help: '?',
  };
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay shortcut-panel';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" style="max-width:560px">
      <p class="modal-message" style="margin-bottom:2px">键盘快捷键</p>
      <div class="shortcut-cols">
        <div>
          <p class="chart-title">答题</p>
          <p class="shortcut-row"><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd><kbd>4</kbd><span>选择选项</span></p>
          <p class="shortcut-row"><kbd>Enter</kbd><span>提交 / 下一题</span></p>
          <p class="shortcut-row"><kbd>${escapeHtml(km.next)}</kbd><span>下一题</span></p>
          <p class="shortcut-row"><kbd>${escapeHtml(km.star)}</kbd><span>标星 / 取消不熟</span></p>
          <p class="shortcut-row"><kbd>${escapeHtml(km.replay)}</kbd><span>重听发音（输入时用 Alt+${escapeHtml(km.replay)}）</span></p>
          <p class="shortcut-row"><kbd>${escapeHtml(km.master)}</kbd><span>标为已掌握（跳过）</span></p>
        </div>
        <div>
          <p class="chart-title">导航</p>
          <p class="shortcut-row"><kbd>←</kbd><kbd>→</kbd><span>回看上一题 / 下一题</span></p>
          <p class="shortcut-row"><kbd>Esc</kbd><span>关闭弹窗 / 返回 / 退出</span></p>
          <p class="shortcut-row"><kbd>${escapeHtml(km.help)}</kbd><span>打开本面板</span></p>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="modal-btn cancel" id="shortcut-custom">自定义快捷键</button>
        <button type="button" class="modal-btn ok primary" id="shortcut-ok">知道了</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  shortcutPanel = overlay;
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (shortcutPanel === overlay) shortcutPanel = null;
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      const overlays = document.querySelectorAll('.modal-overlay');
      if (overlays[overlays.length - 1] !== overlay) return;
      e.preventDefault();
      close();
    }
  };
  overlay._close = close;
  overlay.querySelector('#shortcut-ok').onclick = close;
  overlay.querySelector('#shortcut-custom').onclick = () => { close(); openSettings('keys'); };
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  window.addEventListener('keydown', onKey, true);
  return overlay;
}

// 全局快捷键入口：纯逻辑在 keys.js，这里只做「意图 → 动作」
function handleShortcut(e) {
  if (!e || e.isComposing || e.keyCode === 229 || e.repeat) return;
  if (e.defaultPrevented) return; // 已被输入框/弹窗自己的键盘处理消费
  if (wordPopover) {
    if (e.key === 'Escape') { e.preventDefault(); closeWordPopover(); }
    return;
  }
  const active = document.activeElement;
  const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test((active && active.tagName) || '');
  const hasModal = !!document.querySelector('.modal-overlay');

  // 历史回看：←/→ 逐题回看（纯函数不处理方向键）
  if (state.historyPos != null && !hasModal && !inInput && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    if (e.key === 'ArrowLeft' && state.historyPos > 0) openHistoryView(state.historyPos - 1);
    else if (e.key === 'ArrowRight' && state.historyPos < state.history.length - 1) openHistoryView(state.historyPos + 1);
    return;
  }

  let view = 'view-home';
  for (const v of VIEWS) {
    const el = document.getElementById(v);
    if (el && !el.hidden) { view = v; break; }
  }
  const resolver = typeof window.resolveKeyIntent === 'function' ? window.resolveKeyIntent : null;
  if (!resolver) return;
  const intent = resolver({
    key: e.key,
    code: e.code,
    ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
    inInput, hasModal, view,
    answered: !!state.answeredCurrent,
    historyPos: state.historyPos,
    keyMap: state.keyMap,
  });
  if (!intent) return;
  e.preventDefault();

  switch (intent) {
    case 'next':
      if (advanceState && Date.now() - advanceState.createdAt >= 350) advanceState.fire();
      break;
    case 'submit':
      if (typeof state.submitAction === 'function') state.submitAction();
      break;
    case 'star': {
      if (state.mode === 'mock') break; // 模拟考中不做任何写操作
      const q = state.historyPos != null ? state.history[state.historyPos]?.q : state.questions[state.index];
      const btn = document.querySelector('#question-area .star-btn');
      if (q && btn) toggleStar(q, btn);
      break;
    }
    case 'master': {
      if (state.mode === 'mock' || state.historyPos != null) break;
      const q = state.questions[state.index];
      const btn = document.querySelector('#question-area .master-btn');
      if (q) markMastered(q, btn);
      break;
    }
    case 'replay': {
      const q = state.historyPos != null ? state.history[state.historyPos]?.q : state.questions[state.index];
      if (!q) break;
      // 未作答态仅对本身展示英文词或听音的题型放行，避免给看义选词/拼写/例句填空提前泄底
      if (state.historyPos == null && !state.answeredCurrent &&
          !['listening', 'choice_cn', 'synonym'].includes(q.type)) break;
      if (q.type === 'listening') speak(q.answer, { force: true });
      else speak(q.headword || q.answer, { force: true });
      break;
    }
    case 'help':
      openShortcutPanel();
      break;
    case 'close': {
      const modals = document.querySelectorAll('.modal-overlay');
      const top = modals[modals.length - 1];
      if (top) { if (typeof top._close === 'function') top._close(); else top.remove(); }
      else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      break;
    }
    case 'back':
      if (state.historyPos != null) backToCurrentQuestion();
      else abortStudy();
      break;
    case 'exit':
      abortStudy();
      break;
    default:
      break;
  }
}

const shortcutHelpBtn = document.getElementById('shortcut-help-btn');
if (shortcutHelpBtn) shortcutHelpBtn.onclick = () => openShortcutPanel();

function nextQuestion() {
  state.index++;
  if (state.index >= state.questions.length) {
    if (state.mode === 'mock') return finishMockExam('done');
    return finishStudy();
  }
  renderQuestion();
}

function finishStudy() {
  closeWordPopover();
  updateIdleBadge(false);
  cancelTraceKeys();
  cleanupHistoryKeys();
  state.historyPos = null;
  clearSession();
  if (state.mode === 'wrong') return finishWrongRound();
  $('#study-back').innerHTML = `${uiIcon('arrow-left')} 返回词库`;
  const pct = Math.round((state.correctCount / Math.max(state.totalAttempts, 1) * 100));
  const wordCount = new Set(state.questions.map((q) => q.card_id)).size;
  const elapsedMs = studyTimer ? studyTimer.getSessionElapsedMs() : (state.sessionStartedAt ? Date.now() - state.sessionStartedAt : 0);
  const wrongHtml = state.wrongList.length
    ? `<div class="wrong-list">
        <p class="chart-title">${uiIcon('x-circle')} 本轮错词（${state.wrongList.length}）</p>
        <div id="wrong-items"></div>
        <div class="row center" style="margin-top:12px;justify-content:center">
          <button class="primary" id="review-wrong">只复习这 ${state.wrongList.length} 个错词</button>
        </div>
      </div>`
    : '';
  $('#question-area').innerHTML = `
    <div style="text-align:center">
      <p class="q-prompt">${uiIcon('trophy')} 本轮完成！</p>
      <p class="q-hint" style="margin-top:12px">
        共 ${wordCount} 词 · 正确率 ${pct}% · 用时 ${fmtElapsed(elapsedMs)}
      </p>
      <div class="finish-actions">
        <button class="primary big" onclick="navigate('#/study/' + state.currentDeck + '/new')">再学一批新词</button>
        <button class="big" onclick="navigate('#/study/' + state.currentDeck + '/free')">自由复习一轮</button>
        <button class="big" onclick="openDeck(state.currentDeck)">返回词库</button>
      </div>
    </div>
    ${wrongHtml}`;
  // 错词列表：词左、错因右对齐，点击单词可看词卡
  const wrap = document.getElementById('wrong-items');
  if (wrap) {
    state.wrongList.forEach((w) => {
      const item = document.createElement('div');
      item.className = 'wrong-item';
      item.innerHTML = `<b class="word-click">${escapeHtml(w.headword)}</b><span class="muted">${TYPE_NAMES[w.type] || w.type} · 错 ${w.count || 1} 次</span>`;
      item.querySelector('.word-click').onclick = () => showWordDetail(w.headword);
      wrap.appendChild(item);
    });
    document.getElementById('review-wrong').onclick = () => reviewWrongOnly();
  }
  $('#progress-fill').style.width = '100%';
  $('#study-progress').textContent = '完成';
}

// 错词巩固完成页：按服务端毕业状态分「已毕业 / 仍不熟」两组（数字同源于 wrong-book 接口）
async function finishWrongRound() {
  const deckId = state.currentDeck;
  const area = $('#question-area');
  $('#study-back').innerHTML = `${uiIcon('arrow-left')} 返回词库`;
  $('#progress-fill').style.width = '100%';
  $('#study-progress').textContent = '完成';
  const pct = Math.round((state.correctCount / Math.max(state.totalAttempts, 1)) * 100);
  const elapsedMs = studyTimer ? studyTimer.getSessionElapsedMs() : (state.sessionStartedAt ? Date.now() - state.sessionStartedAt : 0);
  const roundWords = [...new Set(state.questions.map((q) => q.headword))];
  area.innerHTML = `
    <div style="text-align:center">
      <p class="q-prompt">${uiIcon('trophy')} 本轮巩固完成！</p>
      <p class="q-hint" style="margin-top:12px">${roundWords.length} 词 · 正确率 ${pct}% · 用时 ${fmtElapsed(elapsedMs)}</p>
      <p class="muted">正在整理毕业情况…</p>
    </div>`;
  let items = [];
  try {
    await settlePendingReviews();
    const data = await api(`/api/wrong-book?status=all&deck_id=${deckId}`);
    items = data.items || [];
  } catch { /* 接口失败时仍展示基础统计 */ }
  const byWord = new Map(items.map((x) => [x.headword, x]));
  const graduated = roundWords.filter((h) => byWord.get(h)?.cleared_at);
  const still = roundWords.filter((h) => !byWord.get(h)?.cleared_at);
  const chips = (arr) => arr.length
    ? `<div class="word-chips">${arr.map((h) =>
        `<button class="word-chip" onclick="showWordDetail('${jsStr(h)}')">${escapeHtml(h)}</button>`).join('')}</div>`
    : '<p class="muted" style="font-size:13px">（无）</p>';
  area.innerHTML = `
    <div style="text-align:center">
      <p class="q-prompt">${uiIcon('trophy')} 本轮巩固完成！</p>
      <p class="q-hint" style="margin-top:12px">${roundWords.length} 词 · 正确率 ${pct}% · 用时 ${fmtElapsed(elapsedMs)}</p>
    </div>
    <div class="wrong-round-group">
      <p class="chart-title">${uiIcon('check-circle')} 已掌握 · ${graduated.length}</p>
      ${chips(graduated)}
    </div>
    <div class="wrong-round-group">
      <p class="chart-title">${uiIcon('x-circle')} 待巩固 · ${still.length}</p>
      ${chips(still)}
    </div>
    <div class="finish-actions">
      <button class="primary big" type="button" id="wrong-again">再来一轮</button>
      <button class="big" type="button" id="wrong-back">返回词库</button>
    </div>`;
  document.getElementById('wrong-again').onclick = () => navigate(`#/wrong/${deckId}`);
  document.getElementById('wrong-back').onclick = () => openDeck(deckId);
}

// 只复习本轮错词：逐词生成新题组成一轮
async function reviewWrongOnly() {
  const qs = (await Promise.all(
    state.wrongList.map((w) => api(`/api/words/${w.word_id}/question`).catch(() => null))
  )).filter(Boolean);
  if (!qs.length) return showToast('错词暂时无法组卷，请稍后再试', 'error');
  state.questions = qs;
  syncStarredFromQuestions(state.questions);
  state.index = 0;
  state.correctCount = 0;
  state.totalAttempts = 0;
  state.wrongList = [];
  state.history = [];
  state.historyPos = null;
  state.answeredCurrent = false;
  state.free = false;
  state.scope = null;
  state.sessionStartedAt = Date.now();
  if (studyTimer) studyTimer.startSession([]);
  $('#study-back').innerHTML = `${uiIcon('arrow-left')} 结束学习`;
  showView('view-study');
  renderQuestion();
}

/* ---------- 历史回看（学习/复习中的"上一个单词"） ---------- */
// 只读回看：不会重新作答、不会重复提交复习评分。可逐题往前翻，随时返回当前题。
let historyKeyCleanup = null;

function cleanupHistoryKeys() {
  if (historyKeyCleanup) { historyKeyCleanup(); historyKeyCleanup = null; }
}

// 在当前题上方加一个"回看上一个单词"入口；targetPos 为要打开的历史下标
function addHistoryNav(area, targetPos) {
  if (targetPos < 0 || !state.history[targetPos]) return;
  const nav = document.createElement('div');
  nav.className = 'history-nav';
  const prevBtn = document.createElement('button');
  prevBtn.className = 'filter-btn';
  prevBtn.innerHTML = '← 上一个单词';
  prevBtn.onclick = () => openHistoryView(targetPos);
  nav.appendChild(prevBtn);
  area.appendChild(nav);
}

function openHistoryView(pos) {
  if (!state.history.length) return;
  const last = state.history.length - 1;
  pos = Math.max(0, Math.min(pos, last));
  cancelOptionKeys();
  cancelTraceKeys();
  cancelAdvance();
  state.historyPos = pos;
  renderHistoryView();
}

function backToCurrentQuestion() {
  cleanupHistoryKeys();
  state.historyPos = null;
  // 若当前题已经作答（结果态），恢复结果态；否则重新渲染未作答的当前题
  const last = state.history[state.history.length - 1];
  if (state.answeredCurrent && last && last.index === state.index) renderAnsweredCurrent();
  else renderQuestion();
}

// 恢复"当前题已作答"的结果态（从历史回看返回时使用；不会再次提交评分）
function renderAnsweredCurrent() {
  state.shownAt = null;
  const isMock = state.mode === 'mock'; // 与 finishAnswer 共用按钮文案；模拟考不会走历史回看
  const entry = state.history[state.history.length - 1];
  if (!entry) return renderQuestion();
  const q = entry.q;
  const area = $('#question-area');
  const total = Math.max(state.questions.length, 1);
  $('#progress-fill').style.width = `${Math.min(100, ((state.index + 1) / total) * 100)}%`;
  $('#study-progress').textContent = `${state.index + 1} / ${state.questions.length}`;
  area.innerHTML = '';
  replayAnim(area, 'view-enter');
  const qHeader = document.createElement('div');
  qHeader.className = 'q-header';
  const typeEl = document.createElement('p');
  typeEl.className = 'q-type';
  typeEl.textContent = TYPE_LABELS[q.type] || q.type;
  qHeader.appendChild(typeEl);
  if (q.card_id && !isMock) {
    const actions = document.createElement('div');
    actions.className = 'q-header-actions';
    const starBtn = document.createElement('button');
    starBtn.className = 'star-btn' + (state.starred.has(q.card_id) ? ' on' : '');
    starBtn.innerHTML = state.starred.has(q.card_id) ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
    starBtn.onclick = () => toggleStar(q, starBtn);
    actions.appendChild(starBtn);

    const masterBtn = document.createElement('button');
    masterBtn.className = 'master-btn';
    masterBtn.innerHTML = `${uiIcon('check-circle')} 已掌握`;
    masterBtn.onclick = () => markMastered(q, masterBtn);
    actions.appendChild(masterBtn);
    qHeader.appendChild(actions);
  }
  area.appendChild(qHeader);
  // 已答题上方：可回看"上一个单词"（当前题自身已在历史末尾，所以取前一个）
  addHistoryNav(area, state.history.length - 2);

  renderStaticQuestion(area, entry);

  const result = document.createElement('p');
  result.className = `q-result ${entry.correct ? 'ok' : 'no'}`;
  result.innerHTML = entry.correct
    ? `${uiIcon('check-circle')} ${pickRandom(['回答正确！', '太棒了！', '完全正确！'])}`
    : `${uiIcon('x-circle')} 答错了，正确答案是：<b>${escapeHtml(q.answer)}</b>`;
  if (entry.correct && entry.variantMatched) {
    result.innerHTML += `<br><span class="muted" style="font-size:13px">英美拼法均正确（词表拼写：${escapeHtml(q.answer)}）</span>`;
  }
  if (entry.near) {
    result.innerHTML += `<br><span class="muted" style="font-size:13px">接近正确</span>`;
  }
  area.appendChild(result);

  const isLast = state.index + 1 >= state.questions.length;
  const nextBtn = document.createElement('button');
  nextBtn.className = 'primary next-btn';
  nextBtn.innerHTML = (isMock ? (isLast ? '查看成绩' : '下一题') : (isLast ? '查看结果' : '下一个')) + ' ' + uiIcon('arrow-right');
  area.appendChild(nextBtn);

  const askedAt = state.index;
  appendWordDetails(area, q, () => state.index !== askedAt);
  armAdvance(nextBtn);
}

function renderStaticOptions(area, q, chosen) {
  const wrap = document.createElement('div');
  wrap.className = 'options';
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\s*；\s*/g, ';').replace(/\s*;\s*/g, ';').replace(/\s*、\s*/g, ';');
  q.options.forEach((opt) => {
    const btn = document.createElement('button');
    btn.className = 'option';
    btn.disabled = true;
    btn.textContent = opt;
    if (norm(opt) === norm(q.answer)) btn.classList.add('correct');
    else if (chosen && norm(opt) === norm(chosen)) btn.classList.add('wrong');
    if (q.option_trans?.[opt]) {
      const span = document.createElement('span');
      span.className = 'opt-in show';
      span.textContent = q.option_trans[opt];
      btn.appendChild(span);
    }
    wrap.appendChild(btn);
  });
  area.appendChild(wrap);
}

function addStaticInputAnswer(area, entry) {
  const q = entry.q;
  const box = document.createElement('div');
  box.className = 'history-answer';
  box.innerHTML = `你的答案：<b class="${entry.correct ? 'ok' : 'no'}">${escapeHtml(entry.input || '（未记录）')}</b><br>正确答案：<b>${escapeHtml(q.answer)}</b>`;
  area.appendChild(box);
}

function renderStaticQuestion(area, entry) {
  const q = entry.q;
  const chosen = entry.chosen;
  if (q.type === 'choice_cn') {
    addPrompt(area, q.prompt, true, 'q-prompt', true, false);
    addPhonetic(area, q.phonetic);
    renderStaticOptions(area, q, chosen);
  } else if (q.type === 'choice_word') {
    addPrompt(area, q.prompt, false);
    renderStaticOptions(area, q, chosen);
  } else if (q.type === 'fill_blank') {
    addPrompt(area, q.prompt, true, 'q-prompt');
    if (q.hint) addHint(area, `提示：${q.hint}`);
    if (q.sentence_cn) addHint(area, `句意：${q.sentence_cn}`);
    renderStaticOptions(area, q, chosen);
  } else if (q.type === 'synonym') {
    addPrompt(area, q.prompt, true, 'q-prompt', true, false);
    addPhonetic(area, q.phonetic);
    if (q.hint) addHint(area, `释义：${q.hint}`);
    renderStaticOptions(area, q, chosen);
  } else if (q.type === 'spelling') {
    addPrompt(area, q.prompt, false, 'q-prompt');
    if (q.hint) addHint(area, `首字母：${q.hint}`);
    addStaticInputAnswer(area, entry);
  } else if (q.type === 'wordform') {
    addPrompt(area, q.prompt, true, 'q-prompt');
    if (q.hint) addHint(area, `提示：${q.hint}`);
    addStaticInputAnswer(area, entry);
  } else if (q.type === 'listening') {
    if (q.hint) addHint(area, `释义：${q.hint}`);
    const row = document.createElement('div');
    row.className = 'row center';
    row.style.justifyContent = 'center';
    const playBtn = document.createElement('button');
    playBtn.className = 'speak-btn';
    playBtn.innerHTML = `${uiIcon('volume')} 播放发音`;
    playBtn.onclick = () => speak(q.answer);
    row.appendChild(playBtn);
    area.appendChild(row);
    addStaticInputAnswer(area, entry);
  }
}

function renderHistoryView() {
  const pos = state.historyPos;
  if (pos == null) return;
  const entry = state.history[pos];
  if (!entry) return backToCurrentQuestion();
  cancelOptionKeys();
  cleanupHistoryKeys();
  const q = entry.q;
  const area = $('#question-area');
  const total = Math.max(state.questions.length, 1);
  $('#progress-fill').style.width = `${Math.min(100, ((entry.index + 1) / total) * 100)}%`;
  $('#study-progress').textContent = `回看 ${entry.index + 1} / ${state.questions.length}`;
  area.innerHTML = '';
  replayAnim(area, 'view-enter');

  // 导航行：更早 / 返回当前题 / 更晚
  const nav = document.createElement('div');
  nav.className = 'history-nav';
  const mkNav = (label, fn, disabled) => {
    const b = document.createElement('button');
    b.className = 'filter-btn';
    b.innerHTML = label;
    b.disabled = !!disabled;
    b.onclick = fn;
    nav.appendChild(b);
  };
  mkNav('← 更早', () => openHistoryView(pos - 1), pos === 0);
  const backBtn = document.createElement('button');
  backBtn.className = 'primary';
  backBtn.innerHTML = `返回当前题（第 ${state.index + 1} 题）`;
  backBtn.onclick = () => backToCurrentQuestion();
  nav.appendChild(backBtn);
  mkNav('更晚 →', () => openHistoryView(pos + 1), pos === state.history.length - 1);
  area.appendChild(nav);

  const qHeader = document.createElement('div');
  qHeader.className = 'q-header';
  const typeEl = document.createElement('p');
  typeEl.className = 'q-type';
  typeEl.textContent = TYPE_LABELS[q.type] || q.type;
  qHeader.appendChild(typeEl);
  if (q.card_id) {
    const starBtn = document.createElement('button');
    starBtn.className = 'star-btn' + (state.starred.has(q.card_id) ? ' on' : '');
    starBtn.innerHTML = state.starred.has(q.card_id) ? `${uiIcon('star', true)} 已标记不熟` : `${uiIcon('star')} 标记不熟`;
    starBtn.onclick = () => toggleStar(q, starBtn);
    qHeader.appendChild(starBtn);
  }
  area.appendChild(qHeader);

  renderStaticQuestion(area, entry);

  const result = document.createElement('p');
  result.className = `q-result ${entry.correct ? 'ok' : 'no'}`;
  result.innerHTML = entry.correct
    ? `${uiIcon('check-circle')} 回答正确`
    : `${uiIcon('x-circle')} 答错了，正确答案是：<b>${escapeHtml(q.answer)}</b>`;
  if (entry.correct && entry.variantMatched) {
    result.innerHTML += `<br><span class="muted" style="font-size:13px">英美拼法均正确（词表拼写：${escapeHtml(q.answer)}）</span>`;
  }
  if (entry.near) result.innerHTML += `<br><span class="muted" style="font-size:13px">接近正确</span>`;
  area.appendChild(result);

  const token = pos;
  appendWordDetails(area, q, () => state.historyPos !== token || !area.isConnected);

  // 键盘（Esc 返回、←/→ 逐题回看）统一由全局 handleShortcut 处理，避免重复监听
}

/* ---------- 拼写接近度 ---------- */
// Damerau-Levenshtein 编辑距离：判断"只错了几个字母"（相邻字母换位算 1 步）
function editDistance(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}
// 是否属于"轻微拼写错误"（允许的错字数随单词长度放宽）
function isNearMiss(input, answer) {
  const d = editDistance(input.toLowerCase(), answer.toLowerCase());
  return d > 0 && d <= Math.max(1, Math.floor(answer.replace(/[^a-z'-]/gi, '').length * 0.25));
}

// 词库归属徽标行：显示该词出现在哪些词本（含移出状态）
function deckBadgesHtml(d) {
  if (!d.in_decks?.length) return '';
  return `<p class="detail-decks">所在词本：` + d.in_decks.map((x) =>
    `<span class="deck-chip${x.suspended ? ' suspended' : ''}">${escapeHtml(x.name)}${x.suspended ? '（已移出）' : ''}</span>`
  ).join('') + `</p>`;
}

/* ---------- utils ---------- */
function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// JS 字符串上下文（内联 onclick="fn('${jsStr(x)}')"）专用：
// 先做 JS 转义（\ 和 '）再走 HTML 转义，防止解码后的引号逃出 onclick 的 JS 字符串
function jsStr(s) {
  return escapeHtml(String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}
function pickRandom(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

/* ---------- TTS 发音 ---------- */
/* ---------- 发音（P0-3：有道真人音频优先，浏览器 TTS 兜底） ---------- */
const AUDIO_KEY = 'vocab-audio';
const AUDIO_DEFAULTS = { accent: 'us', rate: 1, volume: 1, autoPlay: false };
function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}
function loadAudioSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(AUDIO_KEY) || 'null') || {};
    return {
      accent: raw.accent === 'uk' ? 'uk' : 'us',
      rate: Math.round(clampNum(raw.rate, 0.6, 1.4, 1) * 10) / 10,
      volume: clampNum(raw.volume, 0, 1, 1),
      autoPlay: !!raw.autoPlay,
    };
  } catch (_) {
    return { ...AUDIO_DEFAULTS };
  }
}
function saveAudioSettings() {
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify(state.audio)); } catch (_) { /* ignore */ }
}
state.audio = loadAudioSettings();

let _voice = null;
function pickVoice(accent) {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null;
  // 优先高质量英文人声；按口音偏好挑选
  const preferred = accent === 'uk'
    ? ['Daniel', 'Kate', 'Serena', 'Google UK English', 'en-GB']
    : ['Samantha', 'Ava', 'Allison', 'Alex', 'Karen', 'Nicky', 'Google US English'];
  for (const name of preferred) {
    const v = voices.find((x) => x.name.includes(name) || x.lang === name);
    if (v) return v;
  }
  const want = accent === 'uk' ? 'en-GB' : 'en-US';
  return voices.find((v) => v.lang === want)
    || voices.find((v) => v.lang.startsWith('en') && !v.lang.startsWith('en-CN'));
}

// 语音列表是异步加载的，就绪后再挑选并缓存
if ('speechSynthesis' in window) {
  _voice = pickVoice(state.audio.accent);
  speechSynthesis.onvoiceschanged = () => { _voice = pickVoice(state.audio.accent); };
}

let _lastSpeak = { text: '', at: 0 };
let _currentAudio = null;
// 真人接口只适合"单词"；含空格/标点的句子走 TTS
function isSpeakableWord(s) {
  return /^[A-Za-z][A-Za-z'\-]{0,63}$/.test(s) && !s.includes(' ');
}

function ttsSpeak(text, opts = {}) {
  if (!('speechSynthesis' in window) || !text) {
    if (!opts.silent && !speak._warned) {
      speak._warned = true;
      showToast('当前浏览器不支持语音朗读', 'info');
    }
    return;
  }
  try {
    const a = state.audio || AUDIO_DEFAULTS;
    if (!_voice) _voice = pickVoice(a.accent);
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = a.accent === 'uk' ? 'en-GB' : 'en-US';
    u.rate = a.rate;
    u.volume = a.volume;
    if (_voice) { u.voice = _voice; u.lang = _voice.lang; }
    u.onerror = () => {
      if (!opts.silent && !speak._warned) {
        speak._warned = true;
        showToast('语音朗读失败，请检查系统语音设置', 'info');
      }
    };
    speechSynthesis.speak(u);
  } catch (_) { /* 静默降级 */ }
}

// 统一发音入口：单词先试有道真人音频（/api/audio），失败/句子回退 TTS
function speak(text, opts = {}) {
  const s = String(text || '').trim();
  if (!s) return;
  // 同一文本 300ms 内防抖：连点不重复请求
  const now = Date.now();
  if (!opts.force && s === _lastSpeak.text && now - _lastSpeak.at < 300) return;
  _lastSpeak = { text: s, at: now };
  const a = state.audio || AUDIO_DEFAULTS;

  if (isSpeakableWord(s) && typeof Audio !== 'undefined') {
    try {
      if (_currentAudio) { try { _currentAudio.pause(); } catch (_) { /* ignore */ } }
      const audio = new Audio(`/api/audio/${encodeURIComponent(s)}?type=${a.accent === 'uk' ? 1 : 2}`);
      _currentAudio = audio;
      audio.playbackRate = a.rate;
      audio.volume = a.volume;
      let fellBack = false;
      const fallback = () => { if (fellBack) return; fellBack = true; ttsSpeak(s, opts); };
      audio.onerror = fallback;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(fallback);
      return;
    } catch (_) { /* 继续走 TTS */ }
  }
  ttsSpeak(s, opts);
}

/* ---------- 设置弹窗（可复用：P0-3 发音起，后续快捷键/每日目标等可加 tab） ---------- */
let settingsOverlay = null;

function audioPanelHtml() {
  const a = state.audio || AUDIO_DEFAULTS;
  return `
    <div class="settings-row">
      <span>口音</span>
      <div class="seg">
        <button type="button" class="filter-btn ${a.accent === 'us' ? 'active' : ''}" data-accent="us">美音</button>
        <button type="button" class="filter-btn ${a.accent === 'uk' ? 'active' : ''}" data-accent="uk">英音</button>
      </div>
    </div>
    <div class="settings-row">
      <span>语速 <b id="audio-rate-val">${a.rate.toFixed(1)}×</b></span>
      <input type="range" id="audio-rate" min="0.6" max="1.4" step="0.1" value="${a.rate}">
    </div>
    <div class="settings-row">
      <span>音量 <b id="audio-vol-val">${Math.round(a.volume * 100)}%</b></span>
      <input type="range" id="audio-volume" min="0" max="100" step="1" value="${Math.round(a.volume * 100)}">
    </div>
    <div class="settings-row">
      <span>答对后自动朗读</span>
      <button type="button" class="filter-btn ${a.autoPlay ? 'active' : ''}" id="audio-autoplay">${a.autoPlay ? '已开启' : '已关闭'}</button>
    </div>
    <div class="settings-preview"><button type="button" class="primary" id="audio-preview">试听 hello</button></div>`;
}

function bindAudioPanel(overlay) {
  const a = state.audio;
  overlay.querySelectorAll('[data-accent]').forEach((b) => {
    b.onclick = () => {
      a.accent = b.dataset.accent === 'uk' ? 'uk' : 'us';
      _voice = pickVoice(a.accent);
      saveAudioSettings();
      overlay.querySelectorAll('[data-accent]').forEach((x) => x.classList.toggle('active', x === b));
      speak('hello', { force: true });
    };
  });
  const rate = overlay.querySelector('#audio-rate');
  if (rate) rate.oninput = () => {
    a.rate = Math.round(clampNum(rate.value, 0.6, 1.4, 1) * 10) / 10;
    overlay.querySelector('#audio-rate-val').textContent = a.rate.toFixed(1) + '×';
    saveAudioSettings();
  };
  const vol = overlay.querySelector('#audio-volume');
  if (vol) vol.oninput = () => {
    a.volume = clampNum((Number(vol.value) || 0) / 100, 0, 1, 1);
    overlay.querySelector('#audio-vol-val').textContent = Math.round(a.volume * 100) + '%';
    saveAudioSettings();
  };
  const ap = overlay.querySelector('#audio-autoplay');
  if (ap) ap.onclick = () => {
    a.autoPlay = !a.autoPlay;
    ap.textContent = a.autoPlay ? '已开启' : '已关闭';
    ap.classList.toggle('active', a.autoPlay);
    saveAudioSettings();
  };
  const preview = overlay.querySelector('#audio-preview');
  if (preview) preview.onclick = () => speak('hello', { force: true });
}

function renderSettingsPanel(overlay, tab) {
  const panel = overlay.querySelector('#settings-panel');
  if (!panel) return;
  if (tab === 'audio') { panel.innerHTML = audioPanelHtml(); bindAudioPanel(overlay); return; }
  if (tab === 'goal') { panel.innerHTML = goalPanelHtml(); bindGoalPanel(overlay); return; }
  if (tab === 'study') { panel.innerHTML = studyPanelHtml(); bindStudyPanel(overlay); return; }
  if (tab === 'keys') { panel.innerHTML = keysPanelHtml(); bindKeysPanel(overlay); return; }
  if (tab === 'backup') { panel.innerHTML = backupPanelHtml(); }
}

const SHORTCUTS_KEY = 'vocab-shortcuts';
function loadKeyMap() {
  const kb = window.KeyBindings;
  if (!kb) return { next: 'Space', star: 'S', replay: 'R', master: 'M', help: '?' };
  try {
    return kb.sanitizeKeyMap(JSON.parse(localStorage.getItem(SHORTCUTS_KEY) || 'null'));
  } catch (_) {
    return { ...kb.DEFAULT_KEY_MAP };
  }
}
function saveKeyMap(km) {
  state.keyMap = km;
  try { localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(km)); } catch (_) { /* ignore */ }
}
state.keyMap = loadKeyMap();

const KEY_ACTIONS = [
  { id: 'next', label: '结果态：下一题' },
  { id: 'star', label: '标星 / 取消不熟' },
  { id: 'replay', label: '重听发音（输入时用 Alt+键）' },
  { id: 'master', label: '标为已掌握（跳过）' },
  { id: 'help', label: '打开快捷键说明' },
];

function keysPanelHtml() {
  const km = state.keyMap || loadKeyMap();
  return `
    <p class="muted" style="font-size:12px;margin:6px 0 8px">点击右侧按钮后按下新键即可修改；<code>Enter</code>、<code>Esc</code>、<code>1–4</code>、<code>←/→</code> 为系统保留键。</p>
    ${KEY_ACTIONS.map((a) => `
      <div class="settings-row">
        <span>${a.label}</span>
        <button type="button" class="shortcut-key-btn" data-key-act="${a.id}">${escapeHtml(km[a.id] || '')}</button>
      </div>`).join('')}
    <div class="settings-preview"><button type="button" class="filter-btn" id="keys-reset">恢复默认</button></div>`;
}

function bindKeysPanel(overlay) {
  const kb = window.KeyBindings;
  if (!kb) return;
  let recordingBtn = null;
  let recListener = null;

  const stopRecording = () => {
    if (recListener) { window.removeEventListener('keydown', recListener, true); recListener = null; }
    if (recordingBtn) {
      const act = recordingBtn.dataset.keyAct;
      recordingBtn.classList.remove('recording');
      recordingBtn.textContent = (state.keyMap && state.keyMap[act]) || kb.DEFAULT_KEY_MAP[act];
      recordingBtn = null;
    }
  };

  overlay._stopKeyRecording = stopRecording;

  overlay.querySelectorAll('[data-key-act]').forEach((btn) => {
    btn.onclick = () => {
      if (recordingBtn === btn) { stopRecording(); return; }
      stopRecording();
      recordingBtn = btn;
      btn.classList.add('recording');
      btn.textContent = '请按新键…';
      recListener = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { stopRecording(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey) { showToast('不支持修饰键组合', 'info'); return; }
        const norm = kb.normalizeShortcutKey(e.key, e.code);
        if (!norm) { showToast('不支持该按键', 'info'); return; }
        if (kb.RESERVED_KEYS.includes(norm)) { showToast(`${norm} 为系统保留键`, 'error'); return; }
        const act = btn.dataset.keyAct;
        const km = { ...(state.keyMap || kb.DEFAULT_KEY_MAP) };
        const conflict = KEY_ACTIONS.find((x) => x.id !== act && km[x.id] === norm);
        if (conflict) { showToast(`与「${conflict.label}」冲突`, 'error'); return; }
        km[act] = norm;
        saveKeyMap(kb.sanitizeKeyMap(km));
        stopRecording();
        showToast('快捷键已更新', 'success');
      };
      window.addEventListener('keydown', recListener, true);
    };
  });

  const resetBtn = overlay.querySelector('#keys-reset');
  if (resetBtn) resetBtn.onclick = () => {
    stopRecording();
    saveKeyMap({ ...kb.DEFAULT_KEY_MAP });
    renderSettingsPanel(overlay, 'keys');
    showToast('已恢复默认快捷键', 'info');
  };
}

const EXAM_SUBJECTS = ['CET-4', 'CET-6', 'IELTS', '考研', 'TOEFL', 'GRE', 'GMAT', 'SAT', 'TEM-4', 'TEM-8'];

function examSubjectOptionsHtml() {
  return '<option value="">选择科目</option>' +
    EXAM_SUBJECTS.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function renderExamInSettings(overlay) {
  if (!overlay) return;
  const sub = overlay.querySelector('#exam-subject');
  const date = overlay.querySelector('#exam-date');
  const clr = overlay.querySelector('#clear-exam');
  const disp = overlay.querySelector('#exam-display');
  if (!sub || !date) return;
  const exam = state.exam;
  if (!exam) {
    sub.value = '';
    date.value = '';
    if (clr) clr.hidden = true;
    if (disp) disp.hidden = true;
    return;
  }
  sub.value = exam.subject;
  date.value = exam.date;
  if (clr) clr.hidden = false;
  if (disp) {
    const [y, m, dd] = exam.date.split('-');
    disp.textContent = `已设置：${exam.subject} · ${y} 年 ${Number(m)} 月 ${Number(dd)} 日`;
    disp.hidden = false;
  }
}

function renderExamRecordsList(overlay) {
  if (!overlay) return;
  const box = overlay.querySelector('#exam-records-list');
  if (!box) return;
  const records = state.examRecords || [];
  if (!records.length) {
    box.innerHTML = '<p class="muted exam-records-empty">暂无考试记录，考试结束后会自动记录在此，也可点击上方手动添加</p>';
    return;
  }
  box.innerHTML = records.map((rec) => `
    <div class="exam-record-item" data-id="${escapeHtml(rec.id)}">
      <div class="exam-record-meta">
        <span class="exam-record-subject">${escapeHtml(rec.subject)}</span>
        <span class="exam-record-date muted">${escapeHtml(rec.date)}</span>
      </div>
      <div class="exam-record-score-row">
        <input type="text" class="exam-score-input" value="${escapeHtml(rec.score || '')}" placeholder="填写成绩（如 568 / 7.0）" maxlength="40" aria-label="${escapeHtml(rec.subject)} 考试成绩">
        <button type="button" class="filter-btn exam-score-save">保存</button>
        <button type="button" class="exam-record-del" title="删除记录" aria-label="删除记录">×</button>
      </div>
    </div>`).join('');

  box.querySelectorAll('.exam-record-item').forEach((item) => {
    const id = item.dataset.id;
    const rec = records.find((r) => r.id === id);
    if (!rec) return;
    const input = item.querySelector('.exam-score-input');
    const saveBtn = item.querySelector('.exam-score-save');
    const delBtn = item.querySelector('.exam-record-del');

    const saveScore = async () => {
      const score = input.value.trim();
      saveBtn.disabled = true;
      try {
        const res = await api(`/api/exam/records/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ score }),
        });
        state.examRecords = res.records || [];
        renderExamRecordsList(overlay);
        showToast(score ? '成绩已保存' : '已清空成绩', 'success');
      } catch (e) {
        saveBtn.disabled = false;
        showToast(e.message, 'error');
      }
    };

    if (saveBtn) saveBtn.onclick = saveScore;
    if (input) input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); saveScore(); }
    });
    if (delBtn) delBtn.onclick = async () => {
      const ok = await showConfirm(`确定删除 ${rec.subject}（${rec.date}）的考试记录？`, { okText: '删除', danger: true });
      if (!ok) return;
      try {
        const res = await api(`/api/exam/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.examRecords = res.records || [];
        renderExamRecordsList(overlay);
        showToast('已删除考试记录', 'info');
      } catch (e) {
        showToast(e.message, 'error');
      }
    };
  });
}

async function loadExamRecords(overlay = settingsOverlay) {
  try {
    const data = await api('/api/exam/records');
    state.examRecords = Array.isArray(data?.records) ? data.records : [];
    const target = overlay && overlay.isConnected ? overlay : settingsOverlay;
    if (target) renderExamRecordsList(target);
  } catch (e) {
    const target = overlay && overlay.isConnected ? overlay : settingsOverlay;
    const box = target && target.querySelector('#exam-records-list');
    if (box) box.innerHTML = `<p class="muted exam-records-empty">加载失败：${escapeHtml(e.message)}</p>`;
  }
}

function studyPanelHtml() {
  const opts = examSubjectOptionsHtml();
  return `
    <p class="settings-section-title">考试倒计时</p>
    <div class="settings-exam-row">
      <select id="exam-subject">${opts}</select>
      <input type="date" id="exam-date">
      <button id="save-exam" class="primary" type="button">保存</button>
      <button id="clear-exam" class="filter-btn" type="button" hidden>清除</button>
    </div>
    <p class="muted" id="exam-display" style="font-size:12px;margin-top:8px" hidden></p>
    <div class="settings-section-head">
      <p class="settings-section-title" style="margin:0">考试记录与成绩</p>
      <button id="toggle-add-exam-record" class="filter-btn" type="button">+ 添加记录</button>
    </div>
    <div id="add-exam-record-form" class="exam-add-form" hidden>
      <div class="settings-exam-row">
        <select id="record-subject">${opts}</select>
        <input type="date" id="record-date">
      </div>
      <div class="settings-exam-row">
        <input type="text" id="record-score" placeholder="成绩（选填，如 568 / 7.0）" maxlength="40">
        <button id="submit-exam-record" class="primary" type="button">保存记录</button>
        <button id="cancel-exam-record" class="filter-btn" type="button">取消</button>
      </div>
    </div>
    <div id="exam-records-list" class="exam-records-list">
      <p class="muted exam-records-empty">加载中…</p>
    </div>
    <p class="settings-section-title" style="margin-top:18px">评分方式</p>
    <div class="settings-row">
      <span id="grading-desc">根据答题表现细分熟练度</span>
      <button id="grading-toggle" class="filter-btn" type="button">已开启</button>
    </div>`;
}

function bindStudyPanel(overlay) {
  renderExamInSettings(overlay);
  renderGradingToggle(overlay);
  loadExamRecords(overlay).then(() => loadExam());

  const saveBtn = overlay.querySelector('#save-exam');
  const clearBtn = overlay.querySelector('#clear-exam');
  const gradeBtn = overlay.querySelector('#grading-toggle');
  const toggleAddBtn = overlay.querySelector('#toggle-add-exam-record');
  const addForm = overlay.querySelector('#add-exam-record-form');
  const recSub = overlay.querySelector('#record-subject');
  const recDate = overlay.querySelector('#record-date');
  const recScore = overlay.querySelector('#record-score');
  const submitRecBtn = overlay.querySelector('#submit-exam-record');
  const cancelRecBtn = overlay.querySelector('#cancel-exam-record');

  const hideAddForm = () => {
    if (addForm) addForm.hidden = true;
    if (recSub) recSub.value = '';
    if (recDate) recDate.value = '';
    if (recScore) recScore.value = '';
  };

  if (toggleAddBtn && addForm) toggleAddBtn.onclick = () => {
    addForm.hidden = !addForm.hidden;
    if (!addForm.hidden && recSub) recSub.focus();
  };
  if (cancelRecBtn) cancelRecBtn.onclick = hideAddForm;

  const submitRecord = async () => {
    const subject = recSub?.value || '';
    const date = recDate?.value || '';
    const score = (recScore?.value || '').trim();
    if (!subject || !date) return showToast('请选择考试科目和日期', 'error');
    if (submitRecBtn) submitRecBtn.disabled = true;
    try {
      const res = await api('/api/exam/records', {
        method: 'POST',
        body: JSON.stringify({ subject, date, score }),
      });
      state.examRecords = res.records || [];
      renderExamRecordsList(overlay);
      hideAddForm();
      showToast('考试记录已添加', 'success');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      if (submitRecBtn) submitRecBtn.disabled = false;
    }
  };
  if (submitRecBtn) submitRecBtn.onclick = submitRecord;
  if (recScore) recScore.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); submitRecord(); }
  });

  if (saveBtn) saveBtn.onclick = async () => {
    const subject = overlay.querySelector('#exam-subject')?.value;
    const date = overlay.querySelector('#exam-date')?.value;
    if (!subject || !date) return showToast('请选择考试科目和日期', 'error');
    try {
      const res = await api('/api/exam', { method: 'PUT', body: JSON.stringify({ subject, date }) });
      await loadExam();
      if (res && res.archived) {
        await loadExamRecords(overlay);
        showToast('该考试日期已过，已自动记录到考试历史', 'info');
      } else {
        showToast('考试倒计时已设置', 'success');
      }
    } catch (e) { showToast(e.message, 'error'); }
  };
  if (clearBtn) clearBtn.onclick = async () => {
    try {
      await api('/api/exam', { method: 'PUT', body: JSON.stringify({ subject: '', date: '' }) });
      await loadExam();
      showToast('已清除考试倒计时', 'info');
    } catch (e) { showToast(e.message, 'error'); }
  };
  if (gradeBtn) gradeBtn.onclick = async () => {
    const next = !(state.grading && state.grading.detailed);
    try {
      state.grading = await api('/api/grading', {
        method: 'PUT',
        body: JSON.stringify({ detailed: next, easyMs: state.grading?.easyMs || 1200 }),
      });
      renderGradingToggle(overlay);
      showToast(next ? '已开启详细评级' : '已关闭详细评级', next ? 'success' : 'info');
    } catch (e) { showToast(e.message, 'error'); }
  };
}

function backupPanelHtml() {
  return `
    <div class="settings-row">
      <span>CSV 词表与进度</span>
      <div class="seg">
        <a href="/api/export/csv" download>${uiIcon('download')} 导出 CSV</a>
        <span class="muted">·</span>
        <label for="import-backup" class="import-link">${uiIcon('upload')} 导入 CSV</label>
      </div>
    </div>
    <div class="settings-row">
      <span>完整备份（JSON）</span>
      <div class="seg">
        <a href="/api/backup/export" download>${uiIcon('download')} 完整备份</a>
        <span class="muted">·</span>
        <label for="restore-backup" class="import-link">${uiIcon('upload')} 恢复备份</label>
      </div>
    </div>`;
}

// 每日目标设置面板（P1-7；未设置时提示，保存后首页出现进度环）
function goalPanelHtml() {
  const g = state.goal || { new: 20, review: 0 };
  return `
    <div class="settings-row">
      <span>每日新学</span>
      <input type="number" id="goal-new-input" min="1" max="200" step="1" value="${g.new}">
    </div>
    <div class="settings-row">
      <span>每日复习（0 为不限）</span>
      <input type="number" id="goal-review-input" min="0" max="500" step="1" value="${g.review}">
    </div>
    <div class="settings-preview"><button type="button" class="primary" id="goal-save">保存目标</button></div>`;
}

function bindGoalPanel(overlay) {
  const save = overlay.querySelector('#goal-save');
  if (!save) return;
  save.onclick = async () => {
    const nNew = Number(overlay.querySelector('#goal-new-input').value);
    const nReview = Number(overlay.querySelector('#goal-review-input').value);
    try {
      state.goal = await api('/api/goal', { method: 'PUT', body: JSON.stringify({ new: nNew, review: nReview }) });
      renderGoalCard();
      if (state.currentDeck && !$('#view-deck').hidden) loadDeckToday(state.currentDeck);
      showToast('每日目标已保存', 'success');
      if (typeof overlay._close === 'function') overlay._close();
      else if (settingsOverlay) { settingsOverlay.remove(); settingsOverlay = null; }
    } catch (e) { showToast(e.message, 'error'); }
  };
}

function openSettings(tab = 'audio') {
  if (settingsOverlay) {
    settingsOverlay.querySelectorAll('.settings-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    renderSettingsPanel(settingsOverlay, tab);
    return settingsOverlay;
  }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card settings-modal-card" role="dialog" aria-modal="true" style="max-width:520px">
      <p class="modal-message" style="margin-bottom:2px">设置</p>
      <div class="settings-tabs">
        <button type="button" class="settings-tab ${tab === 'audio' ? 'active' : ''}" data-tab="audio">发音</button>
        <button type="button" class="settings-tab ${tab === 'goal' ? 'active' : ''}" data-tab="goal">每日目标</button>
        <button type="button" class="settings-tab ${tab === 'study' ? 'active' : ''}" data-tab="study">考试与评分</button>
        <button type="button" class="settings-tab ${tab === 'keys' ? 'active' : ''}" data-tab="keys">快捷键</button>
        <button type="button" class="settings-tab ${tab === 'backup' ? 'active' : ''}" data-tab="backup">备份与恢复</button>
      </div>
      <div id="settings-panel"></div>
      <div class="modal-actions"><button type="button" class="modal-btn cancel">关闭</button></div>
    </div>`;
  document.body.appendChild(overlay);
  settingsOverlay = overlay;
  const close = () => {
    if (typeof overlay._stopKeyRecording === 'function') overlay._stopKeyRecording();
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    settingsOverlay = null;
  };
  overlay._close = close;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      const overlays = document.querySelectorAll('.modal-overlay');
      if (overlays[overlays.length - 1] !== overlay) return;
      e.preventDefault();
      close();
    }
  };
  window.addEventListener('keydown', onKey, true);
  overlay.querySelector('.cancel').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  overlay.querySelectorAll('.settings-tab').forEach((b) => {
    b.onclick = () => {
      if (typeof overlay._stopKeyRecording === 'function') overlay._stopKeyRecording();
      overlay.querySelectorAll('.settings-tab').forEach((x) => x.classList.toggle('active', x === b));
      renderSettingsPanel(overlay, b.dataset.tab);
    };
  });
  renderSettingsPanel(overlay, tab);
  return overlay;
}

const audioSettingsBtn = document.getElementById('audio-settings-btn');
if (audioSettingsBtn) audioSettingsBtn.onclick = () => openSettings('audio');
document.querySelectorAll('.home-shortcuts [data-settings-tab]').forEach((btn) => {
  btn.onclick = () => openSettings(btn.dataset.settingsTab);
});

/* ---------- 滚动后浮现的回顶按钮 ---------- */
const floatNav = $('#float-nav');
window.addEventListener('scroll', () => {
  floatNav.hidden = window.scrollY < window.innerHeight * 0.8;
}, { passive: true });
$('#fn-top').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });

// 顶栏标题可点击回首页（学习/模考进行中时先确认，避免误触丢失状态）
$('#app-title').onclick = async () => {
  const inStudy = !$('#view-study').hidden;
  if (inStudy && state.mode === 'mock' && state.mockStartedAt && !state.mockFinished) {
    stopMockTimer();
    const ok = await showConfirm('确定放弃本次模拟考？', { okText: '放弃' });
    if (!ok) { startMockTimer(); return; }
    state.mode = null;
    state.mockStartedAt = 0;
  } else if (inStudy && state.mode !== 'mock' && state.questions.length && state.index < state.questions.length) {
    const isWrongMode = state.mode === 'wrong';
    const msg = isWrongMode
      ? '确定退出错词巩固？'
      : '确定退出学习？进度已自动保存。';
    if (!(await showConfirm(msg, { okText: '退出' }))) return;
  }
  navigate('#/');
};
$('#app-title').style.cursor = 'pointer';

/* ---------- 全局考试倒计时 ---------- */
function examDaysLeft(dateStr) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(dateStr + 'T00:00:00') - today) / 86400000);
}

async function loadExam() {
  const exam = await api('/api/exam').catch(() => null);
  state.exam = exam;
  const chip = $('#exam-countdown');
  if (!exam) {
    if (chip) chip.hidden = true;
  } else if (chip) {
    const left = examDaysLeft(exam.date);
    if (left < 0) {
      chip.hidden = true;
    } else {
      chip.textContent = left > 0 ? `距离 ${exam.subject} 考试还有 ${left} 天`
        : `${exam.subject} 今天开考`;
      chip.hidden = false;
    }
  }
  if (settingsOverlay) renderExamInSettings(settingsOverlay);
}

/* ---------- 学习页活动计时（空闲 3 分钟暂停 + 跨日切片） ---------- */
function updateIdleBadge(paused) {
  const el = document.getElementById('study-idle-badge');
  const inStudy = !document.getElementById('view-study')?.hidden && state.mode !== 'mock';
  if (el) el.hidden = !(paused && inStudy);
}

const studyTimer = (typeof window.StudyTimer !== 'undefined')
  ? window.StudyTimer.createActivityTimer({
    idleMs: 180000,
    onPause: () => updateIdleBadge(true),
    onResume: () => updateIdleBadge(false),
  })
  : null;

if (studyTimer) {
  const onActivity = () => {
    if (!document.getElementById('view-study')?.hidden && state.mode !== 'mock') {
      studyTimer.recordActivity();
    }
  };
  ['keydown', 'pointerdown', 'input', 'touchstart'].forEach((evt) => {
    document.addEventListener(evt, onActivity, { passive: true, capture: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.getElementById('view-study')?.hidden && state.mode !== 'mock') {
      studyTimer.checkIdle();
    }
  });
  setInterval(() => {
    if (!document.getElementById('view-study')?.hidden && state.mode !== 'mock') {
      studyTimer.checkIdle();
    }
  }, 5000);
}

/* ---------- init ---------- */
initTheme();
renderDailyQuote();
loadExam();
loadGradingSettings(); // 评分方式（失败回落默认：详细评级开启）
loadGoal(); // 每日目标（无记录则首页隐藏目标卡）
window.addEventListener('keydown', handleShortcut); // 全局快捷键（纯逻辑见 js/keys.js）
// 首次进入按 URL 路由（支持刷新/分享/前进后退）；此后监听 hash 变化
if (!location.hash) history.replaceState(null, '', '#/');
route();
window.addEventListener('hashchange', route);
