# HANDOFF.md — 交接提示词（供其他 Agent 使用）

> 本文件是**面向 AI Agent 的完整上下文记忆提示词**。接手本项目前请通读；
> 规则部分与 `AGENTS.md` 一致但更详细，机制部分记录了所有已实现的业务逻辑与踩过的坑。
> `AGENTS.md` 是 DSH 自动加载的速览版（规则 + 当前状态快照 + 机制摘要），本文件是详细版（深挖机制/API/历史时读）。
>
> 最后更新：2026-12-24 18:05（前端完整迁移至 Vite + React 19 工程 `client/`，构建输出 `dist/` 由 `server/server.js` 优先托管；新增 `GET /api/search` 供 `cmdk` 全局搜词；接入 `motion`、`sonner`、`cmdk`、`@floating-ui/react`、`@number-flow/react`、`@tanstack/react-table` v8、`@tanstack/react-virtual`、`react-dropzone` v14、`react-day-picker` v9、`lucide-react`、`canvas-confetti`；保留 `public/js/*.js` 兼容现有单测）

---

## 0. 一分钟速览

**项目**：`~/vocab-website` — 英语背单词网站（"百词斩"风格），Node.js + Express + better-sqlite3 + 原生 JS SPA，模仿 Anthropic 官网视觉风格。

**一句话现状**：功能完整、可日常使用；七种题型、FSRS 调度、跨词库同步、在线查词、三态主题均已上线。当前无已知阻塞性 bug。

**当前阶段**（2026-11-09）：用户备 **CET-4（2026-12-12，剩 33 天）**，正在活跃复习
（今日已复习 64 次，服务 22:49 重启）。后续需求大概率围绕考前复习效率与体验；改服务端/重启前
注意用户可能正在答题（学习进度存前端 localStorage，重启本身不丢进度，但会打断当前页面请求）。

**启动**：
```bash
cd ~/vocab-website && node server/server.js &   # 端口 3000，仅监听 127.0.0.1
# 或 open ~/Desktop/背单词.command
```

---

## 1. 工作规则（必须遵守）

> 本节服从全局总文档 `~/.gemini/AGENTS.md`，如有冲突以全局总文档为准。

1. **git**：每完成一版改动（= 一次需求里的全部内容，多文件多次修改合为一次提交）并验证通过后，可本地 `git commit`；**遵循全局红线：未经用户明确指令，禁止执行 `git push`**。
   - 提交信息用中文简述。
   - 提交/推送前确认：服务已重启、`node --check` 通过。
2. **不要擅自打开浏览器实测**，除非用户明确同意。验证优先用 `node --check` + `sqlite3` + `curl` + 写 `.mjs` 脚本打接口。
3. **改数据库前先备份**：`sqlite3 data/vocab.db ".backup 'data/vocab.backup-<说明>-<日期>.db'"`。
4. **改 CSS/JS 后更新版本号**（`public/index.html` 里 `?v=`），用宽松匹配：
   ```bash
   sed -i '' -e 's/style.css?v=[a-z0-9]*/style.css?v=<新版本>/' -e 's|app.js?v=[a-z0-9]*|app.js?v=<新版本>|' public/index.html
   ```
   （精确匹配旧版本串曾多次静默失败，务必用 `[a-z0-9]*`。）
5. **回复风格**：简洁，先结论后细节，省去冗余过程叙述；同时遵守全局证据铁律（代码结论与修改说明附仓库相对路径与从 1 开始的行号，未实测项标 `not measured`）。

---

## 2. 架构总览

```
vocab-website/
├── server/
│   ├── server.js        89 行   Express 启动、Host 白名单（防 DNS rebinding）、unhandledRejection 兜底
│   ├── db.js           192 行   SQLite 连接 + schema 建表 + 迁移 + 系统词库标记
│   ├── srs-fsrs.js      83 行   FSRS-4.5 调度（唯一算法；SM-2 已删除）
│   └── review-cache.js  43 行   复习队列缓存（到期集合 + 星标候选集合指纹）
├── routes/
│   ├── api.js          860 行   词库 CRUD、复习提交、导入导出、在线查词、考试倒计时
│   ├── quiz.js        1011 行   七种题型生成、干扰项管线、义项匹配、队列构建
│   ├── stats.js        236 行   全局统计、热力图、日历、预测、正确率、保持度、学习时长
│   ├── wrong-book.js   162 行   错词本（收录/毕业、列表与队列、手动收录）
│   ├── backup.js       356 行   完整备份/恢复（JSON 导出、预览、合并/覆盖、事务）
│   └── mock.js          64 行   模拟考只读组卷（已学词洗牌 → buildQuestions）
├── public/
│   ├── index.html      243 行   三视图 SPA 骨架（全部用 <i data-icon> 占位 SVG 图标）
│   ├── js/app.js      3446 行   全部前端逻辑（状态、路由、渲染、答题、弹窗）
│   ├── js/grade.js      48 行   评分纯函数 gradeAnswer（易/良/难/重来）
│   ├── js/keys.js      57 行   快捷键纯逻辑 resolveKeyIntent（Node 可测）
│   ├── js/mock.js      38 行   模拟考计分纯函数 mockScore（Node 可测）
│   ├── js/trace.js     34 行   拼写跟写纯逻辑 traceStep（Node 可测）
│   └── css/style.css   968 行   Anthropic 视觉系统、双主题、组件样式
├── scripts/                     数据治理与导入脚本（见 §8）
├── data/
│   ├── vocab.db                 主数据库（12MB）
│   ├── vocab.backup-*.db        历史备份（保留数份，勿随意删）
│   └── books/                   原始词书 NDJSON（不进 git）
└── AGENTS.md                    工作规则 + 架构速记（本文件的上游摘要）
```

**端口**：3000（用户笔记里曾误写 9511，以 `server.js` 的 `PORT || 3000` 为准）。

**git 远程**：`github.com/wuyuqi3433-cmd/vocab-website`，gh CLI 已登录，**默认直连**；直连偶发 `HTTP2 framing layer` / `SSL timeout`，兜底：

```bash
git -c http.proxy=http://127.0.0.1:7890 push origin main
```
（本机代理 Clash 在 7890，开关不定，不要写进仓库配置。）

---

## 3. 数据模型

