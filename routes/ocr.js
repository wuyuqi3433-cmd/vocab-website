const express = require('express');
const db = require('../server/db');
const { decodeImageDataUrl, recognizeImageBuffer } = require('../server/ocr');
const { extractWordsFromText, extractBoxesFromOcr } = require('../server/ocr-extract');

const router = express.Router();

const dictLookupStmt = db.prepare(`
  SELECT translation FROM dictionary_cn WHERE headword = @w
  UNION ALL
  SELECT d.translation FROM lemmas l JOIN dictionary_cn d ON d.headword = l.lemma WHERE l.form = @w
  LIMIT 1
`);

const existingWordStmt = db.prepare(`
  SELECT 1 AS ok FROM words WHERE headword = ? LIMIT 1
`);

function firstMeaning(translation) {
  if (!translation) return '';
  return String(translation).split(/\r?\n/)[0].trim().slice(0, 60);
}

function lookupWordMeta(word, cache) {
  if (cache.has(word)) return cache.get(word);
  const row = dictLookupStmt.get({ w: word });
  const meta = {
    in_dict: Boolean(row) || Boolean(existingWordStmt.get(word)),
    translation: row ? firstMeaning(row.translation) : '',
  };
  cache.set(word, meta);
  return meta;
}

// POST /api/ocr/words
// body: { image: "data:image/...;base64,..." } 或 { images: ["data:...", ...] }（最多 10 张）
router.post('/ocr/words', async (req, res) => {
  try {
    const rawList = Array.isArray(req.body?.images)
      ? req.body.images
      : (typeof req.body?.image === 'string' ? [req.body.image] : []);

    if (!rawList.length) {
      return res.status(400).json({ error: '请上传至少一张图片' });
    }
    if (rawList.length > 10) {
      return res.status(400).json({ error: '单次最多同时识别 10 张图片' });
    }

    const decoded = rawList.map((item) => decodeImageDataUrl(item));
    const rawTexts = [];
    const seen = new Set();
    const words = [];
    const metaCache = new Map();
    const imageResults = [];

    for (let i = 0; i < decoded.length; i++) {
      const { buffer, ext } = decoded[i];
      const ocr = await recognizeImageBuffer(buffer, ext);
      if (ocr.rawText) rawTexts.push(ocr.rawText);

      const rawBoxes = extractBoxesFromOcr(ocr.lines, ocr.tokens);
      const boxes = rawBoxes.map((b) => {
        const meta = lookupWordMeta(b.word, metaCache);
        return {
          ...b,
          in_dict: meta.in_dict,
          translation: meta.translation,
        };
      });

      const imgWords = boxes.length
        ? [...new Set(boxes.map((b) => b.word))]
        : extractWordsFromText(ocr.rawText);

      for (const w of imgWords) {
        if (!seen.has(w)) {
          seen.add(w);
          words.push(w);
        }
      }

      imageResults.push({
        index: i,
        raw_text: ocr.rawText,
        boxes,
        words: imgWords,
      });
    }

    const items = words.map((w) => {
      const meta = lookupWordMeta(w, metaCache);
      return {
        word: w,
        in_dict: meta.in_dict,
        translation: meta.translation,
      };
    });

    const inDictCount = items.filter((i) => i.in_dict).length;
    res.json({
      words,
      items,
      boxes: imageResults.length === 1 ? imageResults[0].boxes : imageResults.flatMap((r) => r.boxes),
      images: imageResults,
      raw_text: rawTexts.join('\n---\n'),
      stats: {
        images: decoded.length,
        total: words.length,
        boxes: imageResults.reduce((s, r) => s + r.boxes.length, 0),
        in_dict: inDictCount,
        unknown: words.length - inDictCount,
      },
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || '图片识别失败' });
  }
});

module.exports = router;
