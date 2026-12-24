# AGENTS.md — 项目指令与长期记忆（AI 助手必读）

> 本文件由 DSH 自动加载，是**项目长期记忆入口**：工作规则 + 项目速览 + 当前状态 + 硬性注意事项。
> 详细机制、API 清单、历史 bug 见 `HANDOFF.md`（**开工前读一遍**；两份文档最后同步：2026-12-24 18:05）。
> 项目目录：`/Users/gary/vocab-website`（本机自用的英语背单词网站，单用户，不对公网部署）。

## 0. 工作规则（用户明确要求，必须遵守）

> 本文件服从全局总文档 `~/.gemini/AGENTS.md`，如有冲突一律以全局总文档为准。

1. **git**：每完成"一版"改动（= 一次用户需求里的全部内容，多个子项全部做完、验证通过后）可本地 `git commit`，
   不拆成半成品分多次提交，提交信息用中文简述本次改动；**遵循全局红线：未经用户明确指令，禁止执行 `git push`**。
   提交/推送前确认服务已重启（如改了服务端）、`node --check` 通过。
2. **不要擅自打开浏览器实测**，除非用户明确同意。验证优先用 `node --check` + `sqlite3` + `curl` + 临时 `.mjs` 脚本。
3. **回复风格**：简洁，先结论后细节，省去不必要的过程叙述；同时遵守全局证据铁律（代码结论、问题定位与修改说明附仓库相对路径与从 1 开始的行号，未实测项标 `not measured`）。
4. **数据库改动前必须备份**：`sqlite3 data/vocab.db ".backup 'data/vocab.backup-<说明>-<日期>.db'"`；
   批量数据脚本先 `--dry` 演练。
5. **版本号**：改动 `public/css/style.css` / `public/js/app.js` 后更新 `public/index.html` 里的 `?v=`，
   用宽松匹配 sed（`[a-z0-9]*`），避免精确匹配旧版本串静默失败。（多智能体/蜂群协作时，`public/index.html` 等共享文件由 `@coordinator` 统一收尾更新，执行工不得越界修改。）
6. **不确定的设计决策**：先向用户说明方案与取舍，不要自行扩大改动范围。

## 1. 项目一句话

本地 SRS 背单词系统（"百词斩"风格）：Express 4 + better-sqlite3（`data/vocab.db`）+ 原生 HTML/CSS/JS SPA，
Anthropic 官网视觉风格；调度为自实现 **FSRS-4.5**；**七种题型**；配套 Chrome MV3 扩展（右键选中单词 → 生词本）。
端口 **3000，仅监听 127.0.0.1**，Host 白名单防 DNS rebinding；无鉴权（纯本地应用）。

## 2. 运行与环境（2026-11-09 实测）

- 环境：macOS，Node **v22.23.2** / npm 10.9.8；运行时依赖只有 `express`、`better-sqlite3`
  （原生模块，勿随意升级/重装；qs 的 moderate 通告是 express 上游问题，本地单用户可忽略）。
- 启动：`node server/server.js &`（等价 `npm start`）；`npm run dev` = `node --watch server/server.js`。
- 健康检查：`lsof -nP -iTCP:3000 -sTCP:LISTEN` + `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/decks`（应为 200）。
- 日志：`data/server.log`（nohup 启动时写入）；服务重启示例：`kill <pid>` 后 `nohup node server/server.js >> data/server.log 2>&1 &`。
- DB：SQLite WAL 模式，`data/vocab.db-wal` 常有未合并内容；只读查询可用 `sqlite3`，**服务运行时不要手工写库**。
- 时间语义（重要）：系统时区 Asia/Shanghai。`cards.due_date`、`cards.last_reviewed`、`review_log.reviewed_at`
  存的是**本地时间字符串**（如 `2026-11-09 23:04:17`）。到期判断一律按**日历日**：
  `substr(due_date,1,10) <= date('now','localtime')`。
  ⚠️ 不要对已存本地时间的字符串再用 SQLite `'localtime'` 修饰符（会再 +8 小时，曾导致"今天"统计查不到）。
- git：分支 `main`；`origin https://github.com/wuyuqi3433-cmd/vocab-website.git`；默认直连 GitHub。
  直连偶发 HTTP2/SSL 失败时兜底：`git -c http.proxy=http://127.0.0.1:7890 push origin main`（临时命令，不写进 config）。

## 3. 当前状态快照（2026-11-28 23:18；数字会随使用变化，引用前复核）

- git：最近提交用 `git log --oneline -3` 查看（本记忆 2026-11-09 首次建立；2026-11-28 全量数据清洗并导入 TypeWords 同源 7 个考试词库）。
- **用户考试：CET-4，2026-12-12**（`app_settings.exam`；距快照 14 天）→ 需求集中在考前提分；功能清单见 `PROMPTS.md`（10 项，按顺序做）。
- 服务需手动启动：`cd ~/vocab-website && node server/server.js &`（端口 3000，仅 127.0.0.1）；本次验收时已启动。
- DB 规模：12 词库 / 42114 词 / 42114 卡 / 17343 条中文词典 / 28258 条例句 / 90787 条同根近义关系；
  `word_phrases` 38196 条 / `word_etymology` 11 条；`lemmas` 表空；`dictionary_en` 缓存 632；缺释义 0。