```sql
decks(id, name UNIQUE, description, created_at, is_system)
words(id, deck_id→decks, headword, created_at, UNIQUE(deck_id, headword))
cards(id, word_id UNIQUE→words, ease_factor, interval_days, repetitions, due_date,
      last_reviewed, suspended, lapses, fsrs_stability, fsrs_difficulty, starred)
review_log(id, card_id→cards, rating 1-4, reviewed_at, prev_interval, new_interval,
           prev_ease, new_ease, qtype, duration_ms)   -- duration_ms：每题作答耗时（2026-11-24 新增）
dictionary_cn(headword PK, phonetic, translation, pos, tag, frequency)
dictionary_en(headword PK, data JSON, fetched_at)   -- 英英释义缓存（滑词卡用）
lemmas(form PK, lemma)                              -- 屈折变化表（当前为空，未使用）
word_examples(id, headword, sentence, sentence_cn, UNIQUE(headword, sentence))
word_related(id, headword, kind['relative'|'synonym'], pos, word, tran)
plans(...)                                          -- 已废弃，保留未删
app_settings(key PK, value)                         -- 全局 KV（exam / grading / goal）
wrong_book(headword PK, added_at, cleared_at, streak, misses, last_type)  -- 错词本（2026-11-24 新增）
```

**当前规模**（2026-11-29 12:17 快照，会随使用增长）：12 个词库 / 42114 词 / 42114 卡 /
17343 条中文词典 / 28258 条例句 / 38196 条短语 / 90787 条同根近义关系 / 11 条词源；
`lemmas` 表为空（未使用）；`dictionary_en` 缓存 632 条；缺释义单词 0。

> 快照类数字引用前请复核：`sqlite3 -header -column data/vocab.db "..."` 或 curl API。

**词库现状**：

| 词库 | 词数 | 已学 | 新词 | is_system |
|---|---|---|---|---|
| CET-4 核心词汇 | 1162 | 882 | 251 | 1 |
| CET-6 核心词汇 | 1228 | 463 | 748 | 1 |
| 考研核心词汇 | 1340 | 733 | 548 | 1 |
| 雅思核心词汇 | 3427 | 1079 | 2316 | 1 |
| CET-4其他 | 403 | 73 | 330 | 0 |
| 生词本 | 43 | 43 | 0 | 0 |
| GMAT 词汇 | 3047 | 564 | 2483 | 1 |
| GRE 词汇 | 6514 | 539 | 5975 | 1 |
| SAT 词汇 | 4464 | 453 | 4011 | 1 |
| TOEFL 词汇 | 4264 | 966 | 3298 | 1 |
| 专四词汇（TEM-4） | 4025 | 696 | 3329 | 1 |
| 专八词汇（TEM-8） | 12197 | 1846 | 10351 | 1 |

> 生词本**已从系统词库名单移除**（可导入/重命名/删除）。系统词库名单在 `server/db.js` 的 `SYSTEM_DECKS`。

**关键字段语义**：

- `repetitions > 0` = "已学"（统计口径）。**禁止**用它表达非学习状态（历史 bug：为让同源词不进新词队列而伪造成已学，污染了统计与 FSRS）。
- `suspended = 1` = "移出学习"（常见于同源词自动移出），词仍在词表，不参与任何队列。
- `last_reviewed` 可能为 **NULL**（批量标记已学的卡）——任何读它的代码必须判空。
- `due_date` 精确到秒，但**到期判断一律按日历日**：`substr(due_date,1,10) <= date('now','localtime')`。
- `due_date` / `last_reviewed` / `review_log.reviewed_at` 存的是**本地时间字符串**（Asia/Shanghai，如 `2026-11-09 23:04:17`）。
  ⚠️ 不要对它们再用 SQLite `'localtime'` 修饰符二次转换（会再 +8 小时；曾导致"今天"的按天统计查不到）。

---

## 4. 核心机制（全部已实现，改动前务必理解）

### 4.1 调度

- **仅 FSRS-4.5**（`server/srs-fsrs.js`）。SM-2 已删除，`plans` 表的算法字段废弃。
- **考前自动加密**（2026-11-28 新增）：若 `app_settings.exam` 设置了未来考试日期，`retentionForExam(exam)` 按距考天数自动提高目标保持率（>45天 0.92 / ≤45天 0.93 / ≤21天 0.94 / ≤7天 0.95，无考试或已过回退 0.9），主动缩短复习间隔（无需 UI 调参）。
- **所有间隔下限 1 天**，避免"刚复习完又显示待复习"。
- 答错（rating=1）→ 明天再来；评分映射：答对=3(good)、近似拼写=2(hard)、答错=1(again)。
- `ease_factor`/`interval_days` 仍在写，但 FSRS 只认真实 `fsrs_stability`/`fsrs_difficulty`。
- **详细评级（2026-11-24，P0-2）**：rating 由 `public/js/grade.js` 的 `gradeAnswer` 计算——拼写类无退格无提示=4，
  有退格/提示=3，近似=2，错=1；选择类 `elapsedMs < easyMs`（默认 1200）=4，正确=3，错=1。
  开关 `app_settings.grading`（GET/PUT `/api/grading`）；关闭时前端退回旧规则（对=3/近似=2/错=1），后端 FSRS 无需改动。

### 4.2 复习队列

- **复习不限量**：当天有多少到期词就出多少题。
- **新词数量**每次由用户选：默认 20，上限 = 该词库 `new_words`（剩余新词），绝对上限 200。
- **队列缓存**（`server/review-cache.js`）：
  - 指纹 = 当前日期 + 当日到期卡 id 集合 + 星标加练候选卡 id 集合（最多 5 个，按最久没复习排序）的 md5；
    星标增删/自动摘星也会自动让缓存失效（否则 `star_extra` 题数会滞后）；
  - 首页徽章、词库页按钮（preview）、实际进入三处**共用同一份缓存队列**，保证题数完全一致；
  - 任何复习提交都会 `invalidate` 该词库缓存。
- **全库的 `expected_review` 不得再用公式近似**——公式与实际必然有随机偏差（历史 bug）。
- **题数口径（2026-11-09 重构）**：
  - `expected_review` = 缓存队列真实长度，只含"到期词 + 最多 5 个星标混入词"，**不再预生成加固题**；
  - 复习会话只在**当天**有效：跨天的旧复习会话自动丢弃（旧队列与今日到期口径不同，继续用会让数字打架）；
  - 有未完成复习时，首页徽章、词库页按钮、进入后的"第 X/N 题"统一用该会话的进度口径；
  - 开始新会话/刷新题数前，前端会等待进行中的复习提交落库（`pendingReviews`），避免缓存刚失效重建造成的题数竞态；
    评分提交带 `keepalive`（关页也能送达），失败条目标记 `pending` 并在恢复会话/下一次渲染时补发。

