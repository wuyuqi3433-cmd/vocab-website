#!/usr/bin/env node
// 全库权威词典多源补全与交叉校验脚本（方案 B）
// 数据源：有道英汉 (ec) + 柯林斯英汉双解 (collins) + 本地 12 本考试词书 (data/books/*.json) & 现有 dictionary_cn
//
// 用法：
//   node scripts/enrich-dictionary.js --fetch --cache <ndjson>   # 仅拉取/续传有道缓存，不改库
//   node scripts/enrich-dictionary.js --dry --cache <ndjson>     # 只读演练 + 统计 + 回归断言，不改库
//   node scripts/enrich-dictionary.js --cache <ndjson>           # 正式事务写入（须先停服务并备份！）

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const Database = require('better-sqlite3');
const { cleanTranslation } = require('./translation-clean');

const args = process.argv.slice(2);
const FETCH_ONLY = args.includes('--fetch');
const DRY = args.includes('--dry');
const cacheIdx = args.indexOf('--cache');
const CACHE_PATH = cacheIdx >= 0 && args[cacheIdx + 1]
  ? path.resolve(args[cacheIdx + 1])
  : path.join(__dirname, '..', 'data', 'youdao-enrich-cache.ndjson');

const DB_PATH = path.join(__dirname, '..', 'data', 'vocab.db');
const BOOKS_DIR = path.join(__dirname, '..', 'data', 'books');

const CLEAN_OPTS = {
  strictPOS: true,
  dropArchaicWhenRich: true,
  maxSensesPerPos: 7,
  maxLineLen: 68,
};

const POS_RE = /^([a-zA-Z&\/]{1,8})\s*[\.．]\s*/;
const POS_FAMILY = (p) => {
  const k = String(p || '').toLowerCase().replace(/\.$/, '');
  if (k === 'vt' || k === 'vi' || k === 'v') return 'v';
  if (k === 'a' || k === 'adj') return 'adj';
  if (k === 'ad' || k === 'adv') return 'adv';
  return k;
};

// 原始词书存在明确词性/义项错标的词（来自 scripts/fix-pos-errors.js），源 L 补充时跳过这些词的词书原始行
const BOOK_BAD_WORDS = new Set([
  'interfere', 'offend', 'relent', 'plaudit', 'renunciation', 'overload',
  'swamp', 'constituent', 'account', 'priority', 'gratitude', 'accumulate',
  'sustain', 'tighten', 'persian', 'defence', 'dimension',
  'misfortune', 'airborne', 'abnormally', 'essentially', 'dereliction', 'desert',
  'significance', 'superman',
]);

// 柯林斯词性标签映射
function mapCollinsPos(rawPos) {
  const p = String(rawPos || '').toUpperCase().trim();
  if (!p) return '';
  if (p.startsWith('N-')) return 'n';
  if (p === 'N' || p === 'NOUN') return 'n';
  if (p.startsWith('V-')) return 'v';
  if (p === 'V' || p === 'VERB') return 'v';
  if (p === 'ADJ') return 'adj';
  if (p === 'ADV') return 'adv';
  if (p === 'PREP') return 'prep';
  if (p === 'CONJ') return 'conj';
  if (p === 'PRON') return 'pron';
  if (p === 'CONVENTION') return 'int';
  return '';
}

function extractCollinsCn(tranRaw) {
  const clean = String(tranRaw || '').replace(/<[^>]+>/g, '').trim();
  const cn = clean.replace(/^[\x00-\x7F\s—–-]+/, '').trim();
  if (!cn || !/[一-鿿]/.test(cn)) return '';
  return cn;
}

function extractPosField(trans) {
  const seen = [];
  for (const line of String(trans || '').split(/\r?\n/)) {
    const m = line.match(POS_RE);
    if (!m) continue;
    const p = m[1].toLowerCase();
    if (!seen.includes(p)) seen.push(p);
  }
  return seen.join(',');
}

