'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const {
  TITLE_ENGINE_START_MARKER,
  TITLE_ENGINE_END_MARKER,
  DEFAULT_LOCALIZER_SETTINGS,
  getSettingsFilePath,
  readLocalizerSettings,
  writeLocalizerSettings,
  shouldTranslateConversationTitle,
  parseGoogleTranslateSinglePayload,
  translateTextWithGoogleFree,
  createConversationTitleTranslator,
  buildTitleTranslatorInjection,
} = require('../src/title-translator');
const { applyTranslations } = require('../localize');

test('默认配置与源码注释明确声明默认开启并使用免费谷歌翻译', () => {
  assert.deepEqual(DEFAULT_LOCALIZER_SETTINGS, {
    autoTranslateNewConversationTitles: true,
    titleTranslationProvider: 'google-free',
  });

  const src = fs.readFileSync(path.join(ROOT, 'src', 'title-translator.js'), 'utf8');
  assert.equal(src.includes('\r'), false, 'src/title-translator.js 必须保持纯 LF');
  assert.ok(src.includes('默认使用') && src.includes('谷歌翻译'), '源码注释必须明确写出默认使用的是谷歌翻译');

  const injection = buildTitleTranslatorInjection();
  assert.equal(injection.includes('\r'), false, '注入载荷必须保持纯 LF');
  assert.ok(injection.startsWith(TITLE_ENGINE_START_MARKER));
  assert.ok(injection.endsWith(TITLE_ENGINE_END_MARKER));
  assert.ok(injection.includes('谷歌翻译'));
  new vm.Script(injection, { filename: 'title-translator-injection.js' });
});

test('readLocalizerSettings 与 writeLocalizerSettings 持久化、缺省回退与符号链接拦截', t => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-title-cfg-'));
  t.after(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), DEFAULT_LOCALIZER_SETTINGS);

  const savedOff = writeLocalizerSettings({ autoTranslateNewConversationTitles: false }, { homeDir: tmpHome });
  assert.deepEqual(savedOff, {
    autoTranslateNewConversationTitles: false,
    titleTranslationProvider: 'google-free',
  });
  const rawJson = fs.readFileSync(getSettingsFilePath(tmpHome), 'utf8');
  assert.equal(rawJson.includes('\r'), false, '配置文件应为纯 LF');
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), savedOff);

  fs.writeFileSync(getSettingsFilePath(tmpHome), '{broken-json', 'utf8');
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), DEFAULT_LOCALIZER_SETTINGS);

  const symlinkFs = {
    ...fs,
    lstatSync: () => ({ isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false }),
  };
  assert.deepEqual(
    readLocalizerSettings({ homeDir: tmpHome, fsImpl: symlinkFs }),
    DEFAULT_LOCALIZER_SETTINGS,
    '读取符号链接配置应安全回退默认值'
  );
  assert.throws(
    () => writeLocalizerSettings({ autoTranslateNewConversationTitles: false }, { homeDir: tmpHome, fsImpl: symlinkFs }),
    /符号链接/,
    '拒绝写入符号链接配置文件或目录'
  );
});

test('shouldTranslateConversationTitle 与免费谷歌翻译响应解析', async () => {
  assert.equal(shouldTranslateConversationTitle('Fix Login Token Refresh'), true);
  assert.equal(shouldTranslateConversationTitle('Antigravity Chinese Localization'), true);
  assert.equal(shouldTranslateConversationTitle('修复登录令牌刷新'), false);
  assert.equal(shouldTranslateConversationTitle('修复 Login Bug'), false);
  assert.equal(shouldTranslateConversationTitle('   '), false);
  assert.equal(shouldTranslateConversationTitle('12345'), false);
  assert.equal(shouldTranslateConversationTitle('https://example.com/path'), false);
  assert.equal(shouldTranslateConversationTitle('C:\\Users\\demo\\project'), false);
  assert.equal(shouldTranslateConversationTitle('/Users/demo/project'), false);
  assert.equal(shouldTranslateConversationTitle('a'.repeat(161)), false);

  assert.equal(
    parseGoogleTranslateSinglePayload([
      [['修复', 'Fix'], [' 登录', ' Login'], [null, null]],
      null,
      'en',
    ]),
    '修复 登录'
  );
  assert.equal(parseGoogleTranslateSinglePayload(null), '');
  assert.equal(parseGoogleTranslateSinglePayload({ unexpected: true }), '');

  const requestedUrls = [];
  const translated = await translateTextWithGoogleFree('Localize New Conversation Titles', {
    endpoints: ['https://primary.invalid/single', 'https://fallback.invalid/single'],
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      if (url.startsWith('https://primary.invalid')) {
        return { ok: false, status: 503 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [[['本地化新对话标题', 'Localize New Conversation Titles']], null, 'en'],
      };
    },
  });
  assert.equal(translated, '本地化新对话标题');
  assert.equal(requestedUrls.length, 2);
  assert.ok(requestedUrls[1].includes('tl=zh-CN'));
  assert.ok(requestedUrls[1].includes('client=gtx'));
});

