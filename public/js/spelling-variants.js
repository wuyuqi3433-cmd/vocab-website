// 英美拼写变体归一化纯函数：供服务端出题过滤（routes/quiz.js）与旧版前端（public/js/app.js）复用。
// 独立成 classic script，挂 window.SpellingVariants；同时兼容 CommonJS，便于 Node 直测。
(function (root) {
  'use strict';

  // 精确特例表（英式 -> 美式）；明确排除 tire/tyre、check/cheque、story/storey、draft/draught、
  // curb/kerb、advice/advise、device/devise、ensure/insure 等异义词对。
  var EXACT_MAP = new Map([
    ['practise', 'practice'], ['practises', 'practices'], ['practised', 'practiced'], ['practising', 'practicing'],
    ['grey', 'gray'], ['greys', 'grays'], ['greyed', 'grayed'], ['greying', 'graying'], ['greyish', 'grayish'], ['greyness', 'grayness'],
    ['mould', 'mold'], ['moulds', 'molds'], ['moulded', 'molded'], ['moulding', 'molding'], ['mouldings', 'moldings'], ['mouldy', 'moldy'],
    ['plough', 'plow'], ['ploughs', 'plows'], ['ploughed', 'plowed'], ['ploughing', 'plowing'], ['ploughman', 'plowman'], ['ploughshare', 'plowshare'],
    ['smoulder', 'smolder'], ['smoulders', 'smolders'], ['smouldered', 'smoldered'], ['smouldering', 'smoldering'],
    ['moult', 'molt'], ['moults', 'molts'], ['moulted', 'molted'], ['moulting', 'molting'],
    ['aluminium', 'aluminum'],
    ['sulphur', 'sulfur'], ['sulphuric', 'sulfuric'], ['sulphate', 'sulfate'], ['sulphates', 'sulfates'], ['sulphide', 'sulfide'], ['sulphides', 'sulfides'], ['sulphurous', 'sulfurous'],
    ['sceptic', 'skeptic'], ['sceptics', 'skeptics'], ['sceptical', 'skeptical'], ['sceptically', 'skeptically'], ['scepticism', 'skepticism'],
    ['cosy', 'cozy'], ['cosily', 'cozily'], ['cosiness', 'coziness'], ['cosier', 'cozier'], ['cosiest', 'coziest'],
    ['pyjama', 'pajama'], ['pyjamas', 'pajamas'],
    ['doughnut', 'donut'], ['doughnuts', 'donuts'],
    ['artefact', 'artifact'], ['artefacts', 'artifacts'],
    ['ageing', 'aging'],
    ['judgement', 'judgment'], ['judgements', 'judgments'], ['judgemental', 'judgmental'], ['misjudgement', 'misjudgment'], ['misjudgements', 'misjudgments'], ['prejudgement', 'prejudgment'],
    ['acknowledgement', 'acknowledgment'], ['acknowledgements', 'acknowledgments'],
    ['abridgement', 'abridgment'], ['abridgements', 'abridgments'], ['lodgement', 'lodgment'],
    ['aeroplane', 'airplane'], ['aeroplanes', 'airplanes'],
    ['moustache', 'mustache'], ['moustaches', 'mustaches'], ['moustached', 'mustached'],
    ['omelette', 'omelet'], ['omelettes', 'omelets'],
    ['speciality', 'specialty'], ['specialities', 'specialties'],
    ['jewellery', 'jewelry'],
    ['woollen', 'woolen'], ['woollens', 'woolens'],
    ['marvellous', 'marvelous'], ['marvellously', 'marvelously'],
    ['yoghurt', 'yogurt'], ['yoghurts', 'yogurts'], ['yoghourt', 'yogurt'],
    ['axe', 'ax'],
    ['whisky', 'whiskey'], ['whiskies', 'whiskeys'],
    ['phoney', 'phony'], ['phoneys', 'phonies'],
    ['syphon', 'siphon'], ['syphons', 'siphons'], ['syphoned', 'siphoned'], ['syphoning', 'siphoning'],
    ['cypher', 'cipher'], ['cyphers', 'ciphers'], ['cyphered', 'ciphered'], ['cyphering', 'ciphering'],
    ['liquorice', 'licorice'],
    ['mollusc', 'mollusk'], ['molluscs', 'mollusks'],
    ['verandah', 'veranda'], ['verandahs', 'verandas'],
    ['programme', 'program'], ['programmes', 'programs'], ['programed', 'programmed'], ['programing', 'programming'],
    ['gramme', 'gram'], ['grammes', 'grams'], ['kilogramme', 'kilogram'], ['kilogrammes', 'kilograms'], ['milligramme', 'milligram'], ['milligrammes', 'milligrams'], ['centigramme', 'centigram'], ['centigrammes', 'centigrams'],
    ['enquire', 'inquire'], ['enquires', 'inquires'], ['enquired', 'inquired'], ['enquiring', 'inquiring'], ['enquiry', 'inquiry'], ['enquiries', 'inquiries'],
    ['disc', 'disk'], ['discs', 'disks'],
    ['adviser', 'advisor'], ['advisers', 'advisors'],
    ['adaptor', 'adapter'], ['adaptors', 'adapters'],
    ['convertor', 'converter'], ['convertors', 'converters'],
    ['fulfil', 'fulfill'], ['fulfils', 'fulfills'], ['fulfilment', 'fulfillment'],
    ['enrol', 'enroll'], ['enrols', 'enrolls'], ['enrolment', 'enrollment'], ['enrolments', 'enrollments'],
    ['skilful', 'skillful'], ['skilfully', 'skillfully'], ['skilfulness', 'skillfulness'],
    ['wilful', 'willful'], ['wilfully', 'willfully'], ['wilfulness', 'willfulness'],
    ['instalment', 'installment'], ['instalments', 'installments'],
    ['instil', 'instill'], ['instils', 'instills'],
    ['distil', 'distill'], ['distils', 'distills'],
    ['enthral', 'enthrall'], ['enthrals', 'enthralls'],
    ['appal', 'appall'], ['appals', 'appalls'],
    ['manoeuvre', 'maneuver'], ['manoeuvres', 'maneuvers'], ['manoeuvred', 'maneuvered'], ['manoeuvring', 'maneuvering'], ['manoeuvrable', 'maneuverable'], ['manoeuvrability', 'maneuverability'],
    ['despatch', 'dispatch'], ['despatches', 'dispatches'], ['despatched', 'dispatched'], ['despatching', 'dispatching'],
    ['connexion', 'connection'], ['connexions', 'connections'], ['reflexion', 'reflection'], ['reflexions', 'reflections'], ['inflexion', 'inflection'], ['inflexions', 'inflections'],
    ['carburettor', 'carburetor'], ['carburettors', 'carburetors'],
    ['waggon', 'wagon'], ['waggons', 'wagons'],
    ['barbeque', 'barbecue'], ['barbeques', 'barbecues'], ['barbequed', 'barbecued'], ['barbequing', 'barbecuing'],
    ['defence', 'defense'], ['defences', 'defenses'], ['defenceless', 'defenseless'], ['defencelessly', 'defenselessly'], ['defencelessness', 'defenselessness'],
    ['offence', 'offense'], ['offences', 'offenses'], ['offenceless', 'offenseless'],
    ['pretence', 'pretense'], ['pretences', 'pretenses'],
    ['licence', 'license'], ['licences', 'licenses'], ['licenced', 'licensed'], ['licencing', 'licensing'],
    ['focussed', 'focused'], ['focussing', 'focusing'], ['refocussed', 'refocused'], ['refocussing', 'refocusing'],
    ['biassed', 'biased'], ['biassing', 'biasing'], ['unbiassed', 'unbiased'],
    ['worshiped', 'worshipped'], ['worshiping', 'worshipping'], ['worshiper', 'worshipper'], ['worshipers', 'worshippers'],
    ['kidnaped', 'kidnapped'], ['kidnaping', 'kidnapping'], ['kidnaper', 'kidnapper'], ['kidnapers', 'kidnappers'],
    ['benefitted', 'benefited'], ['benefitting', 'benefiting'],
  ]);

  var AE_OE_PREFIXES = [
    ['anaemi', 'anemi'], ['anaesthe', 'anesthe'], ['archaeolog', 'archeolog'], ['encyclopaed', 'encycloped'],
    ['aesthe', 'esthe'], ['foet', 'fet'], ['diarrhoe', 'diarrhe'], ['oedem', 'edem'], ['oesophag', 'esophag'],
    ['mediaev', 'mediev'], ['primaev', 'primev'], ['leukaem', 'leukem'], ['haemorrhag', 'hemorrhag'],
    ['haemoglobin', 'hemoglobin'], ['haematolog', 'hematolog'], ['paediatr', 'pediatr'], ['gynaecolog', 'gynecolog'],
    ['orthopaed', 'orthoped'], ['palaeontolog', 'paleontolog'], ['palaeolith', 'paleolith'], ['amoeb', 'ameb'],
    ['homoeopath', 'homeopath'], ['caesarean', 'cesarean'], ['caesarian', 'cesarean'],
  ];

  // 封闭 32 词根 -our -> -or（放在 -ise/-ize 之前以支持 vapourise -> vaporize）
  var OUR_RE = /^(dis|un|mis|re|multi|over|under|co|non|bi|tri|de|out|inter|super|water|off|in|en|be)?(arb|ard|arm|behavi|cand|clam|col|demean|enam|endeav|fav|ferv|flav|glam|harb|hon|hum|lab|neighb|od|parl|ranc|rig|rum|savi|sav|splend|succ|tum|val|vap|vig)our(s|ed|ing|ings|er|ers|al|ally|ly|able|ably|ful|fully|fulness|less|lessly|lessness|ite|ites|itism|hood|hoods|y|ies|ry|ery|ist|ists|ism|i[sz](?:e|ed|es|ing|ation|ations))?$/;

  var RE_ROOTS = new Map([
    ['centr', 'center'], ['epicentr', 'epicenter'], ['concentr', 'concenter'], ['decentr', 'decenter'],
    ['theatr', 'theater'], ['amphitheatr', 'amphitheater'],
    ['fibr', 'fiber'], ['litr', 'liter'], ['millilitr', 'milliliter'], ['centilitr', 'centiliter'], ['kilolitr', 'kiloliter'], ['decilitr', 'deciliter'],
    ['metr', 'meter'], ['kilometr', 'kilometer'], ['centimetr', 'centimeter'], ['millimetr', 'millimeter'], ['nanometr', 'nanometer'], ['micrometr', 'micrometer'], ['decimetr', 'decimeter'],
    ['calibr', 'caliber'], ['lustr', 'luster'], ['lacklustr', 'lackluster'],
    ['meagr', 'meager'], ['sombr', 'somber'], ['sabr', 'saber'], ['spectr', 'specter'], ['sceptr', 'scepter'],
    ['ochr', 'ocher'], ['louvr', 'louver'], ['goitr', 'goiter'], ['mitr', 'miter'], ['nitr', 'niter'],
    ['saltpetr', 'saltpeter'], ['sepulchr', 'sepulcher'], ['reconnoitr', 'reconnoiter'], ['accoutr', 'accouter'],
  ]);

  var RE_SUFFIX_MAP = {
    e: '',
    es: 's',
    ed: 'ed',
    ing: 'ing',
    ely: 'ly',
    eness: 'ness',
    ement: 'ment',
    ements: 'ments',
  };

  var OGUE_RE = /^(anal|catal|dial|monol|prol|epil|demag|pedag|synag|travel|ideol)ogu(e|es|ed|ing|er|ers)$/;

  // 词根本身以 l 结尾，正则只匹配单个多余的 l
  var DOUBLE_L_RE = /^(travel|cancel|model|label|level|marvel|counsel|quarrel|signal|total|equal|rival|spiral|funnel|tunnel|channel|panel|parcel|pedal|pencil|jewel|revel|shovel|snivel|swivel|towel|chisel|duel|fuel|grovel|libel|marshal|medal|initial|dial|carol|enamel|gravel|bevel|barrel|bushel|cavil|drivel|imperil|kennel|pummel|rappel|shrivel|stencil|trammel|unravel|weasel|yodel)l(ed|ing|er|ers|or|ors|ous|ously|ation|ations)$/;

  var YSE_RE = /^(analy|paraly|cataly|dialy|hydroly|electroly|breathaly|psychoanaly)s(e|ed|es|er|ers|ing)$/;

  var NEVER_IZE = new Set([
    'advertise', 'advise', 'anise', 'apprise', 'arise', 'chastise', 'chemise', 'circumcise', 'clockwise',
    'comprise', 'compromise', 'concise', 'counterclockwise', 'demise', 'despise', 'devise', 'disenfranchise',
    'disfranchise', 'enfranchise', 'enterprise', 'excise', 'exercise', 'expertise', 'franchise', 'imprecise',
    'improvise', 'incise', 'likewise', 'merchandise', 'mortise', 'otherwise', 'paradise', 'practise', 'precise',
    'premise', 'promise', 'revise', 'rise', 'sunrise', 'supervise', 'surmise', 'surprise', 'televise',
    'treatise', 'unwise', 'uprise', 'valise', 'wise',
  ]);

  var NEVER_ISE = new Set([
    'size', 'prize', 'capsize', 'seize', 'maize', 'baize', 'assize',
  ]);

  var STRIP_PREFIX_RE = /^(un|non|re|mis|dis|over|under|pre|post|sub|counter|anti|de|in|im|down|up|out|mid|super|mini)/;

  function inSetWithPrefix(set, word) {
    if (set.has(word)) return true;
    var stripped = word.replace(STRIP_PREFIX_RE, '');
    return stripped !== word && stripped.length >= 4 && set.has(stripped);
  }

  function canonToken(raw) {
    var w = raw.toLowerCase();
    if (EXACT_MAP.has(w)) return EXACT_MAP.get(w);

    for (var i = 0; i < AE_OE_PREFIXES.length; i++) {
      var pair = AE_OE_PREFIXES[i];
      if (w.indexOf(pair[0]) === 0) {
        w = pair[1] + w.slice(pair[0].length);
        break;
      }
    }

    var ourM = w.match(OUR_RE);
    if (ourM) w = (ourM[1] || '') + ourM[2] + 'or' + (ourM[3] || '');

    var reM = w.match(/^([a-z]+r)(e|es|ed|ing|ely|eness|ement|ements)$/);
    if (reM && RE_ROOTS.has(reM[1])) {
      w = RE_ROOTS.get(reM[1]) + RE_SUFFIX_MAP[reM[2]];
    }

    var ogM = w.match(OGUE_RE);
    if (ogM) {
      var ot = ogM[2];
      w = ogM[1] + 'og' + (ot === 'e' ? '' : ot === 'es' ? 's' : ot);
    }

    var llM = w.match(DOUBLE_L_RE);
    if (llM) w = llM[1] + llM[2];

    var yseM = w.match(YSE_RE);
    if (yseM) w = yseM[1] + 'z' + yseM[2];

    var iseM = w.match(/^([a-z]{2,})is(e|ed|es|er|ers|ing|ation|ations|able|ability)$/);
    if (iseM) {
      var stem = iseM[1];
      if (!/[aou]$/.test(stem)) {
        var baseIse = stem + 'ise';
        var baseIze = stem + 'ize';
        if (!inSetWithPrefix(NEVER_IZE, baseIse) && !inSetWithPrefix(NEVER_ISE, baseIze)) {
          w = stem + 'iz' + iseM[2];
        }
      }
    }

    return w;
  }

  function canonicalSpelling(s) {
    return String(s || '').toLowerCase().trim().replace(/[a-z]+/g, canonToken);
  }

  function isSpellingVariant(a, b) {
    var na = String(a || '').toLowerCase().trim();
    var nb = String(b || '').toLowerCase().trim();
    if (!na || !nb || na === nb) return false;
    return canonicalSpelling(na) === canonicalSpelling(nb);
  }

  function spellingMatches(input, answer) {
    var na = String(input || '').toLowerCase().trim();
    var nb = String(answer || '').toLowerCase().trim();
    if (!na || !nb) return false;
    return na === nb || canonicalSpelling(na) === canonicalSpelling(nb);
  }

  var api = {
    canonicalSpelling: canonicalSpelling,
    isSpellingVariant: isSpellingVariant,
    spellingMatches: spellingMatches,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SpellingVariants = api;
})(typeof window !== 'undefined' ? window : globalThis);
