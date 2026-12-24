import { canonicalSpelling, isSpellingVariant } from './pure/spellingVariants.js';

// 常用格式化、题型常量、字符串匹配与文件工具
export const TYPE_LABELS = {
  new_learn: '新词初学',
  choice_cn: '看词选义',
  choice_word: '看义选词',
  fill_blank: '例句填空',
  spelling: '拼写挑战',
  synonym: '同义词辨析',
  wordform: '词形变化',
  listening: '听音拼写',
};

export const TYPE_NAMES = {
  new_learn: '新词初学',
  choice_cn: '看词选义',
  choice_word: '看义选词',
  fill_blank: '例句填空',
  spelling: '拼写',
  synonym: '同义词辨析',
  wordform: '词形变化',
  listening: '听音拼写',
};

export const EXAM_SUBJECTS = ['CET-4', 'CET-6', 'IELTS', '考研', 'TOEFL', 'GRE', 'GMAT', 'SAT', 'TEM-4', 'TEM-8'];

export const FREE_SCOPES = [
  { key: 'all', name: '全部已学词', desc: '最久没见的优先' },
  { key: 'starred', name: '标星 / 不熟词', desc: '标星或易错的词' },
  { key: 'today', name: '今日新学的词', desc: '今天刚学的词' },
  { key: 'week', name: '最近 7 天学的词', desc: '近一周新学的词' },
];

export function fmtMinutes(ms) {
  if (!ms || ms <= 0) return '0 分钟';
  if (ms < 60000) return '<1 分钟';
  return `${Math.round(ms / 60000)} 分钟`;
}

export function fmtElapsed(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(total / 60)} 分 ${total % 60} 秒`;
}

export function fmtClock(ms) {
  const total = Math.max(0, Math.ceil((ms || 0) / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function fmtDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function examDaysLeft(dateStr) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${dateStr}T00:00:00`) - today) / 86400000);
}

export function calcDeckProgress(d) {
  const learned = Number(d?.learned_words) || 0;
  const remaining = (Number(d?.new_words) || 0) + (Number(d?.new_missing_dict) || 0);
  const denom = learned + remaining;
  if (denom <= 0) return 0;
  if (remaining === 0) return 100;
  return Math.min(99, Math.round((learned / denom) * 100));
}

export function normOption(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*；\s*/g, ';')
    .replace(/\s*;\s*/g, ';')
    .replace(/\s*、\s*/g, ';');
}

export function normSpell(s) {
  return String(s ?? '')
    .toLowerCase()
    .trim()
    .replace(/[''`]/g, "'")
    .replace(/[.,!?;:、。！？；：]+$/g, '');
}

export function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

export function isNearMiss(input, answer) {
  const d = editDistance(input.toLowerCase(), answer.toLowerCase());
  return d > 0 && d <= Math.max(1, Math.floor(answer.replace(/[^a-z'-]/gi, '').length * 0.25));
}

export function evaluateSpelling(input, answer, type = 'spelling') {
  const normIn = normSpell(input);
  const normAns = normSpell(answer);
  const exact = normIn === normAns;
  const variantMatched = !exact && isSpellingVariant(normIn, normAns);
  const correct = exact || variantMatched;
  const canonDist = Math.min(
    editDistance(normIn, normAns),
    editDistance(canonicalSpelling(normIn), canonicalSpelling(normAns))
  );
  const maxNear = Math.max(1, Math.floor(normAns.replace(/[^a-z'-]/gi, '').length * 0.25));
  const near = !correct && (type === 'wordform'
    ? canonDist === 1
    : (isNearMiss(normIn, normAns) || (canonDist > 0 && canonDist <= maxNear)));
  return { correct, exact, variantMatched, near };
}

export function isExWordMatch(tokLow, targetLow) {
  if (!tokLow || !targetLow) return false;
  if (tokLow === targetLow) return true;
  if (tokLow === targetLow + 's' || tokLow === targetLow + 'es' || tokLow === targetLow + 'ed' || tokLow === targetLow + 'ing') return true;
  if (targetLow.endsWith('e') && (tokLow === targetLow.slice(0, -1) + 'ing' || tokLow === targetLow.slice(0, -1) + 'ed')) return true;
  if (targetLow.endsWith('y') && (tokLow === targetLow.slice(0, -1) + 'ies' || tokLow === targetLow.slice(0, -1) + 'ied')) return true;
  return false;
}

export function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|heic|heif|bmp|gif|tiff?)$/i.test(file.name || '');
}

export function isTxtFile(file) {
  if (!file) return false;
  return /\.txt$/i.test(file.name || '') || file.type === 'text/plain';
}

export function parseImportLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
}

export function formatImportToast(r) {
  const hasAdded = typeof r?.added === 'number';
  const added = hasAdded ? r.added : (typeof r?.imported === 'number' ? r.imported : 0);
  const skipped = typeof r?.skipped === 'number' ? r.skipped : 0;
  const filled = typeof r?.auto_filled === 'number'
    ? r.auto_filled
    : (typeof r?.online_filled === 'number' ? r.online_filled : 0);
  const missing = Array.isArray(r?.missing) ? r.missing : [];

  const parts = [];
  if (added > 0) parts.push(`新增 ${added} 词`);
  if (skipped > 0) parts.push(`已存在 ${skipped} 词`);
  if (filled > 0) parts.push(`自动联网补全 ${filled} 条释义`);
  if (missing.length) parts.push(`仍有 ${missing.length} 词未查到释义`);
  const summary = parts.length ? parts.join('，') : '未导入新单词';

  if (added > 0 && missing.length) {
    return { text: `导入完成：${summary}（可在词表点「缺释义」手动补充）`, type: 'info' };
  }
  if (missing.length) {
    return { text: `${summary}（可在词表点「缺释义」手动补充）`, type: 'info' };
  }
  if (added === 0) {
    return { text: `导入完成：${summary}`, type: 'info' };
  }
  return { text: `导入完成：${summary}`, type: 'success' };
}