function getPosFamilies(trans) {
  const set = new Set();
  for (const line of String(trans || '').split(/\r?\n/)) {
    const m = line.trim().match(POS_RE);
    if (m) set.add(POS_FAMILY(m[1]));
  }
  return set;
}

function isDirtyString(s) {
  const t = String(s || '');
  if (/[<>]/.test(t)) return true;
  if (/人名|姓氏|男子名|女子名/.test(t)) return true;
  const open1 = (t.match(/\(/g) || []).length;
  const close1 = (t.match(/\)/g) || []).length;
  const open2 = (t.match(/（/g) || []).length;
  const close2 = (t.match(/）/g) || []).length;
  if (open1 !== close1 || open2 !== close2) return true;
  if (/[a-zA-Z]{4,}\)/.test(t)) return true;
  return false;
}

function parseGrouped(trans) {
  const groups = new Map();
  const order = [];
  for (const raw of String(trans || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(POS_RE);
    const pos = m ? m[1].toLowerCase() : '';
    const body = m ? line.slice(m[0].length) : line;
    const senses = body.split(/[；;]+/).map((x) => x.trim()).filter(Boolean);
    if (!groups.has(pos)) { groups.set(pos, []); order.push(pos); }
    groups.get(pos).push(...senses);
  }
  return { groups, order };
}

const normCmp = (s) => String(s || '').replace(/[^0-9a-z一-鿿]+/gi, '').replace(/[的地]$/, '').toLowerCase();

// 预过滤有道 ec 行：去人名/网络行，并按规则过滤异源生僻变形行
const INFLECTION_LINE_RE = /[（(]\s*[a-zA-Z'-]+\s*的(?:过去式|过去分词|复数|第三人称单数|现在分词|比较级|最高级)/;
function filterYoudaoEcLines(ecLines) {
  if (!Array.isArray(ecLines) || !ecLines.length) return [];
  const candidates = [];
  for (const raw of ecLines) {
    const line = String(raw || '').trim();
    if (!line) continue;
    if (/^【[名地]】/.test(line) || /^\[网络\]/.test(line)) continue;
    // 纯人名行过滤（如 "n. （Playa）（美）普拉亚（人名）"）
    if (/人名/.test(line) && line.replace(/[（(][^）)]*[）)]/g, '').replace(POS_RE, '').trim().length <= 12) continue;
    const m = line.match(POS_RE);
    const fam = m ? POS_FAMILY(m[1]) : '';
    const isInflection = INFLECTION_LINE_RE.test(line);
    candidates.push({ line, fam, isInflection });
  }
  // 如果同词性下存在非变形主释义，则丢弃变形行（如 relent 的 "v. 再借（relend 的过去式和过去分词）"）
  const hasPrimaryFam = new Set(candidates.filter((c) => !c.isInflection && c.fam).map((c) => c.fam));
  return candidates
    .filter((c) => !(c.isInflection && c.fam && hasPrimaryFam.has(c.fam)))
    .map((c) => c.line);
}

// 加载本地全部词书 trans（跳过已知错标词）
function loadAllBooksTrans() {
  const map = new Map();
  if (!fs.existsSync(BOOKS_DIR)) return map;
  const files = fs.readdirSync(BOOKS_DIR).filter((f) => f.endsWith('.json')).sort();
  for (const f of files) {
    const raw = fs.readFileSync(path.join(BOOKS_DIR, f), 'utf8').trim().split(/\r?\n/);
    let entries;
    try {
      const p = JSON.parse(raw.join('\n'));
      entries = Array.isArray(p) ? p : [p];
    } catch {
      entries = raw.filter(Boolean).map((l) => JSON.parse(l));
    }
    for (const item of entries) {
      const hw = String(item.headWord || '').toLowerCase().trim();
      if (!hw) continue;
      const c = item.content?.word?.content || {};
      const trans = (c.trans || [])
        .map((t) => (t.pos ? `${t.pos}. ${String(t.tranCn || '').trim()}` : String(t.tranCn || '').trim()).trim())
        .filter(Boolean);
      if (!trans.length) continue;
      if (!map.has(hw)) map.set(hw, []);
      map.get(hw).push(...trans);
    }
  }
  return map;
}

// 加载 NDJSON 缓存
async function loadCache(cachePath) {
  const map = new Map();
  if (!fs.existsSync(cachePath)) return map;
  const rl = readline.createInterface({
    input: fs.createReadStream(cachePath, 'utf8'),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && obj.w) map.set(obj.w, obj);
    } catch { /* ignore broken tail line */ }
  }
  return map;
}

async function fetchYoudaoOne(word, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) {
        if (attempt === retries) return { w: word, ok: false, status: r.status };
        await new Promise((res) => setTimeout(res, 250 * (attempt + 1)));
        continue;
      }
      const j = await r.json();
      const entry = j.ec?.word?.[0];
      const ec = (entry?.trs || [])
        .flatMap((x) => (x.tr || []).map((y) => {
          const v = y.l?.i?.[0];
          return typeof v === 'string' ? v.replace(/\r?\n/g, ' ').trim() : '';
        }))
        .filter(Boolean);
      const collins = (j.collins?.collins_entries?.[0]?.entries?.entry || [])
        .map((e) => {
          const te = e.tran_entry?.[0];
          const pos = mapCollinsPos(te?.pos_entry?.pos || '');
          const cn = extractCollinsCn(te?.tran || '');
          return pos && cn ? { pos, cn } : null;
        })
        .filter(Boolean);
      return {
        w: word,
        ok: true,
        usphone: (entry?.usphone || '').trim(),
        ukphone: (entry?.ukphone || '').trim(),
        ec,
        collins,
      };
    } catch (e) {
      if (attempt === retries) return { w: word, ok: false, err: String(e.message || e) };
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1)));
    }
  }
  return { w: word, ok: false };
}

