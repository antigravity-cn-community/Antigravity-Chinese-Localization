'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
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
  normalizeExcludeKeywords,
  readLocalizerSettings,
  writeLocalizerSettings,
  shouldTranslateConversationTitle,
  parseGoogleTranslateSinglePayload,
  parseRetryAfterMs,
  translateTextWithGoogleFree,
  createConversationTitleTranslator,
  buildTitleTranslatorInjection,
} = require('../src/title-translator');
const { applyTranslations } = require('../localize');

test('默认配置与源码注释明确声明默认开启并使用免费谷歌翻译', () => {
  assert.deepEqual(DEFAULT_LOCALIZER_SETTINGS, {
    autoTranslateNewConversationTitles: true,
    titleTranslationProvider: 'google-free',
    titleExcludeKeywords: [],
  });
  assert.ok(Object.isFrozen(DEFAULT_LOCALIZER_SETTINGS.titleExcludeKeywords));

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
  const first = readLocalizerSettings({ homeDir: tmpHome });
  first.titleExcludeKeywords.push('private');
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }).titleExcludeKeywords, []);

  fs.writeFileSync(getSettingsFilePath(tmpHome), '{"autoTranslateNewConversationTitles":true}');
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), DEFAULT_LOCALIZER_SETTINGS);

  const savedOff = writeLocalizerSettings({ autoTranslateNewConversationTitles: false }, { homeDir: tmpHome });
  assert.deepEqual(savedOff, {
    autoTranslateNewConversationTitles: false,
    titleTranslationProvider: 'google-free',
    titleExcludeKeywords: [],
  });
  const rawJson = fs.readFileSync(getSettingsFilePath(tmpHome), 'utf8');
  assert.equal(rawJson.includes('\r'), false, '配置文件应为纯 LF');
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), savedOff);

  for (const raw of ['{broken-json', 'null', '[]', '"text"', '42', '{"titleExcludeKeywords":"private"}']) {
    fs.writeFileSync(getSettingsFilePath(tmpHome), raw);
    assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), savedOff);
  }
  fs.writeFileSync(getSettingsFilePath(tmpHome), '{broken-json');
  const recovered = writeLocalizerSettings({ titleExcludeKeywords: [' Private ', 'PRIVATE'] }, { homeDir: tmpHome });
  assert.deepEqual(recovered, { ...savedOff, titleExcludeKeywords: ['Private'] });
  const enabled = writeLocalizerSettings({ autoTranslateNewConversationTitles: true }, { homeDir: tmpHome });
  assert.deepEqual(enabled, { ...recovered, autoTranslateNewConversationTitles: true });
  assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome }), enabled);

  for (const [method, code] of [['lstatSync', 'EACCES'], ['readFileSync', 'EACCES'], ['readFileSync', 'ENOENT']]) {
    const fsImpl = { ...fs, [method]() { throw Object.assign(new Error(code), { code }); } };
    assert.deepEqual(readLocalizerSettings({ homeDir: tmpHome, fsImpl }), savedOff);
  }
  assert.deepEqual(readLocalizerSettings({ fsImpl: { lstatSync: () => fs.lstatSync(tmpHome) } }), savedOff);

  const symlinkFs = {
    ...fs,
    lstatSync: () => ({ isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false }),
  };
  assert.deepEqual(
    readLocalizerSettings({ homeDir: tmpHome, fsImpl: symlinkFs }),
    savedOff,
    '读取符号链接配置应关闭翻译'
  );
  assert.throws(
    () => writeLocalizerSettings({ autoTranslateNewConversationTitles: false }, { homeDir: tmpHome, fsImpl: symlinkFs }),
    /符号链接/,
    '拒绝写入符号链接配置文件或目录'
  );
  const targetLink = { lstatSync: p => p === tmpHome ? fs.lstatSync(p) : symlinkFs.lstatSync() };
  assert.throws(() => writeLocalizerSettings({}, { homeDir: tmpHome, fsImpl: targetLink }), /符号链接/);
});

