'use strict';

const assert = require('node:assert/strict');
const { loadTranslatorSandbox } = require('./helpers/translator-loader');

function matchesSimpleSelector(el, singleSel) {
  const s = singleSel.trim();
  if (!s) return false;
  const attrMatch = s.match(/^([a-zA-Z0-9_-]+)?\[([^=\]]+)(?:="([^"]*)")?\]$/);
  if (attrMatch) {
    const [, tag, attr, val] = attrMatch;
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    if (!el.hasAttribute(attr)) return false;
    return val === undefined ? true : el.getAttribute(attr) === val;
  }
  if (s.startsWith('.')) {
    const rawCls = s.slice(1).replace(/\\\//g, '/');
    return el.classList.contains(rawCls);
  }
  return el.tagName === s.toUpperCase();
}

function createElement(tagName, attributes = {}, children = [], { withClosest = true } = {}) {
  const attrs = { ...attributes };
  const classes = String(attrs.class || '').split(/\s+/).filter(Boolean);
  const node = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    className: attrs.class || '',
    classList: { contains: (name) => classes.includes(name) },
    childNodes: children,
    firstChild: children[0] ?? null,
    parentElement: null,
    hasAttribute: (name) => Object.hasOwn(attrs, name),
    getAttribute: (name) => (Object.hasOwn(attrs, name) ? attrs[name] : null),
    setAttribute: (name, value) => { attrs[name] = value; },
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    },
  };
  if (withClosest) {
    node.matches = (selectorList) => String(selectorList)
      .split(',')
      .some((sel) => matchesSimpleSelector(node, sel));
    node.closest = (selectorList) => {
      let cur = node;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selectorList)) return cur;
        cur = cur.parentElement;
      }
      return null;
    };
  }
  for (const child of children) {
    child.parentElement = node;
  }
  return node;
}

function createText(value) {
  return { nodeType: 3, nodeValue: value, parentElement: null };
}

function makeFileTreeNode(label, {
  isDirectory = true,
  fallbackLigature = null,
  vcsTitle = null,
  withClosest = true,
} = {}) {
  const txt = createText(label);
  const iconContent = fallbackLigature
    ? createElement('span', { class: 'google-symbols' }, [createText(fallbackLigature)], { withClosest })
    : createElement('div', { class: 'flex shrink-0' }, [
        createElement('img', { src: `/symbols-icons/${isDirectory ? 'folder-blue' : 'document'}.svg` }, [], { withClosest }),
      ], { withClosest });

  const iconEl = createElement('div', {
    'data-testid': 'file-tree-node-icon',
    class: 'shrink-0 h-4 w-4 flex items-center justify-center',
  }, [iconContent], { withClosest });

  const labelEl = createElement('div', {
    class: 'whitespace-nowrap truncate flex-grow min-w-0',
  }, [txt], { withClosest });

  const rowChildren = [iconEl, labelEl];
  let vcsDot = null;
  if (vcsTitle) {
    vcsDot = createElement('span', {
      'data-testid': 'file-tree-vcs-dot',
      'data-vcs-status': 'M',
      title: vcsTitle,
      'aria-label': vcsTitle,
    }, [], { withClosest });
    rowChildren.push(vcsDot);
  }

  const innerRow = createElement('div', {
    class: 'flex items-center gap-1.5 py-1 pl-2 pr-2 flex-grow min-w-0',
  }, rowChildren, { withClosest });

  const treeItem = createElement('div', {
    role: 'treeitem',
    'aria-expanded': isDirectory ? 'false' : undefined,
    'aria-selected': 'false',
  }, [
    createElement('div', { class: 'w-2.5 shrink-0' }, [], { withClosest }),
    innerRow,
  ], { withClosest });

  return { treeItem, labelEl, txt, iconEl, vcsDot };
}

// 1. 面包屑文件/目录选择器弹窗（Issue #140 截图精确复现）：docs / tools / Run / Done / Working / Settings / Output / Docs / Tools
const pickerEntries = [
  '.claude',
  '.git',
  'apk',
  'docs',
  'Shanling_Drivers',
  'tools',
  'Run',
  'Done',
  'Working',
  'Settings',
  'Output',
  'Docs',
  'Tools',
].map((name) => ({ name, ...makeFileTreeNode(name, { isDirectory: true }) }));

const pickerTree = createElement('div', { role: 'tree' }, pickerEntries.map((e) => e.treeItem));
const pickerPopover = createElement('div', { class: '!p-0 min-w-[250px] overflow-hidden' }, [pickerTree]);