async function runFetch(words) {
  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  const existing = await loadCache(CACHE_PATH);
  const todo = words.filter((w) => {
    const prev = existing.get(w);
    return !prev || !prev.ok;
  });
  console.log(`总词数: ${words.length} | 缓存已命中(ok): ${words.length - todo.length} | 待拉取: ${todo.length}`);
  if (!todo.length) return;

  const outStream = fs.createWriteStream(CACHE_PATH, { flags: 'a' });
  let idx = 0, done = 0, okCnt = 0, failCnt = 0;
  const t0 = Date.now();
  const CONCURRENCY = 10;
  let writeBuf = [];
  const flush = () => {
    if (!writeBuf.length) return;
    outStream.write(writeBuf.join('\n') + '\n');
    writeBuf = [];
  };

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (idx < todo.length) {
      const w = todo[idx++];
      const rec = await fetchYoudaoOne(w);
      writeBuf.push(JSON.stringify(rec));
      if (rec.ok) okCnt++;
      else failCnt++;
      done++;
      if (writeBuf.length >= 100) flush();
      if (done % 1000 === 0 || done === todo.length) {
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(`  进度: ${done}/${todo.length} | ok=${okCnt} fail=${failCnt} | ${sec}s (${(done / Math.max(0.1, Number(sec))).toFixed(1)}词/s)`);
      }
    }
  });
  await Promise.all(workers);
  flush();
  await new Promise((resolve) => outStream.end(resolve));
  console.log(`✓ 缓存拉取完成: ${CACHE_PATH} (新增 ok=${okCnt}, fail=${failCnt})`);
  if (failCnt > Math.max(350, words.length * 0.02)) {
    console.error(`⚠️ 失败率过高 (${failCnt}/${todo.length})，请排查网络或限流后重跑。`);
    process.exit(2);
  }
}

