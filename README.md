# 背单词 · Vocab Website

本地自建的间隔重复（SRS）背单词系统。Express + SQLite 单机运行，配套一个 Chrome 扩展用于网页选词采集。

调度算法用 **FSRS-4.5**（简化实现，默认 17 组权重），支持新词/复习/混合模式，提供热力图、留存曲线、考前预测等统计。

## 技术栈

| 层 | 技术 |
|---|---|
| 服务端 | Node.js + Express 4 |
| 存储 | SQLite（better-sqlite3），单文件 `data/vocab.db` |
| 调度 | 自实现 FSRS-4.5（`server/srs-fsrs.js`）|
| 前端 | Vite + React 19（源码 `client/`，构建产物 `dist/`），动效 `motion`，通知 `sonner`，命令面板 `cmdk`，气泡 `@floating-ui/react`，数字滚动 `@number-flow/react`，词表 `@tanstack/react-table` + 虚拟滚动 |
| 扩展 | Chrome MV3，右键把选中单词送进生词本 |

服务默认只监听 `127.0.0.1`，并做了 Host 校验防止 DNS rebinding，属于**纯本地应用**，不面向公网部署。

## 快速开始

```bash
npm install
npm start          # 启动后访问 http://localhost:3000
npm run dev        # 带 --watch 自动重启
```

前端构建（仓库已附带最新 `dist/`，仅改前端时才需要）：

```bash
npm --prefix client install   # 首次
npm run build                 # 输出到 dist/，由服务端优先托管
npm run dev:client            # Vite 开发服务器，/api 代理到 3000
```

首次运行需要准备词库（见下方「词库导入」），否则复习队列为空。

### 安装浏览器扩展

1. 打开 `chrome://extensions`，开启「开发者模式」
2. 「加载已解压的扩展程序」→ 选择本仓库的 `extension/` 目录
3. 保持本地服务在 3000 端口运行，网页上选中单词 → 右键 → 加入生词本

## 界面亮点

- `⌘K` / `Ctrl+K` 全局搜词与命令面板
- 答题方向感切题动画、朗读音浪、数字滚动、克制的完赛纸屑
- 移出学习 / 标为已掌握支持一键撤销
- 虚拟滚动词表：列头排序、多选批量标星与移出
- 浅色 / 深色 / 跟随系统三态主题

## 项目结构

```
vocab-website/
├── server/
│   ├── server.js          # Express 入口、静态托管、Host 校验
│   ├── db.js              # SQLite 连接与建表
│   └── srs-fsrs.js        # FSRS-4.5 调度器
├── routes/
│   ├── api.js             # 词库 / 单词 / 卡片 / 导入导出 / 查词
│   ├── quiz.js            # 出题与判分（7 种题型）
│   └── stats.js           # 热力图、日历、预测、正确率、留存
├── client/                # React 前端源码（Vite），构建到 dist/
├── dist/                  # 前端构建产物（server 优先托管）
├── public/                # 字体、图标与旧版纯函数脚本（供单测复用）
├── scripts/               # 词库导入与数据清洗脚本
├── extension/             # Chrome MV3 扩展源码
└── data/                  # 运行时数据（不纳入版本控制）
```

## 词库导入

`scripts/` 下的脚本按需执行，均直接读写 `data/vocab.db`：

| 脚本 | 用途 |
|---|---|
| `import-ecdict.js` | 导入 ECDICT 词典（音标、释义、词频）|
| `import-book.js` | 导入词书 JSON 词表（CET4/CET6/考研/雅思等）|
| `translation-clean.js` | 清洗机翻痕迹与重复释义 |
| `clean-translation-dups.js` | 去除同一单词的重复释义条目 |
| `fix-pos-mismatch.js` | 修复词性与释义不匹配 |
| `fix-orphan-new-cards.js` | 清理无归属的孤立新卡片 |
| `verify-distractors.js` | 校验选择题干扰项质量 |

```bash
node scripts/import-ecdict.js
node scripts/import-book.js <词书名>
```

> 词书原始 JSON / ZIP 与数据库文件体积较大，且涉及第三方词库版权，**不在本仓库内**，需要自行准备并放入 `data/books/`。

## 主要 API

所有接口挂在 `/api` 下，无鉴权（仅本机可访问）。

**词库与单词**

- `GET /decks`、`POST /decks`、`DELETE /decks/:id`、`PUT /decks/:id/rename`
- `GET /decks/:id/words`、`POST /decks/:id/words`、`DELETE /words/:id`
- `GET /search?q=`（全库中/英文搜索，供 `⌘K` 面板）
- `GET /lookup/:word`、`PUT /words/:id/translation`
- `GET /export/csv`、`POST /import/csv`

**学习与复习**

- `GET /decks/:id/today`、`GET /decks/:id/mock`（模拟考组卷）
- `POST /cards/:id/review`（rating 1=again 2=hard 3=good 4=easy）
- `POST /cards/:id/star`、`POST /cards/:id/suspend`、`POST /words/star`

**出题**

- `GET /decks/:id/quiz`、`GET /words/:wordId/question`
- `POST /capture`（扩展调用）

**统计**

- `GET /stats/overview`、`GET /stats/heatmap`、`GET /stats/calendar`
- `GET /decks/:id/forecast`、`GET /decks/:id/accuracy`、`GET /decks/:id/retention`

## 数据与隐私

以下内容已在 `.gitignore` 中排除，不会提交到仓库：

- `data/` 下的数据库、WAL/SHM、日志与词典原始文件
- `data/books/` 第三方词书数据
- `extension.pem`（**扩展签名私钥**）与 `extension.crx`
- `font-package/`、`gui-test-screenshots/`
- `node_modules/`

`public/fonts/` 中的字体来自 Claude 网站资源，使用前请自行确认授权条款。
