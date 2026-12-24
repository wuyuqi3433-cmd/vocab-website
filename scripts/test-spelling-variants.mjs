// 单元测试：英美拼写变体归一化、evaluateSpelling 判定、routes/quiz.js 干扰项与释义重叠过滤
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { canonicalSpelling, isSpellingVariant, spellingMatches } from '../client/src/lib/pure/spellingVariants.js';
import { evaluateSpelling } from '../client/src/lib/format.js';

const require = createRequire(import.meta.url);
const svCjs = require('../public/js/spelling-variants.js');
const quiz = require('../routes/quiz.js');
const { getConfusableRaw, confusableWords, meaningChunks, chunksOverlapAny, buildQuestion } = quiz._internal;

// 1. 正例：英美拼写变体必须互认（含屈折、连字符、复合变化）
const expectedMatches = [
  ['characterize', 'characterise'],
  ['characterizing', 'characterising'],
  ['characterization', 'characterisation'],
  ['epitomize', 'epitomise'],
  ['fertilize', 'fertilise'],
  ['industrialize', 'industrialise'],
  ['tantalize', 'tantalise'],
  ['organiser', 'organizer'],
  ['moisturise', 'moisturize'],
  ['vapourise', 'vaporize'],
  ['color', 'colour'],
  ['colors', 'colours'],
  ['behavioural', 'behavioral'],
  ['neighbourly', 'neighborly'],
  ['favouritism', 'favoritism'],
  ['misbehavior', 'misbehaviour'],
  ['center', 'centre'],
  ['self-centered', 'self-centred'],
  ['kilometer', 'kilometre'],
  ['theater', 'theatre'],
  ['analyze', 'analyse'],
  ['paralyzed', 'paralysed'],
  ['analog', 'analogue'],
  ['catalog', 'catalogue'],
  ['cataloguing', 'cataloging'],
  ['catalogued', 'cataloged'],
  ['defense', 'defence'],
  ['offense', 'offence'],
  ['pretense', 'pretence'],
  ['license', 'licence'],
  ['practice', 'practise'],
  ['practicing', 'practising'],
  ['traveler', 'traveller'],
  ['traveled', 'travelled'],
  ['traveling', 'travelling'],
  ['canceled', 'cancelled'],
  ['canceling', 'cancelling'],
  ['modeling', 'modelling'],
  ['labeled', 'labelled'],
  ['gray', 'grey'],
  ['mold', 'mould'],
  ['plow', 'plough'],
  ['aluminum', 'aluminium'],
  ['sulfur', 'sulphur'],
  ['skeptical', 'sceptical'],
  ['cozy', 'cosy'],
  ['pajamas', 'pyjamas'],
  ['donut', 'doughnut'],
  ['artifact', 'artefact'],
  ['aging', 'ageing'],
  ['judgment', 'judgement'],
  ['acknowledgment', 'acknowledgement'],
  ['fulfill', 'fulfil'],
  ['fulfillment', 'fulfilment'],
  ['enroll', 'enrol'],
  ['enrollment', 'enrolment'],
  ['installment', 'instalment'],
  ['maneuver', 'manoeuvre'],
  ['anemia', 'anaemia'],
  ['anaesthetise', 'anesthetize'],
  ['archeology', 'archaeology'],
  ['encyclopedia', 'encyclopaedia'],
  ['fetus', 'foetus'],
  ['yogurt', 'yoghurt'],
  ['ax', 'axe'],
  ['whiskey', 'whisky'],
  ['program', 'programme'],
  ['kilogram', 'kilogramme'],
  ['inquire', 'enquire'],
  ['inquiry', 'enquiry'],
  ['disk', 'disc'],
  ['advisor', 'adviser'],
  ['connection', 'connexion'],
  ['reflection', 'reflexion'],
  ['wagon', 'waggon'],
  ['barbecue', 'barbeque'],
  ['focused', 'focussed'],
  ['worshiped', 'worshipped'],
  ['benefited', 'benefitted'],
];

for (const [a, b] of expectedMatches) {
  assert.equal(isSpellingVariant(a, b), true, `expected variant match: ${a} <-> ${b}`);
  assert.equal(isSpellingVariant(b, a), true, `expected symmetric match: ${b} <-> ${a}`);
  assert.equal(spellingMatches(a, b), true, `expected spellingMatches: ${a} <-> ${b}`);
  assert.equal(svCjs.isSpellingVariant(a, b), true, `CJS mismatch: ${a} <-> ${b}`);
  assert.equal(svCjs.canonicalSpelling(a), canonicalSpelling(a), `CJS canon mismatch: ${a}`);
}

// 同一拼写不算变体，但算 spellingMatches
assert.equal(isSpellingVariant('characterize', 'characterize'), false);
assert.equal(spellingMatches('characterize', 'CHARACTERIZE'), true);