// 核心：三源交叉融合单个词条
function mergeWord(hw, curRow, cacheRec, bookLines) {
  const curTrans = (curRow?.translation || '').trim();
  const curPos = (curRow?.pos || '').trim();
  const curPhonetic = (curRow?.phonetic || '').trim();

  const ecFiltered = cacheRec?.ok ? filterYoudaoEcLines(cacheRec.ec) : [];
  const collinsList = cacheRec?.ok && Array.isArray(cacheRec.collins) ? cacheRec.collins : [];
  const collinsPosSet = new Set(collinsList.map((c) => c.pos).filter((p) => /^(n|v|adj|adv|prep|conj|pron|int)$/.test(p)));

  let baseSource = 'fallback';
  let mergedTrans = '';
  let dualPosConfirmed = false;
  let collinsFilledPos = false;
  let localExamSupplemented = false;

  if (ecFiltered.length) {
    baseSource = 'youdao_ec';
    mergedTrans = cleanTranslation(ecFiltered.join('\n'), CLEAN_OPTS);
    if (mergedTrans) {
      const yPosSet = getPosFamilies(mergedTrans);
      for (const p of yPosSet) {
        if (collinsPosSet.has(p)) { dualPosConfirmed = true; break; }
      }

      // 源 C：若柯林斯明确存在核心词性族而有道 ec 漏了，则补充（优先取干净本地释义同词性行，否则取柯林斯短释义）
      const coreCollins = [...collinsPosSet].filter((p) => /^(n|v|adj|adv|prep|conj)$/.test(p) && !yPosSet.has(p));
      if (coreCollins.length) {
        const localPool = [];
        if (curTrans && !isDirtyString(curTrans)) localPool.push(curTrans);
        if (!BOOK_BAD_WORDS.has(hw) && bookLines?.length) localPool.push(...bookLines);
        const localGrouped = parseGrouped(cleanTranslation(localPool.join('\n'), { strictPOS: true }));
        const extraLines = [];
        for (const p of coreCollins) {
          const hitKey = localGrouped.order.find((k) => POS_FAMILY(k) === p && localGrouped.groups.get(k)?.length);
          if (hitKey) {
            const cands = localGrouped.groups.get(hitKey).filter((s) => /^[\u4e00-\u9fff]{1,6}$/.test(s)).slice(0, 3);
            if (cands.length) {
              extraLines.push(`${p}. ${cands.join('；')}`);
              continue;
            }
          }
          const colCns = collinsList
            .filter((c) => c.pos === p)
            .map((c) => cleanTranslation(c.cn, { strictPOS: true }))
            .filter((s) => s && /^[\u4e00-\u9fff]{1,8}$/.test(s));
          if (colCns.length) extraLines.push(`${p}. ${[...new Set(colCns)].slice(0, 2).join('；')}`);
        }
        if (extraLines.length) {
          mergedTrans = cleanTranslation(`${mergedTrans}\n${extraLines.join('\n')}`, CLEAN_OPTS);
          collinsFilledPos = true;
        }
      }

      // 源 L：严格受权威词性白名单 authPos = POS(Y) ∪ POS(C) 门控，补充 2-6 字考试常用译法（每词性最多补 2 条）
      const authPos = new Set([...getPosFamilies(mergedTrans), ...collinsPosSet]);
      const srcLLines = [];
      if (curTrans && !isDirtyString(curTrans)) srcLLines.push(curTrans);
      if (!BOOK_BAD_WORDS.has(hw) && bookLines?.length) srcLLines.push(...bookLines);
      if (srcLLines.length) {
        const curGrouped = parseGrouped(mergedTrans);
        const localCleaned = cleanTranslation(srcLLines.join('\n'), { strictPOS: true });
        const localGrouped = parseGrouped(localCleaned);
        const appendLines = [];
        for (const k of curGrouped.order) {
          const fam = POS_FAMILY(k);
          if (!fam || !authPos.has(fam)) continue;
          const existingSenses = curGrouped.groups.get(k);
          const curLineStr = `${k}. ${existingSenses.join('；')}`;
          if (existingSenses.length >= 5 || curLineStr.length >= 60) continue;
          const existNorms = existingSenses.map(normCmp);

          const candSenses = [];
          for (const lk of localGrouped.order) {
            if (POS_FAMILY(lk) !== fam) continue;
            for (const s of localGrouped.groups.get(lk)) {
              if (!/^[\u4e00-\u9fff]{2,6}$/.test(s)) continue;
              const n = normCmp(s);
              if (!n) continue;
              const dup = existNorms.some((en) => en === n || en.includes(n) || n.includes(en));
              if (dup) continue;
              existNorms.push(n);
              candSenses.push(s);
              if (candSenses.length >= 2) break;
            }
            if (candSenses.length >= 2) break;
          }
          if (candSenses.length) {
            appendLines.push(`${k}. ${candSenses.join('；')}`);
          }
        }
        if (appendLines.length) {
          const withLocal = cleanTranslation(`${mergedTrans}\n${appendLines.join('\n')}`, CLEAN_OPTS);
          if (withLocal && withLocal !== mergedTrans) {
            mergedTrans = withLocal;
            localExamSupplemented = true;
          }
        }
      }
    }
  }

  // 兜底分支：无有道 ec
  if (!mergedTrans) {
    baseSource = 'fallback';
    const fbLines = [];
    if (curTrans) fbLines.push(curTrans);
    if (!BOOK_BAD_WORDS.has(hw) && bookLines?.length) fbLines.push(...bookLines);
    mergedTrans = cleanTranslation(fbLines.join('\n'), CLEAN_OPTS);
  }

  // 安全守卫：绝不把有效词条写空或写成无汉字内容
  if (!mergedTrans || !/[一-鿿]/.test(mergedTrans)) {
    return {
      hw,
      translation: curTrans,
      pos: curPos,
      phonetic: curPhonetic,
      changed: false,
      guarded: true,
      baseSource,
      dualPosConfirmed,
      collinsFilledPos,
      localExamSupplemented,
      phoneticFilled: false,
    };
  }

  const nextPos = extractPosField(mergedTrans) || curPos;
  const ydPhonetic = cacheRec?.ok ? (cacheRec.usphone || cacheRec.ukphone || '').trim() : '';
  const nextPhonetic = curPhonetic || ydPhonetic || '';
  const phoneticFilled = !curPhonetic && !!ydPhonetic;

  const changed = mergedTrans !== curTrans || nextPos !== curPos || nextPhonetic !== curPhonetic;
  return {
    hw,
    translation: mergedTrans,
    pos: nextPos,
    phonetic: nextPhonetic,
    changed,
    guarded: false,
    baseSource,
    dualPosConfirmed,
    collinsFilledPos,
    localExamSupplemented,
    phoneticFilled,
  };
}

