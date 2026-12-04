'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { readAsarPackageVersion } = require('../asar-version');
const { dictionary } = require('../src/dictionary');
const { loadTranslatorSandbox, compareSemver } = require('./helpers/translator-loader');
const { extractChangelogSection } = require('../release-assets/generate-release-assets');

console.log('=== 开始 Ticket-70 Antigravity 2.38.0 版本适配、主进程同步与全量新特性专项测试 ===\n');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let total = 0;

function check(desc, actual, expected) {
  total++;
  try {
    assert.deepStrictEqual(actual, expected);
    console.log(`PASS [${total}]: ${desc}`);
    passed++;
  } catch (err) {
    console.error(`FAIL [${total}]: ${desc}`);
    console.error('   期望:', expected);
    console.error('   实际:', actual);
  }
}

function mockText(val) {
  return { nodeType: 3, nodeValue: val, parentElement: null };
}

function mockEl(tag, children = [], attrs = {}, classes = []) {
  const attrMap = { ...attrs };
  const classSet = new Set(classes);
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    childNodes: children,
    parentElement: null,
    style: {},
    classList: {
      contains: (c) => classSet.has(c),
      add: (c) => { classSet.add(c); el.className = Array.from(classSet).join(' '); },
      remove: (c) => { classSet.delete(c); el.className = Array.from(classSet).join(' '); },
    },
    className: Array.from(classSet).join(' '),
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
    setAttribute: (k, v) => { attrMap[k] = String(v); },
    removeAttribute: (k) => { delete attrMap[k]; },
    contains: (target) => {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    closest: () => null,
    get firstChild() { return this.childNodes[0] || null; },
    get childElementCount() { return this.childNodes.filter(c => c.nodeType === 1).length; },
    get textContent() { return this.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(''); },
  };
  for (const ch of children) ch.parentElement = el;
  return el;
}

// -----------------------------------------------------------------------------
// 1. v2.38.0 版本号、主进程新模块、原生托盘补丁与文档元数据校验
// -----------------------------------------------------------------------------
console.log('--- 1. v2.38.0 版本号、主进程文件与文档元数据校验 ---');
const localizeSource = fs.readFileSync(path.join(ROOT, 'localize.js'), 'utf-8');
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const extractedPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'extracted', 'package.json'), 'utf-8'));
const indexSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
const readmeZh = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8');
const readmeEn = fs.readFileSync(path.join(ROOT, 'README.en.md'), 'utf-8');
const archZh = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf-8');
const archEn = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.en.md'), 'utf-8');
const changelogZh = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf-8');
const changelogEn = fs.readFileSync(path.join(ROOT, 'CHANGELOG.en.md'), 'utf-8');
const readyAsarPath = path.join(ROOT, 'app.asar.ready');

const curVerMatch = localizeSource.match(/const CURRENT_VERSION = ['"]([^'"]+)['"];/);
const relVerMatch = localizeSource.match(/const RELEASE_VERSION = ['"]([^'"]+)['"];/);
check('localize.js CURRENT_VERSION >= 2.38.0', Boolean(curVerMatch && compareSemver(curVerMatch[1], '2.38.0') >= 0), true);
check('localize.js RELEASE_VERSION >= 2.38.0', Boolean(relVerMatch && compareSemver(relVerMatch[1], '2.38.0') >= 0), true);
check('package.json version >= 2.38.0', compareSemver(rootPkg.version, '2.38.0') >= 0, true);
check('extracted/package.json version >= 2.38.0', compareSemver(extractedPkg.version, '2.38.0') >= 0, true);
check('app.asar.ready package.json version >= 2.38.0', compareSemver(readAsarPackageVersion(readyAsarPath), '2.38.0') >= 0, true);
check('index.html 控制中心显示 v2.38.0+', /控制中心 v2\.(3[8-9]\.|[4-9]\d\.)/.test(indexSource), true);
check('README.md 与 README.en.md 标注 v2.38.0+', readmeZh.includes('v2.38.0') && readmeEn.includes('v2.38.0'), true);
check('docs/architecture(.en).md 同步 v2.38.0+', archZh.includes('2.38.0') && archEn.includes('2.38.0'), true);
check('CHANGELOG.md 与 CHANGELOG.en.md 包含 v2.38.0 章节', changelogZh.includes('## v2.38.0 (2026-12-04)') && changelogEn.includes('## v2.38.0 (2026-12-04)'), true);
check('extractChangelogSection 精确提取 v2.38.0 章节', extractChangelogSection(changelogZh, '2.38.0').matchedExact, true);

