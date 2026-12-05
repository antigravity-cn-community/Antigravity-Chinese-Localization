'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyTranslations } = require('../localize');

const ROOT = path.resolve(__dirname, '..');

const ORIGINAL_MENU = `'use strict';
function configureMenu(appMenu, menu) {
    const submenuItem = appMenu.items.find((item) => item.label === submenuLabel);
    const editSubmenu = appMenu.items?.find((item) => item.label === 'Edit')?.submenu;
    const viewMenuItem = appMenu.items?.find((item) => item.label === 'View');
    electron_1.Menu.setApplicationMenu(menu);
}
`;

const TRANSLATED_MENU = `'use strict';
function configureMenu(appMenu, menu) {
    const submenuItem = appMenu.items.find((item) => item.label === submenuLabel || (typeof menuTranslationMap !== "undefined" && item.label === menuTranslationMap[submenuLabel]));
    const editSubmenu = appMenu.items?.find((item) => item.label === 'Edit' || item.label === '编辑')?.submenu;
    const viewMenuItem = appMenu.items?.find((item) => item.label === 'View' || item.label === '视图');
    if (typeof translateMenu === 'function') { menu.items.forEach(translateMenu); } electron_1.Menu.setApplicationMenu(menu);
}

const menuTranslationMap = {
  'Toggle Developer Tools': '开发者工具',
  'Fork': '派生',
  'Fork Conversation': '派生对话',
  'Reopen Locally': '本地重新打开',
  'Auto-Resolve': '自动解决',
  'Continue as a New Conversation': '作为新对话继续',
  'For Me': '仅自己使用',
  'For My Team': '团队共享',
};
function translateMenu() {}
`;

const ORIGINAL_CONTEXT_MENU = `'use strict';
function buildContextMenu(item) {
    return { label: item.label ?? '', click: item.click };
}
`;

const TRANSLATED_CONTEXT_MENU = `'use strict';
function buildContextMenu(item) {
    return { label: (typeof translateContextLabel === 'function' ? translateContextLabel(item.label) : item.label) ?? '', click: item.click };
}

const contextMenuTranslationMap = {
  'Fork': '派生',
  'Fork Conversation': '派生对话',
  'Auto-Resolve': '自动解决',
  'Continue as a New Conversation': '作为新对话继续',
  'For Me': '仅自己使用',
  'For My Team': '团队共享',
};
function translateContextLabel(label) { return label; }
`;

const ORIGINAL_TRAY = `'use strict';
function refreshTray(actions, count, position, options) {
    let contextMenu;
    countItem.label =
                (count > 0 ? \`\${count}\` : 'No') +
                    ' agent' +
                    (count === 1 ? '' : 's') +
                    ' running';
    contextMenu = electron_1.Menu.buildFromTemplate(actions);
    contextMenu.insert(Math.min(position, contextMenu.items.length), new electron_1.MenuItem(options));
    return contextMenu;
}
`;

const TRANSLATED_TRAY = `'use strict';
function refreshTray(actions, count, position, options) {
    let contextMenu;
    countItem.label = count > 0 ? \`\${count} 个智能体运行中\` : '没有智能体在运行';
    const translatedActions = actions.map(action => {
        if (action.label === 'No agents running') action.label = '没有智能体在运行';
        if (action.label && action.label.startsWith('Open ')) action.label = '打开 Antigravity';
        if (action.label === 'Quit') action.label = '退出';
        return action;
    });
    contextMenu = electron_1.Menu.buildFromTemplate(translatedActions);
    if (options && typeof options === 'object') {
        if (options.label === 'Connect to WSL') options = { ...options, label: '连接到 WSL' };
        else if (options.label === 'Reopen Locally') options = { ...options, label: '在本地重新打开' };
    }
    contextMenu.insert(Math.min(position, contextMenu.items.length), new electron_1.MenuItem(options));
    return contextMenu;
}
`;

const ORIGINAL_DESKTOP_TRAY = `'use strict';
function buildItems(a, r) {
    const items = [];
    items.push({ label: 'Review in Hub', click: () => a.review(r) });
    items.push({
        // Escape '&' as '&&' for Electron Menu.buildFromTemplate accelerator mnemonic.
        label: r.status === 'needs_confirmation' ? 'Deny && Stop' : 'Stop',
        click: () => a.stop(r.actorId),
    });
        { id: exports.TRAY_STOP_ALL_ID, label: 'Stop all agents', click: () => a.stopAll() },
    return items;
}
`;

const TRANSLATED_DESKTOP_TRAY = `'use strict';
function buildItems(a, r) {
    const items = [];
    items.push({ label: '在中心查看', click: () => a.review(r) });
    items.push({
        // Escape '&' as '&&' for Electron Menu.buildFromTemplate accelerator mnemonic.
        label: r.status === 'needs_confirmation' ? '拒绝并停止' : '停止',
        click: () => a.stop(r.actorId),
    });
        { id: exports.TRAY_STOP_ALL_ID, label: '停止全部智能体', click: () => a.stopAll() },
    return items;
}
`;

const ORIGINAL_COMPUTER_TRAY = `'use strict';
const descriptor = {
                title: row.status === 'needs_confirmation'
                    ? 'An agent needs your confirmation'
                    : 'An agent needs your permission',
};
`;

const TRANSLATED_COMPUTER_TRAY = `'use strict';
const descriptor = {
                title: row.status === 'needs_confirmation'
                    ? '有智能体需要您确认'
                    : '有智能体需要您授权',
};
`;

function withLineEndings(content, lineEnding) {
  return content.replace(/\r\n?/g, '\n').replace(/\n/g, lineEnding);
}