function runRegressionAssertions(finalMap) {
  const failures = [];
  const check = (hw, label, pred) => {
    const t = finalMap.get(hw)?.translation || '';
    if (!pred(t)) failures.push(`${hw}: ${label} => ${t.replace(/\n/g, ' // ')}`);
  };

  check('accumulate', 'no n.', (t) => !/^n\./m.test(t));
  check('interfere', 'no adj.', (t) => !/^adj\./m.test(t));
  check('offend', 'no n.', (t) => !/^n\./m.test(t));
  check('relent', 'no adj.', (t) => !/^adj\./m.test(t));
  check('plaudit', 'no v.', (t) => !/^v[ti]?\./m.test(t));
  check('renunciation', 'no v.', (t) => !/^v[ti]?\./m.test(t));
  check('priority', 'no adj. 优先权', (t) => !/^adj\..*(?:^|[；;\s])优先权(?:$|[；;\s])/m.test(t));
  check('gratitude', 'no adj.', (t) => !/^adj\./m.test(t));
  check('sustain', 'no verb sense under n.', (t) => !/^n\..*(?:维持|支撑|经受|遭受)/m.test(t));
  check('tighten', 'no adj.', (t) => !/^adj\./m.test(t));
  check('persian', 'no 猫老大', (t) => !t.includes('猫老大'));
  check('misfortune', 'no adv.', (t) => !/^adv\./m.test(t));
  check('airborne', 'no adv.', (t) => !/^adv\./m.test(t));
  check('abnormally', 'no adj.', (t) => !/^adj\./m.test(t));
  check('essentially', 'no adj.', (t) => !/^adj\./m.test(t));
  check('dereliction', 'no adj.', (t) => !/^adj\./m.test(t));
  check('desert', 'no standalone adj. 沙漠', (t) => !/^adj\..*(?:^|[；;\s])沙漠(?:$|[；;\s])/m.test(t));
  check('purpose', 'keeps n. 目的', (t) => /^n\..*目的/m.test(t));
  check('aim', 'keeps n. 目的', (t) => /^n\..*目的/m.test(t));
  check('damp', 'keeps adj.', (t) => /^adj\./m.test(t));
  check('fanatic', 'keeps adj.', (t) => /^adj\./m.test(t));
  check('oriental', 'keeps adj.', (t) => /^adj\./m.test(t));

  // 全库脏字符检查
  let angleCount = 0, parenCount = 0, personCount = 0;
  const angleSamples = [], parenSamples = [], personSamples = [];
  for (const [hw, rec] of finalMap) {
    const t = rec.translation || '';
    if (/[<>]/.test(t)) { angleCount++; if (angleSamples.length < 5) angleSamples.push({ hw, t }); }
    const o1 = (t.match(/\(/g) || []).length;
    const c1 = (t.match(/\)/g) || []).length;
    const o2 = (t.match(/（/g) || []).length;
    const c2 = (t.match(/）/g) || []).length;
    if (o1 !== c1 || o2 !== c2) { parenCount++; if (parenSamples.length < 5) parenSamples.push({ hw, t }); }
    if (/人名|姓氏|男子名|女子名/.test(t)) { personCount++; if (personSamples.length < 5) personSamples.push({ hw, t }); }
  }
  return { failures, angleCount, parenCount, personCount, angleSamples, parenSamples, personSamples };
}