- 词库（id | 名称 | 词数 | 已学 | 新词 | 今日到期，2026-11-28 23:18；2026-11-29 12:17 同步系统词库标记）：`1 CET-4 核心词汇 1162/882/251/0`、
  `5 考研核心词汇 1340/733/548/5`、`7 CET-6 核心词汇 1228/463/748/5`、`12 雅思核心词汇 3427/1079/2316/0`、
  `2411 CET-4其他 403/73/330/2`、`7582 生词本 43/43/0/20`、`7583 GMAT 词汇 3047/564/2483/18`、
  `7584 GRE 词汇 6514/539/5975/29`、`7585 SAT 词汇 4464/453/4011/14`、`7586 TOEFL 词汇 4264/966/3298/28`、
  `7588 专四词汇（TEM-4） 4025/696/3329/23`、`7589 专八词汇（TEM-8） 12197/1846/10351/58`。
  系统词库名单在 `server/db.js` 的 `SYSTEM_DECKS`（包含原有 4 个核心词库与新导入考试词库，共 10 个现存词库 `is_system=1`，禁止删除/重命名/手动导入；`CET-4其他` 与 `生词本` 为 `is_system=0`，可改名/删除；名单里的"高考必备词汇"及已删的"考研英语词汇"当前无对应词库，无害）。
- 首页/词库页显示的待复习题数来自服务端缓存队列（`/api/decks` 的 `expected_review`），与进入后的实际题数**同源**，禁止再用公式估算。
  **2026-11-09 修复**：队列不再预生成加固题（题数=到期词+星标混入）；答错才动态追加补练/加固（只增不减）；复习会话仅当天有效。
- **错词本（2026-11-24 新增，P0-1）**：答错自动收录（按 headword 跨词库）、连续答对 2 次自动毕业；首页 `#wrong-card`、
  词库页「错词巩固（N）」按钮、路由 `#/wrong/:deckId`；错词答题照常提交 `POST /api/cards/:id/review`。
- **学习时长（2026-11-24 新增，P1-5）**：`review_log.duration_ms`（前端夹取 150–180000ms，非法按 0）；首页「今日学习时长」、
  词库页「近 14 天学习时长」柱状图、完成页「本轮用时 X 分 Y 秒」（按会话开始时间，非每题加总）；接口见 `/stats/duration`。
- **详细评级（2026-11-24 新增，P0-2）**：`public/js/grade.js` 纯函数 `gradeAnswer` 把评分细分为 1–4（易/良/难/重来）；
  拼写/词形可点 `.hint-btn`、记录退格；开关存 `app_settings.grading`（`/api/grading`），关闭回旧规则（对=3/近似=2/错=1）。
- **真人发音（2026-11-24 新增，P0-3）**：`GET /api/audio/:word?type=1|2`（有道 dictvoice，`data/audio/{type}/md5.mp3` 缓存 30 天）；
  前端 `speak()` 单词优先真人音频、失败/句子回退 TTS（含口音/语速/音量/答对自动朗读设置，localStorage `vocab-audio`）。
- **快捷键（2026-11-24 新增，P0-4）**：`public/js/keys.js` 纯函数 `resolveKeyIntent` + app.js `handleShortcut`：
  `Space/Enter` 下一题、`1–4` 选项、`S` 标星、`R` 重听、`?` 快捷键面板、`Esc` 关闭弹窗/返回/退出；输入框聚焦只认 Enter/Esc；
  Ctrl/⌘/Alt 不拦截；学习页右上 `?` 按钮。`scripts/test-keys.mjs` 单测，`keys.js` 由 index.html 引入。
- **完整备份/恢复（2026-11-24 新增，P1-6）**：`routes/backup.js` 提供 JSON 导出/只读预览/幂等合并/覆盖恢复；导入前自动
  `db.backup` 到 `data/backups/pre-import-*.db`；服务启动时若 24h 内无快照则生成 `auto-*.db`（仅保留最近 7 份）；
  `express.json` 上限放宽到 50MB（超限 413 友好 JSON）。
- **每日目标（2026-11-24 新增，P1-7）**：`app_settings.goal {new:1–200, review:0–500}`（GET/PUT `/api/goal`，无记录返回 null）；
  首页 `#goal-card` 双进度环（复习 0=不限）、词库页 `#today-goal-line`、设置弹窗新增「每日目标」tab；
  今日数字复用 `/stats/overview` 的 `today_new/today_reviewed`（同一数据源），目标只展示不截断队列。
