import React, { useCallback, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import {
  formatImportToast,
  isImageFile,
  isTxtFile,
  parseImportLines,
  readFileAsDataUrl,
} from '../../lib/format';
import { collectSelectedWords } from '../../lib/pure/ocrSelect';
import OcrPickerModal from '../OcrPickerModal';

export default function ImportCard({ deckId, onImported }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('未选择文件');
  const [pendingTxtFile, setPendingTxtFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [ocrPages, setOcrPages] = useState([]);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrStartIdx, setOcrStartIdx] = useState(0);
  const [showRaw, setShowRaw] = useState(false);
  const txtInputRef = useRef(null);
  const imgInputRef = useRef(null);
  const textRef = useRef(text);
  textRef.current = text;

  const mergeWords = useCallback((words) => {
    const existing = parseImportLines(textRef.current);
    const seen = new Set(existing);
    const next = [...existing];
    let added = 0;
    for (const raw of words || []) {
      const w = String(raw || '').trim().toLowerCase();
      if (!w || seen.has(w)) continue;
      seen.add(w);
      next.push(w);
      added++;
    }
    const joined = next.join('\n');
    textRef.current = joined;
    setText(joined);
    return added;
  }, []);

  const resetOcr = () => {
    setOcrPages([]);
    setShowRaw(false);
    setOcrOpen(false);
    if (imgInputRef.current) imgInputRef.current.value = '';
  };

  const recognizeImages = useCallback(async (files) => {
    const list = Array.from(files || []).filter(isImageFile);
    if (!list.length) {
      toast.error('请选择有效的图片文件（PNG / JPG / WEBP / HEIC）');
      return;
    }
    if (list.length > 10) {
      toast.error('单次最多同时识别 10 张图片');
      return;
    }
    setScanning(true);
    const newPages = [];
    let lastErr = null;
    try {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        setStatus(list.length > 1
          ? `正在扫描第 ${i + 1}/${list.length} 张图片…`
          : `正在扫描图片「${f.name || '剪贴板图片'}」…`);
        try {
          const dataUrl = await readFileAsDataUrl(f);
          const r = await api('/api/ocr/words', {
            method: 'POST',
            body: JSON.stringify({ image: dataUrl }),
          });
          newPages.push({
            name: f.name || `剪贴板图片 ${i + 1}`,
            dataUrl,
            boxes: Array.isArray(r.boxes) ? r.boxes : [],
            rawText: r.raw_text || '',
            selectedIds: new Set(),
          });
        } catch (err) {
          lastErr = err;
        }
      }
      if (newPages.length > 0) {
        const startIdx = ocrPages.length;
        const merged = [...ocrPages, ...newPages];
        setOcrPages(merged);
        const newBoxCount = newPages.reduce((s, p) => s + p.boxes.length, 0);
        setStatus(`已扫描 ${merged.length} 张图片，请在弹窗中点击或框选单词`);
        if (lastErr) toast.error(`部分图片扫描失败：${lastErr.message}`);
        if (newBoxCount === 0) {
          toast.error('图片中未识别到可选英文单词，可点击「查看识别原文」检查');
        } else {
          setOcrStartIdx(startIdx);
          setOcrOpen(true);
        }
      } else if (lastErr) {
        setStatus('图片扫描失败');
        toast.error('图片扫描失败：' + lastErr.message);
      }
    } finally {
      setScanning(false);
      if (imgInputRef.current) imgInputRef.current.value = '';
    }
  }, [ocrPages]);

  const onDrop = useCallback(async (acceptedFiles) => {
    const files = Array.from(acceptedFiles || []);
    if (!files.length) return;
    const imgs = files.filter(isImageFile);
    const txts = files.filter(isTxtFile);
    if (txts.length) {
      let content = '';
      for (const f of txts) content += '\n' + await f.text();
      mergeWords(parseImportLines(content));
      setStatus(txts.map((f) => f.name).join('、'));
    }
    if (imgs.length) await recognizeImages(imgs);
  }, [mergeWords, recognizeImages]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    noClick: true,
    noKeyboard: true,
  });

  const handlePaste = (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgs = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (!imgs.length) return;
    e.preventDefault();
    recognizeImages(imgs);
  };

  const doImport = async (input) => {
    const body = Array.isArray(input) ? { words: input } : { text: input };
    const r = await api(`/api/decks/${deckId}/words`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const msg = formatImportToast(r);
    if (msg.type === 'success') toast.success(msg.text);
    else toast.info(msg.text);
    textRef.current = '';
    setText('');
    setPendingTxtFile(null);
    if (txtInputRef.current) txtInputRef.current.value = '';
    setStatus('未选择文件');
    resetOcr();
    if (onImported) onImported();
    return r;
  };

  const handleSubmit = async () => {
    let payload = text;
    if (pendingTxtFile) payload += '\n' + await pendingTxtFile.text();
    if (!payload.trim()) {
      toast.error('请输入、选择文件或上传图片');
      return;
    }
    const loadingId = toast.loading('导入并联网查词中…');
    setImporting(true);
    try {
      await doImport(payload);
    } catch (e) {
      toast.error(e.message || '导入失败');
    } finally {
      toast.dismiss(loadingId);
      setImporting(false);
    }
  };

  const selectedWords = collectSelectedWords(ocrPages);
  const rawJoined = ocrPages.map((p, i) => `【第 ${i + 1} 张 · ${p.name}】\n${p.rawText || ''}`).join('\n\n');

  return (
    <div
      {...getRootProps()}
      className={`card dropzone-card ${isDragActive ? 'is-drag-active' : ''}`}
      id="import-card"
      onPaste={handlePaste}
    >
      <input {...getInputProps()} />
      <h3>导入单词</h3>
      <textarea
        id="import-text"
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="每行输入一个英文单词，或上传 / 粘贴 / 拖入包含单词的图片或 TXT"
      />
      <div className="row import-actions">
        <label className="file-link" htmlFor="import-file-react">选择 TXT 文件</label>
        <input
          ref={txtInputRef}
          type="file"
          id="import-file-react"
          accept=".txt"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0] || null;
            setPendingTxtFile(f);
            setStatus(f?.name || '未选择文件');
          }}
        />
        <label className={`file-link ${scanning ? 'disabled' : ''}`} htmlFor="import-image-react">
          <ImageIcon size={14} /> {scanning ? '扫描中…' : '上传图片识别'}
        </label>
        <input
          ref={imgInputRef}
          type="file"
          id="import-image-react"
          accept="image/*"
          multiple
          hidden
          disabled={scanning}
          onChange={(e) => {
            if (e.target.files?.length) recognizeImages(e.target.files);
          }}
        />
        <span className="muted import-status">{status}</span>
        <button
          type="button"
          className="primary"
          disabled={importing || scanning}
          onClick={handleSubmit}
        >
          {importing ? '导入并查词中…' : '导入'}
        </button>
      </div>

      {ocrPages.length > 0 && (
        <div className="ocr-bar">
          <div className="ocr-bar-head">
            <span className="muted">
              已扫描 {ocrPages.length} 张图片，已选 {selectedWords.length} 词
            </span>
            <div className="ocr-bar-actions">
              <button
                type="button"
                className="filter-btn"
                onClick={() => { setOcrStartIdx(0); setOcrOpen(true); }}
              >
                重新在图片中选词
              </button>
              <button
                type="button"
                className="filter-btn"
                onClick={() => setShowRaw((v) => !v)}
              >
                {showRaw ? '收起识别原文' : '查看识别原文'}
              </button>
              <button
                type="button"
                className="filter-btn"
                onClick={() => {
                  setText('');
                  setPendingTxtFile(null);
                  setStatus('未选择文件');
                  resetOcr();
                }}
              >
                清空
              </button>
            </div>
          </div>
          {showRaw && <pre className="ocr-raw">{rawJoined}</pre>}
        </div>
      )}

      <OcrPickerModal
        open={ocrOpen}
        pages={ocrPages}
        setPages={setOcrPages}
        startPageIdx={ocrStartIdx}
        onClose={() => setOcrOpen(false)}
        onFillWords={(words) => {
          const added = mergeWords(words);
          setStatus(`已从图片选入 ${words.length} 词`);
          if (added > 0) toast.success(`已将 ${added} 个新选单词填入输入框`);
          else toast.info(`所选 ${words.length} 词均已在输入框中`);
        }}
        onImportNow={async (words) => {
          await doImport(words);
        }}
      />
    </div>
  );
}
