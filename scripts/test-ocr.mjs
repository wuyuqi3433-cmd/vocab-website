import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { extractWordsFromText, extractBoxesFromOcr } = require('../server/ocr-extract');
const { decodeImageDataUrl } = require('../server/ocr');
const OcrSelect = require('../public/js/ocr-select');

// 1. 双语词表：含编号、IPA 音标、词性缩写、中文释义、重复词
{
  const raw = `
    1. abandon /əˈbændən/ vt. 放弃；遗弃
    2. abstract [ˈæbstrækt] adj. 抽象的 n. 摘要
    3. accommodate /əˈkɒmədeɪt/ vt. 容纳；适应
    4. art n. 美术；艺术品
    5. well-known adj. 著名的
    6. abandon /əˈbændən/ v. 放弃
    7. color/colour n. 颜色
    8. teacher's book
    9. compre-
    hension n. 理解
    Unit II: https://example.com/vocab test@demo.com
  `;
  const words = extractWordsFromText(raw);
  assert.deepEqual(words, [
    'abandon',
    'abstract',
    'accommodate',
    'art',
    'well-known',
    'color',
    'colour',
    'teacher',
    'book',
    'comprehension',
    'unit',
  ]);
}

// 2. 无句点词性（OCR 偶发漏识别句点）与斜杠双词性
{
  const raw = `
    negotiate vt 谈判；协商
    efficient adj 高效的
    access n./v. 入口；获取
    fig. 无花果示例
    She loves art.
  `;
  const words = extractWordsFromText(raw);
  assert.deepEqual(words, ['negotiate', 'efficient', 'access', 'she', 'loves', 'art']);
}

// 3. 空文本与纯中文
{
  assert.deepEqual(extractWordsFromText(''), []);
  assert.deepEqual(extractWordsFromText('这是一段纯中文内容 12345'), []);
}

// 4. 图片解码校验
{
  assert.throws(() => decodeImageDataUrl(''), /有效的图片数据/);
  assert.throws(() => decodeImageDataUrl('not-valid-base64!!!'), /编码格式无效/);
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const decoded = decodeImageDataUrl(tinyPng);
  assert.equal(decoded.ext, '.png');
  assert.ok(decoded.buffer.length > 0);
}

// 5. 带坐标 token 过滤：剔除音标/词性/URL，保留同一词在多处出现时的各自坐标框
{
  const line0 = '1. abandon /əˈbændən/ vt. to abandon completely';
  const lines = [{ text: line0 }];
  const tokens = [
    { text: 'abandon', lineIndex: 0, start: 3, end: 10, box: { x: 0.05, y: 0.1, w: 0.15, h: 0.08 } },
    { text: 'b', lineIndex: 0, start: 14, end: 15, box: { x: 0.22, y: 0.1, w: 0.02, h: 0.08 } },
    { text: 'vt', lineIndex: 0, start: 22, end: 24, box: { x: 0.30, y: 0.1, w: 0.04, h: 0.08 } },
    { text: 'to', lineIndex: 0, start: 26, end: 28, box: { x: 0.36, y: 0.1, w: 0.04, h: 0.08 } },
    { text: 'abandon', lineIndex: 0, start: 29, end: 36, box: { x: 0.42, y: 0.1, w: 0.15, h: 0.08 } },
    { text: 'completely', lineIndex: 0, start: 37, end: 47, box: { x: 0.60, y: 0.1, w: 0.20, h: 0.08 } },
  ];
  const boxes = extractBoxesFromOcr(lines, tokens);
  assert.deepEqual(boxes.map((b) => b.word), ['abandon', 'to', 'abandon', 'completely']);
  assert.equal(boxes[0].box.x, 0.05);
  assert.equal(boxes[2].box.x, 0.42);
}