// 2. 侧栏文件浏览器（tab-file-tree-sidebar）：含吸顶目录行、fallback 字体图标、VCS 状态点与常规 UI 文案
const sidebarHeaderTitle = createText('Workspace');
const sidebarFilterInput = createElement('input', {
  placeholder: 'Filter files...',
  'aria-label': 'Filter files',
  'data-testid': 'file-tree-filter-input',
});
const sidebarFilterEmptyText = createText('No matching files');
const sidebarFilterEmpty = createElement('div', {
  role: 'status',
  'data-testid': 'file-tree-filter-empty',
}, [sidebarFilterEmptyText]);
const sidebarEmptyDirText = createText('Empty directory');
const sidebarEmptyDir = createElement('div', { class: 'text-secondary-foreground text-sm p-4 text-center' }, [sidebarEmptyDirText]);

const stickyDocsNode = makeFileTreeNode('docs', { isDirectory: true });
const stickyRowContainer = createElement('div', { class: 'w-full z-20 bg-background border-b border-border shrink-0 flex flex-col pb-px' }, [
  createElement('div', {}, [stickyDocsNode.treeItem]),
]);

const sidebarTreeDocs = makeFileTreeNode('docs', { isDirectory: true, vcsTitle: 'Modified' });
const sidebarTreeTools = makeFileTreeNode('tools', { isDirectory: true, fallbackLigature: 'folder' });
const sidebarTreeRun = makeFileTreeNode('Run', { isDirectory: true });
const sidebarTreeSettings = makeFileTreeNode('Settings', { isDirectory: true });
const sidebarTreeNoClosest = makeFileTreeNode('docs', { isDirectory: true, withClosest: false });

const sidebarTree = createElement('div', { role: 'tree' }, [
  sidebarTreeDocs.treeItem,
  sidebarTreeTools.treeItem,
  sidebarTreeRun.treeItem,
  sidebarTreeSettings.treeItem,
  sidebarTreeNoClosest.treeItem,
]);

const tabFileTreeSidebar = createElement('div', { 'data-testid': 'tab-file-tree-sidebar' }, [
  createElement('div', {}, [sidebarHeaderTitle]),
  sidebarFilterInput,
  sidebarFilterEmpty,
  stickyRowContainer,
  sidebarTree,
  sidebarEmptyDir,
]);

// 3. 文件路径面包屑（nav[aria-label="File path breadcrumbs"]）
const bcSegmentDocsText = createText('docs');
const bcSegmentToolsText = createText('tools');
const bcSegmentRunText = createText('Run');
const bcSegmentReadmeText = createText('README.md');

const bcSegDocs = createElement('div', { 'data-uri': 'file:///C:/repo/docs' }, [
  createElement('button', { type: 'button' }, [
    createElement('div', { class: 'shrink-0 h-4 w-4 flex items-center justify-center' }, [
      createElement('img', { src: '/symbols-icons/folder-blue.svg' }),
    ]),
    bcSegmentDocsText,
  ]),
]);
const bcSegTools = createElement('div', { 'data-uri': 'file:///C:/repo/docs/tools' }, [
  createElement('button', { type: 'button' }, [bcSegmentToolsText]),
]);
const bcSegRun = createElement('div', { 'data-uri': 'file:///C:/repo/docs/tools/Run' }, [
  createElement('button', { type: 'button' }, [bcSegmentRunText]),
]);
const bcSegReadme = createElement('div', { 'data-uri': 'file:///C:/repo/docs/tools/Run/README.md' }, [
  createElement('button', { type: 'button' }, [bcSegmentReadmeText]),
]);

const filePathBreadcrumbNav = createElement('nav', { 'aria-label': 'File path breadcrumbs' }, [
  createElement('div', { class: 'flex items-center overflow-x-auto' }, [
    bcSegDocs,
    bcSegTools,
    bcSegRun,
    bcSegReadme,
  ]),
]);
const siblingAfterBreadcrumbText = createText('Empty directory');
const breadcrumbHeaderRow = createElement('div', { class: 'flex items-center gap-1 min-w-0 w-full' }, [
  filePathBreadcrumbNav,
  createElement('span', {}, [siblingAfterBreadcrumbText]),
]);

