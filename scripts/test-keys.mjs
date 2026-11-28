// P0-4 快捷键纯逻辑单测：node scripts/test-keys.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/js/keys.js', import.meta.url), 'utf8');
const fakeWindow = {};
vm.runInNewContext(src, { window: fakeWindow });
const resolve = fakeWindow.resolveKeyIntent;
const kb = fakeWindow.KeyBindings;

let pass = 0, fail = 0;
const base = { key: '', inInput: false, hasModal: false, view: 'view-study', answered: false, historyPos: null };
const cases = [
  // 弹窗场景
  ['弹窗：Esc → 关闭', { hasModal: true, key: 'Escape' }, 'close'],
  ['弹窗：空格不响应', { hasModal: true, key: ' ' }, null],
  ['弹窗：? 不触发帮助', { hasModal: true, key: '?' }, null],
  // 输入框场景
  ['输入框：Enter → 提交', { inInput: true, key: 'Enter' }, 'submit'],
  ['输入框：Esc → 失焦/关闭', { inInput: true, key: 'Escape' }, 'close'],
  ['输入框：空格正常输入（null）', { inInput: true, key: ' ' }, null],
  ['输入框：? 正常输入（null）', { inInput: true, key: '?' }, null],
  ['非学习页输入框：词库页 Enter 正常换行（null）', { view: 'view-deck', inInput: true, key: 'Enter' }, null],
  ['非学习页输入框：词库页 Esc 不拦截（null）', { view: 'view-deck', inInput: true, key: 'Escape' }, null],
  ['非学习页输入框：首页 ? 正常输入（null）', { view: 'view-home', inInput: true, key: '?' }, null],
  // 结果态
  ['结果态：Space → 下一题', { answered: true, key: ' ' }, 'next'],
  ['结果态：Enter → 下一题', { answered: true, key: 'Enter' }, 'next'],
  ['结果态：S → 标星', { answered: true, key: 's' }, 'star'],
  ['结果态：R → 重听', { answered: true, key: 'r' }, 'replay'],
  ['结果态：Esc → 返回', { answered: true, key: 'Escape' }, 'back'],
  // 未作答
  ['未作答：Space 不响应（避免误翻页）', { answered: false, key: ' ' }, null],
  ['未作答：Esc → 退出', { answered: false, key: 'Escape' }, 'exit'],
  ['未作答：S 允许标星', { answered: false, key: 'S' }, 'star'],
  ['未作答：r 允许重听', { answered: false, key: 'r' }, 'replay'],
  ['未作答：R 允许重听', { answered: false, key: 'R' }, 'replay'],
  // 历史回看
  ['历史回看：Esc → 返回当前题', { historyPos: 1, answered: true, key: 'Escape' }, 'back'],
  ['历史回看：r → 重读', { historyPos: 1, answered: true, key: 'r' }, 'replay'],
  ['历史回看：s → 标星', { historyPos: 1, answered: true, key: 's' }, 'star'],
  ['历史回看：←/→ 不由纯函数处理', { historyPos: 1, key: 'ArrowLeft' }, null],
  // 帮助
  ['任意场景：? → 帮助', { key: '?' }, 'help'],
  ['首页：? → 帮助', { view: 'view-home', key: '?' }, 'help'],
  ['首页：Esc 不响应', { view: 'view-home', key: 'Escape' }, null],
  // 修饰键 / 组合输入
  ['学习页输入框：Alt+R → 重听', { inInput: true, key: 'r', code: 'KeyR', altKey: true }, 'replay'],
  ['学习页输入框：macOS Alt+R (®) → 重听', { inInput: true, key: '®', code: 'KeyR', altKey: true }, 'replay'],
  ['首页 Alt+R 不拦截', { view: 'view-home', inInput: true, key: 'r', code: 'KeyR', altKey: true }, null],
  ['Ctrl+R 不拦截', { answered: true, key: 'r', ctrlKey: true }, null],
  ['Meta+Enter 不拦截', { answered: true, key: 'Enter', metaKey: true }, null],
  ['Alt+Space 不拦截', { answered: true, key: ' ', altKey: true }, null],
  // 异常输入
  ['null 输入 → null', null, null],
  ['空对象 → null', {}, null],
  // 已掌握 & 自定义快捷键
  ['未作答：M → master', { answered: false, key: 'm' }, 'master'],
  ['结果态：M → master', { answered: true, key: 'M' }, 'master'],
  ['历史回看：M 不触发 master', { historyPos: 0, answered: true, key: 'm' }, null],
  ['输入框内：M 正常输入（null）', { inInput: true, key: 'm' }, null],
  ['弹窗内：M 不触发（null）', { hasModal: true, key: 'm' }, null],
  ['自定义 keyMap：N 下一题（结果态）', { answered: true, key: 'n', keyMap: { next: 'N', star: 'F', replay: 'P', master: 'K', help: 'H' } }, 'next'],
  ['自定义 keyMap：N 未作答不翻页', { answered: false, key: 'n', keyMap: { next: 'N', star: 'F', replay: 'P', master: 'K', help: 'H' } }, null],
  ['自定义 keyMap：K → master', { answered: false, key: 'k', keyMap: { next: 'N', star: 'F', replay: 'P', master: 'K', help: 'H' } }, 'master'],
  ['自定义 keyMap：输入框 Alt+P → replay', { inInput: true, key: 'p', code: 'KeyP', altKey: true, keyMap: { next: 'N', star: 'F', replay: 'P', master: 'K', help: 'H' } }, 'replay'],
  ['自定义 keyMap：首页 H → help', { view: 'view-home', key: 'h', keyMap: { next: 'N', star: 'F', replay: 'P', master: 'K', help: 'H' } }, 'help'],
];

for (const [name, patch, expect] of cases) {
  const input = patch === null ? null : { ...base, ...patch };
  const got = resolve(input);
  if (got === expect) { pass++; console.log(`✅ ${name}（${got === null ? 'null' : got}）`); }
  else { fail++; console.log(`❌ ${name}：期望 ${expect}，实际 ${got}`); }
}

// 校验 sanitizeKeyMap 拒绝保留键与冲突键
const san1 = kb.sanitizeKeyMap({ next: 'Enter', star: '1', master: 'K', replay: 'R', help: '?' });
if (san1.next === 'Space' && san1.star === 'S' && san1.master === 'K') {
  pass++; console.log('✅ sanitizeKeyMap 拒绝保留键并回退默认');
} else {
  fail++; console.log('❌ sanitizeKeyMap 未正确拒绝保留键:', san1);
}

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_KEYS_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