// 2. 反例：非法拼法或异义词绝对不能互认
const mustNotMatch = [
  ['surprise', 'surprize'],
  ['unsurprising', 'unsurprizing'],
  ['unrevised', 'unrevized'],
  ['unadvised', 'unadvized'],
  ['exercise', 'exercize'],
  ['advise', 'advize'],
  ['promise', 'promize'],
  ['revise', 'revize'],
  ['comprise', 'comprize'],
  ['despise', 'despize'],
  ['advertise', 'advertize'],
  ['enterprise', 'enterprize'],
  ['supervise', 'supervize'],
  ['televise', 'televize'],
  ['precise', 'precize'],
  ['improvise', 'improvize'],
  ['prize', 'prise'],
  ['capsize', 'capsise'],
  ['seize', 'seise'],
  ['downsize', 'downsise'],
  ['oversize', 'oversise'],
  ['resize', 'resise'],
  ['doctor', 'doctour'],
  ['actor', 'actour'],
  ['author', 'authour'],
  ['error', 'errour'],
  ['four', 'for'],
  ['our', 'or'],
  ['water', 'watre'],
  ['letter', 'lettre'],
  ['timber', 'timbre'],
  ['shoe', 'she'],
  ['poet', 'pet'],
  ['canoe', 'cane'],
  ['hoe', 'he'],
  ['woe', 'we'],
  ['advice', 'advise'],
  ['device', 'devise'],
  ['seller', 'seler'],
  ['patrolled', 'patroled'],
  ['controlled', 'controled'],
  ['tire', 'tyre'],
  ['check', 'cheque'],
  ['story', 'storey'],
  ['draft', 'draught'],
  ['curb', 'kerb'],
  ['ensure', 'insure'],
  ['adapt', 'adopt'],
  ['affect', 'effect'],
];

for (const [a, b] of mustNotMatch) {
  assert.equal(isSpellingVariant(a, b), false, `false positive variant: ${a} <-> ${b}`);
  assert.equal(spellingMatches(a, b), false, `false positive match: ${a} <-> ${b}`);
  assert.equal(svCjs.isSpellingVariant(a, b), false, `CJS false positive: ${a} <-> ${b}`);
}

// 3. evaluateSpelling（拼写/听写/词形变化）
assert.deepEqual(evaluateSpelling('characterize', 'characterize', 'spelling'), {
  correct: true, exact: true, variantMatched: false, near: false,
});
assert.deepEqual(evaluateSpelling('characterise', 'characterize', 'spelling'), {
  correct: true, exact: false, variantMatched: true, near: false,
});
assert.deepEqual(evaluateSpelling('characterise', 'characterize', 'listening'), {
  correct: true, exact: false, variantMatched: true, near: false,
});
assert.deepEqual(evaluateSpelling('colouring', 'coloring', 'wordform'), {
  correct: true, exact: false, variantMatched: true, near: false,
});
// 英式拼写基础上再打错 1 个字母 → 算 near（而非 wrong）
const nearUk = evaluateSpelling('charactarise', 'characterize', 'spelling');
assert.equal(nearUk.correct, false);
assert.equal(nearUk.near, true);
// 非法拼法 surprize → 不判满分对
assert.equal(evaluateSpelling('surprize', 'surprise', 'spelling').correct, false);
// 错词形 importance vs important → 不判对也不判 near
const wrongWf = evaluateSpelling('importance', 'important', 'wordform');
assert.equal(wrongWf.correct, false);
assert.equal(wrongWf.near, false);

// 4. routes/quiz.js：此前穿透的 7 对词（双向共 14 词）confusableWords 不得包含对应变体
const leakedPairs = [
  ['characterize', 'characterise'],
  ['epitomize', 'epitomise'],
  ['fertilize', 'fertilise'],
  ['industrialize', 'industrialise'],
  ['tantalize', 'tantalise'],
  ['anemia', 'anaemia'],
  ['misbehavior', 'misbehaviour'],
];
for (const [a, b] of leakedPairs) {
  const candsA = confusableWords(a, 50, []);
  const candsB = confusableWords(b, 50, []);
  assert.equal(candsA.includes(b), false, `confusableWords(${a}) leaked ${b}`);
  assert.equal(candsB.includes(a), false, `confusableWords(${b}) leaked ${a}`);
}

// 5. meaningChunks 括号剥离：能识别此前因中文括号注释漏检的 3 对释义重叠
assert.equal(
  chunksOverlapAny(
    meaningChunks('v. 使（国家、地区或经济）工业化；使工业化；（国家、地区或经济）实现工业化'),
    meaningChunks('v. （使）工业化')
  ),
  true,
  'industrialise/industrialize chunks should overlap'
);
assert.equal(
  chunksOverlapAny(
    meaningChunks('v. 使…受精；使…受孕；施肥于；给…施肥；使…肥沃；促进…生长'),
    meaningChunks('vt. （生物）使受精；（农业）给土地或作物施肥；使肥沃')
  ),
  true,
  'fertilise/fertilize chunks should overlap'
);
assert.equal(
  chunksOverlapAny(
    meaningChunks('n. 贫血（症）；无活力；脸色苍白'),
    meaningChunks('n. （医学）贫血；贫血症；缺乏活力；无生气')
  ),
  true,
  'anaemia/anemia chunks should overlap'
);

// 6. 回归保护：真正有辨析价值的易混淆词（adapt <-> adopt）仍保留在 getConfusableRaw 中
const adaptRaw = getConfusableRaw('adapt', 'adapt').map((r) => r.h);
assert.equal(adaptRaw.includes('adopt'), true, `expected adopt in confusable raw for adapt, got: ${adaptRaw.slice(0, 10)}`);

// 7. 实测 characterize（word_id=128）连续生成 30 次 choice_word / choice_cn，绝不出现 characterise
for (let i = 0; i < 30; i++) {
  const qw = buildQuestion({ card_id: 128, headword: 'characterize', repetitions: 5 }, 'choice_word');
  assert.ok(qw, 'choice_word should be built for characterize');
  assert.equal(qw.options.length, 4);
  assert.equal(qw.options.includes('characterise'), false, `choice_word leaked characterise: ${qw.options.join(', ')}`);

  const qc = buildQuestion({ card_id: 128, headword: 'characterize', repetitions: 5 }, 'choice_cn');
  assert.ok(qc, 'choice_cn should be built for characterize');
  assert.equal(qc.options.length, 4);
}

console.log('✅ ALL_SPELLING_VARIANT_AND_QUIZ_TESTS_OK');