// 4. 目录视图（directoryView）：含 symbols-icons <img> 与 fallback google-symbols 图标，以及空态提示
function makeDirViewItem(label, { fallbackLigature = null } = {}) {
  const txt = createText(label);
  const iconInner = fallbackLigature
    ? createElement('span', { class: 'google-symbols' }, [createText(fallbackLigature)])
    : createElement('div', { class: 'flex shrink-0' }, [
        createElement('img', { src: '/symbols-icons/folder-utils.svg' }),
      ]);
  const iconWrap = createElement('div', {
    class: 'shrink-0 h-4 w-4 flex items-center justify-center',
  }, [iconInner]);
  const labelDiv = createElement('div', { class: 'whitespace-nowrap truncate' }, [txt]);
  const row = createElement('div', { class: 'flex items-center gap-1.5 text-secondary-foreground py-1 px-2' }, [
    iconWrap,
    labelDiv,
  ]);
  return { row, txt, iconWrap };
}

const dirViewDocs = makeDirViewItem('docs');
const dirViewTools = makeDirViewItem('tools', { fallbackLigature: 'folder' });
const dirViewRun = makeDirViewItem('Run', { fallbackLigature: 'description' });
const dirViewEmptyText = createText('No files or folders found');
const dirViewContainer = createElement('div', {}, [
  dirViewDocs.row,
  dirViewTools.row,
  dirViewRun.row,
  createElement('div', { class: 'flex items-center justify-center h-full w-full text-secondary-foreground' }, [dirViewEmptyText]),
]);

// 5. FileTitle (E2)：真实文件名与相对目录路径保护，同时放行 artifact overrideLabel
const fileTitleNameToolsText = createText('tools');
const fileTitlePathDocsText = createText('docs');
const fileTitleRealRow = createElement('div', { 'data-file-uri': 'file:///C:/repo/docs/tools' }, [
  createElement('div', { class: 'flex shrink-0' }, [
    createElement('img', { src: '/symbols-icons/document.svg' }),
  ]),
  createElement('span', { 'data-testid': 'file-title-name' }, [fileTitleNameToolsText]),
  createElement('div', { class: 'overflow-hidden whitespace-nowrap max-w-full min-w-0' }, [
    createElement('span', {}, [fileTitlePathDocsText]),
  ]),
]);

const fileTitleArtifactText = createText('Implementation Plan');
const fileTitleArtifactPathText = createText('tools');
const fileTitleArtifactRow = createElement('div', { 'data-file-uri': 'file:///C:/repo/tools/plan.md' }, [
  createElement('span', { class: 'google-symbols' }, [createText('article')]),
  createElement('span', { 'data-testid': 'file-title-name' }, [fileTitleArtifactText]),
  createElement('div', { class: 'overflow-hidden whitespace-nowrap max-w-full min-w-0' }, [
    createElement('span', {}, [fileTitleArtifactPathText]),
  ]),
]);

const body = createElement('body', {}, [
  pickerPopover,
  tabFileTreeSidebar,
  breadcrumbHeaderRow,
  dirViewContainer,
  fileTitleRealRow,
  fileTitleArtifactRow,
]);

let notifyObserver;
const { shouldSkipNode, translateNode } = loadTranslatorSandbox({
  document: { body, readyState: 'complete', addEventListener() {} },
  MutationObserver: class {
    constructor(callback) { notifyObserver = callback; }
    observe() {}
  },
});

// 验证 Issue #140 面包屑文件选择器弹窗中全部目录名保持原样
for (const entry of pickerEntries) {
  assert.equal(shouldSkipNode(entry.txt), true, `文件选择器目录 "${entry.name}" 必须跳过`);
  assert.equal(entry.txt.nodeValue, entry.name, `文件选择器目录 "${entry.name}" 不得被翻译`);
}

// 验证侧栏文件树、吸顶目录、无 closest 兜底及 VCS dot 与 UI 文案
assert.equal(stickyDocsNode.txt.nodeValue, 'docs', '吸顶目录行 docs 必须保持原样');
assert.equal(sidebarTreeDocs.txt.nodeValue, 'docs');
assert.equal(sidebarTreeTools.txt.nodeValue, 'tools');
assert.equal(sidebarTreeTools.iconEl.childNodes[0].childNodes[0].nodeValue, 'folder', '图标 ligature 不得被译为汉字');
assert.equal(sidebarTreeRun.txt.nodeValue, 'Run', '命中 isActionPill 的目录 Run 必须保持原样');
assert.equal(sidebarTreeSettings.txt.nodeValue, 'Settings', '目录 Settings 必须保持原样');
assert.equal(sidebarTreeNoClosest.txt.nodeValue, 'docs', '无 closest 环境下文件树目录名仍应跳过');

