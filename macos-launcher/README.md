# macOS 原生中文启动器（保留 Google 官方签名）

[English](README.en.md) | 中文

基于仓库现有的 `--launch-signed` 免改包机制（`src/macos-launch.js`）与本地词典/注入引擎（`src/dictionary.js`、`src/dom-translator.js`、`src/build-injection.js`），将 CLI 启动流程封装为可双击运行的原生 macOS 应用 **`Antigravity 中文版.app`**。

## 特性

- **双击即用**：无需打开终端、输入命令或保留终端窗口。
- **保留 Google 官方签名与原生更新机制**：不修改官方 `Antigravity.app` 内的 `app.asar`，不重签官方应用，也不移除系统隔离属性（quarantine）。
- **独立本地管道**：通过匿名进程间管道（`--remote-debugging-pipe`）在隔离 JS 世界注入翻译，不开放任何 TCP 调试端口。
- **完整复用现有账号与数据**：继续使用官方客户端、已登录账号、设置与历史会话记录。
- **优雅进程检测与切换体验**：
  - 结合 AppKit `NSRunningApplication` 与只读 `getpgid(2)` / `ESRCH` 二次判定进程真实存活状态，避免 macOS 下进程退出后状态滞后造成的误判；
  - 官方原版正在运行时，弹窗确认并提示保存工作和等待更新完成，仅调用正常退出（`terminate()`，绝不强制 `SIGKILL`）；
  - 已处于中文模式时再次点击启动器图标将直接唤起或聚焦现有窗口，防止重复启动多个翻译辅助进程；
  - 翻译加载超时、连接异常或失败时，允许官方 Antigravity 继续以英文运行，绝不强制结束用户的工作会话。
- **广泛兼容常见 Node.js 安装方式**：自动按需探测 `ANTIGRAVITY_NODE_BIN`、Homebrew（Apple Silicon `/opt/homebrew` 与 Intel `/usr/local`）、MacPorts、Volta、asdf、mise、fnm、nvm、`PATH` 及用户登录 Shell（要求 Node.js `>= 18.18.0`）。

## 构建与安装

在仓库根目录执行（需 macOS 13.0+、Xcode Command Line Tools `swiftc`/`iconutil` 与 Node.js `>= 18.18.0`）：

```bash
./macos-launcher/build.sh --install
```

常用参数：

- `./macos-launcher/build.sh`：仅构建到 `macos-launcher/dist/Antigravity 中文版.app`。
- `./macos-launcher/build.sh --install`：构建并安装到 `/Applications`（若无写入权限则安装到 `~/Applications`）。
- `./macos-launcher/build.sh --install --install-dir "$HOME/Applications"`：安装到指定目录。
- `./macos-launcher/build.sh --app-path "/自定义路径/Antigravity.app"`：指定自定义官方客户端路径（也可运行时设置环境变量 `ANTIGRAVITY_APP_PATH`）。
- `./macos-launcher/build.sh --clean`：构建前清理旧的构建缓存。

## 使用说明

1. 确保已安装 Google 官方原版 `Antigravity.app`（默认查找 `~/Applications/Antigravity.app` 或 `/Applications/Antigravity.app`）。
2. 从「应用程序」双击 **`Antigravity 中文版.app`**。
3. 翻译覆盖 Hub 窗口与插件侧栏；系统原生菜单栏、托盘与对话正文仍保留原文，敏感操作请以英文原文核对。
4. 若需恢复纯英文界面：正常退出 Antigravity（`⌘Q`），然后直接打开原版 `Antigravity.app` 即可。

## 卸载

仅移除中文启动器，不会影响官方 `Antigravity.app` 或任何账号、配置与历史数据：

```bash
./macos-launcher/uninstall.sh
```

或直接在「应用程序」中将 `Antigravity 中文版.app` 移到废纸篓。

## 兼容性与自动更新说明

- **已实机验证环境**：macOS Apple Silicon + Google Antigravity `2.41.1`（`--launch-signed` 通道与原生启动器构建/签名校验）。
- **尚未实机验证范围**：Intel Mac 与更高版本的官方客户端界面变化尚未实机验证。
- **关于官方自动更新**：由于启动器未改动官方 `Antigravity.app` 的任何文件或签名，官方应用内自动更新链路理论上保持完整（若官方应用当前正在执行更新，请在切换提示时选择等待更新完成）。官方升级并重启后，如窗口恢复英文，只需正常退出后重新双击 `Antigravity 中文版.app` 即可重新注入翻译；若未来官方版本大幅调整前端 DOM 或协议，则需同步更新本项目的词典与 `src/macos-launch.js`。
