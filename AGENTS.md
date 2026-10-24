# AGENTS.md — 项目指令（AI 助手必读）

## 工作规则（用户明确要求）
1. **git**：**每完成一版改动后，自动 commit + push**（走仓库配置的代理）。
   "一版" = 一次用户需求里的全部内容（可能含多个子项），全部做完并通过验证后一次性上传，
   不拆成半成品分多次提交；提交信息用中文简述本次改动。
   若用户当次说"先别传"，则以当次说法为准。推送前确认服务已重启、语法检查通过。
2. **浏览器**：不要擅自打开浏览器实测，除非用户同意。
3. **回复风格**：简洁，省去不必要的过程叙述；先结论后细节。
4. **数据库改动前**：先备份到 `data/vocab.backup-<说明>-<日期>.db`。
5. **版本号**：index.html 里 css/js 的 `?v=` 版本号在对应文件改动后更新（用宽松匹配 sed，避免静默失败）。

## 架构速览
- Express + better-sqlite3（`data/vocab.db`）+ 原生 JS SPA（Anthropic 视觉风格）
- `routes/api.js`（词库/复习提交/导入导出/考试倒计时）、`routes/quiz.js`（四种题型）、`routes/stats.js`（统计）
- `server/srs-fsrs.js`：FSRS-4.5（唯一算法）；`server/db.js`：schema 与迁移；`server/server.js`：端口 3000，仅监听 127.0.0.1
- `public/js/app.js`：前端全部逻辑；hash 路由 `#/`、`#/deck/:id`、`#/study/:deck/:mode`
- 释义清洗：`scripts/translation-clean.js`（导入已接入）；数据修复脚本均在 `scripts/`
- git：远程 github.com/wuyuqi3433-cmd/vocab-website；gh CLI 已登录；**直连 GitHub**（无代理配置）；若直连失败可临时 `git -c http.proxy=http://127.0.0.1:7890 push`

## 关键机制（截至 2026-09-30）
- 复习不限量，按日历日出题；新词数量每次由用户选（默认 20，上限 = 剩余新词 `new_words`）
- **七种题型**：基础四种（看词选义/看义选词/例句填空/拼写）用于新词+复习；进阶三种仅用于已学词复习，按权重混入（`typeOrder`）：
  同义词配对（synonym，严格义项匹配 `senseExactOverlap`）、词形变化（wordform，填空形式：例句挖空+词基提示直接输入，词书 relative 数据 + `isWordformOf` 词干近似判定，答错容错仅限 1 字符笔误）、听音拼写（listening，朗读+中文释义）
- 极度不熟词（starred=1 或 lapses≥2）：复习出题追加一道**换题型**加固题（与首题间隔≥3 题；队列 <6 题不出现）；**首答答对则前端撤销该加固题**（首答答错才保留）
- 标星词连对 3 次自动摘星（跨词库同步）；答错补练 1 次（同步占位插入，保证"查看结果/下一个"文案准确）
- 拼写容错（大小写/空格/标点/弯引号）；干扰项质量管线（词性一致/冠词首音/同源与同根词排除/义项重叠排除——忽略 的·地·得 且含包含关系/易混淆词混入/长度均衡）
- 例句填空：仅"完整句+带翻译"例句（缺一不出题）、无提示纯语境、释义按语法位+句译匹配义项（`bestSenseFor`/`expectedPOS`）
- 全局考试倒计时存 `app_settings` 表（科目 CET-4/CET-6/IELTS），首页设置、顶栏显示
- **在线查词**：有道公开接口（`dict.youdao.com/jsonapi`，返回中文释义+英美音标）；词表中缺释义词点"缺释义"徽章即联网查询；词库页有"缺释义单词"卡片可一键批量补全（每次最多 20 个）
- 已删除：学习计划模块、SM-2、每日复习上限、学习日、词库内考试日期
- 同源词已学 → 自动移出学习（`promoteLearnedCognates`，仅在拉取新词队列时触发）

## 遗留 / 注意
- qs 依赖有上游未修复的 moderate 通告（本地单用户应用，风险可忽略；上游发版后 npm update）
- `plans` 表已废弃但保留未删；`dictionary_en` 在线抓取仅用于词卡英英释义（例句已不用它）
- data/ 下有多个 vocab.backup-*.db（各 11MB），清理与否等用户决定
- 2026-10-09 考前冲刺：高考 3665 词已"pass"（scripts/pass-gaokao-words.js）——新词标记已学、干净已学词间隔推至 120-300 天随机；薄弱词（标星/错≥2）保留正常复习。备份 vocab.backup-pre-gaokao-pass-20261009.db
- 拼写题对"释义相近词"降低出题概率至 30%（`word_related` synonym + meaningsRelated）