// 6. 可视化框选纯逻辑（点击/框选多选/全选重框反取消/跨页去重汇总）
{
  const boxes = [
    { id: 0, word: 'abandon', box: { x: 0.05, y: 0.10, w: 0.18, h: 0.08 } },
    { id: 1, word: 'leave', box: { x: 0.40, y: 0.10, w: 0.12, h: 0.08 } },
    { id: 2, word: 'resilience', box: { x: 0.05, y: 0.35, w: 0.20, h: 0.08 } },
    { id: 3, word: 'recover', box: { x: 0.45, y: 0.35, w: 0.15, h: 0.08 } },
  ];

  // 左列框选只命中左列两个目标词，不命中右侧英文释义
  const leftHits = OcrSelect.findBoxesInRect(boxes, { x: 0.0, y: 0.0, w: 0.30, h: 0.60 });
  assert.deepEqual(leftHits, [0, 2]);

  // 首次框选 -> 批量选中
  const r1 = OcrSelect.applyMarqueeSelection(new Set(), leftHits, 'auto');
  assert.equal(r1.action, 'add');
  assert.deepEqual([...r1.next], [0, 2]);

  // 再次框选同一批已选中词 -> 自动取消
  const r2 = OcrSelect.applyMarqueeSelection(r1.next, leftHits, 'auto');
  assert.equal(r2.action, 'remove');
  assert.deepEqual([...r2.next], []);

  // 跨页去重汇总
  const pages = [
    { boxes, selectedIds: new Set([0, 2]) },
    { boxes: [{ id: 0, word: 'abandon', box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }, { id: 1, word: 'negotiate', box: { x: 0.1, y: 0.3, w: 0.1, h: 0.1 } }], selectedIds: new Set([0, 1]) },
  ];
  assert.deepEqual(OcrSelect.collectSelectedWords(pages), ['abandon', 'resilience', 'negotiate']);
}

// 7. 词表行尾音标、嵌套方括号、未闭合 IPA 方括号与 IPA 圆括号过滤
{
  const raw = `
    asylum [psalom]
    tone [taun]
    crescent [kres[o]nt]
    anguish [ærgw/l
    gloomy [alu:mi
    depict (dɪpɪkt)
    color (colour)
    hello [Note]
  `;
  const words = extractWordsFromText(raw);
  assert.deepEqual(words, [
    'asylum',
    'tone',
    'crescent',
    'anguish',
    'gloomy',
    'depict',
    'color',
    'colour',
    'hello',
    'note',
  ]);

  const lines = [
    { text: 'asylum [psalom]' },
    { text: 'crescent [kres[o]nt]' },
    { text: 'anguish [ærgw/l' },
    { text: 'depict (dɪpɪkt)' },
    { text: 'color (colour)' },
    { text: 'hello [Note]' },
  ];
  const tokens = [
    { text: 'asylum', lineIndex: 0, start: 0, end: 6, box: { x: 0.05, y: 0.05, w: 0.2, h: 0.05 } },
    { text: 'psalom', lineIndex: 0, start: 8, end: 14, box: { x: 0.3, y: 0.05, w: 0.2, h: 0.05 } },
    { text: 'crescent', lineIndex: 1, start: 0, end: 8, box: { x: 0.05, y: 0.15, w: 0.25, h: 0.05 } },
    { text: 'kres', lineIndex: 1, start: 10, end: 14, box: { x: 0.32, y: 0.15, w: 0.1, h: 0.05 } },
    { text: 'nt', lineIndex: 1, start: 17, end: 19, box: { x: 0.45, y: 0.15, w: 0.05, h: 0.05 } },
    { text: 'anguish', lineIndex: 2, start: 0, end: 7, box: { x: 0.05, y: 0.25, w: 0.2, h: 0.05 } },
    { text: 'rgw', lineIndex: 2, start: 10, end: 13, box: { x: 0.3, y: 0.25, w: 0.1, h: 0.05 } },
    { text: 'depict', lineIndex: 3, start: 0, end: 6, box: { x: 0.05, y: 0.35, w: 0.2, h: 0.05 } },
    { text: 'p', lineIndex: 3, start: 10, end: 11, box: { x: 0.3, y: 0.35, w: 0.05, h: 0.05 } },
    { text: 'color', lineIndex: 4, start: 0, end: 5, box: { x: 0.05, y: 0.45, w: 0.15, h: 0.05 } },
    { text: 'colour', lineIndex: 4, start: 7, end: 13, box: { x: 0.25, y: 0.45, w: 0.18, h: 0.05 } },
    { text: 'hello', lineIndex: 5, start: 0, end: 5, box: { x: 0.05, y: 0.55, w: 0.15, h: 0.05 } },
    { text: 'Note', lineIndex: 5, start: 7, end: 11, box: { x: 0.25, y: 0.55, w: 0.15, h: 0.05 } },
  ];
  const boxes = extractBoxesFromOcr(lines, tokens);
  assert.deepEqual(boxes.map((b) => b.word), ['asylum', 'crescent', 'anguish', 'depict', 'color', 'colour', 'hello', 'note']);
}

console.log('✓ test-ocr.mjs: all assertions passed');