### 4.3 七种题型

**基础四种**（新词学习 + 复习都用）：

| type | 名称 | 说明 |
|---|---|---|
| `choice_cn` | 看词选义 | 给单词选中文释义 |
| `choice_word` | 看义选词 | 给释义选单词 |
| `fill_blank` | 例句填空 | 见 §4.5 |
| `spelling` | 拼写挑战 | 给中文+首字母，输入拼写；容错 25% 长度 |

**进阶三种**（**仅已学词复习**时按权重混入，新词学习绝不出现）：

| type | 名称 | 说明 |
|---|---|---|
| `synonym` | 同义词辨析 | 给单词选最接近的同义词 |
| `wordform` | 词形变化 | 例句挖空 + 词基提示，**输入**正确词形（填空，非选择） |
| `listening` | 听音拼写 | TTS 朗读 + 中文释义，无首字母提示 |

权重（`routes/quiz.js` 顶部）：
```js
ADVANCED_WEIGHTS = { synonym: 4, wordform: 6, listening: 4 }
BASE_WEIGHTS     = { choice_cn: 5, choice_word: 5, fill_blank: 5, spelling: 5 }
```
`typeOrder(card)` 做加权乱序去重；`repetitions === 0` 时只用基础题型。

实测占比（已学词抽样）：基础约 76%，进阶约 24%（wordform 受数据限制约 5%）。

### 4.4 加固题 / 答错补练（2026-11-09 重构：题数只增不减）

- **极度不熟词**定义：`starred = 1` **或** `lapses >= 2`（服务端在每道题里带 `hard: true`）。
- **复习队列不再预生成加固题**：`buildQuestions` 只产出"到期词 + 星标混入词"的题，队列长度在进入时固定。
  这样首页徽章、词库页按钮（preview）、进入后的初始题数三处完全一致，且答题过程中不会变小。
- **首答答错时才动态追加练习**（客户端，同步占位 + 题目拉取后原位替换）：
  - 普通词：+1 道补练题（换题型，插入到 `index + 4` 之后）；
  - 极度不熟词：再 +1 道加固题（插入到 `index + 7` 之后，题型避开首题与补练题；队列 < 7 题时不出加固题）；
  - 只有"本题第一次作答"会触发；补练/加固题本身答错不会再套娃。
- 因此**总题数只会因答错增加、不会莫名减少**；首页/按钮/进入后的初始数字同源一致。
- 占位插入的意义：让"查看结果/下一个"文案与真实队列一致（末题答错的经典 bug）。

### 4.4b 上一个单词（历史回看）

- 学习/复习页当前题上方有「← 上一个单词」按钮（有已答历史时才显示），进入**只读回看**视图：
  显示该题题干、选项/你的答案、正确答案、对错与详解；可用「← 更早 / 更晚 → / 返回当前题」，键盘 `←/→/Esc` 也可。
- **只读**：回看不会重新作答、不会重复提交复习评分；返回当前题时若当前题已作答会恢复结果态。
- 历史保存在 `state.history` 并随会话写入 `localStorage`（`vocab-study-session`），刷新/退出后可继续回看。

### 4.5 例句填空（最复杂，改前必读）

**素材门槛**（缺一不出题）：必须是
1. **完整句子**：≥5 词 + 句末标点（`isRealSentence`，排除 `{}`/COLLOINEXA 脏数据）；
2. **带中文翻译**（`sentence_cn` 非空）。

> 词典英文例句（`dictionary_en`）**已弃用**——它天然无翻译，会产生"没有翻译"的题目。

**提示**：**完全无提示**，纯语境推断（曾经给过"词性+首字母"，已按要求删除）。

**义项选择**（一词多义关键）：`bestSenseFor(headword, sentenceCn, posHint)`
1. `expectedPOS(sentence, blankStart, blankEnd)` 依语法位推断期望词性：
   - 介词后（after/with/of/in…）→ 名词（后接名词时→形容词）
   - 限定词后（a/an/the/my…）+ 后接名词 → 形容词；句末/介词 → 名词
   - 情态动词/be 动词/主语代词后 → 动词
   - 限定词+名词+空 → 动词
2. 先按词性**过滤**词典义项，再在其中用句译做语义匹配（`senseMatchScore`：精确/包含/同义组/字符重叠）；
3. 最高分 < 0.5 时回退第一行；
4. **若选中义项词性与语法位冲突 → 该题直接不出**。

**答案泄露检查**：挖空后答案不得出现在题面（曾出现 `Careless` 大小写、`pit` 等边界 case）。

### 4.6 干扰项质量管线

所有选择题共用（`pickFillDistractors` / `pickDistractorTranslations`）：

1. **词性一致**：选项与答案同词性（`v/vt/vi` 归一族；`a/ad` 归一为 `adj/adv`）；
2. **冠词首音一致**：挖空前是 `a`/`an` 时，四选项首音必须同类（IPA 音标优先，含
   `university→/j/辅音`、`hour/honest/heir→元音` 例外表）；
3. **同源词排除**：干扰项与答案互为包含关系的排除（work/worker、able/disability）；
4. **同根词排除**：`considerable`↔`considerably` 这类词缀派生兄弟不互为干扰项（`isDerivSibling`）；
5. **义项重叠排除**：忽略尾部"的/地/得"、按包含关系判重叠（"相当" ⊂ "相当大"）；反义（不/没/无/未…）不视为重叠（`chunksOverlapAny`）；
6. **易混淆词混入**：Damerau-Levenshtein 找拼写相近词（短词 ≤1 差、长词 ≤2 差），最多 2 个，优先填进干扰项；
7. **长度均衡**：释义长度差 ≤3 倍；
8. **数据校验**：无中文译文、无词性且无可信度 → 排除；
9. **兜底**：每类规则都有"找不满就降级"的策略，不让出题失败。

### 4.7 词形变化题（wordform）

