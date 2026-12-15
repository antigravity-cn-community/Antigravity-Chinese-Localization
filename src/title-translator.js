'use strict';

/**
 * Antigravity 新建会话标题自动翻译模块
 *
 * 默认行为说明：
 * - 「新建会话标题自动翻译」选项默认开启（autoTranslateNewConversationTitles: true）；
 * - 底层默认使用的是免费免密钥的谷歌翻译公共接口（google-free，
 *   即 https://translate.googleapis.com/translate_a/single?client=gtx）；
 * - 仅对客户端本次启动后新建的顶层会话首次生成的纯英文标题进行自动翻译，
 *   不修改启动前已有的历史会话标题，也不覆盖用户手动重命名的标题。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TITLE_ENGINE_START_MARKER = '// Antigravity 2.0 Conversation Title Translator Start';
const TITLE_ENGINE_END_MARKER = '// Antigravity 2.0 Conversation Title Translator End';
const SETTINGS_FILE_NAME = '.antigravity-cn-localizer.json';

// 默认设置：默认开启新建会话标题自动翻译，且默认使用免费谷歌翻译（google-free）
const DEFAULT_LOCALIZER_SETTINGS = Object.freeze({
  autoTranslateNewConversationTitles: true,
  titleTranslationProvider: 'google-free',
  titleExcludeKeywords: Object.freeze([]),
});

// 默认使用的免费谷歌翻译公共接口端点（优先 googleapis，异常时回退 google.com）
const DEFAULT_GOOGLE_TRANSLATE_ENDPOINTS = Object.freeze([
  'https://translate.googleapis.com/translate_a/single',
  'https://translate.google.com/translate_a/single',
]);

function getSettingsFilePath(homeDir = os.homedir()) {
  const baseDir = typeof homeDir === 'string' && homeDir.trim() ? homeDir : os.homedir();
  return path.join(baseDir, SETTINGS_FILE_NAME);
}

function normalizeExcludeKeywords(list) {
  if (!Array.isArray(list)) return [];
  const keywords = [];
  const seen = new Set();
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const keyword = entry.trim().slice(0, 64).trimEnd();
    const key = keyword.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
    if (keywords.length === 100) break;
  }
  return keywords;
}

// 仅在配置文件尚不存在时默认开启。无法可靠读取用户设置时，停止向外发送标题。
function readLocalizerSettings({ homeDir, fsImpl = fs } = {}) {
  const defaults = { ...DEFAULT_LOCALIZER_SETTINGS, titleExcludeKeywords: [] };
  const disabled = { ...defaults, autoTranslateNewConversationTitles: false };
  const filePath = getSettingsFilePath(homeDir);
  let stat;
  try {
    stat = fsImpl.lstatSync(filePath);
  } catch (err) {
    return err && err.code === 'ENOENT' ? defaults : disabled;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return disabled;
  try {
    const raw = fsImpl.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return disabled;
    }
    const { autoTranslateNewConversationTitles, titleExcludeKeywords } = parsed;
    if (autoTranslateNewConversationTitles !== undefined && typeof autoTranslateNewConversationTitles !== 'boolean') {
      return disabled;
    }
    if (titleExcludeKeywords !== undefined &&
        !(Array.isArray(titleExcludeKeywords) && titleExcludeKeywords.every(entry => typeof entry === 'string'))) {
      return disabled;
    }
    return {
      ...defaults,
      autoTranslateNewConversationTitles: autoTranslateNewConversationTitles ?? defaults.autoTranslateNewConversationTitles,
      titleExcludeKeywords: normalizeExcludeKeywords(titleExcludeKeywords),
    };
  } catch (_) {
    return disabled;
  }
}

/**
 * 原子写入本地化附加设置（拒绝写入符号链接目录或符号链接配置文件）。
 */
