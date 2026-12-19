import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cleanTranslation } = require('./translation-clean.js');

const opts = {
  strictPOS: true,
  dropArchaicWhenRich: true,
  maxSensesPerPos: 7,
  maxLineLen: 68,
};

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

test('full-width parens do not split or truncate done', () => {
  const raw = [
    'adj. 完成的；煮熟的；不再发生的；为社会所接受的，得体的；筋疲力尽的',
    'int. 行，好',
    'v. 做（do 的过去分词形式）',
    '【名】 （Done）（美、英、罗马尼亚）多恩（人名）',
  ].join('\n');
  const out = cleanTranslation(raw, opts);
  assert.ok(!out.includes('（西'), `unexpected truncation: ${out}`);
  assert.ok(!out.includes('人名'), `person leaked: ${out}`);
  assert.ok(!out.includes('do 的过去分词'), `english paren leaked: ${out}`);
  assert.ok(out.includes('adj. 完成的'));
  assert.ok(out.includes('int. 行'));
  assert.ok(out.includes('v. 做'));
});

test('broadband strips overly long encyclopedic parens', () => {
  const raw = 'n. 宽带，宽频（利用较宽的频率范围同时传送数据的高速互联网接入方式或服务）；宽频带\nadj. 宽频带的（与宽带通信、高速互联网或宽频带传输有关）';
  const out = cleanTranslation(raw, opts);
  assert.ok(!out.includes('利用较宽的频率范围'), out);
  assert.ok(!out.includes('高速互联网或宽频带传输有关'), out);
  assert.ok(out.includes('宽带') && out.includes('宽频'), out);
  assert.ok(out.includes('adj. 宽频带的'), out);
});

test('person rows filtered for persian, playa, alert', () => {
  const persian = cleanTranslation('n. （Persian）波斯（或伊朗）人；（古）波斯语；波斯猫\nadj. （Persian）波斯（或伊朗）的\nn. （Persian）（美、伊朗）比西尔让（人名）', opts);
  assert.ok(!persian.includes('人名') && !persian.includes('比西尔让') && !persian.includes('Persian'), persian);
  assert.ok(persian.includes('波斯猫') && persian.includes('adj.'), persian);

  const playa = cleanTranslation('n. 干荒盆地（尤指沙漠盆地）；（美国的）干盐湖\nn. （Playa）（美）普拉亚（人名）', opts);
  assert.ok(!playa.includes('普拉亚') && !playa.includes('人名'), playa);
  assert.ok(playa.includes('干荒盆地') && playa.includes('干盐湖'), playa);

  const alert = cleanTranslation('adj. 警惕的，警觉的\n【名】 （Alert）（美、德、俄、西、印）阿莱尔特（人名）', opts);
  assert.ok(!alert.includes('阿莱尔特') && !alert.includes('人名'), alert);
});

test('english parens and stray < stripped while keeping uppercase acronyms', () => {
  const heavenly = cleanTranslation('adj. 天国的，神圣的；天空的，天上的（如 heavenly body 天体）；<非正式>极美好的，令人愉快的\nadv. <非正式>极其，无比', opts);
  assert.ok(!heavenly.includes('heavenly body') && !heavenly.includes('<'), heavenly);
  assert.ok(heavenly.includes('天国的') && heavenly.includes('极美好的') && heavenly.includes('adv. 极其'), heavenly);

  const inward = cleanTranslation('adj. 内心的，精神的；向内的 <\nadv. 向内 (=inwards)；向自己', opts);
  assert.ok(!inward.includes('<') && !inward.includes('inwards'), inward);
  assert.ok(inward.includes('向内'), inward);

  const dorm = cleanTranslation('n. (itory)［美］［口］宿舍\nn. 宿舍（=dormitory）', opts);
  assert.ok(!dorm.includes('itory') && !dorm.includes('dormitory') && !dorm.includes('［美］'), dorm);
  assert.equal(dorm, 'n. 宿舍');

  const dna = cleanTranslation('n. 脱氧核糖核酸(DNA)；遗传物质(UV)', opts);
  assert.ok(dna.includes('(DNA)') && dna.includes('(UV)'), dna);
});

test('broken unmatched parens and trailing English fragments cleaned', () => {
  assert.equal(cleanTranslation('v. 再制定 again)', opts), 'v. 再制定');
  assert.equal(cleanTranslation('v. 重铸；更换演员)', opts), 'v. 重铸；更换演员');
  assert.equal(cleanTranslation('adj. 光明正大的 and open)', opts), 'adj. 光明正大的');
  assert.equal(cleanTranslation('adj. 灰色的；苍白的；especially deadly pale)', opts), 'adj. 灰色的；苍白的');
  assert.equal(cleanTranslation('n. 电子 of an atom and that by its movement causes an electric current in metal)', opts), 'n. 电子');
  assert.equal(cleanTranslation('n. 起重机 A <；鹤', opts), 'n. 起重机；鹤');

  const apropos = cleanTranslation('adv. 恰好地，适当地；apropos of nothing：毫无来由地，凭空地\nprep. （正式）关于，至于', opts);
  assert.ok(!apropos.includes('apropos of nothing'), apropos);
  assert.ok(apropos.includes('恰好地') && apropos.includes('prep.'), apropos);
});

test('archaic drop and length cap work on track', () => {
  const raw = [
    'n. 小道，小径；踪迹，足迹，车辙；（铁路的）轨道；（窗帘、推拉门等的）滑竿，滑轨；<美>（火车站的）站台；赛道，跑道；（移动的）路径，方向；（唱片或光盘等上的）歌曲，曲子；音轨，声道；（推土机等的）履带；径赛运动，田径运动',
    'v. 追查，追踪；跟踪；记录……的进展；跟踪摄影，移动摄影；<美>把（学生）按能力分班；<美>留下（脏）足迹；从岸上拉（独木舟）前进',
  ].join('\n');
  const out = cleanTranslation(raw, opts);
  const [nLine, vLine] = out.split('\n');
  assert.ok(nLine.length <= 68, `nLine too long (${nLine.length}): ${nLine}`);
  assert.ok(vLine.length <= 68, `vLine too long (${vLine.length}): ${vLine}`);
  assert.ok(nLine.includes('小道') && nLine.includes('足迹') && nLine.includes('轨道'), nLine);

  const arch = cleanTranslation('v. 变宽容；变温和；<旧>使变温和，减轻', opts);
  assert.ok(!arch.includes('减轻'), arch);
  assert.ok(arch.includes('变宽容') && arch.includes('变温和'), arch);

  const angleTag = cleanTranslation('n. 微风；<英；非正式>骚动；<美，非正式>小菜一碟', opts);
  assert.ok(!angleTag.includes('非正式') && !angleTag.includes('<'), angleTag);
  assert.ok(angleTag.includes('骚动') && angleTag.includes('小菜一碟'), angleTag);
});

test('strict POS preservation prevents mis-migration', () => {
  assert.equal(cleanTranslation('n. 目的；意图', opts), 'n. 目的；意图');
  assert.equal(cleanTranslation('n. 目的地；终点', opts), 'n. 目的地；终点');
  assert.equal(cleanTranslation('adj. 潮湿的\nn. 潮湿；湿气', opts), 'adj. 潮湿的\nn. 潮湿；湿气');
});

console.log(`\nAll ${passed} translation-clean tests passed.`);
