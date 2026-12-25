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

test('duplicate, compound and alias POS markers cleaned', () => {
  assert.equal(cleanTranslation('n. n. 蒙太奇；混合画；拼集的照片', opts), 'n. 蒙太奇；混合画；拼集的照片');
  const scruple = cleanTranslation('n. n. 顾虑；踌躇；微量\nv. vt. 对…有顾虑；踌躇；vi. （因道德原因）有顾忌', opts);
  assert.ok(!scruple.includes('n. n.') && !scruple.includes('vt.') && !scruple.includes('vi.'), scruple);
  assert.ok(scruple.includes('n. 顾虑') && scruple.includes('v. 对…有顾虑') && scruple.includes('有顾忌'), scruple);

  const gather = cleanTranslation('vt.&vi. 聚集，召集；收集', opts);
  assert.ok(!gather.includes('&') && !gather.includes('vi.'), gather);
  assert.ok(gather.startsWith('vt. ') || gather.startsWith('v. '), gather);

  const gatherSpaced = cleanTranslation('vt. &vi. 聚集；召集；收集', opts);
  assert.ok(!gatherSpaced.includes('&') && !gatherSpaced.includes('vi.'), gatherSpaced);

  assert.equal(cleanTranslation('vi. vi. 抽噎\nn. n. 鼻涕', opts), 'vi. 抽噎\nn. 鼻涕');
  assert.equal(cleanTranslation('v. vt. 使变成灰黄色', opts), 'v. 使变成灰黄色');
  assert.equal(cleanTranslation('pronoun. 属于自己的；特有的', opts), 'pron. 属于自己的；特有的');
  assert.equal(cleanTranslation('inter. 天哪；哎呀', opts), 'int. 天哪；哎呀');

  const friendly = cleanTranslation('cn. 友谊赛\nn. 友善；友谊赛', opts);
  assert.equal(friendly, 'n. 友谊赛；友善');
});

test('inline 【名】 rows dropped after POS prefix', () => {
  const stark = cleanTranslation('adj. 荒凉的；明显的\nn. 【名】（俄、罗）斯塔尔克；（德）施塔克', opts);
  assert.ok(!stark.includes('【名】') && !stark.includes('斯塔尔克'), stark);
  assert.equal(stark, 'adj. 荒凉的；明显的');
});

test('HTML entities, fullwidth angle brackets and truncated tags cleaned', () => {
  const nigh = cleanTranslation('vi. 靠近\nadj. 接近的；&lt；方&gt；直接的；在附近的\nadv. &lt；旧，文&gt；几乎；接近', opts);
  assert.ok(!/[<>〈〉&]/.test(nigh), nigh);
  assert.ok(nigh.includes('直接的') && nigh.includes('几乎'), nigh);

  const devious = cleanTranslation('adj. 狡诈的；弯曲的；〈旧，书面〉偏僻的', opts);
  assert.ok(!/[〈〉]/.test(devious) && !devious.includes('偏僻的'), devious);
  assert.ok(devious.includes('狡诈的') && devious.includes('弯曲的'), devious);

  const deviousTrunc = cleanTranslation('adj. 狡诈的；弯曲的；〈旧', opts);
  assert.ok(!/[〈〉]/.test(deviousTrunc) && deviousTrunc === 'adj. 狡诈的；弯曲的', deviousTrunc);

  const writer = cleanTranslation('n. 作家；作者；〈英', opts);
  assert.ok(!/[〈〉]/.test(writer) && writer === 'n. 作家；作者', writer);

  const posse = cleanTranslation('n. 〈非正式〉一群；一队；〈旧时／法律〉民防团', opts);
  assert.ok(!/[〈〉]/.test(posse) && !posse.includes('民防团'), posse);
  assert.ok(posse.includes('一群') && posse.includes('一队'), posse);
});

test('mixed parens, tilde placeholders and corner brackets cleaned', () => {
  const west = cleanTranslation('n. 西；西方国家（the West)；西首位置的人', opts);
  assert.ok(!west.includes('the West') && !west.includes('（the'), west);
  assert.ok(west.includes('西') && west.includes('西方国家'), west);

  const plough = cleanTranslation('n. 犁；北斗七星（the Plough)', opts);
  assert.ok(!plough.includes('the Plough'), plough);
  assert.ok(plough.includes('北斗七星'), plough);

  const cock = cleanTranslation('v. 竖起；破坏~ sth.；歪戴（帽子）', opts);
  assert.ok(!cock.includes('~') && !cock.includes('sth'), cock);
  assert.ok(cock.includes('破坏'), cock);

  assert.equal(cleanTranslation('n. 〔气体；液体的〕对流；传送', opts), 'n. （气体；液体的）对流；传送');
  assert.equal(cleanTranslation('n. 〔昆虫的〕幼虫；幼体', opts), 'n. （昆虫的）幼虫；幼体');
});