test('排除词去空、按大小写去重，在截断后去重并限制数量', () => {
  const long = 'X'.repeat(64);
  const keywords = normalizeExcludeKeywords(['  Token ', '', '   ', null, 'TOKEN', long + '1', long + '2']);
  assert.deepEqual(keywords, ['Token', long]);
  assert.deepEqual(normalizeExcludeKeywords(null), []);
  const many = Array.from({ length: 105 }, (_, i) => String(i));
  assert.deepEqual(normalizeExcludeKeywords(many), many.slice(0, 100));
  assert.equal(shouldTranslateConversationTitle('  Refresh MyAccessTOKEN  ', [' token ']), false);
  assert.equal(shouldTranslateConversationTitle('Refresh Login', keywords), true);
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
    fetchImpl: async (url, options) => {
      assert.equal(options.credentials, 'omit');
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

test('Retry-After 支持秒数、HTTP 日期、上下限及无效值', () => {
  const now = Date.parse('Sun, 06 Nov 1994 08:49:00 GMT');
  for (const [value, expected] of [
    [' 23 ', 23000], ['0', 1000], ['999999', 300000], ['9'.repeat(400), 300000],
    ['Sun, 06 Nov 1994 08:49:37 GMT', 37000], ['Sunday, 06-Nov-94 08:49:37 GMT', 37000],
    ['Sun Nov  6 08:49:37 1994', 37000], ['Sun, 06 Nov 1994 07:00:00 GMT', 1000],
    ['Sun, 06 Nov 1994 10:00:00 GMT', 300000],
    [undefined, 0], [null, 0], ['', 0], ['invalid', 0], ['-1', 0], ['1.5', 0],
    ['Foo, 06 Nov 1994 08:49:37 GMT', 0], ['Thu, 31 Nov 1994 08:49:37 GMT', 0],
  ]) assert.equal(parseRetryAfterMs(value, now), expected, String(value));
});

test('免费谷歌翻译收到 429 时传回限流信息且不请求备用端点', async () => {
  for (const [headers, wait] of [
    [{ get: name => name === 'retry-after' ? '21' : null }, 21000],
    [{ 'Retry-After': '37' }, 37000], [{ 'retry-after': '12' }, 12000], [undefined, 0],
  ]) {
    let requests = 0;
    await assert.rejects(translateTextWithGoogleFree('English Title', {
      fetchImpl: async (_url, options) => {
        requests++;
        assert.equal(options.credentials, 'omit');
        return { ok: false, status: 429, headers };
      },
    }), { status: 429, isRateLimited: true, retryAfterMs: wait });
    assert.equal(requests, 1);
  }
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

function newConversation(id, title = id) {
  return { id, annotations: { title }, metadata: { createTime: new Date(1000).toISOString() } };
}

function translatorForTest(conversations, options) {
  return createConversationTitleTranslator({
    now: () => 1000,
    getServerConnection: () => ({ baseUrl: 'http://localhost', csrfToken: 'test' }),
    logger: { warn() {} },
    rpcCall: async (method, body) => {
      if (method === 'ListConversations') return { conversations };
      const conv = conversations.find(c => c.id === body.conversationId);
      if (method === 'UpdateConversation') conv.annotations.title = body.annotations.title;
      return conv;
    },
    ...options,
  });
}

test('全局冷却从响应时刻起算，保留基线，成功后重置退避，普通失败独立计数', async () => {
  let clock = 1000;
  const calls = [];
  const conversations = [newConversation('First'), newConversation('Second'), newConversation('History')];
  conversations[2].metadata.createTime = new Date(0).toISOString();
  const outcomes = [
    { isRateLimited: true, retryAfterMs: 20000 }, { status: 429 }, new Error('普通网络错误'),
    '第二个会话', '首个会话', { status: 429 }, '第三个会话',
  ];
  const translator = translatorForTest(conversations, {
    now: () => clock,
    translateFn: async title => {
      calls.push(title);
      clock += 400;
      const result = outcomes.shift();
      if (typeof result === 'string') return result;
      throw result;
    },
  });
  await translator.tick();
  assert.deepEqual(translator.getSnapshotState(), { baselineCaptured: true, ignoredCount: 1, observedNewCount: 2 });
  assert.deepEqual(calls, ['First']);
  async function tickAtCooldownEnd(delay) {
    const count = calls.length;
    clock += delay - 1;
    await translator.tick();
    assert.equal(calls.length, count);
    clock++;
    await translator.tick();
  }
  await tickAtCooldownEnd(20000);
  assert.deepEqual(calls, ['First', 'First']);
  await tickAtCooldownEnd(30000);
  assert.deepEqual(calls, ['First', 'First', 'First', 'Second']);
  conversations.push(newConversation('Third'));
  await translator.tick();
  assert.deepEqual(calls.slice(4), ['First', 'Third']);
  await tickAtCooldownEnd(15000);
  assert.deepEqual(calls.slice(4), ['First', 'Third', 'Third']);
  assert.deepEqual(conversations.map(c => c.annotations.title), ['首个会话', '第二个会话', 'History', '第三个会话']);
});

test('连续限流最长退避五分钟，每个会话达到限流上限后让出队列', async () => {
  let clock = 1000;
  const calls = [];
  const conversations = ['First', 'Second', 'Third'].map(id => newConversation(id));
  const translator = translatorForTest(conversations, {
    now: () => clock,
    translateFn: async title => {
      calls.push(title);
      throw { status: 429 };
    },
  });
  await translator.tick();
  for (const delay of [15000, 30000, 60000, 120000, 240000, 300000, 300000, 300000, 300000]) {
    const count = calls.length;
    clock += delay - 1;
    await translator.tick();
    assert.equal(calls.length, count);
    clock++;
    await translator.tick();
  }
  assert.deepEqual(calls, ['First', 'First', 'First', 'Second', 'Second', 'Second', 'Third', 'Third', 'Third']);
});

test('每个标题发送前读取设置，写回前再查，移除排除词后可继续处理', async () => {
  const conversations = ['Public', 'Secret Plan', 'Draft'].map(id => newConversation(id));
  const calls = [];
  const updates = [];
  let settings = { autoTranslateNewConversationTitles: true, titleExcludeKeywords: [] };
  const translator = translatorForTest(conversations, {
    readSettings: () => settings,
    translateFn: async title => {
      calls.push(title);
      if (title === 'Public') settings.titleExcludeKeywords = ['secret'];
      return '翻译结果';
    },
    rpcCall: async (method, body) => {
      if (method === 'ListConversations') return { conversations };
      const conv = conversations.find(c => c.id === body.conversationId);
      if (method === 'GetConversation' && conv.id === 'Draft' && settings.titleExcludeKeywords.length) {
        settings.titleExcludeKeywords.push('Draft');
      }
      if (method === 'UpdateConversation') updates.push(conv.id);
      return conv;
    },
  });
  await translator.tick();
  await translator.tick();
  assert.deepEqual(calls, ['Public', 'Draft']);
  assert.deepEqual(updates, ['Public']);
  settings = { ...settings, titleExcludeKeywords: [] };
  await translator.tick();
  assert.deepEqual(calls, ['Public', 'Draft', 'Secret Plan', 'Draft']);
  assert.deepEqual(updates, ['Public', 'Secret Plan', 'Draft']);
});

test('实际执行注入的 IIFE，模拟 Electron、配置与 RPC 验证排除词和 429 冷却', async () => {
  let clock = 1000;
  let poll;
  const calls = [];
  const updates = [];
  const conversations = [newConversation('Private Notes'), newConversation('Public Notes')];
  const fakeHttp = {
    request(url, _options, callback) {
      const req = new EventEmitter();
      req.setTimeout = () => {};
      req.end = body => {
        const method = url.pathname.split('/').pop();
        const params = JSON.parse(body);
        let result = { conversations };
        if (method === 'GetConversation') result = conversations.find(c => c.id === params.conversationId);
        if (method === 'UpdateConversation') updates.push(params);
        const res = new EventEmitter();
        res.statusCode = 200;
        callback(res);
        res.emit('data', Buffer.from(JSON.stringify(result)));
        res.emit('end');
      };
      return req;
    },
  };
  const modules = {
    'node:http': fakeHttp,
    'node:fs': {
      lstatSync: () => ({ isSymbolicLink: () => false, isFile: () => true }),
      readFileSync: () => '{"titleExcludeKeywords":[" PRIVATE "]}',
    },
    './authBootstrap': { getActiveLsBaseUrl: () => 'http://localhost', getActiveLsCsrfToken: () => 'test' },
    electron: {
      app: {},
      net: { fetch: async (url, options) => {
        calls.push([new URL(url).searchParams.get('q'), options.credentials]);
        if (calls.length === 1) return { ok: false, status: 429, headers: { 'Retry-After': '32' } };
        return { ok: true, json: async () => [[['公开笔记']]] };
      } },
    },
  };
  new vm.Script(buildTitleTranslatorInjection()).runInNewContext({
    require: name => modules[name] || require(name),
    Date: class extends Date { static now() { return clock; } },
    URL, Buffer,
    setInterval: fn => { poll = fn; },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [['Public Notes', 'omit']]);
  clock += 31999;
  poll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  clock++;
  poll();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [['Public Notes', 'omit'], ['Public Notes', 'omit']]);
  assert.deepEqual(updates, [{ conversationId: 'Public Notes', annotations: { title: '公开笔记' } }]);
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
    titleExcludeKeywords: [],
  });

  const keywordsOnly = await requestJson('POST', '/api/settings', { titleExcludeKeywords: [' Key ', 'KEY'] });
  assert.equal(keywordsOnly.status, 200);
  assert.deepEqual(keywordsOnly.body.settings, { ...postRes.body.settings, titleExcludeKeywords: ['Key'] });
  for (const invalid of [null, 'Key', [1], ['Key', false]]) {
    const response = await requestJson('POST', '/api/settings', {
      autoTranslateNewConversationTitles: true, titleExcludeKeywords: invalid,
    });
    assert.equal(response.status, 400);
  }
  assert.equal((await requestJson('POST', '/api/settings', {})).status, 400);

  const getAfterRes = await requestJson('GET', '/api/settings');
  assert.deepEqual(getAfterRes.body.settings, keywordsOnly.body.settings);
  const both = await requestJson('POST', '/api/settings', { autoTranslateNewConversationTitles: true, titleExcludeKeywords: [] });
  assert.equal(both.status, 200);
  assert.deepEqual(both.body.settings, DEFAULT_LOCALIZER_SETTINGS);
});