async function main() {
  const db = new Database(DB_PATH, { readonly: FETCH_ONLY || DRY });
  const words = db.prepare('SELECT DISTINCT headword FROM words ORDER BY headword').all().map((r) => r.headword);

  if (FETCH_ONLY) {
    await runFetch(words);
    db.close();
    return;
  }

  console.log(`${DRY ? '=== [DRY RUN] 只读演练 ===' : '=== 正式写入 database ==='}`);
  console.log(`缓存路径: ${CACHE_PATH}`);
  const cacheMap = await loadCache(CACHE_PATH);
  const bookMap = loadAllBooksTrans();

  const curRows = new Map();
  for (const r of db.prepare('SELECT headword, phonetic, translation, pos FROM dictionary_cn').all()) {
    curRows.set(r.headword, r);
  }

  const deck7590Set = new Set(
    db.prepare('SELECT headword FROM words WHERE deck_id = 7590').all().map((r) => r.headword)
  );

  const stats = {
    total: words.length,
    cacheHitOk: 0,
    youdaoBase: 0,
    fallbackBase: 0,
    dualPosConfirmed: 0,
    collinsFilledPos: 0,
    localExamSupplemented: 0,
    phoneticFilled: 0,
    changed: 0,
    addedPosWords: 0,
    guarded: 0,
  };

  const finalMap = new Map();
  const changedList = [];
  const deck7590Changes = [];

  for (const hw of words) {
    const cacheRec = cacheMap.get(hw);
    if (cacheRec?.ok) stats.cacheHitOk++;
    const curRow = curRows.get(hw) || null;
    const res = mergeWord(hw, curRow, cacheRec, bookMap.get(hw));
    finalMap.set(hw, res);

    if (res.baseSource === 'youdao_ec') stats.youdaoBase++;
    else stats.fallbackBase++;
    if (res.dualPosConfirmed) stats.dualPosConfirmed++;
    if (res.collinsFilledPos) stats.collinsFilledPos++;
    if (res.localExamSupplemented) stats.localExamSupplemented++;
    if (res.phoneticFilled) stats.phoneticFilled++;
    if (res.guarded) stats.guarded++;
    if (res.changed) {
      stats.changed++;
      const beforePos = getPosFamilies(curRow?.translation || '');
      const afterPos = getPosFamilies(res.translation);
      if ([...afterPos].some((p) => !beforePos.has(p))) stats.addedPosWords++;
      const item = { hw, before: curRow?.translation || '', after: res.translation, posBefore: curRow?.pos || '', posAfter: res.pos };
      changedList.push(item);
      if (deck7590Set.has(hw)) deck7590Changes.push(item);
    }
  }

  console.log('\n--- 统计汇总 ---');
  console.log(JSON.stringify(stats, null, 2));

  // 回归断言与全库脏字符检查
  const reg = runRegressionAssertions(finalMap);
  console.log('\n--- 质量守卫与回归检查 ---');
  console.log(`残余尖括号 < >: ${reg.angleCount}`, reg.angleSamples.length ? reg.angleSamples : '');
  console.log(`残余未闭合括号: ${reg.parenCount}`, reg.parenSamples.length ? reg.parenSamples : '');
  console.log(`残余人名泄漏: ${reg.personCount}`, reg.personSamples.length ? reg.personSamples : '');
  console.log(`fix-pos-errors 回归失败数: ${reg.failures.length}`);
  for (const f of reg.failures) console.log(`  ✗ ${f}`);

  // 重点词前后对比
  const keyWords = [
    'heavenly', 'protagonist', 'alert', 'advanced', 'reenact', 'recast',
    'commencement', 'murmur', 'advisory', 'archive', 'thrust', 'inward',
    'done', 'broadband', 'specialized', 'track', 'populate', 'squint',
    'fashion', 'chatter', 'clamor', 'aboveboard', 'apropos', 'ashen',
    'crane', 'passerby', 'electron', 'dorm', 'persian', 'accumulate',
    'interfere', 'relent', 'plaudit', 'playa', 'centric', 'backcountry',
  ];
  console.log('\n--- 重点词对比 ---');
  for (const hw of keyWords) {
    const cur = curRows.get(hw)?.translation || '(MISSING)';
    const next = finalMap.get(hw)?.translation || '(MISSING)';
    const mark = cur === next ? '=' : '*';
    console.log(`[${mark}] ${hw}`);
    if (cur !== next) console.log(`    前: ${cur.replace(/\n/g, ' // ')}`);
    console.log(`    后: ${next.replace(/\n/g, ' // ')}`);
  }

  if (DRY) {
    console.log(`\n--- 综合教程3 (deck 7590) 变更数: ${deck7590Changes.length}/${deck7590Set.size} ---`);
    for (const c of deck7590Changes.slice(0, 35)) {
      console.log(`  ${c.hw}: ${c.before.replace(/\n/g, ' // ')}  ==>  ${c.after.replace(/\n/g, ' // ')}`);
    }
    if (deck7590Changes.length > 35) console.log(`  ... 其余 ${deck7590Changes.length - 35} 词略`);
    db.close();
    return;
  }

  // 正式写入事务
  const upsert = db.prepare(`
    INSERT INTO dictionary_cn (headword, phonetic, translation, pos)
    VALUES (@hw, @phonetic, @translation, @pos)
    ON CONFLICT(headword) DO UPDATE SET
      phonetic = COALESCE(NULLIF(excluded.phonetic, ''), dictionary_cn.phonetic),
      translation = excluded.translation,
      pos = excluded.pos
  `);
  const tx = db.transaction(() => {
    let written = 0;
    for (const c of changedList) {
      const rec = finalMap.get(c.hw);
      upsert.run({
        hw: rec.hw,
        phonetic: rec.phonetic || null,
        translation: rec.translation,
        pos: rec.pos || null,
      });
      written++;
    }
    return written;
  });
  const written = tx();
  console.log(`\n✓ 已事务写入 dictionary_cn: ${written} 条更新`);
  db.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
