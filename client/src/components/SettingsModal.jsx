import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { useDropzone } from 'react-dropzone';
import { Download, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { clearSession } from '../lib/session';
import { EXAM_SUBJECTS } from '../lib/format';
import { KeyBindings } from '../lib/pure/keys';
import { useApp } from '../context/AppContext';
import AnimatedModal from './AnimatedModal';
import DatePickerField from './DatePickerField';

const TABS = [
  { id: 'audio', label: '发音' },
  { id: 'goal', label: '每日目标' },
  { id: 'study', label: '考试与评分' },
  { id: 'keys', label: '快捷键' },
  { id: 'backup', label: '备份与恢复' },
];

const KEY_ACTIONS = [
  { id: 'next', label: '结果态：下一题' },
  { id: 'star', label: '标星 / 取消不熟' },
  { id: 'replay', label: '重听发音（输入时用 Alt+键）' },
  { id: 'master', label: '标为已掌握（跳过）' },
  { id: 'help', label: '打开快捷键说明' },
];

function AudioPanel() {
  const { audio, updateAudio, speak } = useApp();
  return (
    <div>
      <div className="settings-row">
        <span>口音</span>
        <div className="seg">
          <button
            type="button"
            className={`filter-btn ${audio.accent === 'us' ? 'active' : ''}`}
            onClick={() => { updateAudio({ accent: 'us' }); speak('hello', { force: true }); }}
          >
            美音
          </button>
          <button
            type="button"
            className={`filter-btn ${audio.accent === 'uk' ? 'active' : ''}`}
            onClick={() => { updateAudio({ accent: 'uk' }); speak('hello', { force: true }); }}
          >
            英音
          </button>
        </div>
      </div>
      <div className="settings-row">
        <span>语速 <b>{audio.rate.toFixed(1)}×</b></span>
        <input
          type="range"
          min="0.6"
          max="1.4"
          step="0.1"
          value={audio.rate}
          onChange={(e) => updateAudio({ rate: Math.round(Number(e.target.value) * 10) / 10 })}
        />
      </div>
      <div className="settings-row">
        <span>音量 <b>{Math.round(audio.volume * 100)}%</b></span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={Math.round(audio.volume * 100)}
          onChange={(e) => updateAudio({ volume: Math.min(1, Math.max(0, (Number(e.target.value) || 0) / 100)) })}
        />
      </div>
      <div className="settings-row">
        <span>答对后自动朗读</span>
        <button
          type="button"
          className={`filter-btn ${audio.autoPlay ? 'active' : ''}`}
          onClick={() => updateAudio({ autoPlay: !audio.autoPlay })}
        >
          {audio.autoPlay ? '已开启' : '已关闭'}
        </button>
      </div>
      <div className="settings-preview">
        <button type="button" className="primary" onClick={() => speak('hello', { force: true })}>
          试听 hello
        </button>
      </div>
    </div>
  );
}

function GoalPanel({ onDone }) {
  const { goal, setGoal } = useApp();
  const [newTarget, setNewTarget] = useState(goal?.new ?? 20);
  const [revTarget, setRevTarget] = useState(goal?.review ?? 0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNewTarget(goal?.new ?? 20);
    setRevTarget(goal?.review ?? 0);
  }, [goal]);

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api('/api/goal', {
        method: 'PUT',
        body: JSON.stringify({ new: Number(newTarget), review: Number(revTarget) }),
      });
      setGoal(saved);
      toast.success('每日目标已保存');
      if (onDone) onDone();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="settings-row">
        <span>每日新学</span>
        <input
          type="number"
          min={1}
          max={200}
          step={1}
          value={newTarget}
          onChange={(e) => setNewTarget(e.target.value)}
        />
      </div>
      <div className="settings-row">
        <span>每日复习（0 为不限）</span>
        <input
          type="number"
          min={0}
          max={500}
          step={1}
          value={revTarget}
          onChange={(e) => setRevTarget(e.target.value)}
        />
      </div>
      <div className="settings-preview">
        <button type="button" className="primary" disabled={saving} onClick={save}>
          {saving ? '保存中…' : '保存目标'}
        </button>
      </div>
    </div>
  );
}