test('状态机：保护历史会话与手动改名，仅翻译启动后新建会话并支持重试与开关控制', async () => {
  const startTime = Date.parse('2026-12-15T12:00:00Z');
  let settings = { autoTranslateNewConversationTitles: true, titleTranslationProvider: 'google-free' };
  const updatedCalls = [];
  const translatedInputs = [];

  let conversations = [
    {
      id: 'hist-1',
      metadata: { createTime: '2026-12-15T11:00:00Z' },
      annotations: { title: 'Historical English Session' },
    },
    {
      id: 'new-empty-1',
      metadata: { createTime: '2026-12-15T11:59:59Z' },
      annotations: { title: '' },
    },
    {
      id: 'subagent-1',
      metadata: { createTime: '2026-12-15T12:00:05Z', parentConversationId: 'hist-1' },
      annotations: { title: 'Child Subagent Task' },
    },
  ];
  const byId = new Map(conversations.map((c) => [c.id, c]));

  const translator = createConversationTitleTranslator({
    getServerConnection: () => ({ baseUrl: 'http://127.0.0.1:8123', csrfToken: 'csrf-1' }),
    readSettings: () => settings,
    now: () => startTime,
    logger: { warn() {} },
    rpcCall: async (method, body) => {
      if (method === 'ListConversations') {
        return { conversations };
      }
      if (method === 'GetConversation') {
        return byId.get(body.conversationId);
      }
      if (method === 'UpdateConversation') {
        updatedCalls.push(body);
        const target = byId.get(body.conversationId);
        if (target) target.annotations.title = body.annotations.title;
        return target;
      }
      throw new Error(`Unexpected method ${method}`);
    },
    translateFn: async (title) => {
      translatedInputs.push(title);
      if (title === 'Race Renamed Session') {
        // 模拟翻译过程中用户手动修改了标题
        byId.get('new-race-1').annotations.title = 'User Manual Title';
        return '竞态翻译标题';
      }
      if (title === 'Flaky Title') {
        throw new Error('network error');
      }
      return `中文：${title}`;
    },
  });

  // 1. 首轮基线扫描：hist-1 历史会话被忽略，new-empty-1 登记为新会话，subagent-1 被忽略
  await translator.tick();
  assert.deepEqual(translatedInputs, []);
  assert.deepEqual(updatedCalls, []);

  // 2. new-empty-1 生成英文标题 + 启动后新建的 new-2 已有英文标题
  byId.get('new-empty-1').annotations.title = 'Build Localization Plugin';
  const new2 = {
    id: 'new-2',
    metadata: { createTime: '2026-12-15T12:00:10Z' },
    annotations: { title: 'Debug Tray Menu' },
  };
  const newRace = {
    id: 'new-race-1',
    metadata: { createTime: '2026-12-15T12:00:11Z' },
    annotations: { title: 'Race Renamed Session' },
  };
  const newFlaky = {
    id: 'new-flaky-1',
    metadata: { createTime: '2026-12-15T12:00:12Z' },
    annotations: { title: 'Flaky Title' },
  };
  conversations.push(new2, newRace, newFlaky);
  byId.set(new2.id, new2);
  byId.set(newRace.id, newRace);
  byId.set(newFlaky.id, newFlaky);

  await translator.tick();
  assert.deepEqual(updatedCalls, [
    { conversationId: 'new-empty-1', annotations: { title: '中文：Build Localization Plugin' } },
    { conversationId: 'new-2', annotations: { title: '中文：Debug Tray Menu' } },
  ]);
  assert.equal(byId.get('hist-1').annotations.title, 'Historical English Session');
  assert.equal(byId.get('subagent-1').annotations.title, 'Child Subagent Task');
  assert.equal(byId.get('new-race-1').annotations.title, 'User Manual Title', '手动改名不得被覆盖');

  // 3. 用户把已自动翻译的 new-2 手动改回英文，不应二次覆盖；Flaky Title 最多重试 2 次后放弃
  byId.get('new-2').annotations.title = 'Manual English Override';
  await translator.tick(); // Flaky 第 2 次失败
  await translator.tick(); // Flaky 达到上限不再请求
  assert.equal(translatedInputs.filter((x) => x === 'Flaky Title').length, 2);
  assert.equal(translatedInputs.includes('Manual English Override'), false);

  // 4. 关闭开关后不再发出任何 RPC
  settings = { autoTranslateNewConversationTitles: false, titleTranslationProvider: 'google-free' };
  const new3 = {
    id: 'new-3',
    metadata: { createTime: '2026-12-15T12:01:00Z' },
    annotations: { title: 'Should Not Translate When Off' },
  };
  conversations.push(new3);
  byId.set(new3.id, new3);
  await translator.tick();
  assert.equal(byId.get('new-3').annotations.title, 'Should Not Translate When Off');
});

