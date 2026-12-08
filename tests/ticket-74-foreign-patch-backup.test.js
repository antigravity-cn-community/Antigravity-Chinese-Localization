'use strict';

/**
 * Ticket-74：第三方汉化补丁不得被当作官方原版备份
 *
 * 用户若此前装过其他汉化项目的补丁，app.asar 不含本项目指纹，旧逻辑会把它当成“官方原版”
 * 写入 app.asar.bak，之后“还原英文”还原出来的仍是第三方补丁。
 * 覆盖：CJK 计数与分类、状态探测、备份候选过滤、Node 自动恢复流程，以及 Windows 离线 .bat 流程。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const {
  FOREIGN_CJK_THRESHOLD,
  countCjkChars,
  classifyAsarBuffer,
  findValidOfficialBackup
} = require('../src/backup-utils');
const {
  isLocalizedAsar,
  isForeignPatchedAsar,
  isNonOfficialAsar,
  checkClientStatus,
  executeAutoRestore
} = require('../auto-restore');
const { readAsarPackageVersion } = require('../asar-version');

const ROOT = path.resolve(__dirname, '..');

function archive(tree, data = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(tree), 'utf8');
  const headerSize = 8 + Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(headerSize);
  header.writeUInt32LE(headerSize - 4, 0);
  header.writeInt32LE(json.length, 4);
  json.copy(header, 8);
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(headerSize, 4);
  return Buffer.concat([prefix, header, data]);
}

function packed(version, payload) {
  const metadata = Buffer.from(JSON.stringify({ name: 'antigravity-client', version }));
  const entry = { size: metadata.length, offset: String(payload.length) };
  return archive(
    { files: { 'main.bin': { offset: '0', size: payload.length }, 'package.json': entry } },
    Buffer.concat([payload, metadata])
  );
}

// 官方原版：只有零星中文（真实 v2.38.0 整个归档仅 49 个 CJK 字符）
const packedOfficial = version => packed(version, Buffer.from('official_binary_data 简体中文 '.repeat(5)));
// 第三方汉化补丁：大量中文、无本项目指纹
const packedForeign = version => packed(version, Buffer.from('"Settings":"设置","Cancel":"取消",'.repeat(800)));
// 本项目汉化包：带指纹
const packedOurs = version => packed(version, Buffer.from('// Antigravity 2.0 Chinese Localization Engine 设置'.repeat(10)));

async function workspace(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'antigravity-foreign-patch-test-'));
  t.after(async () => {
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.match(path.basename(resolved), /^antigravity-foreign-patch-test-/);
    await fs.rm(resolved, { recursive: true, force: true });
  });
  return directory;
}

async function appLayout(t, asarBytes) {
  const dir = await workspace(t);
  const appDir = path.join(dir, 'app');
  const resDir = path.join(appDir, 'resources');
  await fs.mkdir(resDir, { recursive: true });
  await fs.writeFile(path.join(resDir, 'app.asar'), asarBytes);
  return { dir, appDir, resDir, asarPath: path.join(resDir, 'app.asar'), backupPath: path.join(resDir, 'app.asar.bak') };
}

test('countCjkChars 只统计完整的 UTF-8 CJK 字符并支持提前返回', () => {
  assert.equal(countCjkChars(Buffer.from('abc')), 0);
  assert.equal(countCjkChars(Buffer.from('设置 Settings 取消')), 4);
  assert.equal(countCjkChars(Buffer.from('设置').subarray(0, 4)), 1, '被截断的字符不计入');
  assert.equal(countCjkChars(Buffer.from('设'.repeat(100)), 10), 10);
});

test('classifyAsarBuffer 区分官方原版、本项目汉化包与第三方汉化补丁', () => {
  assert.deepEqual(classifyAsarBuffer(packedOfficial('2.38.0')), { localized: false, foreign: false });
  assert.deepEqual(classifyAsarBuffer(packedOurs('2.38.0')), { localized: true, foreign: false });
  assert.deepEqual(classifyAsarBuffer(packedForeign('2.38.0')), { localized: false, foreign: true });
  const justBelow = Buffer.from('设'.repeat(FOREIGN_CJK_THRESHOLD - 1));
  assert.equal(classifyAsarBuffer(justBelow).foreign, false, '阈值以下不应判为第三方补丁');
});

test('文件级判定：第三方补丁不是本项目汉化，但也不是官方原版', async t => {
  const dir = await workspace(t);
  const foreign = path.join(dir, 'foreign.asar');
  const official = path.join(dir, 'official.asar');
  await fs.writeFile(foreign, packedForeign('2.38.0'));
  await fs.writeFile(official, packedOfficial('2.38.0'));
  assert.equal(isLocalizedAsar(foreign), false);
  assert.equal(isForeignPatchedAsar(foreign), true);
  assert.equal(isNonOfficialAsar(foreign), true);
  assert.equal(isNonOfficialAsar(official), false);
  assert.equal(isForeignPatchedAsar(path.join(dir, 'missing.asar')), false);
});

test('checkClientStatus 报告 isForeignPatched，且备份查找跳过第三方补丁归档', async t => {
  const { appDir, resDir } = await appLayout(t, packedForeign('2.38.0'));
  await fs.writeFile(path.join(resDir, 'app.asar.backup-0123456789abcdef-1700000000'), packedForeign('2.38.0'));

  const status = await checkClientStatus({ appDir });
  assert.equal(status.isLocalized, false);
  assert.equal(status.isForeignPatched, true);
  assert.equal(status.isUpdateOverwritten, true, '仍允许安装本项目汉化包');
  assert.equal(status.hasBackup, false, '第三方补丁归档不能算作官方备份');

  // 默认过滤器（未传 isLocalizedAsar）同样跳过第三方补丁
  assert.equal(findValidOfficialBackup({ resourcesDir: resDir, targetVersion: '2.38.0' }).match, null);
});

test('executeAutoRestore 遇到第三方补丁：照常安装，但绝不把它写成 app.asar.bak', async t => {
  const { dir, appDir, asarPath, backupPath } = await appLayout(t, packedForeign('2.38.0'));
  const patchBytes = packedOurs('2.38.0');
  await fs.writeFile(path.join(dir, 'app.asar.ready'), patchBytes);

  const result = await executeAutoRestore({
    appDir,
    workspaceDir: dir,
    isAppRunning: async () => false,
    stopProcesses: async () => {}
  });

  assert.equal(result.success, true);
  assert.equal(result.code, 'RESTORED');
  assert.equal(result.foreignPatchSkipped, true);
  assert.equal(result.backupPath, null);
  assert.match(result.message, /其他汉化补丁/);
  assert.equal(fsSync.existsSync(backupPath), false, '不得生成被第三方补丁污染的备份');
  assert.deepEqual(await fs.readFile(asarPath), patchBytes);
});

test('executeAutoRestore 遇到第三方补丁时保留已有的同版本官方备份', async t => {
  const { dir, appDir, backupPath } = await appLayout(t, packedForeign('2.38.0'));
  const officialBytes = packedOfficial('2.38.0');
  await fs.writeFile(backupPath, officialBytes);
  await fs.writeFile(path.join(dir, 'app.asar.ready'), packedOurs('2.38.0'));

  const result = await executeAutoRestore({
    appDir,
    workspaceDir: dir,
    isAppRunning: async () => false,
    stopProcesses: async () => {}
  });

  assert.equal(result.success, true);
  assert.equal(result.foreignPatchSkipped, false);
  assert.deepEqual(await fs.readFile(backupPath), officialBytes, '已有官方备份保持不变');
});

test('一键更新汉化.bat 离线安装遇到第三方补丁时不生成 app.asar.bak', { skip: process.platform !== 'win32' }, async t => {
  const readyVersion = readAsarPackageVersion(path.join(ROOT, 'app.asar.ready'));
  assert.ok(readyVersion, '仓库内 app.asar.ready 版本可读');
  const { resDir, asarPath, backupPath } = await appLayout(t, packedForeign(readyVersion));

  const run = spawnSync('cmd.exe', ['/c', path.join(ROOT, '一键更新汉化.bat')], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      ANTIGRAVITY_FORCE_LEGACY: '1',
      ANTIGRAVITY_BATCH_NOPAUSE: '1',
      ANTIGRAVITY_NO_START: '1',
      ANTIGRAVITY_SKIP_TASKKILL: '1',
      ANTIGRAVITY_TARGET_DIR: resDir
    }
  });

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(fsSync.existsSync(backupPath), false, '不得生成被第三方补丁污染的备份');
  assert.deepEqual(await fs.readFile(asarPath), await fs.readFile(path.join(ROOT, 'app.asar.ready')));
});
