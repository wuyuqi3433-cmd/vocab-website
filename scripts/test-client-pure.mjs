// 校验 client/src/lib/pure/*.js 与 public/js/*.js 纯函数行为完全一致
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { gradeAnswer as esmGrade } from '../client/src/lib/pure/grade.js';
import { resolveKeyIntent as esmResolve, KeyBindings as esmKb } from '../client/src/lib/pure/keys.js';
import { mockScore as esmMockScore } from '../client/src/lib/pure/mock.js';
import {
  rectsIntersect as esmRects,
  findBoxesInRect as esmFind,
  resolveMarqueeAction as esmAction,
  applyMarqueeSelection as esmApply,
  collectSelectedWords as esmCollect,
} from '../client/src/lib/pure/ocrSelect.js';
import { splitSegmentByDay as esmSplit, createActivityTimer as esmCreateTimer } from '../client/src/lib/pure/timer.js';
import { traceStep as esmTrace } from '../client/src/lib/pure/trace.js';
import {
  canonicalSpelling as esmCanonSpell,
  isSpellingVariant as esmIsVariant,
  spellingMatches as esmSpellMatches,
} from '../client/src/lib/pure/spellingVariants.js';
import { evaluateSpelling, formatImportToast } from '../client/src/lib/format.js';

const require = createRequire(import.meta.url);
const cjsGrade = require('../public/js/grade.js').gradeAnswer;
const cjsOcr = require('../public/js/ocr-select.js');

const loadVm = (rel) => {
  const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const fakeWindow = {};
  vm.runInNewContext(src, { window: fakeWindow });
  return fakeWindow;
};

const vmKeys = loadVm('../public/js/keys.js');
const vmMock = loadVm('../public/js/mock.js');
const vmTimer = loadVm('../public/js/timer.js');
const vmTrace = loadVm('../public/js/trace.js');
const vmSv = loadVm('../public/js/spelling-variants.js');

// 1. grade
const gradeCases = [
  { correct: true, kind: 'spelling' },
  { correct: true, kind: 'spelling', backspaces: 1 },
  { correct: false, near: true, kind: 'wordform' },
  { correct: false, kind: 'listening' },
  { correct: true, kind: 'choice_cn', elapsedMs: 500 },
  { correct: true, kind: 'choice_cn', elapsedMs: 2500 },
  { correct: false, kind: 'fill_blank' },
];
for (const c of gradeCases) {
  assert.equal(esmGrade(c), cjsGrade(c), `grade mismatch: ${JSON.stringify(c)}`);
}

// 2. keys
const keyCases = [
  { key: ' ', inInput: false, hasModal: false, view: 'view-study', answered: true, historyPos: null },
  { key: 's', inInput: false, hasModal: false, view: 'view-study', answered: false, historyPos: null },
  { key: 'm', inInput: false, hasModal: false, view: 'view-study', answered: false, historyPos: null },
  { key: 'r', altKey: true, inInput: true, hasModal: false, view: 'view-study', answered: false, historyPos: null },
  { key: 'Enter', inInput: true, hasModal: false, view: 'view-study', answered: false, historyPos: null },
  { key: 'Escape', inInput: false, hasModal: true, view: 'view-home', answered: false, historyPos: null },
  { key: '?', inInput: false, hasModal: false, view: 'view-home', answered: false, historyPos: null },
];
for (const c of keyCases) {
  assert.equal(esmResolve(c), vmKeys.resolveKeyIntent(c), `keys mismatch: ${JSON.stringify(c)}`);
}
assert.deepEqual(
  JSON.parse(JSON.stringify(esmKb.sanitizeKeyMap({ next: 'Enter', star: 'Q' }))),
  JSON.parse(JSON.stringify(vmKeys.KeyBindings.sanitizeKeyMap({ next: 'Enter', star: 'Q' })))
);

// 3. mockScore
const qs = [{ type: 'choice_cn' }, { type: 'spelling' }, { type: 'listening' }];
const ans = [{ answered: true, correct: true }, { answered: true, correct: false }, undefined];
assert.deepEqual(
  JSON.parse(JSON.stringify(esmMockScore(qs, ans))),
  JSON.parse(JSON.stringify(vmMock.mockScore(qs, ans)))
);