- 数据源：`word_related` 的 `relative` 关系（**不用 LIKE 前缀匹配**，那会产生 `chap→chapter` 误配）；
- 方向：只取"更长且含词干"的派生形式（`isWordformOf` 词干变体近似判定，处理 y→i、去尾 e、辅音重复）；
- 派生形式必须在例句中原样出现（整词边界）且例句为完整句；例句走与 fill_blank 同一套清洗（去 `(= …)` 注释、弯引号、破折号）；
- **填空形式**（无选项），提示形如「用 criticize 的正确词形填空（9 个字母）」；
- **容错仅限 1 个字符笔误**——不能沿用拼写题的 25% 容错，否则 `important`/`importance` 会被误判为接近正确；
- 作答后展示例句中文翻译。

### 4.8 同义词题（synonym）

- 候选来自 `word_related` 的 `synonym` 关系，但**必须**通过 `senseExactOverlap` 严格校验：
  双方词典释义在前 3 个义项内存在精确义项匹配（去 的/地/得），或极小差异包含（"永久性"⊃"永久"，差 ≤2 字）。
- 词书自带的 synonym 数据有噪声（`install→constitute`、`couple→bond`），**不能直接信**。
- 同根词（`isDerivSibling`）不算同义词。
- 干扰项用 `pickFillDistractors`（排除答案与全部合法同义词）。

### 4.9 跨词库同步

复习提交时，**同一 headword 在所有词库的卡片**同步：
```
ease_factor / interval_days / repetitions / due_date / last_reviewed 全部覆盖为同值
lapses = MAX(lapses, 新值)
fsrs_stability / fsrs_difficulty = COALESCE(新值, 旧值)
```
副作用（已接受的设计）：在 A 词库学的新词，B 词库会视为"已学"。

### 4.10 同源词自动移出

`promoteLearnedCognates(deckId)`：仅在新词队列拉取时触发。
- 若某新词的**派生关系同源词**（`relative` + `isDerivation` 词形核验 + `meaningsRelated` 义项相关）在同一词库已学 → 该卡 `suspended = 1`；
- **绝不修改 repetitions / 调度字段**（历史 bug：伪造成已学导致统计虚高、复习队列混入未学词，已用 `fix-cognate-pollution.js` 修复）。

### 4.11 标星系统

- 标星任意题型可操作；`starred = 1` 时复习间隔**减半**（下限 1 天）；
- 复习时自动混入**未到期的星标词**（最多 5 个，按 `last_reviewed` 最久优先）；
- **连对 3 次自动摘星**（rating ≥3，任何 1/2 重置计数），跨词库同步摘星；
- 自由复习与星标加练**跳过今天已复习过的词**（避免跨词库同步导致"刚学完又出现"）；
- `scope='today'` 例外（其语义就是"复习今天的词"）。

### 4.12 自由复习

- 入口：词库页「自由复习」按钮 → 弹窗选内容类型 → 固定 30 词/轮。
- 范围（`scope`）：`all` / `starred`（标星或错≥2）/ `today`（今天首学）/ `week`（近 7 天首学）。
- 仅在**没有到期词**时按钮才显示（到期词优先）。
- 排序：`last_reviewed ASC`（最久没见优先）。

### 4.13 在线查词

- 数据源：**有道公开接口** `https://dict.youdao.com/jsonapi?q=<word>`（Google 翻译 / dictionaryapi.dev 在本机不可达）。
- 提取：`ec.word[0].trs[].tr[].l.i[0]`（中文释义）+ `usphone||ukphone`（音标）；无 `ec` 时回退 `web_trans` 网络释义。
- 三个入口：
  1. 词表「缺释义」徽章 → 单词查询；
  2. 词库页「缺释义单词」卡片 → 批量补全（单次上限 **100**，可重复点击）；
  3. 查询结果永久写入 `dictionary_cn`。
- **合并去重**（`mergeTranslation`）：已有释义时按词性分组去重合并（本地义项优先），不覆盖。
- **杂质清洗**：丢弃 `【名】/【地】/（人名）/（姓氏）/（地名）` 行；去除 `<古> <口> <俚> <医> <化>` 等标记。
- 联网查询失败 → 回退手动输入弹窗。

### 4.14 统计

- **全局**：连续打卡（今天没学不清零，从今天或昨天起算）、今日新学/复习（跨库合计）、累计天数、总复习次数。
- **词库页图表**：热力图、日历（**只显示当月**，按当月周数自适应行高，底边恒对齐 138px）、未来 7 天预测、题型正确率、记忆保持度。
- **空态**：无任何学习记录的词库整体隐藏图表，只显示"先学一轮…"。
- **保持度**：必须跳过 `last_reviewed IS NULL` 的卡（曾 500 崩溃）。
- **学习时长**（2026-11-24，2026-11-28 升级空闲暂停与跨日切分）：`public/js/timer.js` 管理活动计时（3 分钟无键鼠操作自动暂停、恢复继续），单题时长夹取 150–180000ms；
  跨午夜单题按本地日历日切片随 `duration_slices` 提交至 `study_time_slices` 表（此时 `review_log.duration_ms` 记 0 防重复），单日仍记 `review_log.duration_ms`。
  全局 `/stats/overview` 与 `/stats/duration` 均汇总两表；完成页「本轮用时」取活跃片段合计（不含空闲时间）。
- **订阅口径**：词库页「已学」含跨词库同步，「本库复习过」是真实作答数，两者分列显示避免误解。

### 4.15 主题

- 三态**下拉选择框**：浅色 / 深色 / 跟随系统（`#theme-select`，存 `localStorage.theme`）。
- `auto` 模式下监听 `prefers-color-scheme` 实时切换。
- 深色主题：`color-scheme: dark`（原生控件深色渲染）、主按钮陶土色 `#c96442`、输入框 `--input-bg: #191817`（比卡片深一层）、警示色 `--warn-bg/--warn-text/--warn-border` 深琥珀版、autofill 适配。
- **禁止硬编码亮色背景**（`:root` 之外），一律走 CSS 变量。

### 4.16 前端路由

Hash 路由：
- `#/` 首页
- `#/deck/:id` 词库页
- `#/study/:deckId/new|review|free[/:scope][/:count]` 学习页

支持刷新 / 前进后退 / 分享链接；学习进度存 `localStorage`（`vocab-study-session`），中断后按钮变「继续学习/继续复习（第 X/Y 题）」，原题原进度恢复。

### 4.17 词卡