test('applyTranslations 向 dist/main.js 注入纯 LF 合法引擎且幂等', t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-main-inject-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
  fs.cpSync(path.join(ROOT, 'extracted'), tmpRoot, { recursive: true });

  const mainPath = path.join(tmpRoot, 'dist', 'main.js');
  const rawMain = fs.readFileSync(mainPath, 'utf8');
  const markerIdx = rawMain.indexOf(TITLE_ENGINE_START_MARKER);
  const cleanMain = (markerIdx !== -1 ? rawMain.slice(0, markerIdx) : rawMain).trimEnd() + '\n';
  fs.writeFileSync(mainPath, cleanMain, 'utf8');

  applyTranslations(tmpRoot);
  const firstOut = fs.readFileSync(mainPath, 'utf8');
  assert.equal(firstOut.includes('\r'), false, 'dist/main.js 注入后必须保持纯 LF');
  assert.equal(firstOut.split(TITLE_ENGINE_START_MARKER).length - 1, 1);
  assert.equal(firstOut.split(TITLE_ENGINE_END_MARKER).length - 1, 1);
  new vm.Script(firstOut, { filename: 'dist/main.js' });

  applyTranslations(tmpRoot);
  const secondOut = fs.readFileSync(mainPath, 'utf8');
  assert.equal(secondOut, firstOut, '重复执行 applyTranslations 必须完全幂等');
});

test('控制中心后端 /api/settings 与 /api/status 读写与安全校验', async t => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-http-settings-'));
  const prevUserProfile = process.env.USERPROFILE;
  const prevHome = process.env.HOME;
  process.env.USERPROFILE = tmpHome;
  process.env.HOME = tmpHome;

  const localizerApp = require('../localize');
  await new Promise((resolve) => localizerApp.server.listen(0, '127.0.0.1', resolve));
  const port = localizerApp.server.address().port;

  t.after(async () => {
    await new Promise((resolve) => localizerApp.server.close(resolve));
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  const requestJson = (method, reqPath, bodyObj = null, includeToken = true) =>
    new Promise((resolve, reject) => {
      const bodyStr = bodyObj === null ? null : JSON.stringify(bodyObj);
      const headers = { Host: `127.0.0.1:${port}` };
      if (bodyStr !== null) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(bodyStr);
      }
      if (includeToken) {
        headers['X-Localizer-Token'] = localizerApp.CSRF_TOKEN;
      }
      const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
      });
      req.on('error', reject);
      if (bodyStr !== null) req.write(bodyStr);
      req.end();
    });

  const getRes = await requestJson('GET', '/api/settings');
  assert.equal(getRes.status, 200);
  assert.deepEqual(getRes.body.settings, DEFAULT_LOCALIZER_SETTINGS);

  const statusRes = await requestJson('GET', `/api/status?useDefault=false&customPath=${encodeURIComponent(tmpHome)}`);
  assert.equal(statusRes.status, 200);
  assert.deepEqual(statusRes.body.settings, DEFAULT_LOCALIZER_SETTINGS);

  const noTokenRes = await requestJson('POST', '/api/settings', { autoTranslateNewConversationTitles: false }, false);
  assert.equal(noTokenRes.status, 403);

  const badTypeRes = await requestJson('POST', '/api/settings', { autoTranslateNewConversationTitles: 'yes' });
  assert.equal(badTypeRes.status, 400);

  const postRes = await requestJson('POST', '/api/settings', { autoTranslateNewConversationTitles: false });
  assert.equal(postRes.status, 200);
  assert.deepEqual(postRes.body.settings, {
    autoTranslateNewConversationTitles: false,
    titleTranslationProvider: 'google-free',
  });

  const getAfterRes = await requestJson('GET', '/api/settings');
  assert.equal(getAfterRes.body.settings.autoTranslateNewConversationTitles, false);
});
