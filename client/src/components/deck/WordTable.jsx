import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { motion } from 'motion/react';
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw, Star, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { removeWordFromSavedSession } from '../../lib/session';
import { useApp } from '../../context/AppContext';

const STATUS_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'learned', label: '已复习' },
  { id: 'due', label: '待复习' },
  { id: 'new', label: '新词' },
  { id: 'shaky', label: '不熟' },
  { id: 'starred', label: '标星', icon: true },
  { id: 'suspended', label: '已移出' },
];

const LETTERS = [''].concat(Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)));

function getTodayStr() {
  return new Date().toLocaleString('sv-SE').replace('T', ' ').slice(0, 10);
}

function classifyWord(w, today) {
  if (w.suspended) return { cat: 'suspended', status: '已移出学习', rank: 4 };
  if (w.starred) return { cat: 'starred', status: `标记不熟${w.lapses ? ` · 错 ${w.lapses} 次` : ''}`, rank: 0 };
  if (w.lapses >= 2) return { cat: 'shaky', status: `不熟 · 错 ${w.lapses} 次`, rank: 0 };
  if (!w.repetitions) return { cat: 'new', status: '新词', rank: 1 };
  const dueSoon = w.due_date && w.due_date.slice(0, 10) <= today;
  return dueSoon
    ? { cat: 'due', status: '待复习', rank: -1 }
    : { cat: 'learned', status: `已学 · 下次 ${w.due_date?.slice(0, 10) || '—'}`, rank: 2 };
}