- **模拟考（2026-11-24 新增，P1-8）**：`GET /api/decks/:id/mock?count=40&seed=`（只读组卷：已学且未移出词随机洗牌→`buildQuestions`，默认 40/上限 80，
  不足返回实际数量与 note）；前端路由 `#/mock/:deckId`，开始页选题数 20/40/60 与时长 10/20/30，整卷倒计时（最后 60s 变 `--warn-text`）、
  交卷二次确认/时间到自动交卷；`state.mode='mock'` 时不提交 review、不追加补练、不写 `vocab-study-session`、不计入今日复习；
  成绩单含得分/正确率/用时/按题型/逐题列表，错题可加入错词本或一键标星（交卷后操作）。
- **拼写跟写（2026-11-24 新增，P2-9）**：`public/js/trace.js` 纯函数 `traceStep(target, typedIndex, key)`（大小写不敏感、空格/连字符等非字母分隔符自动跳过、
  非字母键不计错）；拼写题输入框下「不会拼？跟写一遍」→ `.trace-box` 逐字母变绿、输错抖动 120ms、完成后自动收起；隐藏 input 独立输入、
  支持移动端聚焦、Esc 关闭；用过跟写本题 rating **上限 2**，结果页显示「本次使用跟写提示，按困难记录」，提交 body 带 `used_trace`。
- **短语搭配/词源（2026-11-24 新增，P2-10）**：新表 `word_phrases` / `word_etymology`；`scripts/youdao-extra.js` 抓有道 jsonapi 并清洗
  （短语去重、中文去词典标记、词源去 HTML 且超 1500 字截断），`scripts/backfill-phrases.js` 支持 `--dry/--limit/--only-missing/--word`；
  `/api/lookup/:word` 增加 `phrases`（最多 8 条）与 `etymology`；`/api/words/:id/lookup-online` 抓释义时顺带写入；词卡详解区
  「短语搭配」「词源」两个折叠加（默认收起，无数据不渲染）。已回填 20 个词（另定向补 cancel）：8 个词共 50 条短语、11 条词源。
- **PROMPTS.md 的 10 项功能已于 2026-11-24 全部完成**（错词本、学习时长、详细评级、真人发音、快捷键、完整备份恢复、每日目标、模拟考、跟写、短语词源），每项独立中文 commit 并 push。
- 前端版本号：`?v=20261129b`。已知文档欠账：`README.md` / `package.json` 有过时描述（SM-2、5 种题型、`/plan` 接口均已不存在）。
- **TypeWords 借鉴升级（2026-11-28 新增 6 项）**：
  1. 例句内「点词即查」+ 一键加入生词本（`renderClickableSentence` + `.word-popover`，支持联网查词兜底 `POST /api/lookup/:word/online`）；
  2. 设置考试日期后 FSRS 自动按距考天数提高目标保持率（`retentionForExam`：>45天 0.92 / ≤45天 0.93 / ≤21天 0.94 / ≤7天 0.95，无/已过 0.9）；
  3. 词库按最近预习/复习时间（`last_studied DESC`）排序；
  4. 学习页活动计时器（`public/js/timer.js`）：3 分钟无操作自动暂停并显示徽标，跨午夜切分写入 `study_time_slices` 表并纳入时长统计；
  5. 设置弹窗新增「快捷键」tab 自定义绑定（`localStorage['vocab-shortcuts']`），答题页新增一键「已掌握」（`M` 键，跨词库同步 `suspended=1` 并跳过后续重复题）；
  6. 拼写类题（spelling/listening/wordform）答错或轻微拼写错误（`!correct`，含 `near`）弹出跟写纠正弹窗（`openSpellCorrectModal`）。
- 复核方式：`sqlite3 -header -column data/vocab.db "..."` 或 curl API（见 §9）。

## 4. 文件地图（行数以 2026-11-24 为准）

```
server/
  server.js        89    Express 入口：Host 白名单、json(50mb)、静态托管、错误兜底、自动快照、listen 127.0.0.1
  db.js           216    better-sqlite3 连接 + 建表 + 迁移 + SYSTEM_DECKS 标记；导出单例 db
  srs-fsrs.js      83    FSRS-4.5（17 权重，唯一算法）；scheduleFSRS 输出新卡片字段，所有间隔下限 1 天
  review-cache.js  43    复习队列缓存：key = 日期 + 到期卡集合 + 星标加练候选的 md5；提交复习时 invalidate
routes/
  api.js          860    词库/单词/卡片 CRUD、复习提交（跨库同步+自动摘星）、导入导出、在线查词、考试倒计时、评分设置、真人发音
  quiz.js        1011    七种题型生成、干扰项管线、义项匹配、复习队列构建（buildQuestions）
  stats.js        236    全局统计、热力图、月历、7 天预测、题型正确率、记忆保持度、学习时长
  wrong-book.js   162    错词本：答错收录/连对毕业、错词列表与错词队列、手动收录/毕业
  mock.js          64    模拟考只读组卷：已学词随机洗牌 → buildQuestions，默认 40/上限 80
  backup.js       356    完整备份/恢复：JSON 导出、只读预览、幂等合并、覆盖恢复（事务）
public/
  index.html      243    三视图 SPA 骨架（首页 / 词库页 / 学习页），全部 SVG 图标用 <i data-icon> 占位
  js/app.js      3446    前端全部逻辑（路由、渲染、答题、弹窗、TTS、主题、会话恢复）
  js/grade.js      48    评分纯函数 gradeAnswer（易/良/难/重来），供单测复用
  js/keys.js       57    快捷键纯逻辑 resolveKeyIntent，供单测复用
  js/timer.js     165    活动计时（3 分钟空闲暂停 + 跨日切片）纯逻辑，供单测复用
  js/mock.js       38    模拟考计分纯函数 mockScore（得分/题型分布），供单测复用
  js/trace.js      34    跟写纯逻辑 traceStep（大小写/分隔符/非字母键），供单测复用
  css/style.css   968    Anthropic 视觉系统、浅色/深色/跟随系统三态主题、组件样式
scripts/                数据治理与导入（见 §8）
data/                   vocab.db（主库）、vocab.backup-*.db（历史备份，勿随意删）、books/（原始词书 NDJSON，不进 git）
extension/              Chrome MV3：background.js / popup.js/html / manifest.json
```