assert.equal(sidebarTreeDocs.vcsDot.getAttribute('title'), '已修改', 'file-tree-vcs-dot 的 title 应正常汉化');
assert.equal(sidebarTreeDocs.vcsDot.getAttribute('aria-label'), '已修改', 'file-tree-vcs-dot 的 aria-label 应正常汉化');
assert.equal(sidebarHeaderTitle.nodeValue, '工作区', '侧栏标题 Workspace 应正常汉化');
assert.equal(sidebarFilterInput.getAttribute('placeholder'), '筛选文件...', '文件树筛选框占位文本应正常汉化');
assert.equal(sidebarFilterEmptyText.nodeValue, '无匹配文件', '文件树筛选空状态应正常汉化');
assert.equal(sidebarEmptyDirText.nodeValue, '空目录', 'Empty directory 提示应正常汉化');

// 验证文件路径面包屑
assert.equal(filePathBreadcrumbNav.getAttribute('aria-label'), '文件路径面包屑', '面包屑 nav aria-label 应正常汉化');
assert.equal(bcSegmentDocsText.nodeValue, 'docs');
assert.equal(bcSegmentToolsText.nodeValue, 'tools');
assert.equal(bcSegmentRunText.nodeValue, 'Run');
assert.equal(bcSegmentReadmeText.nodeValue, 'README.md');
assert.equal(siblingAfterBreadcrumbText.nodeValue, '空目录', '面包屑外兄弟文案仍应正常汉化');

// 验证目录视图
assert.equal(dirViewDocs.txt.nodeValue, 'docs');
assert.equal(dirViewTools.txt.nodeValue, 'tools');
assert.equal(dirViewRun.txt.nodeValue, 'Run');
assert.equal(dirViewEmptyText.nodeValue, '未找到文件或文件夹', '目录视图空态文案应正常汉化');

// 验证 FileTitle (E2)
assert.equal(fileTitleNameToolsText.nodeValue, 'tools', 'FileTitle 真实文件名 tools 必须保持原样');
assert.equal(fileTitlePathDocsText.nodeValue, 'docs', 'FileTitle 相对目录路径 docs 必须保持原样');
assert.equal(fileTitleArtifactText.nodeValue, '实施计划', 'FileTitle 非 symbols-icon 的产物 overrideLabel 应正常汉化');
assert.equal(fileTitleArtifactPathText.nodeValue, 'tools', 'FileTitle 产物行相对路径 tools 仍应保持原样');

// 验证 MutationObserver 虚拟列表节点复用（characterData）与面包屑导航标签已汉化后的增量更新
const apkEntry = pickerEntries.find((e) => e.name === 'apk');
for (const nextName of ['docs', 'tools', 'Run']) {
  apkEntry.txt.nodeValue = nextName;
  notifyObserver([{ type: 'characterData', target: apkEntry.txt }]);
  assert.equal(apkEntry.txt.nodeValue, nextName, `虚拟滚动复用节点切换为 "${nextName}" 后不得被误译`);
}

bcSegmentDocsText.nodeValue = 'Tools';
notifyObserver([{ type: 'characterData', target: bcSegmentDocsText }]);
assert.equal(bcSegmentDocsText.nodeValue, 'Tools', 'nav aria-label 汉化为“文件路径面包屑”后，面包屑段增量更新仍须保护');

// 验证动态挂载（childList）的全新文件选择器弹窗
const dynamicToolsNode = makeFileTreeNode('tools', { isDirectory: true });
const dynamicDocsNode = makeFileTreeNode('docs', { isDirectory: true });
const dynamicPicker = createElement('div', { role: 'tree' }, [
  dynamicToolsNode.treeItem,
  dynamicDocsNode.treeItem,
]);
body.childNodes.push(dynamicPicker);
dynamicPicker.parentElement = body;
notifyObserver([{ type: 'childList', addedNodes: [dynamicPicker] }]);
assert.equal(dynamicToolsNode.txt.nodeValue, 'tools');
assert.equal(dynamicDocsNode.txt.nodeValue, 'docs');

// 验证直接调用 translateNode 也不会误译
translateNode(dynamicPicker);
assert.equal(dynamicToolsNode.txt.nodeValue, 'tools');
assert.equal(dynamicDocsNode.txt.nodeValue, 'docs');

console.log('PASS: 侧栏文件选择器、文件树、文件路径面包屑、目录视图与 FileTitle 目录/文件名隔离回归测试全部通过');