export default function WordTable({ deckId, words, setWords, isSystem, onChanged }) {
  const { showWordDetail, editDialog, confirm, syncStarredByHeadword } = useApp();
  const [filter, setFilter] = useState('all');
  const [letter, setLetter] = useState('');
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState([]);
  const [rowSelection, setRowSelection] = useState({});
  const [lookingId, setLookingId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const scrollRef = useRef(null);

  const missingCount = useMemo(() => words.filter((w) => !w.has_dict).length, [words]);

  useEffect(() => {
    setRowSelection({});
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [filter, letter, search]);

  const enriched = useMemo(() => {
    const today = getTodayStr();
    const q = search.trim().toLowerCase();
    const arr = [];
    for (const w of words) {
      if (q && !w.headword.toLowerCase().includes(q)) continue;
      if (letter && !w.headword.startsWith(letter)) continue;
      if (filter === 'nodict' && w.has_dict) continue;
      const meta = classifyWord(w, today);
      if (filter !== 'all' && filter !== 'nodict' && filter !== meta.cat) continue;
      arr.push({
        ...w,
        _cat: meta.cat,
        _status: meta.status,
        _rank: meta.rank,
        _dueShort: w.repetitions && w.due_date ? w.due_date.slice(0, 10) : '',
      });
    }
    arr.sort((a, b) => a._rank - b._rank || a.headword.localeCompare(b.headword));
    return arr;
  }, [words, search, letter, filter]);

  const columns = useMemo(() => [
    { id: 'select', header: '', accessorFn: (r) => r.card_id, enableSorting: false },
    { id: 'headword', header: '单词', accessorKey: 'headword' },
    { id: 'status', header: '状态', accessorKey: '_rank', enableSorting: false },
    { id: 'lapses', header: '遗忘', accessorFn: (r) => r.lapses || 0 },
    { id: 'due_date', header: '到期日', accessorFn: (r) => r._dueShort || '9999-99-99' },
    { id: 'actions', header: '', accessorFn: (r) => r.id, enableSorting: false },
  ], []);

  const table = useReactTable({
    data: enriched,
    columns,
    state: { sorting, rowSelection },
    getRowId: (row) => String(row.id),
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    enableRowSelection: true,
  });

  const rows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 48,
    overscan: 12,
  });

  const selectedRows = table.getSelectedRowModel().rows.map((r) => r.original);

  const handleLookupMissing = async (w) => {
    setLookingId(w.id);
    try {
      await api(`/api/words/${w.id}/lookup-online`, { method: 'POST' });
      toast.success(`已联网查到「${w.headword}」的释义`);
      if (onChanged) onChanged({ reloadWords: true });
      return;
    } catch {
      /* fallback to manual edit */
    } finally {
      setLookingId(null);
    }
    const tran = await editDialog(
      `未能联网查到「${w.headword}」，请手动补充中文释义（每行一条，如 n. 苹果）`,
      ''
    );
    if (tran === null || !tran.trim()) return;
    try {
      await api(`/api/words/${w.id}/translation`, {
        method: 'PUT',
        body: JSON.stringify({ translation: tran.trim() }),
      });
      toast.success('释义已补充');
      if (onChanged) onChanged({ reloadWords: true });
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleToggleSuspend = async (w) => {
    const prev = w.suspended ? 1 : 0;
    const next = prev ? 0 : 1;
    try {
      await api(`/api/cards/${w.card_id}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ suspended: next }),
      });
      setWords((list) => list.map((item) => (item.id === w.id ? { ...item, suspended: next } : item)));
      if (next === 1) removeWordFromSavedSession(deckId, w.id);
      if (onChanged) onChanged({ reloadWords: false });
      toast(next ? `已将「${w.headword}」移出学习` : `已恢复「${w.headword}」学习`, {
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await api(`/api/cards/${w.card_id}/suspend`, {
                method: 'POST',
                body: JSON.stringify({ suspended: prev }),
              });
              setWords((list) => list.map((item) => (item.id === w.id ? { ...item, suspended: prev } : item)));
              if (onChanged) onChanged({ reloadWords: false });
            } catch (e) {
              toast.error(e.message);
            }
          },
        },
      });
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleDeleteWord = async (w) => {
    const ok = await confirm(`确定从当前词库删除「${w.headword}」及其在本词库的学习记录？`, { okText: '删除', danger: true });
    if (!ok) return;
    try {
      await api(`/api/words/${w.id}`, { method: 'DELETE' });
      setWords((list) => list.filter((item) => item.id !== w.id));
      removeWordFromSavedSession(deckId, w.id);
      if (onChanged) onChanged({ reloadWords: false });
      toast.info(`已删除「${w.headword}」`);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const runBulkStar = async (starred) => {
    if (!selectedRows.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const w of selectedRows) {
        await api('/api/words/star', {
          method: 'POST',
          body: JSON.stringify({ headword: w.headword, starred }),
        });
        syncStarredByHeadword(w.headword, starred);
      }
      const headSet = new Set(selectedRows.map((w) => w.headword));
      setWords((list) => list.map((item) => (headSet.has(item.headword) ? { ...item, starred: starred ? 1 : 0 } : item)));
      setRowSelection({});
      if (onChanged) onChanged({ reloadWords: false });
      toast.success(starred ? `已标星 ${selectedRows.length} 个单词` : `已取消 ${selectedRows.length} 个标星`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkSuspend = async (suspended) => {
    if (!selectedRows.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const w of selectedRows) {
        await api(`/api/cards/${w.card_id}/suspend`, {
          method: 'POST',
          body: JSON.stringify({ suspended: suspended ? 1 : 0 }),
        });
      }
      const idSet = new Set(selectedRows.map((w) => w.id));
      setWords((list) => list.map((item) => (idSet.has(item.id) ? { ...item, suspended: suspended ? 1 : 0 } : item)));
      if (suspended) {
        for (const w of selectedRows) removeWordFromSavedSession(deckId, w.id);
      }
      setRowSelection({});
      if (onChanged) onChanged({ reloadWords: false });
      toast.success(suspended ? `已移出 ${selectedRows.length} 个单词` : `已恢复 ${selectedRows.length} 个单词`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const renderSortIcon = (colId) => {
    const col = table.getColumn(colId);
    const dir = col?.getIsSorted();
    if (dir === 'asc') return <ArrowUp size={12} />;
    if (dir === 'desc') return <ArrowDown size={12} />;
    return <ArrowUpDown size={12} style={{ opacity: 0.45 }} />;
  };

  const allFilters = missingCount > 0
    ? [...STATUS_FILTERS, { id: 'nodict', label: `缺释义 ${missingCount}` }]
    : STATUS_FILTERS;

  return (
    <div>
      <div className="word-table-head">
        <h3>
          词表{' '}
          <span className="muted">
            {words.length === 0 ? '' : enriched.length < words.length
              ? `（${enriched.length} / ${words.length} 词）`
              : `（${words.length} 词）`}
          </span>
        </h3>
        <div className="word-search-wrap">
          <input
            type="text"
            id="word-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索本词库单词…"
            autoComplete="off"
          />
          {search && (
            <button
              type="button"
              className="word-search-clear"
              title="清空搜索"
              onClick={() => setSearch('')}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div className="row" id="word-filters">
        {allFilters.map((f) => {
          const active = filter === f.id;
          return (
            <span key={f.id} className="filter-pill-wrap">
              <button
                type="button"
                className={`filter-btn has-motion ${active ? 'active' : ''}`}
                onClick={() => setFilter(f.id)}
              >
                {active && (
                  <motion.span
                    layoutId="word-status-pill"
                    className="filter-motion-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  />
                )}
                {f.icon && <Star size={12} style={{ marginRight: 3 }} />}
                {f.label}
              </button>
            </span>
          );
        })}
      </div>

      <div className="row" id="letter-filters">
        {LETTERS.map((l) => {
          const active = letter === l;
          return (
            <button
              key={l || 'all'}
              type="button"
              className={`filter-btn letter-btn ${active ? 'active' : ''}`}
              onClick={() => setLetter(l)}
            >
              {l ? l.toUpperCase() : 'A-Z'}
            </button>
          );
        })}
      </div>

      {selectedRows.length > 0 && (
        <div className="vtable-bulk-bar">
          <span>已选 <b>{selectedRows.length}</b> 个单词</span>
          <div className="vtable-bulk-actions">
            <button type="button" className="filter-btn" disabled={bulkBusy} onClick={() => runBulkStar(true)}>批量标星</button>
            <button type="button" className="filter-btn" disabled={bulkBusy} onClick={() => runBulkStar(false)}>取消标星</button>
            <button type="button" className="filter-btn" disabled={bulkBusy} onClick={() => runBulkSuspend(true)}>批量移出</button>
            <button type="button" className="filter-btn" disabled={bulkBusy} onClick={() => runBulkSuspend(false)}>批量恢复</button>
            <button type="button" className="link-btn" onClick={() => setRowSelection({})}>清空勾选</button>
          </div>
        </div>
      )}

      <div className={`vtable-wrap ${!isSystem ? 'has-delete' : ''}`}>
        <div className="vtable-head">
          <div>
            <input
              type="checkbox"
              className="vtable-check"
              checked={rows.length > 0 && table.getIsAllRowsSelected()}
              onChange={table.getToggleAllRowsSelectedHandler()}
              aria-label="全选"
            />
          </div>
          <button
            type="button"
            className={`vtable-sort-btn ${table.getColumn('headword')?.getIsSorted() ? 'active' : ''}`}
            onClick={table.getColumn('headword')?.getToggleSortingHandler()}
          >
            单词 {renderSortIcon('headword')}
          </button>
          <div>状态</div>
          <button
            type="button"
            className={`vtable-sort-btn vtable-hide-sm ${table.getColumn('lapses')?.getIsSorted() ? 'active' : ''}`}
            onClick={table.getColumn('lapses')?.getToggleSortingHandler()}
          >
            遗忘 {renderSortIcon('lapses')}
          </button>
          <button
            type="button"
            className={`vtable-sort-btn vtable-hide-sm ${table.getColumn('due_date')?.getIsSorted() ? 'active' : ''}`}
            onClick={table.getColumn('due_date')?.getToggleSortingHandler()}
          >
            到期日 {renderSortIcon('due_date')}
          </button>
          <div style={{ textAlign: 'right' }}>操作</div>
        </div>

        <div ref={scrollRef} className="vtable-scroll">
          {rows.length === 0 ? (
            <div className="vtable-empty">没有符合条件的单词</div>
          ) : (
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
              {virtualizer.getVirtualItems().map((vi) => {
                const row = rows[vi.index];
                const w = row.original;
                return (
                  <div
                    key={row.id}
                    className={`vtable-row ${row.getIsSelected() ? 'is-selected' : ''} ${w.suspended ? 'is-suspended' : ''}`}
                    style={{ transform: `translateY(${vi.start}px)` }}
                  >
                    <div>
                      <input
                        type="checkbox"
                        className="vtable-check"
                        checked={row.getIsSelected()}
                        onChange={row.getToggleSelectedHandler()}
                        aria-label={`选择 ${w.headword}`}
                      />
                    </div>
                    <div className="vtable-word-cell">
                      {w.starred ? <Star size={13} fill="currentColor" style={{ color: 'var(--accent)', flexShrink: 0 }} /> : null}
                      <span className="word-click" onClick={() => showWordDetail(w.headword)}>
                        {w.headword}
                      </span>
                      {!w.has_dict && (
                        <span
                          className="badge warn-badge"
                          title="点击查询释义"
                          onClick={() => handleLookupMissing(w)}
                        >
                          {lookingId === w.id ? '查询中…' : '缺释义'}
                        </span>
                      )}
                    </div>
                    <div className="muted" style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {w._status}
                    </div>
                    <div className="vtable-num-cell vtable-hide-sm">{w.lapses ? w.lapses : '—'}</div>
                    <div className="vtable-num-cell vtable-hide-sm">{w._dueShort || '—'}</div>
                    <div className="word-actions" style={{ justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="suspend-word"
                        onClick={() => handleToggleSuspend(w)}
                      >
                        {w.suspended ? <><RotateCcw size={12} /> 恢复</> : <><X size={12} /> 移出</>}
                      </button>
                      {!isSystem && (
                        <button
                          type="button"
                          className="delete-word"
                          title="从本词库删除该单词"
                          onClick={() => handleDeleteWord(w)}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