## 5. 数据模型与关键字段语义

表：`decks` / `words` / `cards` / `review_log` / `dictionary_cn` / `dictionary_en` / `lemmas` /
`word_examples` / `word_related` / `plans`（**已废弃未删**）/ `app_settings` / `wrong_book` /
`word_phrases`、`word_etymology`（2026-11-24 新增，短语/词源）。详见 `server/db.js` 与 HANDOFF §3。

- `cards.repetitions > 0` = "已学"（统计口径）。**禁止**用它表达非学习状态（历史 bug：为让同源词不进新词队列而伪造成已学，污染统计与 FSRS）。
- `cards.suspended = 1` = "移出学习"：词仍在词表，不参与任何队列。
- `cards.last_reviewed` 可能为 **NULL**（批量标记已学的卡），任何读它的代码必须判空（曾致保持度接口 500）。
- `due_date` 精确到秒，但到期判断一律按日历日（见 §2）。
- `review_log.reviewed_at` 为本地时间字符串；`qtype` 记录题型，用于正确率统计；
  `duration_ms` 为每题作答耗时（毫秒，前端夹取 150–180000；历史回看不计时、失败补发沿用原值）。
- `app_settings` 为全局 KV：`exam`（考试倒计时，JSON 如 `{"subject":"CET-4","date":"2026-12-12"}`）、`grading`（详细评级开关，`{detailed,easyMs}`）、`goal`（每日目标，`{new,review,updated_at}`）。
- `dictionary_en` 只用于词卡英英释义（例句已不用它）；`lemmas` 为空、代码保留了回退查询。
- `word_phrases(headword, phrase, translation, PRIMARY KEY(headword, phrase))`：短语搭配，按 (headword, phrase) 去重；
  `word_etymology(headword PK, content, source DEFAULT 'youdao', fetched_at)`：词源整段（去 HTML，最长 1500 字）。两者仅用于详解展示，不参与调度/队列。
- `wrong_book(headword PK, added_at, cleared_at, streak, misses, last_type)`：按 **headword** 去重（天然跨词库）；
  `cleared_at IS NULL` = 未毕业（active）；`streak` 为连续答对次数（rating≥3，rating=2 清零）；答错会复活并 `misses+1`。

## 6. 核心机制速览（改前必读 HANDOFF §4 对应小节）

- **调度**：仅 FSRS-4.5（`server/srs-fsrs.js`）。答对=3(good)、近似拼写=2(hard)、答错=1(again)；答错明天再来；间隔下限 1 天。`ease_factor`/`interval_days` 仍写但 FSRS 只认 `fsrs_stability`/`fsrs_difficulty`。
- **复习队列**：复习不限量（当天到期多少出多少）；新词数量每次由用户选（默认 20，上限 = 剩余 `new_words`，绝对上限 200）；首页徽章/词库页预览/实际进入三处共用 `review-cache` 缓存队列。**禁止**用公式近似 `expected_review`。
  缓存指纹 = 日期 + 到期卡集合 + 星标加练候选集合（星标增删/自动摘星也会自动失效）；评分提交带 `keepalive`，失败条目在恢复会话时补发。
- **七种题型**：基础四种（`choice_cn` 看词选义 / `choice_word` 看义选词 / `fill_blank` 例句填空 / `spelling` 拼写）用于新词+复习；
  进阶三种（`synonym` 同义词辨析 / `wordform` 词形变化填空 / `listening` 听音拼写）**仅已学词复习**按权重混入。
  权重：`ADVANCED_WEIGHTS={synonym:4,wordform:6,listening:4}`、`BASE_WEIGHTS` 各 5；`typeOrder(card)` 加权乱序去重，`repetitions===0` 只用基础题型。