function writeLocalizerSettings(partial, { homeDir, fsImpl = fs } = {}) {
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
    throw new Error('设置参数必须是合法的 JSON 对象');
  }
  const baseDir = typeof homeDir === 'string' && homeDir.trim() ? homeDir : os.homedir();
  const resolvedHome = path.resolve(baseDir);
  try {
    const dirStat = fsImpl.lstatSync(resolvedHome);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error('拒绝写入符号链接或非目录的配置根目录');
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      fsImpl.mkdirSync(resolvedHome, { recursive: true });
    } else {
      throw err;
    }
  }

  const filePath = path.join(resolvedHome, SETTINGS_FILE_NAME);
  try {
    const targetStat = fsImpl.lstatSync(filePath);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new Error('拒绝写入符号链接或非普通配置文件');
    }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      throw err;
    }
  }

  const current = readLocalizerSettings({ homeDir: resolvedHome, fsImpl });
  const next = {
    autoTranslateNewConversationTitles:
      typeof partial.autoTranslateNewConversationTitles === 'boolean'
        ? partial.autoTranslateNewConversationTitles
        : current.autoTranslateNewConversationTitles,
    // 默认使用的是免费谷歌翻译（google-free）
    titleTranslationProvider: 'google-free',
    titleExcludeKeywords: partial.titleExcludeKeywords === undefined
      ? current.titleExcludeKeywords
      : normalizeExcludeKeywords(partial.titleExcludeKeywords),
  };

  const tmpPath = path.join(
    resolvedHome,
    `${SETTINGS_FILE_NAME}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  );
  try {
    fsImpl.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
    fsImpl.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fsImpl.existsSync && fsImpl.existsSync(tmpPath)) {
        fsImpl.unlinkSync(tmpPath);
      }
    } catch (_) {}
    throw err;
  }
  return next;
}

/**
 * 判断某个会话标题是否适合自动翻译为中文。
 * 跳过空文本、超长异常标题、已包含中文字符、无英文字母、纯 URL 或纯本地路径。
 */
function shouldTranslateConversationTitle(title, excludeKeywords = []) {
  if (typeof title !== 'string') return false;
  const trimmed = title.trim();
  if (!trimmed || trimmed.length > 160) return false;
  if (/[\u4e00-\u9fff]/.test(trimmed)) return false;
  if (!/[a-zA-Z]/.test(trimmed)) return false;
  if (/^(?:https?|file|vscode-remote):\/\/\S+$/i.test(trimmed)) return false;
  if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/[\w.-]+\/)\S*$/.test(trimmed)) return false;
  const lowerTitle = trimmed.toLowerCase();
  return !normalizeExcludeKeywords(excludeKeywords).some(keyword => lowerTitle.includes(keyword.toLowerCase()));
}

/**
 * 解析免费谷歌翻译接口返回的 JSON 分段数组，返回清理后的中文文本。
 */
function parseGoogleTranslateSinglePayload(payload) {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    return '';
  }
  let out = '';
  for (let i = 0; i < payload[0].length; i++) {
    const seg = payload[0][i];
    if (Array.isArray(seg) && typeof seg[0] === 'string') {
      out += seg[0];
    }
  }
  return out.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (typeof headerValue !== 'string') return 0;
  const value = headerValue.trim();
  let delayMs;
  if (/^\d+$/.test(value)) {
    delayMs = Number(value) * 1000;
  } else {
    const date = new Date(value.endsWith(' GMT') ? value : value + ' GMT');
    if (!Number.isFinite(date.getTime()) || !Number.isFinite(nowMs)) return 0;
    // 核对 HTTP 日期格式，避免 Date.parse 把负数、小数或无效日期自动修正。
    const utc = date.toUTCString();
    if (value !== utc) {
      const [weekday, day, month, year, time] = utc.split(' ');
      const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const rfc850 = `${weekdays[date.getUTCDay()]}, ${day}-${month}-${year.slice(-2)} ${time} GMT`;
      const asctime = `${weekday.slice(0, 3)} ${month} ${day.replace(/^0/, ' ')} ${time} ${year}`;
      if (value !== rfc850 && value !== asctime) return 0;
    }
    delayMs = date.getTime() - nowMs;
  }
  return Math.min(300000, Math.max(1000, delayMs));
}

/**
 * 默认使用的免费谷歌翻译实现（google-free）：
 * 调用免密钥的 Google Translate 公共接口将英文会话标题翻译为简体中文（zh-CN）。
 */
async function translateTextWithGoogleFree(
  text,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = 6000,
    endpoints = DEFAULT_GOOGLE_TRANSLATE_ENDPOINTS,
  } = {}
) {
  if (typeof text !== 'string' || !text.trim()) {
    return '';
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前运行环境不支持 fetch，无法调用免费谷歌翻译');
  }

  let lastError = null;
  for (let i = 0; i < endpoints.length; i++) {
    const base = endpoints[i];
    const url = new URL(base);
    url.searchParams.set('client', 'gtx');
    url.searchParams.set('sl', 'auto');
    url.searchParams.set('tl', 'zh-CN');
    url.searchParams.set('dt', 't');
    url.searchParams.set('q', text.trim());

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch (_) {}
        }, timeoutMs)
      : null;
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }

    try {
      const response = await fetchImpl(url.toString(), {
        method: 'GET',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (response && response.status === 429) {
        const headers = response.headers;
        const retryAfter = headers && (typeof headers.get === 'function'
          ? headers.get('retry-after')
          : headers['retry-after'] || headers['Retry-After']);
        const err = new Error('免费谷歌翻译返回 HTTP 429');
        err.status = 429;
        err.isRateLimited = true;
        err.retryAfterMs = parseRetryAfterMs(retryAfter);
        throw err;
      }
      if (!response || !response.ok) {
        lastError = new Error(`免费谷歌翻译返回 HTTP ${response ? response.status : 'unknown'}`);
        continue;
      }
      const payload = await response.json();
      const translated = parseGoogleTranslateSinglePayload(payload);
      if (translated) {
        return translated;
      }
      lastError = new Error('免费谷歌翻译返回空译文');
    } catch (err) {
      if (err && (err.isRateLimited || err.status === 429)) throw err;
      lastError = err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError || new Error('免费谷歌翻译请求失败');
}

/**
 * 创建新建会话标题自动翻译状态机：
 * - 启动时抓取基线快照，历史已命名会话全部加入忽略集，绝不误改；
 * - 仅针对启动后新建的顶层会话在首次生成英文标题时翻译为中文；
 * - 写回前通过 GetConversation 二次校验，防止覆盖用户在翻译期间手动修改的标题。
 */
function createConversationTitleTranslator({
  getServerConnection,
  rpcCall,
  translateFn,
  readSettings = () => ({ ...DEFAULT_LOCALIZER_SETTINGS }),
  now = () => Date.now(),
  pollIntervalMs = 3500,
  logger = console,
} = {}) {
  const MAX_TRACKED = 2000;
  const sessionStartMs = typeof now === 'function' ? now() : Date.now();
  const ignoredIds = new Set();
  const observedNewIds = new Set();
  const inFlightIds = new Set();
  const failureCounts = new Map();
  const rateLimitCounts = new Map();
  let rateLimitedUntilMs = 0;
  let consecutiveRateLimits = 0;
  let baselineCaptured = false;
  let running = false;
  let timer = null;
  let tickPromise = null;

  function trackSetAdd(set, id) {
    if (set.has(id)) return;
    if (set.size >= MAX_TRACKED) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    set.add(id);
  }

  function trackMapSet(map, key, val) {
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= MAX_TRACKED) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, val);
  }

  async function processSingleConversation(conv) {
    const id = conv && typeof conv.id === 'string' ? conv.id : '';
    if (!id || ignoredIds.has(id) || inFlightIds.has(id)) return;

    if (conv.metadata && conv.metadata.parentConversationId) {
      trackSetAdd(ignoredIds, id);
      return;
    }

    const rawTitle = conv.annotations && typeof conv.annotations.title === 'string' ? conv.annotations.title : '';
    const title = rawTitle.trim();
    const createMs = conv.metadata && conv.metadata.createTime ? Date.parse(conv.metadata.createTime) : NaN;
    const createdAfterStart = Number.isFinite(createMs) && createMs >= sessionStartMs;

    if (!title) {
      trackSetAdd(observedNewIds, id);
      return;
    }

    if (!observedNewIds.has(id) && !createdAfterStart) {
      trackSetAdd(ignoredIds, id);
      return;
    }

    if (!shouldTranslateConversationTitle(title)) {
      trackSetAdd(ignoredIds, id);
      return;
    }

    const attemptKey = `${id}\0${title}`;
    const prevFailures = failureCounts.get(attemptKey) || 0;
    if (prevFailures >= 2) {
      trackSetAdd(ignoredIds, id);
      return;
    }

    const settings = readSettings();
    if (!settings || settings.autoTranslateNewConversationTitles === false ||
        !shouldTranslateConversationTitle(title, settings.titleExcludeKeywords)) return;

    inFlightIds.add(id);
    try {
      let translatedRaw;
      try {
        translatedRaw = await translateFn(title);
      } catch (err) {
        if (!err || !(err.isRateLimited || err.status === 429)) throw err;
        consecutiveRateLimits++;
        const expBackoffMs = Math.min(300000, 15000 * Math.pow(2, Math.min(consecutiveRateLimits - 1, 6)));
        const waitMs = Math.max(Number.isFinite(err.retryAfterMs) ? err.retryAfterMs : 0, expBackoffMs);
        rateLimitedUntilMs = now() + waitMs;
        const count = (rateLimitCounts.get(id) || 0) + 1;
        if (count >= 3) {
          trackSetAdd(ignoredIds, id);
          rateLimitCounts.delete(id);
        } else {
          trackMapSet(rateLimitCounts, id, count);
        }
        return 'rate-limited';
      }
      const translated = typeof translatedRaw === 'string' ? translatedRaw.trim() : '';
      if (!translated || translated === title || !/[\u4e00-\u9fff]/.test(translated)) {
        const nextFailures = prevFailures + 1;
        trackMapSet(failureCounts, attemptKey, nextFailures);
        if (nextFailures >= 2) {
          trackSetAdd(ignoredIds, id);
        }
        return;
      }

      consecutiveRateLimits = 0;
      rateLimitedUntilMs = 0;
      rateLimitCounts.delete(id);

      const latestResp = await rpcCall('GetConversation', { conversationId: id });
      const latestConv = (latestResp && latestResp.conversation) || latestResp;
      const latestTitle =
        latestConv && latestConv.annotations && typeof latestConv.annotations.title === 'string'
          ? latestConv.annotations.title.trim()
          : '';
      if (latestTitle !== title) {
        trackSetAdd(ignoredIds, id);
        return;
      }

      const latestSettings = readSettings();
      if (!latestSettings || latestSettings.autoTranslateNewConversationTitles === false ||
          !shouldTranslateConversationTitle(latestTitle, latestSettings.titleExcludeKeywords)) return;

      await rpcCall('UpdateConversation', {
        conversationId: id,
        annotations: { title: translated },
      });
      failureCounts.delete(attemptKey);
      trackSetAdd(ignoredIds, id);
    } catch (err) {
      const nextFailures = (failureCounts.get(attemptKey) || 0) + 1;
      trackMapSet(failureCounts, attemptKey, nextFailures);
      if (nextFailures >= 2) {
        trackSetAdd(ignoredIds, id);
      }
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`[TitleTranslator] 翻译新会话标题失败: ${err && err.message ? err.message : String(err)}`);
      }
    } finally {
      inFlightIds.delete(id);
    }
  }

  async function runTick() {
    const settings = readSettings();
    if (!settings || settings.autoTranslateNewConversationTitles === false) {
      return;
    }
    const conn = typeof getServerConnection === 'function' ? getServerConnection() : null;
    if (!conn || !conn.baseUrl || !conn.csrfToken) {
      return;
    }

    let listResp;
    try {
      listResp = await rpcCall('ListConversations', {
        pageSize: 20,
        includeArchived: false,
      });
    } catch (_) {
      return;
    }

    const conversations = listResp && Array.isArray(listResp.conversations) ? listResp.conversations : null;
    if (!conversations) return;

    if (!baselineCaptured) {
      baselineCaptured = true;
      for (let i = 0; i < conversations.length; i++) {
        const conv = conversations[i];
        const id = conv && typeof conv.id === 'string' ? conv.id : '';
        if (!id) continue;
        if (conv.metadata && conv.metadata.parentConversationId) {
          trackSetAdd(ignoredIds, id);
          continue;
        }
        const title = conv.annotations && typeof conv.annotations.title === 'string' ? conv.annotations.title.trim() : '';
        const createMs = conv.metadata && conv.metadata.createTime ? Date.parse(conv.metadata.createTime) : NaN;
        const createdAfterStart = Number.isFinite(createMs) && createMs >= sessionStartMs;
        if (!title || createdAfterStart) {
          trackSetAdd(observedNewIds, id);
        } else {
          trackSetAdd(ignoredIds, id);
        }
      }
    }

    if (now() < rateLimitedUntilMs) return;
    for (const conversation of conversations) {
      if (await processSingleConversation(conversation) === 'rate-limited') break;
    }
  }

  function tick() {
    if (tickPromise) return tickPromise;
    tickPromise = runTick().finally(() => {
      tickPromise = null;
    });
    return tickPromise;
  }

  function start() {
    if (running) return;
    running = true;
    void tick();
    timer = setInterval(() => {
      if (running) {
        void tick();
      }
    }, pollIntervalMs);
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    tick,
    isRunning: () => running,
    getSnapshotState: () => ({
      baselineCaptured,
      ignoredCount: ignoredIds.size,
      observedNewCount: observedNewIds.size,
    }),
  };
}

/**
 * 构建注入到 Antigravity 主进程（dist/main.js）的自包含 IIFE 载荷（纯 LF）。
 * 该载荷默认开启新建会话标题自动翻译，且默认使用的是免费谷歌翻译公共接口（google-free）。
 */
function buildTitleTranslatorInjection() {
  const payload = [
    TITLE_ENGINE_START_MARKER,
    '// 默认开启新建会话标题自动翻译；底层默认使用的是免费谷歌翻译公共接口（google-free），可通过控制中心随时开关。',
    '(function() {',
    "  if (typeof globalThis !== 'undefined') {",
    '    if (globalThis.__agyTitleTranslatorInitialized) return;',
    '    globalThis.__agyTitleTranslatorInitialized = true;',
    '  }',
    '',
    `  const SETTINGS_FILE_NAME = ${JSON.stringify(SETTINGS_FILE_NAME)};`,
    `  const DEFAULT_LOCALIZER_SETTINGS = Object.freeze(${JSON.stringify(DEFAULT_LOCALIZER_SETTINGS)});`,
    '  Object.freeze(DEFAULT_LOCALIZER_SETTINGS.titleExcludeKeywords);',
    `  const DEFAULT_GOOGLE_TRANSLATE_ENDPOINTS = Object.freeze(${JSON.stringify(DEFAULT_GOOGLE_TRANSLATE_ENDPOINTS)});`,
    '',
    "  const fs = require('node:fs');",
    "  const os = require('node:os');",
    "  const path = require('node:path');",
    "  const http = require('node:http');",
    "  const https = require('node:https');",
    '',
    `  ${getSettingsFilePath.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${normalizeExcludeKeywords.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${readLocalizerSettings.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${shouldTranslateConversationTitle.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${parseGoogleTranslateSinglePayload.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${parseRetryAfterMs.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${translateTextWithGoogleFree.toString().replace(/\r\n?/g, '\n')}`,
    '',
    `  ${createConversationTitleTranslator.toString().replace(/\r\n?/g, '\n')}`,
    '',
    '  function isLoopbackHost(hostname) {',
    "    const h = String(hostname || '').toLowerCase();",
    "    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';",
    '  }',
    '',
    '  function resolveAuthBootstrap() {',
    '    try {',
    "      return require('./authBootstrap');",
    '    } catch (_) {',
    '      return null;',
    '    }',
    '  }',
    '',
    '  function getServerConnection() {',
    '    const auth = resolveAuthBootstrap();',
    '    if (!auth) return null;',
    "    const baseUrl = typeof auth.getActiveLsBaseUrl === 'function'",
    '      ? auth.getActiveLsBaseUrl()',
    "      : (typeof auth.getActiveLsPort === 'function' && auth.getActiveLsPort() > 0 ? 'http://127.0.0.1:' + auth.getActiveLsPort() : '');",
    "    const csrfToken = typeof auth.getActiveLsCsrfToken === 'function' ? auth.getActiveLsCsrfToken() : '';",
    '    if (!baseUrl || !csrfToken) return null;',
    '    return { baseUrl, csrfToken };',
    '  }',
    '',
    '  function callLsConversationRpc(method, bodyObj) {',
    '    const conn = getServerConnection();',
    '    if (!conn) return Promise.reject(new Error("Language server 未就绪"));',
    '    let rpcUrl;',
    '    try {',
    "      rpcUrl = new URL('/product.v1.ConversationService/' + method, conn.baseUrl);",
    '    } catch (err) {',
    '      return Promise.reject(err);',
    '    }',
    "    if ((rpcUrl.protocol !== 'http:' && rpcUrl.protocol !== 'https:') || !isLoopbackHost(rpcUrl.hostname)) {",
    '      return Promise.reject(new Error("拒绝非本机回环 RPC 地址"));',
    '    }',
    '    const payloadStr = JSON.stringify(bodyObj || {});',
    '    const isHttps = rpcUrl.protocol === "https:";',
    '    const requestFn = isHttps ? https.request : http.request;',
    '    const MAX_RPC_BYTES = 1024 * 1024;',
    '    return new Promise((resolve, reject) => {',
    '      let settled = false;',
    '      let req;',
    '      const finish = (err, data) => {',
    '        if (settled) return;',
    '        settled = true;',
    '        if (req) req.setTimeout(0);',
    '        if (err) reject(err);',
    '        else resolve(data);',
    '      };',
    '      try {',
    '        req = requestFn(',
    '          rpcUrl,',
    '          {',
    "            method: 'POST',",
    '            agent: false,',
    '            ...(isHttps ? { rejectUnauthorized: false } : {}),',
    '            headers: {',
    "              'Content-Type': 'application/json',",
    "              'Connect-Protocol-Version': '1',",
    "              'Content-Length': Buffer.byteLength(payloadStr),",
    "              'x-codeium-csrf-token': conn.csrfToken,",
    "              'x-antigravity-csrf-token': conn.csrfToken,",
    '            },',
    '          },',
    '          (res) => {',
    '            let totalBytes = 0;',
    '            const chunks = [];',
    '            res.on("data", (chunk) => {',
    '              if (settled) return;',
    '              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);',
    '              totalBytes += buf.length;',
    '              if (totalBytes > MAX_RPC_BYTES) {',
    '                finish(new Error("RPC 响应超过长度限制"));',
    '                try { req.destroy(); } catch (_) {}',
    '                return;',
    '              }',
    '              chunks.push(buf);',
    '            });',
    '            res.on("end", () => {',
    '              if (settled) return;',
    '              const raw = Buffer.concat(chunks, totalBytes).toString("utf8");',
    '              if ((res.statusCode || 0) !== 200) {',
    '                finish(new Error("RPC HTTP " + (res.statusCode || 0)));',
    '                return;',
    '              }',
    '              try {',
    '                finish(null, raw ? JSON.parse(raw) : {});',
    '              } catch (parseErr) {',
    '                finish(parseErr);',
    '              }',
    '            });',
    '            res.on("error", (err) => finish(err));',
    '          }',
    '        );',
    '        req.on("error", (err) => finish(err));',
    '        req.setTimeout(5000, () => {',
    '          finish(new Error("RPC 请求超时"));',
    '          try { req.destroy(); } catch (_) {}',
    '        });',
    '        req.end(payloadStr);',
    '      } catch (err) {',
    '        finish(err);',
    '      }',
    '    });',
    '  }',
    '',
    '  function installMainTitleTranslator() {',
    '    let electronMod = null;',
    '    try {',
    "      electronMod = require('electron');",
    '    } catch (_) {',
    '      return;',
    '    }',
    '    const app = electronMod && electronMod.app;',
    '    if (!app) return;',
    '    const fetchImpl = electronMod.net && typeof electronMod.net.fetch === "function"',
    '      ? electronMod.net.fetch.bind(electronMod.net)',
    '      : globalThis.fetch;',
    '    const translator = createConversationTitleTranslator({',
    '      getServerConnection,',
    '      rpcCall: callLsConversationRpc,',
    '      translateFn: (text) => translateTextWithGoogleFree(text, { fetchImpl }),',
    '      readSettings: () => readLocalizerSettings({ fsImpl: fs }),',
    '      pollIntervalMs: 3500,',
    '    });',
    '    const startTranslator = () => {',
    '      try {',
    '        translator.start();',
    '      } catch (_) {}',
    '    };',
    "    if (typeof app.whenReady === 'function') {",
    '      void app.whenReady().then(startTranslator).catch(() => {});',
    '    } else {',
    '      startTranslator();',
    '    }',
    "    if (typeof app.on === 'function') {",
    "      app.on('before-quit', () => {",
    '        translator.stop();',
    '      });',
    '    }',
    '  }',
    '',
    '  installMainTitleTranslator();',
    '})();',
    TITLE_ENGINE_END_MARKER,
  ].join('\n');

  return payload.replace(/\r\n?/g, '\n').trim();
}

module.exports = {
  TITLE_ENGINE_START_MARKER,
  TITLE_ENGINE_END_MARKER,
  SETTINGS_FILE_NAME,
  DEFAULT_LOCALIZER_SETTINGS,
  DEFAULT_GOOGLE_TRANSLATE_ENDPOINTS,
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
};