function StudyPanel() {
  const {
    exam, loadExam,
    examRecords, setExamRecords, loadExamRecords,
    grading, setGrading,
    confirm,
  } = useApp();

  const [subject, setSubject] = useState(exam?.subject || '');
  const [date, setDate] = useState(exam?.date || '');
  const [showAdd, setShowAdd] = useState(false);
  const [recSub, setRecSub] = useState('');
  const [recDate, setRecDate] = useState('');
  const [recScore, setRecScore] = useState('');
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [loadingRecs, setLoadingRecs] = useState(true);

  useEffect(() => {
    setSubject(exam?.subject || '');
    setDate(exam?.date || '');
  }, [exam]);

  useEffect(() => {
    let alive = true;
    setLoadingRecs(true);
    loadExamRecords().then((list) => {
      if (!alive) return;
      const drafts = {};
      list.forEach((r) => { drafts[r.id] = r.score || ''; });
      setScoreDrafts(drafts);
      loadExam();
    }).finally(() => {
      if (alive) setLoadingRecs(false);
    });
    return () => { alive = false; };
  }, [loadExamRecords, loadExam]);

  const saveExam = async () => {
    if (!subject || !date) { toast.error('请选择考试科目和日期'); return; }
    try {
      const res = await api('/api/exam', {
        method: 'PUT',
        body: JSON.stringify({ subject, date }),
      });
      await loadExam();
      if (res?.archived) {
        const list = await loadExamRecords();
        const drafts = {};
        list.forEach((r) => { drafts[r.id] = r.score || ''; });
        setScoreDrafts(drafts);
        toast.info('该考试日期已过，已自动记录到考试历史');
      } else {
        toast.success('考试倒计时已设置');
      }
    } catch (e) {
      toast.error(e.message);
    }
  };

  const clearExam = async () => {
    try {
      await api('/api/exam', { method: 'PUT', body: JSON.stringify({ subject: '', date: '' }) });
      await loadExam();
      toast.info('已清除考试倒计时');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const addRecord = async () => {
    if (!recSub || !recDate) { toast.error('请选择考试科目和日期'); return; }
    try {
      const res = await api('/api/exam/records', {
        method: 'POST',
        body: JSON.stringify({ subject: recSub, date: recDate, score: recScore.trim() }),
      });
      const list = res.records || [];
      setExamRecords(list);
      const drafts = {};
      list.forEach((r) => { drafts[r.id] = r.score || ''; });
      setScoreDrafts(drafts);
      setShowAdd(false);
      setRecSub(''); setRecDate(''); setRecScore('');
      toast.success('考试记录已添加');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const saveScore = async (rec) => {
    const score = (scoreDrafts[rec.id] ?? '').trim();
    try {
      const res = await api(`/api/exam/records/${encodeURIComponent(rec.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ score }),
      });
      setExamRecords(res.records || []);
      toast.success(score ? '成绩已保存' : '已清空成绩');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const deleteRecord = async (rec) => {
    const ok = await confirm(`确定删除 ${rec.subject}（${rec.date}）的考试记录？`, { okText: '删除', danger: true });
    if (!ok) return;
    try {
      const res = await api(`/api/exam/records/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
      setExamRecords(res.records || []);
      toast.info('已删除考试记录');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const toggleGrading = async () => {
    const next = !(grading && grading.detailed);
    try {
      const saved = await api('/api/grading', {
        method: 'PUT',
        body: JSON.stringify({ detailed: next, easyMs: grading?.easyMs || 1200 }),
      });
      setGrading(saved);
      if (next) toast.success('已开启详细评级');
      else toast.info('已关闭详细评级');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const examFmt = exam?.date ? (() => {
    const [y, m, dd] = exam.date.split('-');
    return `已设置：${exam.subject} · ${y} 年 ${Number(m)} 月 ${Number(dd)} 日`;
  })() : '';

  return (
    <div>
      <p className="settings-section-title">考试倒计时</p>
      <div className="settings-exam-row">
        <select value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">选择科目</option>
          {EXAM_SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <DatePickerField value={date} onChange={setDate} placeholder="考试日期" />
        <button type="button" className="primary" onClick={saveExam}>保存</button>
        {exam && <button type="button" className="filter-btn" onClick={clearExam}>清除</button>}
      </div>
      {examFmt && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{examFmt}</p>}

      <div className="settings-section-head">
        <p className="settings-section-title" style={{ margin: 0 }}>考试记录与成绩</p>
        <button type="button" className="filter-btn" onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? '收起' : '+ 添加记录'}
        </button>
      </div>

      {showAdd && (
        <div className="exam-add-form">
          <div className="settings-exam-row">
            <select value={recSub} onChange={(e) => setRecSub(e.target.value)}>
              <option value="">选择科目</option>
              {EXAM_SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <DatePickerField value={recDate} onChange={setRecDate} placeholder="考试日期" />
          </div>
          <div className="settings-exam-row">
            <input
              type="text"
              value={recScore}
              placeholder="成绩（选填，如 568 / 7.0）"
              maxLength={40}
              onChange={(e) => setRecScore(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent?.isComposing) return;
                if (e.key === 'Enter') { e.preventDefault(); addRecord(); }
              }}
            />
            <button type="button" className="primary" onClick={addRecord}>保存记录</button>
            <button type="button" className="filter-btn" onClick={() => setShowAdd(false)}>取消</button>
          </div>
        </div>
      )}

      <div className="exam-records-list">
        {loadingRecs && <p className="muted exam-records-empty">加载中…</p>}
        {!loadingRecs && examRecords.length === 0 && (
          <p className="muted exam-records-empty">暂无考试记录，考试结束后会自动记录在此，也可点击上方手动添加</p>
        )}
        {!loadingRecs && examRecords.map((rec) => (
          <div key={rec.id} className="exam-record-item">
            <div className="exam-record-meta">
              <span className="exam-record-subject">{rec.subject}</span>
              <span className="exam-record-date muted">{rec.date}</span>
            </div>
            <div className="exam-record-score-row">
              <input
                type="text"
                className="exam-score-input"
                value={scoreDrafts[rec.id] ?? rec.score ?? ''}
                placeholder="填写成绩（如 568 / 7.0）"
                maxLength={40}
                onChange={(e) => setScoreDrafts((prev) => ({ ...prev, [rec.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.nativeEvent?.isComposing) return;
                  if (e.key === 'Enter') { e.preventDefault(); saveScore(rec); }
                }}
              />
              <button type="button" className="filter-btn exam-score-save" onClick={() => saveScore(rec)}>保存</button>
              <button type="button" className="exam-record-del" title="删除记录" onClick={() => deleteRecord(rec)}>×</button>
            </div>
          </div>
        ))}
      </div>

      <p className="settings-section-title" style={{ marginTop: 18 }}>评分方式</p>
      <div className="settings-row">
        <span>根据答题表现细分熟练度</span>
        <button
          type="button"
          className={`filter-btn ${grading?.detailed ? 'active' : ''}`}
          onClick={toggleGrading}
        >
          {grading?.detailed ? '已开启' : '已关闭'}
        </button>
      </div>
    </div>
  );
}

function KeysPanel() {
  const { keyMap, saveKeyMap } = useApp();
  const [recordingAct, setRecordingAct] = useState(null);

  useEffect(() => {
    if (!recordingAct) return;
    const onKey = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setRecordingAct(null); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) { toast.info('不支持修饰键组合'); return; }
      const norm = KeyBindings.normalizeShortcutKey(e.key, e.code);
      if (!norm) { toast.info('不支持该按键'); return; }
      if (KeyBindings.RESERVED_KEYS.includes(norm)) { toast.error(`${norm} 为系统保留键`); return; }
      const km = { ...(keyMap || KeyBindings.DEFAULT_KEY_MAP) };
      const conflict = KEY_ACTIONS.find((x) => x.id !== recordingAct && km[x.id] === norm);
      if (conflict) { toast.error(`与「${conflict.label}」冲突`); return; }
      km[recordingAct] = norm;
      saveKeyMap(km);
      setRecordingAct(null);
      toast.success('快捷键已更新');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recordingAct, keyMap, saveKeyMap]);

  return (
    <div>
      <p className="muted" style={{ fontSize: 12, margin: '6px 0 8px' }}>
        点击右侧按钮后按下新键即可修改；<code>Enter</code>、<code>Esc</code>、<code>1–4</code>、<code>←/→</code> 为系统保留键。
      </p>
      {KEY_ACTIONS.map((a) => (
        <div key={a.id} className="settings-row">
          <span>{a.label}</span>
          <button
            type="button"
            className={`shortcut-key-btn ${recordingAct === a.id ? 'recording' : ''}`}
            onClick={() => setRecordingAct((cur) => (cur === a.id ? null : a.id))}
          >
            {recordingAct === a.id ? '请按新键…' : (keyMap?.[a.id] || '')}
          </button>
        </div>
      ))}
      <div className="settings-preview">
        <button
          type="button"
          className="filter-btn"
          onClick={() => {
            setRecordingAct(null);
            saveKeyMap({ ...KeyBindings.DEFAULT_KEY_MAP });
            toast.info('已恢复默认快捷键');
          }}
        >
          恢复默认
        </button>
      </div>
    </div>
  );
}

function BackupPanel({ onClose }) {
  const { confirm, restoreDialog, refreshAllHomeData } = useApp();

  const handleCsvFile = useCallback(async (file) => {
    if (!file) return;
    onClose();
    const ok = await confirm(`从「${file.name}」恢复数据？\n现有进度不会被覆盖，只会补全缺失的单词和进度。`, { okText: '导入' });
    if (!ok) return;
    try {
      const csv = await file.text();
      const r = await api('/api/import/csv', { method: 'POST', body: JSON.stringify({ csv }) });
      toast.success(`导入完成：新建 ${r.decks_created} 个词库、${r.words_added} 个单词，恢复 ${r.cards_updated} 条进度，补全 ${r.definitions_filled} 条释义`);
      refreshAllHomeData();
    } catch (err) {
      toast.error('导入失败：' + err.message);
    }
  }, [confirm, onClose, refreshAllHomeData]);

  const handleJsonFile = useCallback(async (file) => {
    if (!file) return;
    onClose();
    if (file.size > 50 * 1024 * 1024) {
      toast.error('备份文件超过 50MB，请拆分备份或改用 sqlite3 数据库备份');
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      toast.error('不是有效的 JSON 备份文件');
      return;
    }
    try {
      const info = await api('/api/backup/preview', { method: 'POST', body: JSON.stringify(payload) });
      if (!info.ok) {
        toast.error(info.error || '备份文件校验失败');
        return;
      }
      const mode = await restoreDialog(info);
      if (!mode) return;
      await api(`/api/backup/import?mode=${mode}`, { method: 'POST', body: JSON.stringify(payload) });
      if (mode === 'replace') clearSession();
      toast.success(`已${mode === 'replace' ? '覆盖恢复' : '合并导入'}`);
      refreshAllHomeData();
    } catch (err) {
      toast.error('恢复失败：' + err.message);
    }
  }, [onClose, restoreDialog, refreshAllHomeData]);

  const onDrop = useCallback((acceptedFiles) => {
    const file = acceptedFiles?.[0];
    if (!file) return;
    if (/\.csv$/i.test(file.name)) handleCsvFile(file);
    else handleJsonFile(file);
  }, [handleCsvFile, handleJsonFile]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
    accept: {
      'application/json': ['.json'],
      'text/csv': ['.csv'],
    },
  });

  return (
    <div>
      <div className="settings-row">
        <span>CSV 词表与进度</span>
        <div className="seg">
          <a href="/api/export/csv" download style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Download size={14} /> 导出 CSV
          </a>
        </div>
      </div>
      <div className="settings-row">
        <span>完整备份（JSON）</span>
        <div className="seg">
          <a href="/api/backup/export" download style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Download size={14} /> 完整备份
          </a>
        </div>
      </div>
      <div
        {...getRootProps()}
        className={`dropzone-inline ${isDragActive ? 'is-drag-active' : ''}`}
      >
        <input {...getInputProps()} />
        <Upload size={18} style={{ color: isDragActive ? 'var(--accent)' : 'var(--text-muted)' }} />
        <span>
          {isDragActive ? '松开即可导入备份文件' : '拖拽或点击上传 .json 完整备份 / .csv 备份（最大 50MB）'}
        </span>
      </div>
    </div>
  );
}

export default function SettingsModal() {
  const { settingsTab, setSettingsTab } = useApp();
  const close = () => setSettingsTab(null);

  return (
    <AnimatedModal
      open={!!settingsTab}
      onClose={close}
      maxWidth={520}
      cardClassName="settings-modal-card"
      ariaLabel="设置"
    >
      <p className="modal-message" style={{ marginBottom: 2 }}>设置</p>
      <div className="settings-tabs">
        {TABS.map((t) => {
          const active = settingsTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`settings-tab ${active ? 'active' : ''}`}
              onClick={() => setSettingsTab(t.id)}
            >
              {active && (
                <motion.span
                  layoutId="settings-tab-pill"
                  className="settings-tab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                />
              )}
              {t.label}
            </button>
          );
        })}
      </div>

      <div id="settings-panel">
        {settingsTab === 'audio' && <AudioPanel />}
        {settingsTab === 'goal' && <GoalPanel onDone={close} />}
        {settingsTab === 'study' && <StudyPanel />}
        {settingsTab === 'keys' && <KeysPanel />}
        {settingsTab === 'backup' && <BackupPanel onClose={close} />}
      </div>

      <div className="modal-actions">
        <button type="button" className="modal-btn cancel" onClick={close}>关闭</button>
      </div>
    </AnimatedModal>
  );
}
