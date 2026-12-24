import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { FREE_SCOPES } from '../lib/format';
import { useApp } from '../context/AppContext';
import AnimatedModal from './AnimatedModal';

export default function GlobalDialogs() {
  const { dialog, closeDialog, loadDecks } = useApp();
  const [textVal, setTextVal] = useState('');
  const [numVal, setNumVal] = useState(20);
  const [scope, setScope] = useState('all');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!dialog) {
      setBusy(false);
      return;
    }
    if (dialog.type === 'edit') setTextVal(dialog.value || '');
    if (dialog.type === 'createDeck') setTextVal('');
    if (dialog.type === 'number') {
      const cap = Number.isFinite(dialog.available) && dialog.available > 0
        ? Math.min(dialog.available, dialog.max || 200)
        : (dialog.max || 200);
      setNumVal(Math.max(dialog.min || 1, Math.min(dialog.defaultValue || 20, cap)));
    }
    if (dialog.type === 'free') setScope('all');
  }, [dialog]);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e) => {
      if (e.isComposing || e.keyCode === 229 || e.repeat) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDialog(dialog.type === 'confirm' ? false : null);
      } else if (e.key === 'Enter') {
        if (dialog.type === 'confirm') {
          e.preventDefault(); e.stopPropagation(); closeDialog(true);
        } else if (dialog.type === 'reviewFirst') {
          e.preventDefault(); e.stopPropagation(); closeDialog('review');
        } else if (dialog.type === 'free') {
          e.preventDefault(); e.stopPropagation(); closeDialog({ scope });
        } else if (dialog.type === 'edit' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault(); e.stopPropagation();
          const v = textVal.trim();
          if (v) closeDialog(v);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog, closeDialog, scope, textVal]);

  if (!dialog) return null;

  if (dialog.type === 'confirm') {
    return (
      <AnimatedModal open onClose={() => closeDialog(false)} disableEsc>
        <p className="modal-message" style={{ whiteSpace: 'pre-line' }}>{dialog.message}</p>
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(false)}>{dialog.cancelText}</button>
          <button
            type="button"
            className={`modal-btn ok primary ${dialog.danger ? 'danger' : ''}`}
            onClick={() => closeDialog(true)}
          >
            {dialog.okText}
          </button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'edit') {
    const save = () => {
      const v = textVal.trim();
      if (!v) return;
      closeDialog(v);
    };
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} disableEsc>
        <p className="modal-message">{dialog.title}</p>
        <textarea
          autoFocus
          className="modal-input"
          rows={3}
          value={textVal}
          onChange={(e) => setTextVal(e.target.value)}
        />
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn ok primary" onClick={save}>保存</button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'createDeck') {
    const submit = async () => {
      if (busy) return;
      const name = textVal.trim();
      if (!name) { toast.error('请输入词库名称'); return; }
      setBusy(true);
      try {
        await api('/api/decks', { method: 'POST', body: JSON.stringify({ name }) });
        toast.success(`已创建「${name}」`);
        loadDecks();
        closeDialog(true);
      } catch (e) {
        setBusy(false);
        toast.error(e.message);
      }
    };
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} maxWidth={420} disableEsc>
        <p className="modal-message">新建词库</p>
        <input
          autoFocus
          type="text"
          className="modal-input"
          placeholder="词库名称，如：高考词汇"
          value={textVal}
          onChange={(e) => setTextVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
          }}
          style={{ marginTop: 12 }}
        />
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" disabled={busy} onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn ok primary" disabled={busy} onClick={submit}>
            {busy ? '创建中…' : '创建'}
          </button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'number') {
    const min = dialog.min || 1;
    const max = dialog.max || 200;
    const cap = Number.isFinite(dialog.available) && dialog.available > 0 ? Math.min(dialog.available, max) : max;
    const quickOpts = [...new Set([...(dialog.quick || [5, 10, 20]).filter((n) => n <= cap), cap])].sort((a, b) => a - b);
    const save = () => {
      const n = Number(numVal);
      if (!Number.isFinite(n) || n < min) return;
      closeDialog(Math.min(Math.round(n), cap));
    };
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} disableEsc>
        <p className="modal-message">{dialog.title}</p>
        <div className="num-quick">
          {quickOpts.map((n) => (
            <button
              key={n}
              type="button"
              className={`filter-btn letter-btn${Number(numVal) === n ? ' active' : ''}`}
              onClick={() => setNumVal(n)}
            >
              {n}
            </button>
          ))}
        </div>
        <input
          autoFocus
          type="number"
          className="modal-input"
          min={min}
          max={cap}
          value={numVal}
          onChange={(e) => setNumVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); }
          }}
        />
        {Number.isFinite(dialog.available) && (
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>剩余 {dialog.available} 个新词</p>
        )}
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn ok primary" onClick={save}>开始</button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'free') {
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} maxWidth={440} disableEsc>
        <p className="modal-message">自由复习 · 选择内容（每轮 30 词）</p>
        <div className="free-scopes">
          {FREE_SCOPES.map((s) => (
            <button
              key={s.key}
              type="button"
              className={`free-scope ${scope === s.key ? 'active' : ''}`}
              onClick={() => setScope(s.key)}
            >
              <b>{s.name}</b>
              <span className="muted">{s.desc}</span>
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn ok primary" onClick={() => closeDialog({ scope })}>开始</button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'reviewFirst') {
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} maxWidth={440} disableEsc>
        <p className="modal-message">当前有 {dialog.dueCount} 个单词待复习，建议先复习。</p>
        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn" onClick={() => closeDialog('new')}>仍要学新词</button>
          <button type="button" className="modal-btn ok primary" onClick={() => closeDialog('review')}>去复习（推荐）</button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'wrongChooser') {
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} maxWidth={460} disableEsc>
        <p className="modal-message">选择要巩固的词库</p>
        <div className="free-scopes">
          {(dialog.list || []).map((x) => (
            <button
              key={x.deck_id}
              type="button"
              className="free-scope"
              onClick={() => closeDialog(Number(x.deck_id))}
            >
              <b>{x.deck_name}</b>
              <span className="muted">{x.n} 个错词</span>
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
        </div>
      </AnimatedModal>
    );
  }

  if (dialog.type === 'restore') {
    const c = dialog.info?.counts || {};
    const cf = dialog.info?.conflicts || {};
    return (
      <AnimatedModal open onClose={() => closeDialog(null)} maxWidth={540} disableEsc>
        <p className="modal-message">恢复备份</p>
        <p className="q-hint" style={{ fontSize: 13, marginTop: 6 }}>
          备份包含 {c.decks ?? 0} 个词库 / {c.words ?? 0} 个单词 / {c.cards ?? 0} 张卡片 / {c.review_log ?? 0} 条复习记录
          {c.wrong_book ? ` / ${c.wrong_book} 个错词` : ''}。
        </p>
        <p className="muted" style={{ fontSize: 12 }}>
          本地已存在：同名词库 {cf.same_deck_names ?? 0} 个、同名单词 {cf.existing_words ?? 0} 个、已有卡片 {cf.existing_cards ?? 0} 张、重复复习记录 {cf.duplicate_reviews ?? 0} 条。
        </p>
        <p className="q-hint" style={{ fontSize: 13, marginTop: 12 }}>
          <b>合并导入</b>：保留现有数据，补充缺失部分（推荐）。<br />
          <b>覆盖恢复</b>：清空本地数据后按备份还原。
        </p>
        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="modal-btn cancel" onClick={() => closeDialog(null)}>取消</button>
          <button type="button" className="modal-btn" onClick={() => closeDialog('replace')}>覆盖恢复</button>
          <button type="button" className="modal-btn ok primary" onClick={() => closeDialog('merge')}>合并导入</button>
        </div>
      </AnimatedModal>
    );
  }

  return null;
}