test('transliteration and surname leaks filtered without false positives', () => {
  assert.equal(cleanTranslation('n. 农夫；农民；法尔梅（法）；法梅尔（西）', opts), 'n. 农夫；农民');
  assert.equal(cleanTranslation('n. 老虎；可译作泰格（英）；蒂热（法）；蒂格（瑞典）', opts), 'n. 老虎');
  assert.equal(cleanTranslation('n. 鼓手；德吕梅（法）；德鲁默（英）', opts), 'n. 鼓手');
  assert.equal(cleanTranslation('n. 可音译为丹克（英）或东克（匈）', opts), '');
  assert.equal(cleanTranslation('n. 耳垂；（德、喀）洛贝', opts), 'n. 耳垂');
  assert.equal(cleanTranslation('n. 自行车；Bike（土、土库、塞）比克', opts), 'n. 自行车');
  assert.equal(cleanTranslation('n. 混合；梅德莱（葡）', opts), 'n. 混合');
  assert.equal(cleanTranslation('n. 舵；埃尔姆（法）；黑尔姆（德、匈、捷）', opts), 'n. 舵');
  assert.equal(cleanTranslation('n. 火盆；铜匠；可音译为布雷热；布拉齐尔；布拉齐耶', opts), 'n. 火盆；铜匠');
  assert.equal(cleanTranslation('n. 锯齿山脊；亦译（意、西）谢拉；（英）西拉；代表字母 S 的代码词', opts), 'n. 锯齿山脊；代表字母 S 的代码词');
  assert.equal(cleanTranslation('n. 慢跑；〈旧〉流浪汉；常译“坎特”；西班牙语；意大利语；瑞典语中亦译“坎特尔”', opts), 'n. 慢跑；流浪汉');

  // 防误杀守卫
  assert.equal(cleanTranslation('n. 解决方法；治疗（法）；药品', opts), 'n. 解决方法；治疗（法）；药品');
  assert.equal(cleanTranslation('n. 周年纪念（日）', opts), 'n. 周年纪念（日）');
  assert.equal(cleanTranslation('n. 夸张（法）', opts), 'n. 夸张（法）');
  assert.equal(cleanTranslation('n. 速记（法）；简略的表达方式', opts), 'n. 速记（法）；简略的表达方式');
  assert.equal(cleanTranslation('n. 微积分；演算（法）；结石', opts), 'n. 微积分；演算（法）；结石');
  assert.equal(cleanTranslation('n. （法）公证人；公证员', opts), 'n. （法）公证人；公证员');
  assert.equal(cleanTranslation('n. （旧时的）马车；（火车）车厢', opts), 'n. （旧时的）马车；（火车）车厢');
  assert.equal(cleanTranslation('n. 讨论会；（古罗马）公共集会场所', opts), 'n. 讨论会；（古罗马）公共集会场所');
  assert.equal(cleanTranslation('n. 质量；（管子、枪炮的）口径', opts), 'n. 质量；（管子、枪炮的）口径');
  assert.equal(cleanTranslation('v. 为…提供铺位；（英式，非正式）逃课', opts), 'v. 为…提供铺位；（英式，非正式）逃课');
  assert.equal(cleanTranslation('adj. 令人振奋的；（建筑、工程）支撑的', opts), 'adj. 令人振奋的；（建筑、工程）支撑的');
  assert.equal(cleanTranslation('adj. （体制、活动、角色）参与式的', opts), 'adj. （体制、活动、角色）参与式的');
  assert.equal(cleanTranslation('n. （农奴，奴隶的）解放', opts), 'n. （农奴，奴隶的）解放');
  assert.equal(cleanTranslation('adj. 基本的；（历史、哲学）四大要素的（土、水、气、火）', opts), 'adj. 基本的；（历史、哲学）四大要素的（土、水、气、火）');
});

test('posless duplicate and numbered encyclopedia lines dropped', () => {
  const anarchist = cleanTranslation('n. 无政府主义者\n无政府主义的\nadj. 无政府主义的', opts);
  assert.equal(anarchist, 'n. 无政府主义者\nadj. 无政府主义的');

  const sue = cleanTranslation('1. 起诉；控告：向法庭提起诉讼。\nv. 控诉；控告；提起诉讼', opts);
  assert.equal(sue, 'v. 控诉；控告；提起诉讼');
});

console.log(`\nAll ${passed} translation-clean tests passed.`);
