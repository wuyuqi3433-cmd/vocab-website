import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseExtra,
  parseExamples,
  parseRelated,
  parseFullDetails,
  isRealSentence,
  normalizeExample,
} = require('./youdao-extra.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

test('isRealSentence rejects ellipsis, short phrases and JSON artifacts', () => {
  assert.equal(isRealSentence('...his metamorphosis from a Republican to a Democrat.'), false);
  assert.equal(isRealSentence('…a photo montage of stars.'), false);
  assert.equal(isRealSentence('a cellular network'), false);
  assert.equal(isRealSentence('Avoid {COLLOINEXA} before bedtime.'), false);
  assert.equal(isRealSentence('The war brought massive devastation.'), true);
  assert.equal(isRealSentence('She asked him, "Are you sure?"'), true);
});

test('normalizeExample cleans entities, checks CJK and target word', () => {
  const ok = normalizeExample(
    'The war&nbsp;brought massive <b>devastation</b> (= destruction) to the region .',
    '战争给该地区造成了巨大的&amp;破坏。',
    'devastation',
  );
  assert.ok(ok);
  assert.equal(ok.sentence, 'The war brought massive devastation to the region.');
  assert.equal(ok.sentence_cn, '战争给该地区造成了巨大的&破坏。');

  // 英文含中文或无中译或不含目标词都应返回 null
  assert.equal(normalizeExample('He likes 苹果 very much indeed.', '他很喜欢苹果。', 'apple'), null);
  assert.equal(normalizeExample('The war brought massive devastation.', 'no chinese here', 'devastation'), null);
  assert.equal(normalizeExample('The cat sat on the quiet mat.', '猫坐在安静的垫子上。', 'devastation'), null);
});

test('parseExamples filters collins fragments, prefers clean collins, deduplicates, limits 3', () => {
  const mock = {
    collins: {
      collins_entries: [{
        entries: {
          entry: [{
            tran_entry: [{
              exam_sents: {
                sent: [
                  { eng_sent: '...massive devastation across the region.', chn_sent: '……巨大的破坏。' },
                  { eng_sent: 'The war brought massive devastation and loss of life.', chn_sent: '战争造成了巨大破坏和生命损失。' },
                ],
              },
            }],
          }],
        },
      }],
    },
    blng_sents_part: {
      'sentence-pair': [
        { sentence: 'The war brought massive devastation and loss of life.', 'sentence-translation': '重复句应去重。' },
        { sentence: 'The President visited the area to see the devastation at first hand.', 'sentence-translation': '总统亲临该地区视察破坏情况。' },
        { sentence: 'It is a scene of complete devastation after the storm.', 'sentence-translation': '暴风雨后这里一片满目疮痍。' },
        { sentence: 'Scientists measured the devastation across five coastal towns yesterday.', 'sentence-translation': '科学家昨天测量了五个沿海城镇的受损情况。' },
      ],
    },
  };
  const exs = parseExamples(mock, 'devastation', 3);
  assert.equal(exs.length, 3);
  assert.equal(exs[0].sentence, 'The war brought massive devastation and loss of life.');
  assert.ok(exs.every((e) => !e.sentence.startsWith('...')));
});

test('parseExamples falls back to maxWords=48 when all sentences exceed 35 words', () => {
  const longEn = 'In this very long academic report published last year, the committee carefully examined how massive devastation continued affecting local infrastructure, schools, hospitals, farms, bridges, roads, and water systems throughout the northern mountain provinces during the harsh winter recovery period.';
  const wc = longEn.split(/\s+/).length;
  assert.ok(wc > 35 && wc <= 48, `wc=${wc}`);
  const mock = {
    blng_sents_part: {
      'sentence-pair': [{ sentence: longEn, 'sentence-translation': '这份报告详细考察了巨大破坏如何持续影响基础设施。' }],
    },
  };
  const exs = parseExamples(mock, 'devastation', 3);
  assert.equal(exs.length, 1);
  assert.equal(exs[0].sentence, longEn);
});

test('parseRelated normalizes pos, cleans tran, filters self/invalid/empty and deduplicates', () => {
  const mock = {
    syno: {
      synos: [
        { syno: { pos: 'n.', ws: [{ w: 'Demolition' }, { w: 'devastation' }, { w: 'disruption' }, { w: 'bad@word' }], tran: '[机] 毁坏，荒废' } },
        { syno: { pos: 'a.', ws: [{ w: 'demolition' }, { w: 'ruin' }], tran: '破败的' } },
        { syno: { pos: 'n.', ws: [{ w: 'emptytran' }], tran: '   ' } },
      ],
    },
    rel_word: {
      rels: [
        { rel: { pos: 'v.', words: [{ word: 'devastating', tran: ' 摧毁（devastate的ing形式）；毁坏' }, { word: 'devastation', tran: '自己' }] } },
        { rel: { pos: 'ad.', words: [{ word: 'devastatingly', tran: '毁灭性地，严重地' }, { word: 'two words', tran: '应排除' }] } },
        { rel: { pos: '[化学]', words: [{ word: 'devastate', tran: '毁灭；毁坏' }] } },
      ],
    },
  };
  const rel = parseRelated(mock, 'devastation');
  const byKey = new Map(rel.map((r) => [`${r.kind}:${r.word}`, r]));

  assert.equal(byKey.get('synonym:demolition')?.pos, 'n');
  assert.equal(byKey.get('synonym:demolition')?.tran, '毁坏；荒废');
  assert.equal(byKey.get('synonym:ruin')?.pos, 'adj');
  assert.equal(byKey.has('synonym:devastation'), false);
  assert.equal(byKey.has('synonym:bad@word'), false);
  assert.equal(byKey.has('synonym:emptytran'), false);

  assert.equal(byKey.get('relative:devastating')?.pos, 'v');
  assert.equal(byKey.get('relative:devastating')?.tran, '摧毁；毁坏');
  assert.equal(byKey.get('relative:devastatingly')?.pos, 'adv');
  assert.equal(byKey.get('relative:devastatingly')?.tran, '毁灭性地；严重地');
  assert.equal(byKey.get('relative:devastate')?.pos, '');
  assert.equal(byKey.has('relative:devastation'), false);
  assert.equal(byKey.has('relative:two words'), false);
});

test('parseExtra remains backward compatible and parseFullDetails includes all fields', () => {
  const mock = {
    phrs: { phrs: [{ phr: { headword: { l: { i: 'cause devastation' } }, trs: [{ tr: { l: { i: '[法] 造成破坏' } } }] } }] },
    etym: { etyms: { zh: [{ value: '来自拉丁语 <b>devastare</b>。' }] } },
    blng_sents_part: {
      'sentence-pair': [{ sentence: 'The flood caused widespread devastation in the valley.', 'sentence-translation': '洪水在山谷造成了广泛破坏。' }],
    },
    syno: { synos: [{ syno: { pos: 'n.', ws: [{ w: 'destruction' }], tran: '破坏' } }] },
  };
  const extra = parseExtra(mock);
  assert.deepEqual(Object.keys(extra).sort(), ['etymology', 'phrases']);
  assert.equal(extra.phrases[0].p, 'cause devastation');
  assert.equal(extra.phrases[0].t, '造成破坏');
  assert.equal(extra.etymology, '来自拉丁语 devastare 。');

  const full = parseFullDetails(mock, 'devastation');
  assert.equal(full.examples.length, 1);
  assert.equal(full.related.length, 1);
  assert.equal(full.phrases.length, 1);
  assert.ok(full.etymology.includes('devastare'));
});

console.log(`\nAll ${passed} youdao-extra tests passed.`);
