'use strict';

/**
 * Ticket-75：v2.38.0 剩余漏译文案（多文本节点句子碎片与零散标签）
 *
 * 文案出处均已在 v2.38.0 渲染层 bundle 中核对：
 * - 提及菜单底栏 "esc to exit"、网页预览空态、iframe 嵌入限制说明、内置浏览器隐私警告页；
 * - GitHub 个人访问令牌说明、读取网页步骤说明、Hook 卡片 Target Tools、交互请求通知标题；
 * - 设置页 Project General、内置浏览器 JS 对话框标题（含 "<origin> says" 动态句式）；
 * - 外观字体 System UI、产物审阅徽标、文件查看器错误、步骤取消标签、自动化触发器前缀；
 * - 侧边提问来源标签 "Started from/during …"（含 aria-label 的 ". Show in … conversation" 后缀）。
 */

const assert = require('assert');
const { dictionary } = require('../src/dictionary');
const { loadTranslatorSandbox } = require('./helpers/translator-loader');

const { translateString } = loadTranslatorSandbox();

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

// 1. 静态词条：单节点直接命中（含首尾空白的真实文本节点）
const staticCases = [
  ['to exit', '退出'],
  ['Intended primarily for previewing local development servers (e.g.,', '主要用于预览本地开发服务器 (例如'],
  ['Many external websites (such as Google Search, GitHub, or Wikipedia) restrict iframe embedding via',
    '许多外部网站（如 Google 搜索、GitHub 或维基百科）会限制 iframe 嵌入，方式包括'],
  [' or', ' 或'],
  ['. If a page fails to load, use the', '。如果页面无法加载，请点击地址栏中的'],
  ['icon in the URL bar.', '图标。'],
  ['Attackers might be trying to steal your information from', '攻击者可能会试图从'],
  [' (for example, passwords, messages, or credit cards).', ' 窃取您的信息（例如密码、消息或信用卡信息）。'],
  [". It is not visible in the agent's sandbox and is shared across all your projects.",
    '。它在智能体的沙盒中不可见，并在您的所有项目间共享。'],
  ['Long pages like this one will be broken down into outlines and read as needed. Read more at our',
    '像这样的长页面会被拆分为大纲并按需读取。详情请参阅我们的'],
  ['Target Tools:', '目标工具：'],
  ['Requesting your permission in Terminal:', '请求您授权在终端中运行：'],
  ['Requesting your permission to open URL:', '请求您授权打开以下网址：'],
  ['Project General', '项目通用'],
  ['This page says', '此网页显示'],
  ['An embedded page on this page says', '此网页上的嵌入式网页显示'],
  ['System UI', '系统字体'],
  ['Approved', '已批准'],
  ['Requested changes', '已要求修改'],
  ['Directory not shown', '无法显示目录'],
  ['Canceled edit to', '已取消编辑'],
  ['Canceled creation of', '已取消创建'],
  ['Canceled deletion of', '已取消删除'],
  ['Canceled bookmark of', '已取消添加书签'],
  ['Toggles:', '切换：'],
  ['Inserts:', '插入：'],
];
for (const [en, zh] of staticCases) {
  check(`静态词条: ${en.trim()}`, translateString(en), zh);
}

// 2. 动态句式：内置浏览器 JS 对话框标题
check('<origin> says', translateString('https://example.com says'), 'https://example.com 显示');
check('An embedded page at <origin> says', translateString('An embedded page at http://localhost:3000 says'),
  'http://localhost:3000 上的嵌入式网页显示');
check('非网址开头的 "… says" 不误伤', translateString('Simon says'), 'Simon says');

// 3. 动态句式：侧边提问来源标签（可见文本与 aria-label）
check('Started from “标题”', translateString('Started from “Fix login bug”'), '发起自“Fix login bug”');
check('Started during “标题”', translateString('Started during “Fix login bug”'), '发起于“Fix login bug”进行期间');
check('Started from the main conversation', translateString('Started from the main conversation'), '发起自主对话');
check('Started during the subagent conversation', translateString('Started during the subagent conversation'),
  '发起于子智能体对话进行期间');
check('aria-label 含 Show in main conversation', translateString('Started from “Plan”. Show in main conversation'),
  '发起自“Plan”。在主对话中显示');
check('aria-label 含 Show in subagent conversation',
  translateString('Started during the subagent conversation. Show in subagent conversation'),
  '发起于子智能体对话进行期间。在子智能体对话中显示');
check('幂等：已翻译文本不再改写', translateString('发起自主对话'), '发起自主对话');
check('不匹配的 Started 句子保持原样', translateString('Started from scratch'), 'Started from scratch');

// 4. 用户发送给智能体的提示词模板不收录（编辑区内容由用户发送，不应被翻译）
check('提示词模板未收录', Object.prototype.hasOwnProperty.call(dictionary, 'Help me set up a remote automation to'), false);

console.log(`\n=== Ticket-75 测试汇总: ${passed}/${total} 通过 ===`);
if (passed !== total) {
  process.exit(1);
}
