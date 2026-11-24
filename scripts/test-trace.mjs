// P2-9 跟写纯逻辑单测：node scripts/test-trace.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/js/trace.js', import.meta.url), 'utf8');
const fakeWindow = {};
vm.runInNewContext(src, { window: fakeWindow });
const step = fakeWindow.traceStep;

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`✅ ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

// 1) 正常逐字母
ok('正常：a 命中返回 nextIndex 1', JSON.stringify(step('apple', 0, 'a')) === JSON.stringify({ ok: true, nextIndex: 1 }));
ok('正常：p 从 1 命中返回 2', step('apple', 1, 'p').nextIndex === 2);
let cur = 0;
for (const ch of 'apple') { const r = step('apple', cur, ch); if (r.ok) cur = r.nextIndex; }
ok('正常：拼完 apple 到达末尾', cur === 5, 'cursor=' + cur);

// 2) 错字母
ok('错字母：apple 在 0 输入 x → ok:false', step('apple', 0, 'x').ok === false);
ok('错字母：不推进（仍 false 无 nextIndex）', step('apple', 2, 'z').nextIndex === undefined);

// 3) 空格 / 连字符自动跳过
ok('空格：ice cream 在 3（空格位）输入 c → 跳到 5', JSON.stringify(step('ice cream', 3, 'c')) === JSON.stringify({ ok: true, nextIndex: 5 }));
ok('连字符：well-being 在 4（-）输入 b → 跳到 6', JSON.stringify(step('well-being', 4, 'b')) === JSON.stringify({ ok: true, nextIndex: 6 }));
ok('分隔符位置输入空格 → 非字母键 false', step('ice cream', 3, ' ').ok === false);
ok('首尾空格：trim 后从 0 输入 a 命中', step('  apple  ', 0, 'a').nextIndex === 1);

// 4) 大小写不敏感
ok('大小写：Apple + a → 命中', step('Apple', 0, 'a').ok === true);
ok('大小写：apple + P → 命中', step('apple', 1, 'P').nextIndex === 2);

// 5) 非字母键
for (const k of [' ', '1', 'Backspace', 'Enter', '?', 'é']) {
  ok(`非字母键 ${JSON.stringify(k)} → false`, step('apple', 1, k).ok === false);
}

// 6) 边界
ok('越界：index=5 → false', step('apple', 5, 'a').ok === false);
ok('空目标 → false', step('', 0, 'a').ok === false);
ok('null 目标 → false', step(null, 0, 'a').ok === false);
ok('非法 index → false', step('apple', -1, 'a').ok === false);
ok('末尾：最后字母 e 命中后 nextIndex=5', step('apple', 4, 'e').nextIndex === 5);

console.log(`\n${fail ? '❌ FAILED ' + fail : '✅ ALL_TRACE_TESTS_OK'} (${pass} passed)`);
process.exit(fail ? 1 : 0);