- 限高滚动（`max-height: calc(100vh - 48px)`，隐藏滚动条）；
- 内部导航栈：点相关词/近义词跳转，左上「← 返回」逐级回退（Backspace 也可）；
- 头部有 🔊 朗读、☆ 标记不熟（跨库同步）；
- 释义后显示**所在词本徽标**（`in_decks`，移出的词本加删除线）；
- 答题后的详解区同样显示所在词本 + 音标 + 完整释义 + 例句 + 同根/近义词（各带释义）。

### 4.18 其他交互

- 选择题支持**键盘 1-4** 快选；完整快捷键见 §4.21（输入框聚焦/弹窗打开时忽略）。
- Toast 底部居中，不遮挡顶栏。
- 顶栏三段等分布局：标题（flex:1）/ 名言（居中）/ 右侧倒计时+主题选择（flex:1 右对齐）。
- 词库列表按**最近预习/复习时间**（`last_studied DESC`）倒序排列（并列再按已学数、名称）。
- 复习按钮显示"N 题"（来自缓存队列真实长度，是精确值，不再用"约"）。
- 完成页：本轮统计 + 错词列表（含错误次数、可点击开词卡、可"只复习这 N 个错词"）。
- 词表筛选：全部 / 已复习 / 待复习 / 新词 / 不熟 / 标星 / 已移出 / **缺释义**（有缺失才显示，带数量）。

### 4.19 错词本（2026-11-24 新增，P0-1）

- 表 `wrong_book`：**按 headword** 记录，天然覆盖跨词库同名词。
- 收集（`POST /api/cards/:id/review` 内、跨词库同步之后）：rating=1 → 收录/复活（`cleared_at=NULL`、misses+1、streak=0、记录 last_type）；
  rating≥3 且存在 active 记录 → streak+1，达到 **2** 自动毕业（写 `cleared_at`）；rating=2 → streak=0（近似拼写不算巩固）。
- 接口（`routes/wrong-book.js`）：列表/计数 `GET /wrong-book?deck_id=&status=active|cleared|all`（全库时附 `by_deck`）、
  错词队列 `GET /wrong-book/quiz?deck_id=&count=30`（active + 该库 repetitions>0/suspended=0，复用 `buildQuestions`）、
  手动毕业 `POST /wrong-book/:headword/clear`、手动收录 `POST /wrong-book/:headword/add`（P1-8 模拟考错题用）。
- 前端：首页 `#wrong-card`（N=全库 active 去重；多词库时弹窗选库）、词库页「错词巩固（N）」、路由 `#/wrong/:deckId`；
  复用学习视图与答题流程（`state.mode='wrong'`，答题照常提交 review 以推进 FSRS 与 streak）；完成页按接口结果分「已毕业 / 仍不熟」。
  错词巩固不写入 `vocab-study-session`（刷新即重开一轮），退出提示也不同。
- 口径：首页 N（全库唯一 headword）= `GET /wrong-book` 的 total；词库按钮 N 与队列题数共用同一 active+卡片条件；
  跨词库同名词会同时计入多个词库的 `by_deck`（预期行为，因为进度共享）。


### 4.20 发音（2026-11-24 新增，P0-3）

- `GET /api/audio/:word?type=1|2`：有道 `dictvoice` 真人音频（type=1 英音 / 2 美音，默认 2）；入参只允许
  `/^[A-Za-z][A-Za-z' -]{0,63}$/`（拒绝路径穿越/任意内容 → 400）；缓存 `data/audio/{type}/md5(word).mp3`
  （`Cache-Control: public, max-age=2592000`）；上游失败返回 404 JSON，由前端回退 TTS，不 500。
- 前端 `speak(text, opts)`：单词先 `new Audio('/api/audio/...')`（playbackRate=语速、volume=音量），
  `onerror/play().catch` 回退 `speechSynthesis`；含空格/标点的句子直接走 TTS；同一文本 300ms 防抖。
- 设置：顶栏 🔊 打开可复用 `openSettings(tab)` 弹窗（当前仅「发音」tab）：口音/语速 0.6–1.4/音量/答对后自动朗读；
  存 `localStorage['vocab-audio']`（缺省 {accent:'us',rate:1,volume:1,autoPlay:false}）。听力题、词卡、详解、结果页发音都走该入口。
- `data/audio/` 已加入 `.gitignore`（缓存可随时删）。


### 4.21 快捷键（2026-11-24 新增，P0-4）

- 纯逻辑 `public/js/keys.js::resolveKeyIntent`（classic script + CommonJS），app.js 的 `handleShortcut` 只做「意图 → 动作」；
  规则：有弹窗只认 Esc→关闭；输入框内 Enter→提交、Esc→失焦/关闭（空格正常输入）；结果态 Space/Enter→下一题、S→标星、R→重听、Esc→返回；
  未作答 Space 不响应、Esc→退出、S 可标星；历史回看 Esc→返回、←/→ 逐题回看（app.js 直接处理）；任意场景 `?`→帮助；Ctrl/⌘/Alt 一律 null。
- 动作：`next` 走 `advanceState`（保留 350ms 防误触）、`submit` 走 `state.submitAction`、`star` 走 `toggleStar`、`replay` 走 `speak`、
  `help` 打开 `.shortcut-panel`（两列 `<kbd>` 说明 + 「知道了」）、`close` 关最上层 `.modal-overlay`、`back` 历史回看返回/结果态返回词库、`exit` 复用 abortStudy 确认。
- 入口：学习页右上 `?` 按钮 + 键盘 `?`；按键事件忽略 `isComposing`/`repeat`；已有弹窗/输入框自己处理过的 keydown（defaultPrevented）不再二次处理。
- 单测：`node scripts/test-keys.mjs`（25 例，含弹窗/输入框/结果态/未作答/历史回看/修饰键/异常输入）。


### 4.22 完整备份 / 恢复（2026-11-24 新增，P1-6）

- 备份范围：`decks / words / cards / review_log / app_settings` + 存在的可选表 `wrong_book`（后续 `word_phrases`）；
  **不含** dictionary_cn/dictionary_en/word_examples/word_related（可重建数据，避免 JSON 过大）。
