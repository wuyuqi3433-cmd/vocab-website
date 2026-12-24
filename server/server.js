const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const api = require('../routes/api');
const quiz = require('../routes/quiz');
const stats = require('../routes/stats');
const wrongBook = require('../routes/wrong-book');
const backup = require('../routes/backup');
const mock = require('../routes/mock');
const ocr = require('../routes/ocr');

const app = express();
const PORT = process.env.PORT || 3000;
const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
const AUTO_BACKUP_KEEP = 7;

// 防 DNS rebinding：只接受来自本机 Host 的请求（i：大小写不敏感，兼容大写 Host）
app.use((req, res, next) => {
  const host = req.headers.host || '';
  if (/^localhost(:\d+)?$/i.test(host) || /^127\.0\.0\.1(:\d+)?$/.test(host)) return next();
  res.sendStatus(403);
});

// 完整备份 JSON 可能较大（词库+复习记录），放宽到 50MB；超限由下方错误中间件返回 413
app.use(express.json({ limit: '50mb' }));
app.use('/api', api);
app.use('/api', quiz);
app.use('/api', stats);
app.use('/api', wrongBook);
app.use('/api', backup);
app.use('/api', mock);
app.use('/api', ocr);
const DIST_DIR = path.join(__dirname, '..', 'dist');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');

// 优先托管 React 构建产物 dist/，并回退 public/（字体、图标、旧纯逻辑脚本等）
app.use((req, res, next) => {
  if (fs.existsSync(DIST_INDEX)) return express.static(DIST_DIR, { maxAge: 0 })(req, res, next);
  return next();
});
app.use(express.static(PUBLIC_DIR));

app.get('/', (req, res) => {
  if (fs.existsSync(DIST_INDEX)) return res.sendFile(DIST_INDEX);
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// 错误兜底：请求体过大 / JSON 解析失败返回友好 JSON（备份导入场景）
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: '请求体超过 50MB，请拆分备份或改用 sqlite3 数据库备份' });
  }
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    return res.status(400).json({ error: 'JSON 格式无效' });
  }
  console.error('[express error]', err);
  if (!res.headersSent) res.status(500).json({ error: '服务器内部错误' });
});

// 启动自动快照：data/backups 下最近 24h 内没有 auto 快照时备份一份；只保留最近 7 份 auto-*.db
function autoSnapshot() {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const autos = fs.readdirSync(BACKUP_DIR)
      .filter((f) => /^auto-.*\.db$/.test(f))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (autos.length && Date.now() - autos[0].mtime < 24 * 3600 * 1000) return;

    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const name = `auto-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.db`;
    db.backup(path.join(BACKUP_DIR, name)).then(() => {
      console.log(`✓ 自动快照已生成: data/backups/${name}`);
      const all = fs.readdirSync(BACKUP_DIR).filter((f) => /^auto-.*\.db$/.test(f)).sort();
      while (all.length > AUTO_BACKUP_KEEP) {
        const old = all.shift();
        try {
          fs.unlinkSync(path.join(BACKUP_DIR, old));
          console.log(`  已清理旧快照: data/backups/${old}`);
        } catch (e) {
          console.error('[auto-backup] 清理失败:', old, e.message);
        }
      }
    }).catch((e) => console.error('[auto-backup] 失败:', e.message));
  } catch (e) {
    console.error('[auto-backup] 失败:', e.message);
  }
}

autoSnapshot();

// 兜底：async 路由中未捕获的拒绝不应打崩整个服务
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

// 仅监听回环地址，避免无鉴权 API 暴露到局域网
app.listen(PORT, '127.0.0.1', () => {
  console.log(`✓ vocab-website 已启动: http://localhost:${PORT}`);
  // 启动后分片预热各词库复习缓存，缩短首次打开首页耗时
  if (typeof api.warmReviewCache === 'function') api.warmReviewCache();
});