const distDir = path.join(ROOT, 'extracted', 'dist');
for (const modRel of [
  'chromeCookieImportIpc.js',
  'chromeCookieImporter.js',
  'webviewCookieSites.js',
  'computer/appConsent.js',
  'computer/computerTray.js',
  'computer/desktopTrayController.js',
  'computer/windowsComputerDriver.js',
  'computerActuator/parkedOps.js',
  'desktopHost/agentCursor.js',
  'desktopHost/appLock.js',
]) {
  check(`extracted/dist/${modRel} 已同步`, fs.existsSync(path.join(distDir, modRel)), true);
}

const menuJs = fs.readFileSync(path.join(distDir, 'menu.js'), 'utf-8');
check(
  'extracted/dist/menu.js 包含 Paste and Match Style 映射与 Edit || 编辑 兼容守卫',
  menuJs.includes("'Paste and Match Style': '粘贴并匹配样式'") &&
    menuJs.includes("item.label === 'Edit' || item.label === '编辑'"),
  true
);

const computerTrayJs = fs.readFileSync(path.join(distDir, 'computer', 'computerTray.js'), 'utf-8');
check(
  'extracted/dist/computer/computerTray.js 原生通知标题已汉化',
  computerTrayJs.includes('有智能体需要您的确认') &&
    computerTrayJs.includes('有智能体需要您的权限授权'),
  true
);

const desktopTrayJs = fs.readFileSync(path.join(distDir, 'computer', 'desktopTrayController.js'), 'utf-8');
check(
  'extracted/dist/computer/desktopTrayController.js 状态栏托盘菜单已汉化且保留内部 ID/枚举',
  desktopTrayJs.includes("needs_confirmation: '需要确认'") &&
    desktopTrayJs.includes("needs_permission: '需要权限'") &&
    desktopTrayJs.includes("in_control: '您已接管控制'") &&
    desktopTrayJs.includes("working: '正在工作'") &&
    desktopTrayJs.includes("label: '在主窗口中查看'") &&
    desktopTrayJs.includes("label: '停止所有智能体'") &&
    desktopTrayJs.includes("exports.TRAY_STOP_ALL_ID = 'computer-stop-all'"),
  true
);