function writeFixture(translated, lineEnding) {
  const sample = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-menu-refresh-'));
  const dist = path.join(sample, 'dist');
  fs.mkdirSync(path.join(dist, 'computer'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'ideInstall'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'preload.js'), withLineEndings("'use strict';\n", lineEnding));
  fs.writeFileSync(path.join(dist, 'ideInstall', 'wizardPreload.js'), withLineEndings("'use strict';\n", lineEnding));
  fs.writeFileSync(path.join(dist, 'menu.js'), withLineEndings(translated ? TRANSLATED_MENU : ORIGINAL_MENU, lineEnding));
  fs.writeFileSync(path.join(dist, 'ipcHandlers.js'), withLineEndings(translated ? TRANSLATED_CONTEXT_MENU : ORIGINAL_CONTEXT_MENU, lineEnding));
  fs.writeFileSync(path.join(dist, 'tray.js'), withLineEndings(translated ? TRANSLATED_TRAY : ORIGINAL_TRAY, lineEnding));
  fs.writeFileSync(path.join(dist, 'provisionSplash.js'), withLineEndings("'use strict';\n", lineEnding));
  fs.writeFileSync(path.join(dist, 'computer', 'computerTray.js'), withLineEndings(translated ? TRANSLATED_COMPUTER_TRAY : ORIGINAL_COMPUTER_TRAY, lineEnding));
  fs.writeFileSync(path.join(dist, 'computer', 'desktopTrayController.js'), withLineEndings(translated ? TRANSLATED_DESKTOP_TRAY : ORIGINAL_DESKTOP_TRAY, lineEnding));
  return sample;
}

function fileHashes(root) {
  const hashes = {};
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const rel = path.relative(root, full).replace(/\\/g, '/');
        hashes[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      }
    }
  }
  walk(root);
  return hashes;
}

function applySilently(sample) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    applyTranslations(sample);
  } finally {
    console.log = originalLog;
  }
}

function countBareLf(buffer) {
  let count = 0;
  for (let index = 0; index < buffer.length; index++) {
    if (buffer[index] === 0x0a && (index === 0 || buffer[index - 1] !== 0x0d)) count++;
  }
  return count;
}

function assertRefreshed(sample, lineEnding) {
  const menu = fs.readFileSync(path.join(sample, 'dist', 'menu.js'), 'utf8');
  const contextMenu = fs.readFileSync(path.join(sample, 'dist', 'ipcHandlers.js'), 'utf8');
  const tray = fs.readFileSync(path.join(sample, 'dist', 'tray.js'), 'utf8');
  const desktopTrayBuffer = fs.readFileSync(path.join(sample, 'dist', 'computer', 'desktopTrayController.js'));
  const desktopTray = desktopTrayBuffer.toString('utf8');
  const computerTray = fs.readFileSync(path.join(sample, 'dist', 'computer', 'computerTray.js'), 'utf8');

  assert.equal((menu.match(/const menuTranslationMap = \{/g) || []).length, 1);
  assert.equal((contextMenu.match(/const contextMenuTranslationMap = \{/g) || []).length, 1);
  assert.match(menu, /electron_1\.Menu\.setApplicationMenu\(menu\)/);
  assert.match(tray, /electron_1\.Menu\.buildFromTemplate\(translatedActions\)/);
  assert.match(tray, /contextMenu\.insert\(Math\.min\(position, contextMenu\.items\.length\)/);
  assert.match(menu, /'Toggle Developer Tools': '打开或关闭开发者工具'/);
  assert.match(menu, /'Fork Conversation': '创建对话分支'/);
  assert.match(menu, /'Auto-Resolve': '自动标为已解决'/);
  assert.match(menu, /'For My Team': '供我的团队使用'/);
  assert.match(contextMenu, /'Continue as a New Conversation': '在新对话中继续'/);
  assert.match(contextMenu, /'For Me': '供我使用'/);
  assert.doesNotMatch(menu, /'Fork': '派生'|'For Me': '仅自己使用'/);
  assert.doesNotMatch(contextMenu, /'Auto-Resolve': '自动解决'|'For My Team': '团队共享'/);

  assert.match(desktopTray, /label: '在 Antigravity 中查看', click: \(\) => a\.review\(r\)/);
  assert.match(desktopTray, /label: r\.status === 'needs_confirmation' \? '拒绝并停止' : '停止'/);
  assert.match(desktopTray, /click: \(\) => a\.stop\(r\.actorId\)/);
  assert.match(desktopTray, /label: '停止全部智能体', click: \(\) => a\.stopAll\(\)/);
  assert.doesNotMatch(desktopTray, /Review in Hub|在中心查看/);
  assert.match(computerTray, /'有智能体需要您确认'/);
  assert.match(computerTray, /'有智能体需要您授权'/);
  if (lineEnding === '\r\n') assert.equal(countBareLf(desktopTrayBuffer), 0);
}

for (const [lineEndingName, lineEnding] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  for (const translated of [false, true]) {
    const kind = translated ? 'legacy translated tree' : 'original English tree';
    test(`refreshes ${kind} with ${lineEndingName} and remains byte-idempotent`, t => {
      const sample = writeFixture(translated, lineEnding);
      t.after(() => fs.rmSync(sample, { recursive: true, force: true }));

      applySilently(sample);
      assertRefreshed(sample, lineEnding);
      const firstHashes = fileHashes(sample);

      applySilently(sample);
      assertRefreshed(sample, lineEnding);
      assert.deepEqual(fileHashes(sample), firstHashes);
    });
  }
}