- `GET /api/backup/export`：整包 JSON（`version:1` + `exported_at` + `app.name` + `tables`），下载名 `vocab-backup-YYYYMMDD.json`。
- `POST /api/backup/preview`：只读校验 version/app.name/必需表，返回 counts 与冲突预览（同名词库/同名单词/已有卡片/重复复习记录），不写库。
- `POST /api/backup/import?mode=merge|replace`：先 `db.backup('data/backups/pre-import-<ts>.db')`，再**单事务**执行，失败整体回滚。
  merge 幂等：词库按 name 找/建；单词按 (deck_id, headword)；卡片按 word_id upsert（保留 `last_reviewed` 较晚者，lapses 取 MAX）；
  review_log 按 (card_id, reviewed_at, qtype) 去重追加；app_settings 本地优先只补缺失。replace 清空这些表后按原 id 还原并重置 sqlite_sequence。
- 启动自动快照：`data/backups/` 下 24h 内无 `auto-*.db` 时生成 `auto-YYYYMMDD-HHmm.db`，只保留最近 7 份（按文件名排序删旧）。
- `express.json` 上限放宽到 **50MB**（原 5MB）；超限由错误中间件返回 413 友好 JSON，JSON 解析失败返回 400。
- 前端首页「新建词库」卡片：完整备份（JSON）下载 + 恢复备份（JSON，文件选择 → preview → 选择合并/覆盖 → import；导入前自动备份，成功 toast 提示刷新）。


### 4.23 每日目标（2026-11-24 新增，P1-7）

- 设置存 `app_settings.goal = {new:1–200, review:0–500, updated_at}`；`GET /api/goal` 无记录返回 `null`；
  `PUT /api/goal` 校验整数范围（`new` 必填 1–200、`review` 缺省 0、0–500），0 表示复习不限。
- 首页 `#goal-card`：两个 SVG 进度环（周长的 dasharray/dashoffset），今日数字复用 `/stats/overview` 的
  `today_new` / `today_reviewed`（state.overview，唯一数据源，不另写 SQL）；复习 0 时隐藏环、显示「不限 · 已复习 N」；
  达成后环变 `--correct` 并显示「✓ 已达成」，超过 100% 按 100% 画。
- 设置入口：目标卡「设置目标」→ 复用 P0-3 的设置弹窗，新增「每日目标」tab（`openSettings('goal')`，含未设置提示与范围说明）；
  词库页 `#today-goal-line` 显示「今日目标：新学 x/y · 复习 z/目标或不限」。
- 边界：目标只做展示与提醒，**不截断复习/新词队列**；跨天自动按 overview 的日期聚合重置，无需单独存计数。


### 4.24 模拟考（2026-11-24 新增，P1-8）

- 后端 `GET /api/decks/:id/mock?count=40&seed=`：池 = 该库 `repetitions>0 && suspended=0` 的卡；`seed` 可选（洗牌可复现）；
  `count` 默认 40、上限 80；洗牌后交 `buildQuestions`（每词至多一题），不足时 `total < count` 并给 `note`。
  **纯读**：不缓存、不写库（验收：请求前后 review_log/cards 行数不变）。
- 前端路由 `#/mock/:deckId`（词库页「模拟考」按钮进入）：开始页选题数 20/40/60、时长 10/20/30 → 从 `/mock` 拉卷；
  题数为 0 时提示「先学一批新词再来模考」。
- 答题：`state.mode='mock'`，复用 `renderQuestion`/`finishAnswer`，但 **不** `submitReview`、**不** `addPracticeQuestions`、**不** `saveSession`、
  **不** `flushPendingReviews`、不写 `state.history`（只写 `state.mockAnswers`）；顶部 `.mock-bar` 倒计时（`updateMockTimer`，最后 60s 加 `.warn`），
  交卷/放弃均二次确认；答完最后一题 1s 后自动交卷；时间到自动交卷，未答按错。
- 成绩单：`public/js/mock.js::mockScore(questions, mockAnswers)` → `{total,correct,answered,unanswered,accuracy,byType}`；
  展示得分、正确率、用时、按题型表、逐题回顾；「错题加入错词本」（`POST /wrong-book/:headword/add`）与「错题一键标星」（`POST /words/star`）在交卷后执行；
  「再来一套」重新组卷，「返回词库」回词库页。
- 边界：离开 `#/mock` 路由自动停表；刷新即退出（不持久化）；与普通学习会话 localStorage 完全隔离（不读不写）。
- 单测：`node scripts/test-mock.mjs`（全对/全错/部分/未答/空卷 7 例）。


### 4.25 拼写跟写（2026-11-24 新增，P2-9）

- `public/js/trace.js::traceStep(target, typedIndex, key)` → `{ok:false}` / `{ok:true,nextIndex}`：
  目标 trim；大小写不敏感；`typedIndex` 为下一个待匹配字符下标；空格/连字符/撇号等非字母分隔符自动跳过；非字母键、越界、空目标一律 `ok:false`。
- 仅 `spelling` 题的 `renderSpelling` 注入「不会拼？跟写一遍」入口：点击后 `.trace-box` 展开（浅色大字、已输入变绿、当前位下划线），
  用独立隐藏 `.trace-input` 接收键盘（移动端点击聚焦）；输错抖动 120ms 不前进；完成显示「跟写完成，请自己再拼一次」并 1.2s 后收起；
  Esc 关闭；同一题入口只显示一次；原输入框内容不清空、跟写本身不计时/不计分。
- 评分：用过跟写 → `finishAnswer` 里 rating 强制上限 2（`meta.usedTrace`），`ratingExplain` 显示「评级：难 · 本次使用跟写提示，按困难记录」；
  `submitReview` body 附 `used_trace: 1/0`（后端忽略该字段，仅提交路径留痕）。听力 `renderListening` 与词形题不显示跟写入口。
- 单测：`node scripts/test-trace.mjs`（正常/错字母/空格/连字符/大小写/非字母键/边界 22 例）。


### 4.26 短语搭配 / 词源（2026-11-24 新增，P2-10）

- 表：`word_phrases(headword, phrase, translation, PK(headword,phrase))` + `idx_phrases_head`；`word_etymology(headword PK, content, source='youdao', fetched_at)`。
  两表仅用于详解展示，不参与调度/队列/统计。
- 抓取模块 `scripts/youdao-extra.js`：`fetchJson(word)`（8s 超时，失败返回空）→ `{phrases:[{p,t}], etymology}`；
  `parseExtra(json)` 兼容 `j.phrs` 与 `j.data.phrs`、`j.etym` 与 `j.data.etym`；中文去 `[计]`/`【名】` 等标记与多余空白，
  词源去 HTML、超 1500 字截断加 `…`；短语按小写去重。