// -----------------------------------------------------------------------------
// 2. 词典零重复与零大小写冲突校验
// -----------------------------------------------------------------------------
console.log('\n--- 2. 词典零重复与零大小写冲突校验 ---');
const dictRaw = fs.readFileSync(path.join(ROOT, 'src', 'dictionary.js'), 'utf-8');
const dictSection = dictRaw.slice(dictRaw.indexOf('const dictionary = {'), dictRaw.indexOf('const coreWords = {'));
const keyLines = [...dictSection.matchAll(/^\s{4}("(?:[^"\\]|\\.)*")\s*:/gm)].map(m => JSON.parse(m[1]));
const seenExact = new Set();
const exactDupes = [];
for (const k of keyLines) {
  if (seenExact.has(k)) exactDupes.push(k);
  seenExact.add(k);
}
check('src/dictionary.js 源码级零重复键', exactDupes, []);

const lowerMap = new Map();
const caseConflicts = [];
for (const [k, v] of Object.entries(dictionary)) {
  const lk = k.toLowerCase();
  if (lowerMap.has(lk) && lowerMap.get(lk) !== v) {
    caseConflicts.push(k);
  }
  lowerMap.set(lk, v);
}
check('src/dictionary.js 零大小写值冲突', caseConflicts, []);

// -----------------------------------------------------------------------------
// 3. Web UI v2.38.0 静态词条与动态规则（含幂等与 $-安全）校验
// -----------------------------------------------------------------------------
console.log('\n--- 3. Web UI v2.38.0 静态词条与动态规则校验 ---');
const { translateString, translateNode, tryCombinedSentenceTranslation } = loadTranslatorSandbox();

const translationPairs = [
  // Chrome Cookie 导入与统一站点管理
  ['Back to Cookies by Site', '返回按站点管理 Cookie'],
  ['Import from Chrome', '从 Chrome 导入'],
  ['Import selected', '导入所选项'],
  ['Select Chrome profile', '选择 Chrome 配置文件'],
  ['Checking Chrome profiles...', '正在检查 Chrome 配置文件...'],
  ['Loading Chrome profiles…', '正在加载 Chrome 配置文件…'],
  ['Loading Chrome sites…', '正在加载 Chrome 站点…'],
  ["Couldn't load Chrome profiles.", '无法加载 Chrome 配置文件。'],
  ["Couldn't load Chrome sites.", '无法加载 Chrome 站点。'],
  ['No local Chrome profile available. Managed and work profiles are excluded.', '无可用的本地 Chrome 配置文件。受管配置文件与工作配置文件已排除。'],
  ['Sign in directly on Google.', '请直接在 Google 页面登录。'],
  ['Signed in here · Available in Chrome', '此处已登录 · Chrome 中可用'],
  ['Signed in in Chrome', '已在 Chrome 中登录'],
  ['Approved Sites', '已批准的站点'],
  ['Site Access', '站点访问权限'],
  ['Browser File Downloads', '浏览器文件下载'],
  ['Chrome: Work $1', 'Chrome：Work $1'],
  ['Import cookies for github.com', '为 github.com 导入 Cookie'],
  ['Update cookies for github.com', '更新 github.com 的 Cookie'],
  ['Delete cookies for github.com', '删除 github.com 的 Cookie'],
  ['Deleted cookies for github.com', '已删除 github.com 的 Cookie'],
  ['Import cookies from Chrome (github.com)', '从 Chrome 导入 Cookie（github.com）'],
  ['Imported 5 cookies for 2 sites; couldn\'t import gitlab.com, bitbucket.org.', '已为 2 个站点导入 5 个 Cookie；无法导入 gitlab.com, bitbucket.org。'],
  ['Imported 3 cookies for github.com from Chrome Personal. No cookies found for example.com in Chrome.', '已从 Chrome Personal 为 github.com 导入 3 个 Cookie。在 Chrome 中未找到 example.com 的 Cookie。'],
  ['Imported 2 cookies from Chrome and reloaded github.com.', '已从 Chrome 导入 2 个 Cookie 并重新加载 github.com。'],
  ['No sites match “github”.', '没有匹配“github”的站点。'],

  // Computer Use 应用权限、应用身份授权卡片与敏感操作确认卡片
  ['Computer use: app permissions', '桌面操控：应用权限'],
  ['Revoke all Always', '撤销全部“总是”权限'],
  ['App permissions were reset: every app asks again.', '应用权限已重置：所有应用均会重新询问。'],
  ['Checking app identity…', '正在验证应用身份…'],
  ['Could not verify app identity', '无法验证应用身份'],
  ['Confirm before the agent continues', '智能体继续操作前请确认'],
  ['Loading what the agent wants to do…', '正在加载智能体请求的操作…'],
  ['Take over myself', '由我亲自接管'],
  ['Deny & Stop', '拒绝并停止'],
  ['Stopped 2 agents · Always-allowed apps unchanged', '已停止 2 个智能体 · 设为“总是允许”的应用保持不变'],
  ['Last used 2026/12/4 10:00:00', '上次使用：2026/12/4 10:00:00'],
  ['Permission for Safari', 'Safari 的权限'],
  ['Antigravity couldn\'t save this choice. Choose an option below instead.', 'Antigravity 无法保存此选择，请改选下方的选项。'],
  ['· verified by Antigravity', '· 已由 Antigravity 验证'],
  ['Verified by Antigravity', '已由 Antigravity 验证'],
  ['Always allow Safari (still asks before deleting or sending)', '总是允许 Safari（删除或发送前仍会询问）'],
  ['Never allow Safari', '从不允许 Safari'],
  ['Always isn\'t offered for Messages: it can reach your messages, files or the web.', '不为 Messages 提供“总是允许”选项：该应用可访问您的消息、文件或网页。'],
  ['Delete · click', '删除 · click'],
  ['Screenshot of “Send” in Mail', 'Mail 中“Send” 的截图'],

  // 储备重置 (Banked Resets) 与 Gemini API Key
  ['Banked Resets', '储备重置'],
  ['Covered by Banked Resets', '支持储备重置'],
  ['Use 1 banked reset?', '使用 1 次储备重置？'],
  ['Gemini quota restored to 100%!', 'Gemini 配额已恢复至 100%！'],
  ['2 banked resets available', '2 次储备重置可用'],
  ['Use banked reset (3 left)', '使用储备重置（剩余 3 次）'],
  ['Gemini 5h + Weekly', 'Gemini 5h + 每周限额'],
  ['Gemini 5-hour and weekly limits', 'Gemini 5 小时与每周限额'],
  ['Gemini 5h + Weekly · Expires Dec 12 (8d left)', 'Gemini 5h + 每周限额 · Dec 12 到期（剩余 8 天）'],
  ['Redeemed Gemini quota reset! Gemini 5-hour and weekly limits are back to 100%.', '已使用 Gemini 配额重置！Gemini 5 小时与每周限额已恢复至 100%。'],
  ['Gemini API Key', 'Gemini API 密钥'],
  ['Gemini API key', 'Gemini API 密钥'],
  ['Saved Gemini API key ending in $9fA', '已保存尾号为 $9fA 的 Gemini API 密钥'],
  ['Changes take effect after restarting Antigravity.', '更改将在重启 Antigravity 后生效。'],

  // 受限模式工作区信任、技能上传、节日彩蛋、通话评价与排队状态
  ['Untrusted folders', '不受信任的文件夹'],
  ['Stay restricted', '保持受限模式'],
  ['Trust folders in my-$repo?', '信任 my-$repo 中的文件夹？'],
  ['Trust folders in this project?', '信任此项目中的文件夹？'],
  ['Replace Skill', '替换技能'],
  ['Available Locally', '本地可用'],
  ['Available in Remote', '远程可用'],
  ['A personal skill named my-skill already exists. Replace it with the selected folder?', '名为 my-skill 的个人技能已存在。是否用所选文件夹替换它？'],
  ['Invalid skill folder name "bad/skill".', '无效的技能文件夹名称“bad/skill”。'],
  ['Upload my-skill to Remote', '将 my-skill 上传到远程'],
  ['Seasonal touches', '节日彩蛋'],
  ['Hide Seasonal Touches', '隐藏节日彩蛋'],
  ['Hide snow', '隐藏雪花'],
  ['Hide name and email', '隐藏姓名和邮箱'],
  ['Rate call', '评价通话'],
  ['Good voice call', '通话体验好'],
  ['Bad voice call', '通话体验不佳'],
  ['Personal Agents', '个人智能体'],
  ['Team Agents', '团队智能体'],
  ['Same conversation each run', '每次运行使用同一对话'],
  ['New conversation each run', '每次运行新建对话'],
  ['Queued for delivery to the agent', '已排队等待发送给智能体'],
  ['Delivered to agent', '已送达智能体'],
  ['Use /feedback on its own to open the feedback form', '请单独输入 /feedback 以打开反馈表单'],
];

for (const [en, zh] of translationPairs) {
  const out = translateString(en);
  check(`翻译 "${en}"`, out, zh);
  check(`幂等 "${en}"`, translateString(out), zh);
}

// -----------------------------------------------------------------------------
// 4. React 多节点原位合句与内联锚点保留校验
// -----------------------------------------------------------------------------
console.log('\n--- 4. React 多节点原位合句与内联锚点保留校验 ---');

// 4.1 Chrome 远程调试含受保护 <code> 锚点组合句
const codeNode = mockEl('code', [mockText('chrome://inspect/#remote-debugging')]);
const debugP = mockEl('p', [
  mockText('Chrome blocked cookie access while running. Open'),
  mockText(' '),
  codeNode,
  mockText(' '),
  mockText('in Chrome, turn on remote debugging, then try again.'),
]);
translateNode(debugP);
check(
  'Chrome 远程调试段落保持 <code> 原文并完整汉化前后文',
  debugP.textContent,
  'Chrome 运行期间阻止了 Cookie 访问。请在 Chrome 中打开 chrome://inspect/#remote-debugging，开启远程调试后重试。'
);
check('Chrome 远程调试 <code> 内部链接未被篡改', codeNode.textContent, 'chrome://inspect/#remote-debugging');

// 4.2 储备重置确认弹窗 3 锚点 React 组合句 (Hkc)
const covSpan = mockEl('span', [mockText('Gemini 5-hour and weekly limits')]);
const lblSpan = mockEl('span', [mockText('Gemini quota reset')]);
const remSpan = mockEl('span', [mockText('2 banked resets')]);
const bankedP = mockEl('p', [
  mockText('This will restore your'),
  mockText(' '),
  covSpan,
  mockText(' '),
  mockText('back to 100% using your'),
  mockText(' '),
  mockText('soonest-expiring banked reset'),
  mockText(' '),
  mockText('('),
  lblSpan,
  mockText(', expires Dec 12'),
  mockText('). You will have'),
  mockText(' '),
  remSpan,
  mockText(' '),
  mockText('remaining afterwards.'),
]);
translateNode(bankedP);
check(
  '储备重置确认弹窗 3 锚点 React 段落完整合句汉化',
  bankedP.textContent,
  '这将把您的 Gemini 5 小时与每周限额恢复至 100%（使用您最先到期的储备重置：Gemini 配额重置，Dec 12 到期），之后还将剩余 2 次储备重置。'
);

// 4.3 敏感操作确认卡片回执键值标签 [label, ":"] 与接管横幅 4 节点
const toLabelSpan = mockEl('span', [mockText('To'), mockText(':')]);
translateNode(toLabelSpan);
check('敏感操作回执 ["To", ":"] 合句为全角“收件方：”且不污染全局 To', toLabelSpan.textContent, '收件方：');

const takeoverDiv = mockEl('div', [
  mockText("You're in control — the agent has stopped. Finish in"),
  mockText(' '),
  mockText('Safari'),
  mockText(', then message the agent if you want it to continue.'),
]);
translateNode(takeoverDiv);
check(
  '敏感操作卡片接管提示 4 节点原位合句且保留应用名 Safari',
  takeoverDiv.textContent,
  '您已接管控制 — 智能体已停止。请在 Safari 中完成操作，如需智能体继续请发送消息告知。'
);

// 4.4 Cookie 删除失败与 Chrome 导入按钮 3 文本节点合句
const delErrP = mockEl('p', [
  mockText("Couldn't delete cookies for "),
  mockText('Settings'),
  mockText('. Try again.'),
]);
translateNode(delErrP);
check(
  'Cookie 删除报错 3 节点合句且动态站点名 Settings 不被误译为“设置”',
  delErrP.textContent,
  '无法删除 Settings 的 Cookie，请重试。'
);

const importBtnSpan = mockEl('span', [
  mockText('Import cookies from Chrome ('),
  mockText('github.com'),
  mockText(')'),
]);
tryCombinedSentenceTranslation(importBtnSpan);
check('Chrome 导入按钮 3 节点合句', importBtnSpan.textContent, '从 Chrome 导入 Cookie（github.com）');

console.log(`\n=== Ticket-70 结果: ${passed}/${total} 通过 ===`);
if (passed !== total) {
  console.error('❌ Ticket-70 存在失败断言！');
  process.exit(1);
}
console.log('✅ Ticket-70 全部通过');
