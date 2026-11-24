const express = require('express');
const path = require('path');
const api = require('../routes/api');
const quiz = require('../routes/quiz');
const stats = require('../routes/stats');
const wrongBook = require('../routes/wrong-book');

const app = express();
const PORT = process.env.PORT || 3000;

// 防 DNS rebinding：只接受来自本机 Host 的请求（i：大小写不敏感，兼容大写 Host）
app.use((req, res, next) => {
  const host = req.headers.host || '';
  if (/^localhost(:\d+)?$/i.test(host) || /^127\.0\.0\.1(:\d+)?$/.test(host)) return next();
  res.sendStatus(403);
});

app.use(express.json({ limit: '5mb' }));
app.use('/api', api);
app.use('/api', quiz);
app.use('/api', stats);
app.use('/api', wrongBook);
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// 兜底：async 路由中未捕获的拒绝不应打崩整个服务
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

// 仅监听回环地址，避免无鉴权 API 暴露到局域网
app.listen(PORT, '127.0.0.1', () => {
  console.log(`✓ vocab-website 已启动: http://localhost:${PORT}`);
});
