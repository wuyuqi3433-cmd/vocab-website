import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { extractWordsFromText } = require('../server/ocr-extract');
const { decodeImageDataUrl } = require('../server/ocr');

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

console.log('✓ test-ocr.mjs: all assertions passed');