// 4. ocrSelect
const boxes = [
  { id: 1, word: 'Apple', box: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 } },
  { id: 2, word: 'banana', box: { x: 0.4, y: 0.1, w: 0.2, h: 0.1 } },
];
const selRect = { x: 0.05, y: 0.05, w: 0.3, h: 0.2 };
assert.equal(esmRects(boxes[0].box, selRect), cjsOcr.rectsIntersect(boxes[0].box, selRect));
assert.deepEqual(esmFind(boxes, selRect), cjsOcr.findBoxesInRect(boxes, selRect));
assert.equal(esmAction(new Set([1]), [1], 'auto'), cjsOcr.resolveMarqueeAction(new Set([1]), [1], 'auto'));
assert.deepEqual(
  [...esmApply(new Set([1]), [1, 2], 'auto').next],
  [...cjsOcr.applyMarqueeSelection(new Set([1]), [1, 2], 'auto').next]
);
const pages = [{ boxes, selectedIds: new Set([1, 2]) }];
assert.deepEqual(esmCollect(pages), cjsOcr.collectSelectedWords(pages));

// 5. timer
const s0 = new Date(2026, 11, 24, 23, 59, 50).getTime();
const s1 = s0 + 25000;
assert.deepEqual(
  JSON.parse(JSON.stringify(esmSplit(s0, s1))),
  JSON.parse(JSON.stringify(vmTimer.StudyTimer.splitSegmentByDay(s0, s1)))
);
let now1 = 1000;
let now2 = 1000;
const t1 = esmCreateTimer({ idleMs: 5000, now: () => now1 });
const t2 = vmTimer.StudyTimer.createActivityTimer({ idleMs: 5000, now: () => now2 });
t1.startSession([]); t1.startQuestion();
t2.startSession([]); t2.startQuestion();
now1 = 3000; now2 = 3000;
assert.deepEqual(
  JSON.parse(JSON.stringify(t1.finishQuestion())),
  JSON.parse(JSON.stringify(t2.finishQuestion()))
);

// 6. trace
for (const [target, idx, key] of [
  ['self-made', 4, 'm'],
  ['apple', 0, 'A'],
  ['apple', 0, 'x'],
  ['apple', 0, '-'],
  ['apple', 4, 'e'],
]) {
  assert.deepEqual(
    JSON.parse(JSON.stringify(esmTrace(target, idx, key))),
    JSON.parse(JSON.stringify(vmTrace.traceStep(target, idx, key)))
  );
}

// 7. formatImportToast
assert.deepEqual(
  formatImportToast({ added: 12, skipped: 0, auto_filled: 0, missing: [] }),
  { text: '导入完成：新增 12 词', type: 'success' }
);
assert.deepEqual(
  formatImportToast({ added: 5, skipped: 2, auto_filled: 1, missing: [] }),
  { text: '导入完成：新增 5 词，已存在 2 词，自动联网补全 1 条释义', type: 'success' }
);
assert.deepEqual(
  formatImportToast({ added: 3, skipped: 0, online_filled: 2, missing: [] }),
  { text: '导入完成：新增 3 词，自动联网补全 2 条释义', type: 'success' }
);
assert.deepEqual(
  formatImportToast({ added: 0, skipped: 5, auto_filled: 0, missing: [] }),
  { text: '导入完成：已存在 5 词', type: 'info' }
);
assert.deepEqual(
  formatImportToast({ added: 4, skipped: 1, auto_filled: 0, missing: ['foo'] }),
  { text: '导入完成：新增 4 词，已存在 1 词，仍有 1 词未查到释义（可在词表点「缺释义」手动补充）', type: 'info' }
);
assert.deepEqual(
  formatImportToast({ imported: 8, auto_filled: 2, missing: [] }),
  { text: '导入完成：新增 8 词，自动联网补全 2 条释义', type: 'success' }
);
assert.deepEqual(
  formatImportToast({ added: 0, skipped: 0, missing: [] }),
  { text: '导入完成：未导入新单词', type: 'info' }
);

// 8. spellingVariants & evaluateSpelling
for (const [a, b] of [
  ['characterize', 'characterise'],
  ['self-centered', 'self-centred'],
  ['traveler', 'traveller'],
  ['surprise', 'surprize'],
  ['four', 'for'],
  ['vapourise', 'vaporize'],
]) {
  assert.equal(esmCanonSpell(a), vmSv.SpellingVariants.canonicalSpelling(a));
  assert.equal(esmIsVariant(a, b), vmSv.SpellingVariants.isSpellingVariant(a, b));
  assert.equal(esmSpellMatches(a, b), vmSv.SpellingVariants.spellingMatches(a, b));
}
assert.equal(evaluateSpelling('characterise', 'characterize', 'spelling').variantMatched, true);
assert.equal(evaluateSpelling('characterise', 'characterize', 'spelling').correct, true);

console.log('✅ ALL_CLIENT_PURE_PARITY_TESTS_OK (7 modules + formatImportToast + evaluateSpelling verified)');