- **加固题 / 答错补练**（2026-11-09 重构，题数只增不减）：复习队列**不再预生成**加固题，队列长度进入时固定；
  首答答错才动态追加：普通词 +1 道补练题（`index+4` 后，换题型）、极度不熟词（`starred=1` 或 `lapses>=2`，题目带 `hard: true`）
  再 +1 道加固题（`index+7` 后，题型避开首题与补练题；队列 <7 题不出）。只有"本题第一次作答"触发，补练/加固题再答错不套娃。
  **禁止**恢复"首答答对就删加固题"的逻辑（那会让总题数越答越少，历史 bug）。
- **错词本**（2026-11-24）：`POST /api/cards/:id/review` 内同步更新 `wrong_book`——rating=1 收录/复活且 misses+1，
  rating≥3 在 active 记录上累计 streak（达 2 则写 `cleared_at` 毕业），rating=2 清零 streak；按 headword 跨词库统一。
  错词队列 = `active` 且该库 `repetitions>0 && suspended=0` 的卡，复用 `buildQuestions`；答题照常提交 review（会推进 FSRS 与 streak）。
  首页 N（全库 active 去重）、词库按钮 N（本库可练习 active）与队列题数同源；错词巩固 mode=`wrong` 不写跨刷新恢复会话。
- **上一个单词（历史回看）**：学习/复习页当前题上方有「← 上一个单词」（有已答历史才显示），只读回看题干/你的答案/正确答案/对错/详解，
  可「← 更早 / 更晚 → / 返回当前题」，键盘 `←/→/Esc`；不重新计分、不重复提交；历史随会话存 localStorage；返回已作答的当前题会恢复结果态。
- **例句填空**（最复杂）：素材必须"≥5 词 + 句末标点 + 有中文翻译"（`isRealSentence`/`getExample`），缺一不出题；**无任何提示**；
  释义用 `bestSenseFor` + `expectedPOS` 按语法位筛选义项，选中的义项词性与语法位冲突则不出题；需做答案泄露检查。
- **干扰项管线**：词性一致 → 冠词 a/an 首音一致（IPA 优先）→ 同源/同根词排除（`isDerivSibling`）→ 义项重叠排除（忽略 的/地/得，含包含关系，反义不算）→ 易混淆词混入（Damerau-Levenshtein）→ 长度均衡 → 数据校验 → 每类都有降级兜底。
- **wordform**：数据只用 `word_related` 的 `relative` 关系（禁止 LIKE 前缀匹配，会 `chap→chapter` 误配）；派生形式必须在例句中原样出现（整词边界）且例句为完整句；**容错仅 1 个字符笔误**（不能沿用拼写题 25% 容错）。
- **synonym**：候选来自 `word_related.synonym`，但必须过 `senseExactOverlap` 严格义项匹配（词书自带同义数据有噪声，不能直接信）；同根词不算同义词。
- **跨词库同步**：提交复习时同一 headword 在所有词库的卡同步调度字段；`lapses=MAX(...)`；副作用（已接受）：A 库学的新词 B 库视为已学。新建词/采集词会 `seedCardFromSibling` 继承已学进度。
- **同源词自动移出**：`promoteLearnedCognates(deckId)` 仅在新词队列拉取时触发；只设 `suspended=1`，**绝不改 repetitions/调度字段**。
- **标星**：复习间隔减半（下限 1 天）；复习时混入未到期星标词（最多 5 个，最久没见优先）；**连对 3 次（rating≥3）自动摘星**（跨库同步）；自由复习/星标加练跳过今天已复习的词（`scope=today` 例外）。
- **自由复习**：词库页按钮 → 选范围（`all`/`starred`/`today`/`week`）→ 固定 30 词/轮；仅在**没有到期词**时才显示按钮；排序 `last_reviewed ASC`。
- **在线查词**：有道公开接口 `https://dict.youdao.com/jsonapi?q=<word>`（中文释义+音标）；三个入口：词表"缺释义"徽章、词库页"缺释义单词"卡片批量补全（单次上限 **100**，可重复点击）、结果写入 `dictionary_cn`；`mergeTranslation` 与本地释义合并去重（本地优先），清洗人名/词典标记等杂质；失败回退手动输入。
- **发音**（2026-11-24，P0-3）：`speak(text, opts)` 统一入口——单词先请求 `GET /api/audio/:word?type=1(英)|2(美)`（有道真人音频，
  服务端 `data/audio/{type}/md5(word).mp3` 缓存 30 天，入参只允许 `/^[A-Za-z][A-Za-z' -]{0,63}$/`），失败/含空格句子回退 speechSynthesis；
  同一词 300ms 防抖。设置弹窗（顶栏 🔊，可复用 `openSettings(tab)`）：口音/语速 0.6–1.4/音量/答对自动朗读，存 localStorage `vocab-audio`；
  听力题、词卡、详解页、结果页的发音按钮全部走该入口。`data/audio/` 已 gitignore。