- 回填脚本 `scripts/backfill-phrases.js`：默认只处理"有中文释义 + 短语/词源未同时齐全"、且 headword 以字母开头的词；
  `--dry` 只统计（不写库）、`--limit N`（默认 200，上限 1000）、`--only-missing`、`--word a,b` 定向补漏；
  失败重试 2 次（间隔 1s）、每 20 词输出进度、批量事务写入（短语 `INSERT OR IGNORE`、词源 `ON CONFLICT DO NOTHING`，可重复运行）。
  批量写入前先停服务；本次已回填 20 个词（另定向补 cancel）：8 个词共 50 条短语 / 11 条词源。
- 接口：`GET /api/lookup/:word` 响应新增 `phrases`（按 rowid 取最多 8 条，`{p,t}`）与 `etymology`（字符串或 null）；
  `POST /api/words/:id/lookup-online` 在联网抓取释义时顺带 `saveYoudaoExtra` 写两表（失败静默，不影响主流程）。
- 前端：`appendWordDetails` 在例句下方渲染 `<details class="detail-fold">`「短语搭配」（两列 `.phrase-grid`）与「词源」（含来源：有道），
  默认收起；无数据不渲染整块，避免空标题。


---

## 5. API 清单

### `routes/api.js`
```
POST   /api/capture                     浏览器插件收藏 → 生词本
GET    /api/decks                       词库列表（含 total_words/learned_words/new_words/due_words/star_extra/expected_review…）
POST   /api/decks                       新建词库（重名 409）
DELETE /api/decks/:id                   删除词库
PUT    /api/decks/:id/rename            重命名
POST   /api/decks/:id/words             导入单词（文本/数组），返回 missing（词典缺失词）
GET    /api/decks/:id/words             词表（含 has_dict 标记）
GET    /api/decks/:id/today             本库今日新学/复习单词
POST   /api/cards/:id/star              卡片标星（跨库同步）
POST   /api/words/star                  按单词标星（词卡用）
POST   /api/cards/:id/suspend           移出/恢复学习
DELETE /api/words/:id                   删除单词
GET    /api/decks/:id/study             旧版学习队列（前端已不用）
POST   /api/cards/:id/review            提交复习（FSRS + 跨库同步 + 自动摘星）
GET    /api/exam                        读取考试倒计时
PUT    /api/exam                        设置/清除考试倒计时（CET-4/CET-6/IELTS）
GET    /api/search?q=&limit=            全库中/英文搜索（供 cmdk 全局命令面板使用）
GET    /api/lookup/:word                词卡数据（含 in_decks/starred/cn/en/related/examples）
PUT    /api/words/:id/translation       手动补释义
POST   /api/words/:id/lookup-online     单词联网查词并入库
POST   /api/decks/:id/lookup-missing    批量补全（单次 ≤100）
GET    /api/export/csv                  导出备份
POST   /api/import/csv                  导入备份
GET    /api/grading                     评分方式（{detailed,easyMs}，缺省 detailed=true）
PUT    /api/grading                     设置评分方式（detailed 布尔、easyMs 300–5000）
GET    /api/goal                        每日目标（无记录返回 null）
PUT    /api/goal                        设置每日目标（{new:1–200, review:0–500}，0=复习不限）
GET    /api/audio/:word?type=1|2        有道真人发音（1 英音 / 2 美音，默认 2；本地缓存 30 天）
```

### `routes/backup.js`
```
GET    /api/backup/export               导出完整备份 JSON（学习数据 + 设置）
POST   /api/backup/preview              只读校验 + 冲突预览
POST   /api/backup/import?mode=merge|replace
```
### `routes/quiz.js`
```
GET    /api/decks/:id/quiz?mode=new|review&preview=1&free=1&scope=&count=&newLimit=
GET    /api/words/:wordId/question?exclude=<type[,type2]>   # 单题（答错补练/加固用；exclude 支持逗号分隔多题型）
```

### `routes/mock.js`
```
GET    /api/decks/:id/mock?count=40&seed=   模拟考只读组卷（默认 40、上限 80）
```
### `routes/wrong-book.js`
```
GET    /api/wrong-book?deck_id=&status=active|cleared|all   列表 + 计数（全库时附 by_deck）
GET    /api/wrong-book/quiz?deck_id=&count=30              错词队列（active + 可练习卡）
POST   /api/wrong-book/:headword/clear                     手动毕业
POST   /api/wrong-book/:headword/add                       手动收录
```

### `routes/stats.js`
```
GET    /api/stats/overview              全局统计（含 today_duration_ms / week_duration_ms）
GET    /api/stats/duration?deck_id=     近 14 天学习时长（week_ms/today_ms/共 14 天）
GET    /api/stats/heatmap?deck_id=      热力图（近 12 周）
GET    /api/stats/calendar?deck_id=&year=&month=
GET    /api/decks/:id/forecast          未来 7 天复习量
GET    /api/decks/:id/accuracy          题型正确率
GET    /api/decks/:id/retention         记忆保持度（按间隔分桶）
```

---

## 6. 数据治理脚本（`scripts/`）

| 脚本 | 用途 |
|---|---|
| `translation-clean.js` | **模块**（非 CLI）：释义清洗核心。去重复义项、拆嵌入式词性、过滤人名行/词典标记、按词性分组去重 |
| `clean-translation-dups.js` | 全库释义清洗（两阶段：建词表→清洗受损词条） |
| `fix-pos-mismatch.js` | 词性错标修复（-tion/-sion→n、-ness→n、-ify→v、形容词+en→v） |
| `merge-spelling-variants.js` | 英美拼写变体义项合并（16 对，如 honor/honour、program/programme） |
| `fix-cognate-pollution.js` | 修复"同源词伪造已学"污染 |
| `fix-orphan-new-cards.js` | 修复"有复习记录但 repetitions=0"的脏卡 |
| `pass-gaokao-words.js` | 高考词 pass（新词标记已学 + 间隔推 120-300 天；薄弱词保留） |
| `import-book.js` | 词书 NDJSON 导入（已接入清洗模块） |
| `import-typewords-books.js` | 导入 TypeWords 同源 kajweb 7 个词库（跨库进度继承/例句清洗/5 条上限/短语/关联词） |
| `import-ecdict.js` | ECDICT 导入（mini 版为空，未使用） |
| `verify-distractors.js` | 干扰项质量回归测试 |
| `test-keys.mjs` / `test-timer.mjs` / `test-fsrs-exam.mjs` | 快捷键、活动计时与跨日切片、FSRS 考前保持率单测 |

