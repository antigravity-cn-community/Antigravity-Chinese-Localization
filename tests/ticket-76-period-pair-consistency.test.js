'use strict';

/**
 * Ticket-76：同一句英文带 / 不带句号的两条词条，译文必须一致（只差结尾的句号）
 *
 * 官方界面里同一句话常常有两种写法（如 "Select a folder" 与 "Select a folder."），
 * 两条词条分开维护时容易各改各的，导致同一句话在不同位置显示成两种中文。
 * 本测试遍历整个词典，要求两者去掉结尾标点后完全相同；
 * 确实只是片段同形、语境不同的条目放进 ALLOWED_DIFFERENT 白名单并写明原因。
 */

const assert = require('assert');
const { dictionary } = require('../src/dictionary');

// 片段同形但语境不同，允许译文不同
const ALLOWED_DIFFERENT = new Set([
  // 不带句号的是句中片段（在本机），带句号的现有译文是独立括注（在此电脑上运行），语境不同
  'on this computer'
]);

const stripEnd = s => s.replace(/[。.！!]$/, '');
const has = key => Object.prototype.hasOwnProperty.call(dictionary, key);

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}\n  ${error.message}`);
  }
}

const mismatches = [];
let pairCount = 0;
for (const key of Object.keys(dictionary)) {
  if (!key.endsWith('.') || key.endsWith('...')) continue;
  const base = key.slice(0, -1);
  if (!has(base) || ALLOWED_DIFFERENT.has(base)) continue;
  const withPeriod = dictionary[key];
  const withoutPeriod = dictionary[base];
  if (typeof withPeriod !== 'string' || typeof withoutPeriod !== 'string') continue;
  pairCount++;
  if (stripEnd(withPeriod) !== stripEnd(withoutPeriod)) {
    mismatches.push(`${JSON.stringify(base)}\n    无句号: ${withoutPeriod}\n    带句号: ${withPeriod}`);
  }
}

check(`带/不带句号的 ${pairCount} 组词条译文一致`, () => {
  assert.ok(pairCount > 0, '未找到任何带/不带句号的词条对，遍历逻辑可能失效');
  assert.deepStrictEqual(mismatches, [], `以下词条对译文不一致：\n  ${mismatches.join('\n  ')}`);
});

check('白名单中的条目仍然存在（失效时应及时删掉）', () => {
  for (const base of ALLOWED_DIFFERENT) {
    assert.ok(has(base) && has(base + '.'), `白名单条目 ${JSON.stringify(base)} 已不再成对出现`);
  }
});

// 本次对齐的具体条目
const expected = [
  ['Select a folder.', '选择文件夹。'],
  ['No updates available.', '当前已是最新版本。'],
  ['A password or secure field is on screen.', '屏幕上检测到密码或安全输入框。'],
  ['When disabled, you can check for updates manually from the app menu.', '禁用后，您仍可通过应用菜单手动检查更新。'],
  ['Display and preserve intermediate thinking steps.', '显示并保留智能体中间思考过程。'],
  ['You can always change your choices in Settings.', '你可以随时在设置中更改你的选择。']
];
for (const [en, zh] of expected) {
  check(`对齐后的译文：${en}`, () => assert.strictEqual(dictionary[en], zh));
}

// "Always allow" 与其他 "always allow" 系列（始终允许）保持一致
check('Always allow 与同系列词条统一为“始终允许”', () => {
  assert.strictEqual(dictionary['Always allow'], '始终允许');
  assert.strictEqual(dictionary['Always allowed'], '始终允许');
  for (const [key, value] of Object.entries(dictionary)) {
    if (/always allow/i.test(key) && typeof value === 'string') {
      assert.ok(!value.includes('总是允许'), `${JSON.stringify(key)} 仍使用“总是允许”`);
    }
  }
});

console.log(`\nTicket-76 结果：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