- **详细评级**（2026-11-24，P0-2）：`public/js/grade.js` 纯函数 `gradeAnswer({correct,near,backspaces,usedHint,elapsedMs,kind,easyMs})` →
  拼写类（spelling/listening/wordform）：全对且无退格无提示=4、有退格或提示=3、近似=2、错=1；
  选择类（choice_cn/choice_word/synonym/fill_blank）：正确且用时 < easyMs（默认 1200ms）=4、正确=3、错=1；异常输入兜底 `correct?3:1`。
  开关 `app_settings.grading`（GET/PUT `/api/grading`，默认开）；关闭时前端退回旧规则（对=3/近似=2/错=1），不再产生 4。
  结果区有一行评级来源小字；拼写/词形有 `.hint-btn`（点击即记「用过提示」，最高记良），输入框记录退格次数。
- **短语/词源**（2026-11-24，P2-10）：`scripts/youdao-extra.js::fetchJson` 解析有道 jsonapi 的 `phrs.phrs[]`（短语+中文）与
  `etym.etyms.zh[].value`（词源）；回填脚本 `scripts/backfill-phrases.js`（默认 200、`--dry` 只统计、失败重试 2 次、批量事务、可重复运行）。
  `/api/lookup/:word` 返回 `phrases`（≤8）与 `etymology`（无则 null）；详解区用 `<details>` 折叠展示，无数据不渲染。
  数据可从有道重新回填，**不在学习备份的必需表中**（`word_phrases` 属于备份可选表，`word_etymology` 不备份）。
- **跟写辅助**（2026-11-24，P2-9）：仅拼写题（`renderSpelling`）显示「不会拼？跟写一遍」；`public/js/trace.js::traceStep` 逐字母比对
  （大小写不敏感；空格/连字符/撇号自动跳过；非字母键不计错），`.trace-box` 已输入字母变绿、当前位下划线、输错抖动 120ms、完成提示后自动收起；
  使用独立隐藏 input（移动端点击聚焦、Esc 关闭），不影响原输入框；**只要用过跟写，本题 rating 上限 2（困难）**，提交 body 带 `used_trace`，
  结果页显示「本次使用跟写提示，按困难记录」；同一题入口只展示一次，听力/词形不改。
- **统计**：连续打卡（今天没学不清零）、今日新学/复习跨库去重；词库页热力图/月历（只显示当月，底边恒对齐 138px）/7 天预测/题型正确率/保持度；无学习数据的词库隐藏图表；保持度必须跳过 `last_reviewed IS NULL`。
- **学习时长**（2026-11-24）：每道题的 `duration_ms` 随 review 提交入库；今日/本周（周一至今）/近 14 天均按 `date(reviewed_at)` 归集（跨天会话按提交时刻归属）。
  历史回看不计时；`flushPendingReviews` 补发沿用 `entry.duration`，不重新计时、不重复累计；完成页用时按 `state.sessionStartedAt` 计算（不是每题耗时加总）。
- **主题**：三态下拉（浅色/深色/跟随系统，`localStorage.theme`，`auto` 监听 `prefers-color-scheme`）；**禁止硬编码亮色背景**，颜色一律走 CSS 变量。
- **前端路由**：`#/`、`#/deck/:id`、`#/study/:deckId/new|review|free[/:scope][/:count]`；学习进度存 `localStorage['vocab-study-session']`，中断后可恢复。
- **快捷键**（2026-11-24，P0-4）：`js/keys.js::resolveKeyIntent({key,inInput,hasModal,view,answered,historyPos,ctrl/meta/alt})` → 意图；
  `handleShortcut` 统一执行：`Space/Enter` 下一题（350ms 防误触）、输入框 `Enter` 提交、`1-4` 选项（原有监听）、`S` 标星（未作答也可）、
  `R` 重听、`?` 打开 `.shortcut-panel`（两列 kbd 说明）、`Esc` 关最上层弹窗/历史回看返回/结果态返回词库/未作答退出（复用 confirm）。
  输入法组合与长按重复忽略；Ctrl/⌘/Alt 组合不拦截；首页/词库页只响应 `?`。
- **每日目标**（2026-11-24，P1-7）：`GET/PUT /api/goal`（`app_settings.goal = {new, review, updated_at}`，无记录 GET 返回 null）；
  首页目标卡双进度环（今日新学 x/目标、复习 z/目标；复习目标 0=不限，只显示已复习数；达成变绿并显示「✓ 已达成」，超 100% 按 100% 画）；
  今日数字**必须**复用 `state.overview`（来自 `/stats/overview` 的 today_new/today_reviewed），不得另写 SQL；目标只做展示提醒，不改队列。
  设置入口：目标卡「设置目标」或顶栏设置弹窗「每日目标」tab（`openSettings('goal')`）；词库页 `#today-goal-line` 同步显示。
- **模拟考**（2026-11-24，P1-8）：`GET /api/decks/:id/mock?count=40&seed=` 纯读组卷（池 = 本库 `repetitions>0 && suspended=0`，洗牌后交 `buildQuestions`；
  count 默认 40、上限 80，不足时返回实际数量 + note），**绝不写 review_log/cards**；前端 `#/mock/:deckId` 开始页（20/40/60 题 × 10/20/30 分钟）→
  倒计时答题（最后 60s 计时变 `--warn-text`；交卷二次确认、时间到自动交卷、答完最后一题 1s 后自动交卷）→ 成绩单
  （`public/js/mock.js::mockScore` 计分；按题型正确率 + 逐题回顾；错题加入错词本/一键标星）。`state.mode='mock'` 时不提交 review、不追加补练、
  不写 localStorage 学习会话、不计入今日统计；离开路由自动停表、刷新即退出。