**所有数据修改脚本都支持 `--dry` 演练。**

---

## 7. 历史 Bug 与教训（重要！避免重犯）

| 问题 | 根因 | 教训 |
|---|---|---|
| 复习/学习页"查看结果"错乱 | 答错补练题**异步**插入，按钮文案先按空队列判定 | 队列变更必须**同步占位** |
| 详解串到下一题 | 异步 lookup 返回后 appendChild，不管题目已切换 | 异步渲染必须校验 `state.index` 与 `area.isConnected` |
| 同源词污染统计 | 为让同源词不进新词队列，把 `repetitions` 伪造成 1 | **不要用学习字段表达非学习状态**，用 `suspended` |
| 记忆保持度 500 崩溃 | 批量标记已学的卡 `last_reviewed` 为 NULL | 读 `last_reviewed` 必须判空 |
| 首页题数 ≠ 子页题数 | 公式近似 vs 真实队列；缓存按日期判新鲜但到期时刻精确到秒 | 数字必须**同源**（缓存队列），缓存指纹要含到期集合 |
| `pickDistractors is not defined` | 删了公共函数但漏改调用点 | **删函数前全局 grep** |
| 拼写题选项重复/同根词混入 | 无同根/同源过滤 | 见 §4.6 |
| "同义词辨析"换行 | 名称列固定 62px，5 汉字需 65px | 加宽 76px + `white-space: nowrap` |
| 深色模式白块刺眼 | 硬编码 `#fdf6e3`；缺 `color-scheme` | 颜色全走 CSS 变量 |
| SQL 在 JS 里 `''` 报错 | 单引号字符串内嵌 `''` | 用参数绑定或改写逻辑 |
| CSS 版本号没更新 | sed 精确匹配旧版本串静默失败 | 用 `[a-z0-9]*` 宽松匹配 |
| 例句是短语不是句子 | 词典降级例句无标点 | 只收"≥5 词 + 句末标点 + 有翻译" |

---

## 8. 验证方法（不开浏览器时）

```bash
# 语法
node --check routes/quiz.js && node --check public/js/app.js

# 接口冒烟
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/decks

# 批量抽题验证（写 .mjs 更可靠，避免 shell 转义地狱）
cat > /tmp/t.mjs << 'EOF'
const r = await (await fetch('http://127.0.0.1:3000/api/words/123/question')).json();
console.log(r.type, r.answer, r.options?.length);
EOF
node /tmp/t.mjs

# 数据库只读查询
sqlite3 -header -column data/vocab.db "SELECT ...;"
```

> Shell 里 `$`、`(`、`'` 嵌套极易出错（本项目已多次踩坑），复杂逻辑一律写 `.mjs` 文件。

---

## 9. 备考冲刺状态（"高考词 pass"，2026-10-24 执行）

> **先澄清一个旧描述错误**：本仓库**没有独立的"高考词库"**（当前 decks 只有 CET-4/CET-6/考研/雅思/CET-4其他/生词本）。
> `scripts/pass-gaokao-words.js` 读取 `data/books/GaoZhong_2.json`（3668 个词条）作为高考词表，
> 在**所有词库**中按 `headword` 匹配后处理。旧版本文件把执行日期写成"2026-10-09 起"、把对象写成"高考词书"，
> 均不准确；脚本随 commit `5ded524` 于 **2026-10-24** 提交，备份文件
> `data/vocab.backup-pre-gaokao-pass-20261009.db` 实际生成于 2026-10-24 22:38（文件名里的 1009 是历史命名）。

- 约 **1739 张新词卡**被标记为已学（`repetitions=1`，`last_reviewed` 保持 NULL），间隔 120-300 天随机散布；
- 约 **2282 张已学卡**的到期日被推远（其中 1739 张即上一步新标记的，其余约 543 张是原本已学且干净的高考词；
  同一事务内第二步会一并处理第一步的结果）；
- 约 **36 张薄弱高考词**（标星或错≥2）**保留正常复习**。

> 注意：dry-run（545）与实跑（2282）的数字差异属预期，不是 bug（原因同上）。

**副作用（已修复）**：这些卡的 `last_reviewed = NULL` 曾导致保持度接口崩溃。
**当前（2026-11-09 23:10 快照）**：CET-4 到期卡 38 张（旧版写的"CET-4 约 87"已过时）。
`expected_review` = 缓存队列真实题数（到期词 + 星标混入；加固题改为答错后动态追加，不再预先计入）。

如需撤销：`data/vocab.backup-pre-gaokao-pass-20261009.db`。

---

## 10. 接手建议（按优先级）

1. **先跑一遍冒烟**：服务是否在 3000、`/api/decks` 是否 200、各词库 `expected_review` 是否有值。
2. **改任何计数/统计前**，先确认数据源唯一（参考 §4.2 缓存机制）。
3. **改题型前**，读 `routes/quiz.js` 的 `buildQuestion` 与 §4.5–4.9 的规则，并跑 `scripts/verify-distractors.js` 回归。
4. **改数据前**，备份 + `--dry` 演练。
5. **改动完成后**，更新版本号（如改了前端）、重启服务（如改了服务端）、验证、本地 commit（未经用户明确指令禁止 push，按 §1 规则）。
6. **不确定的设计决策**，先向用户说明方案与取舍，不要自行扩大改动范围。
7. **用户当前考试是 CET-4 2026-12-12**（`app_settings.exam`），需求优先级倾向于复习效率；改界面/队列前注意别打断正在进行的复习。
8. **本文件与 `AGENTS.md` 是项目记忆**：完成一版改动后如有机制/状态变化，同步更新两份文档
   （`AGENTS.md`=自动加载的速览+当前快照，本文件=详细机制），并更新 §0 的核对时间。（多智能体协作时由 `@coordinator` 统一收尾更新，执行工不得越界修改。）

---

## 11. 用户偏好速记

- 重实际体验与美观，讨厌"看起来能点其实不能点"的伪交互。
- 要求数字准确、口径一致（同一指标多处显示必须同源）。
- 喜欢简洁直接的回复：先结论，后细节，不要长篇过程叙述。
- 会主动指出数据/内容质量问题（如释义重复、词性错标），期望做**系统性**排查而非单点修补。
- 不希望 AI 擅自使用浏览器；但要求验证充分（可用接口/数据验证代替）。