- **完整备份/恢复**（2026-11-24，P1-6）：备份只含学习数据+设置（decks/words/cards/review_log/app_settings + 存在则 wrong_book/word_phrases），
  不含词典/例句等可重建数据；`GET /api/backup/export`（下载 `vocab-backup-YYYYMMDD.json`）、`POST /api/backup/preview`（只读统计+冲突预览）、
  `POST /api/backup/import?mode=merge|replace`（先 `db.backup` 到 `data/backups/pre-import-*.db`，再单事务执行；merge 幂等：词库按 name、单词按 deck+headword、
  卡片按 word_id 且保留 last_reviewed 较晚者、review_log 按 (card_id,reviewed_at,qtype) 去重；replace 清空后按原 id 还原并重置 sqlite_sequence）。
  启动自动快照：24h 内无 `auto-*.db` 则生成一份，仅保留最近 7 份。`express.json` 上限 50MB，超限返回 413 JSON。
- **其他**：词卡内部导航栈（← 返回 / Backspace）；词卡答题后详解显示所在词本徽标（`in_decks`）；完成页错词列表可"只复习这 N 个错词"；词表筛选含"缺释义"（有缺失才显示）。

## 7. API 速查（全部挂 `/api`）

- `api.js`：`POST /capture`（扩展收藏）· `GET|POST /decks` · `DELETE /decks/:id` · `PUT /decks/:id/rename` · `POST|GET /decks/:id/words` · `GET /decks/:id/today` · `POST /cards/:id/review` · `POST /cards/:id/star` · `POST /words/star` · `POST /cards/:id/suspend` · `DELETE /words/:id` · `GET /decks/:id/study`（旧版，前端已不用）· `GET|PUT /exam` · `GET /lookup/:word`（含 `phrases`/`etymology`） · `PUT /words/:id/translation` · `POST /words/:id/lookup-online` · `POST /decks/:id/lookup-missing` · `GET /export/csv` · `POST /import/csv` · `GET|PUT /grading`（详细评级开关 `{detailed,easyMs}`）· `GET /audio/:word?type=1|2`（有道真人音频，30 天缓存）· `GET|PUT /goal`（每日目标 `{new,review}`）
- `quiz.js`：`GET /decks/:id/quiz?mode=new|review&preview=1&free=1&scope=&count=&newLimit=` · `GET /words/:wordId/question?exclude=<type[,type2]>`（答错补练/加固换题型；exclude 支持逗号分隔多题型）
- `mock.js`：`GET /decks/:id/mock?count=40&seed=`（模拟考只读组卷，默认 40、上限 80，不足返回实际题数）
- `wrong-book.js`：`GET /wrong-book?deck_id=&status=active|cleared|all`（列表/计数，全库时附 `by_deck`）· `GET /wrong-book/quiz?deck_id=&count=30` · `POST /wrong-book/:headword/clear` · `POST /wrong-book/:headword/add`
- `backup.js`：`GET /backup/export`（JSON 下载）· `POST /backup/preview`（只读校验+冲突预览）· `POST /backup/import?mode=merge|replace`（先自动备份、再事务导入）
- `stats.js`：`GET /stats/overview`（含 today_duration_ms/week_duration_ms）· `GET /stats/duration?deck_id=`（近 14 天时长） · `GET /stats/heatmap?deck_id=` · `GET /stats/calendar?deck_id=&year=&month=` · `GET /decks/:id/forecast` · `GET /decks/:id/accuracy` · `GET /decks/:id/retention`

注意：`GET /api/decks` 会即时生成并缓存各词库复习队列（列表页有耗时），属正常。

## 8. 数据治理脚本（`scripts/`，均支持 `--dry` 的按需使用）

`translation-clean.js`（模块：释义清洗核心，导入已接入）· `clean-translation-dups.js`（全库释义去重清洗）·
`fix-pos-mismatch.js`（词性错标修复）· `merge-spelling-variants.js`（英美拼写变体合并）·
`fix-cognate-pollution.js`（修复同源词伪造已学污染）· `fix-orphan-new-cards.js`（有复习记录但 repetitions=0 的脏卡）·
`pass-gaokao-words.js`（高考词表 pass：新词标记已学+间隔推远，见 §11）· `import-book.js`（词书 NDJSON 导入）·
`import-ecdict.js`（ECDICT 导入，mini 版为空）· `verify-distractors.js`（干扰项质量回归）· `test-grade.mjs`（评分纯函数单测）· `test-keys.mjs`（快捷键纯逻辑单测）· `test-timer.mjs`（活动计时与跨日切片单测）· `test-fsrs-exam.mjs`（考试日期 FSRS 保持率单测）· `test-mock.mjs`（模拟考计分纯函数单测）· `test-trace.mjs`（跟写纯逻辑单测）·
`youdao-extra.js`（有道短语/词源抓取清洗模块）· `backfill-phrases.js`（短语/词源回填，`--dry/--limit/--only-missing/--word`）· `clean-all-data.js`（2026-11-28 全量数据清洗与例句/音标回填，`--dry/--skip-online`）· `import-typewords-books.js`（2026-11-28 导入 TypeWords 同源 kajweb 7 个词库，含跨库进度继承/例句清洗/5 条上限/短语/关联词，`--dry`）。

## 9. 验证方法（不开浏览器）

```bash
node --check routes/quiz.js && node --check public/js/app.js   # 语法
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/decks
# 批量抽题/接口验证优先写临时 .mjs（避免 shell 引号/转义地狱）：
cat > /tmp/t.mjs <<'EOF'
const r = await (await fetch('http://127.0.0.1:3000/api/words/123/question')).json();
console.log(r.type, r.answer, r.options?.length);
EOF
node /tmp/t.mjs
sqlite3 -header -column data/vocab.db "SELECT ...;"      # 只读查库
```

## 10. 历史坑与教训（勿重犯）

| 问题 | 根因 → 教训 |
|---|---|
| "查看结果"按钮错乱 | 答错补练题异步插入 → 队列变更必须**同步占位** |
| 详解串到下一题 | 异步 lookup 返回后直接 appendChild → 异步渲染必须校验 `state.index` 与 `area.isConnected` |
| 同源词污染统计 | 用 `repetitions` 伪造非学习状态 → 状态要用 `suspended`，学习字段只表达学习 |
| 保持度 500 | `last_reviewed` 为 NULL 未判空 → 读它必须判空 |
| 首页题数 ≠ 子页/实际 | 公式近似 vs 真实队列 → 数字必须同源（缓存队列，指纹含到期集合） |
| 复习中总题数变小 | 旧版首答答对即删除预生成加固题 → 已改为队列不预生成、答错才动态追加（只增不减） |
| `pickDistractors is not defined` | 删公共函数漏改调用点 → **删函数前全局 grep** |
| 深色模式白块/原生控件白底 | 硬编码亮色、缺 `color-scheme` → 颜色全走 CSS 变量 |
| CSS 版本号没更新 | sed 精确匹配旧版本串静默失败 → 用 `[a-z0-9]*` 宽松匹配 |
| 例句是短语不是句子 | 词典降级例句无标点 → 只收"≥5 词 + 句末标点 + 有翻译" |

## 11. 遗留 / 注意

- **"高考 pass"（2026-10-24 执行）**：仓库**没有独立的"高考词库"**；`scripts/pass-gaokao-words.js` 读取
  `data/books/GaoZhong_2.json`（3668 个词条）作为高考词表，在**所有词库**中按 headword 匹配后处理：
  约 1739 张新词卡标记为已学（`repetitions=1`，`last_reviewed` 保持 NULL），约 2282 张已学卡到期日推远（120-300 天随机），
  约 36 张薄弱卡（标星/错≥2）保留正常复习。备份：`data/vocab.backup-pre-gaokao-pass-20261009.db`
  （文件名带 1009 是历史命名，文件实为 2026-10-24 22:38 生成；脚本随 commit `5ded524` 同日提交）。
  撤销用该备份。副作用（`last_reviewed=NULL` 致保持度 500）已修复。
- `plans` 表已废弃未删；HANDOFF/README 中若提到 `/plan` 接口、SM-2、"四种/五种题型"均为过时描述（以本文件与代码为准）。
- `data/` 下有 18 份 `vocab.backup-*.db`（各约 11-12MB），是否清理等用户决定；`data/audio/` 为真人发音缓存、`data/backups/` 为自动/导入前快照（均已 gitignore，可随时删）。
- qs 依赖有上游未修复的 moderate 通告（本地单用户应用，风险可忽略；上游发版后可 `npm update`）。
- 拼写题对"释义相近词"降低出题概率至 30%（`word_related` synonym + `meaningsRelated`）。
- `AGENTS.md` / `HANDOFF.md` 是项目记忆：**每次完成一版改动后**，若机制或当前状态有变，更新 §3 快照日期与相关章节，保持两份文档分工（本文件=速览+规则+状态，HANDOFF=详细机制）。（多智能体/蜂群协作时，上述共享记忆文档由 `@coordinator` 统一收尾更新，执行工不得越界修改。）

## 12. 用户偏好速记

- 重实际体验与美观，讨厌"看起来能点其实不能点"的伪交互。
- 要求数字准确、口径一致（同一指标多处显示必须同源）。
- 喜欢简洁直接的回复：先结论，后细节，不要长篇过程叙述。
- 会主动指出数据/内容质量问题（释义重复、词性错标等），期望**系统性**排查而非单点修补。
- 不希望 AI 擅自使用浏览器；但要求验证充分（可用接口/数据验证代替）。
