import AppKit
import Darwin
import Foundation

private let appBundleId = "com.google.antigravity"
private let googleRequirement = #"identifier "com.google.antigravity" and anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV""#
private let minNodeMajor = 18
private let minNodeMinor = 18
private let allowedLoginShells: Set<String> = [
    "/bin/zsh",
    "/bin/bash",
    "/bin/sh",
    "/opt/homebrew/bin/zsh",
    "/opt/homebrew/bin/bash",
    "/usr/local/bin/zsh",
    "/usr/local/bin/bash",
]

struct CommandResult {
    let exitCode: Int32
    let stdout: String
}

func runCommand(
    _ executable: String,
    _ arguments: [String],
    environment: [String: String]? = nil,
    timeout: TimeInterval = 5.0
) -> CommandResult? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    if let environment = environment {
        process.environment = environment
    }
    process.standardInput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice

    let outPipe = Pipe()
    process.standardOutput = outPipe

    let finished = DispatchSemaphore(value: 0)
    process.terminationHandler = { _ in
        finished.signal()
    }

    do {
        try process.run()
    } catch {
        process.terminationHandler = nil
        return nil
    }

    if finished.wait(timeout: .now() + timeout) == .timedOut {
        process.terminate()
        _ = finished.wait(timeout: .now() + 1.0)
        return nil
    }

    let data = outPipe.fileHandleForReading.readDataToEndOfFile()
    let output = String(decoding: data, as: UTF8.self)
    return CommandResult(exitCode: process.terminationStatus, stdout: output)
}

func resolveAntigravityApp() -> String {
    let envPath = ProcessInfo.processInfo.environment["ANTIGRAVITY_APP_PATH"]?
        .trimmingCharacters(in: .whitespacesAndNewlines)
    if let envPath = envPath, !envPath.isEmpty {
        return URL(fileURLWithPath: envPath).standardizedFileURL.path
    }
    if let plistPath = Bundle.main.object(forInfoDictionaryKey: "AntigravityAppPath") as? String {
        let trimmed = plistPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            return URL(fileURLWithPath: trimmed).standardizedFileURL.path
        }
    }
    let userApp = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Applications/Antigravity.app")
        .path
    if FileManager.default.fileExists(atPath: userApp) {
        return userApp
    }
    return "/Applications/Antigravity.app"
}

func isUsableNode(_ path: String) -> Bool {
    guard !path.isEmpty, FileManager.default.isExecutableFile(atPath: path) else {
        return false
    }
    let script = "const [M, m] = process.versions.node.split('.').map(Number); process.exit((M > \(minNodeMajor) || (M === \(minNodeMajor) && m >= \(minNodeMinor))) ? 0 : 1)"
    guard let result = runCommand(path, ["-e", script], timeout: 5.0) else {
        return false
    }
    return result.exitCode == 0
}

func resolveNode() -> String? {
    let fm = FileManager.default
    let home = fm.homeDirectoryForCurrentUser.path
    let env = ProcessInfo.processInfo.environment
    var seen = Set<String>()

    func accept(_ rawPath: String?) -> String? {
        guard let rawPath = rawPath?.trimmingCharacters(in: .whitespacesAndNewlines), !rawPath.isEmpty else {
            return nil
        }
        let resolved = URL(fileURLWithPath: rawPath).standardizedFileURL.path
        if seen.contains(resolved) {
            return nil
        }
        seen.insert(resolved)
        return isUsableNode(resolved) ? resolved : nil
    }

    if let envNode = accept(env["ANTIGRAVITY_NODE_BIN"]) {
        return envNode
    }

    let staticCandidates = [
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/opt/local/bin/node",
        "/run/current-system/sw/bin/node",
        "\(home)/.volta/bin/node",
        "\(home)/.asdf/shims/node",
        "\(home)/.local/share/mise/shims/node",
        "\(home)/.local/share/fnm/aliases/default/bin/node",
        "\(home)/.fnm/aliases/default/bin/node",
        "\(home)/Library/Application Support/fnm/aliases/default/bin/node",
    ]
    for candidate in staticCandidates {
        if let hit = accept(candidate) {
            return hit
        }
    }

    let nvmDir = (env["NVM_DIR"]?.isEmpty == false) ? env["NVM_DIR"]! : "\(home)/.nvm"
    let nvmVersionsDir = "\(nvmDir)/versions/node"
    let nvmVersions = ((try? fm.contentsOfDirectory(atPath: nvmVersionsDir)) ?? [])
        .filter { $0.hasPrefix("v") }
        .sorted { $0.compare($1, options: .numeric) == .orderedDescending }
    for version in nvmVersions {
        if let hit = accept("\(nvmVersionsDir)/\(version)/bin/node") {
            return hit
        }
    }

    let homeNodeDir = "\(home)/node"
    let homeNodeVersions = ((try? fm.contentsOfDirectory(atPath: homeNodeDir)) ?? [])
        .filter { $0.hasPrefix("node-v") }
        .sorted { $0.compare($1, options: .numeric) == .orderedDescending }
    for folder in homeNodeVersions {
        if let hit = accept("\(homeNodeDir)/\(folder)/bin/node") {
            return hit
        }
    }

    if let pathEnv = env["PATH"] {
        for dir in pathEnv.split(separator: ":") {
            if let hit = accept("\(dir)/node") {
                return hit
            }
        }
    }

    let configuredShell = env["SHELL"] ?? ""
    let loginShell = allowedLoginShells.contains(configuredShell) ? configuredShell : "/bin/zsh"
    if let shellResult = runCommand(
        loginShell,
        ["-lic", #"printf "\n__ANTIGRAVITY_NODE__=%s\n" "$(command -v node)""#],
        timeout: 5.0
    ) {
        let marker = "__ANTIGRAVITY_NODE__="
        if let line = shellResult.stdout
            .split(whereSeparator: \.isNewline)
            .reversed()
            .first(where: { $0.hasPrefix(marker) })
        {
            let candidate = String(line.dropFirst(marker.count))
            if let hit = accept(candidate) {
                return hit
            }
        }
    }

    let nvmScript = #"[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" --no-use >/dev/null 2>&1 && nvm use --silent default >/dev/null 2>&1 && command -v node"#
    var nvmEnv = env
    nvmEnv["NVM_DIR"] = nvmDir
    if let nvmResult = runCommand("/bin/bash", ["-c", nvmScript], environment: nvmEnv, timeout: 5.0) {
        if let hit = accept(nvmResult.stdout.split(whereSeparator: \.isNewline).last.map(String.init)) {
            return hit
        }
    }

    return nil
}

// AppKit can retain a stale NSRunningApplication entry briefly after a process exits.
// Check OS process liveness via read-only getpgid(2) without signaling or force-quitting.
func pidGone(_ pid: pid_t) -> Bool {
    guard pid > 0 else { return true }
    errno = 0
    return getpgid(pid) == -1 && errno == ESRCH
}

func isAlive(_ app: NSRunningApplication) -> Bool {
    return !app.isTerminated && !pidGone(app.processIdentifier)
}

final class Launcher: NSObject, NSApplicationDelegate {
    private let applicationPath = resolveAntigravityApp()
    private lazy var appURL = URL(fileURLWithPath: applicationPath)

    private let helper = Process()
    private let statusPipe = Pipe()
    private var childPID: Int32 = 0
    private var handling = false
    private var alertOpen = false
    private var waitingPromptShown = false
    private var buffer = ""
    private var shownError = false
    private var ready = false

    private var aliveApps: [NSRunningApplication] {
        NSRunningApplication.runningApplications(withBundleIdentifier: appBundleId).filter { isAlive($0) }
    }

    private func focusAntigravity(_ app: NSRunningApplication) {
        if app.isHidden {
            app.unhide()
        }
        app.activate(options: [.activateAllWindows])
        if app.bundleURL?.path == applicationPath && isAlive(app) {
            NSWorkspace.shared.open(appURL)
        }
    }

    @discardableResult
    private func prompt(_ title: String, _ detail: String, _ buttons: [String] = ["好"]) -> Bool {
        alertOpen = true
        defer { alertOpen = false }
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        buttons.forEach { alert.addButton(withTitle: $0) }
        if buttons.count > 1 {
            alert.buttons.last?.keyEquivalent = "\u{1b}"
        }
        return alert.runModal() == .alertFirstButtonReturn
    }

    private func end(_ title: String? = nil, _ detail: String = "") {
        if let title = title, !shownError {
            shownError = true
            _ = prompt(title, detail)
        }
        NSApp.terminate(nil)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        begin()
    }

    func applicationWillTerminate(_ notification: Notification) {
        statusPipe.fileHandleForReading.readabilityHandler = nil
        if helper.isRunning {
            // Terminating helper.js triggers its SIGTERM handler to detach cleanly without stopping Antigravity.
            helper.terminate()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if alertOpen {
            NSApp.activate(ignoringOtherApps: true)
            return false
        }
        if childPID > 0, let active = aliveApps.first(where: { $0.processIdentifier == childPID }) {
            focusAntigravity(active)
        }
        return false
    }

    private func activateExistingSessionIfAny() -> Bool {
        guard let ownId = Bundle.main.bundleIdentifier else {
            return false
        }
        let myPid = ProcessInfo.processInfo.processIdentifier
        let otherLaunchers = NSRunningApplication.runningApplications(withBundleIdentifier: ownId).filter {
            $0.processIdentifier != myPid && isAlive($0)
        }
        guard let existingLauncher = otherLaunchers.first else {
            return false
        }
        if let activeApp = aliveApps.first(where: { $0.bundleURL?.path == applicationPath }) ?? aliveApps.first {
            focusAntigravity(activeApp)
        } else {
            existingLauncher.activate(options: [.activateAllWindows])
        }
        return true
    }

    private func begin() {
        if handling { return }
        handling = true

        if activateExistingSessionIfAny() {
            end()
            return
        }

        if !FileManager.default.fileExists(atPath: applicationPath) {
            end(
                "找不到 Antigravity",
                "未在 \(applicationPath) 找到 Google 官方版。请先安装 Antigravity，或通过 ANTIGRAVITY_APP_PATH 指定应用路径。"
            )
            return
        }

        DispatchQueue.global(qos: .userInitiated).async {
            let codesignOk = runCommand(
                "/usr/bin/codesign",
                ["--verify", "--deep", "--strict", "-R=" + googleRequirement, self.applicationPath],
                timeout: 30.0
            )?.exitCode == 0
            let spctlOk = runCommand(
                "/usr/sbin/spctl",
                ["--assess", "--type", "execute", self.applicationPath],
                timeout: 30.0
            )?.exitCode == 0
            let runtime = resolveNode()

            DispatchQueue.main.async {
                guard codesignOk && spctlOk else {
                    self.end(
                        "无法验证 Google 官方签名",
                        "请确认原版 Antigravity 未被修改且已完成更新，或从 Google 官网重新安装后再试。"
                    )
                    return
                }
                guard let node = runtime else {
                    self.end(
                        "未找到 Node.js (≥ 18.18.0)",
                        "中文启动器需要本机已安装 Node.js 18.18.0 或更高版本（支持 Homebrew、官方安装包、nvm、fnm、mise、Volta 或 PATH）。你仍可直接打开原版 Antigravity。"
                    )
                    return
                }
                self.prepare(node)
            }
        }
    }

    private func prepare(_ node: String) {
        let apps = aliveApps
        guard let runningApp = apps.first else {
            start(node)
            return
        }
        if apps.count > 1 || runningApp.bundleURL?.path != applicationPath {
            end(
                "另一个 Antigravity 正在运行",
                "检测到其他路径或多个 Antigravity 实例正在运行。请先保存工作并正常退出它们，再打开中文启动器。"
            )
            return
        }

        let confirmed = prompt(
            "切换到中文界面？",
            "Antigravity 当前正在运行，需要退出后以中文模式重新打开。请先保存工作并等待运行中的任务结束；如果正在安装更新，请先等待更新完成。",
            ["退出并重新打开", "取消"]
        )
        guard confirmed else {
            end()
            return
        }

        if isAlive(runningApp) && !runningApp.terminate() && isAlive(runningApp) {
            end(
                "请先退出 Antigravity",
                "无法自动请求原版退出（可能有未保存提示框或正在安装更新）。请在原版按 ⌘Q 正常退出，再双击中文启动器。"
            )
            return
        }
        waitForExit(runningApp, node, 100)
    }

    private func waitForExit(_ target: NSRunningApplication, _ node: String, _ triesRemaining: Int) {
        if !isAlive(target) || aliveApps.allSatisfy({ $0.processIdentifier != target.processIdentifier }) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                self.start(node)
            }
            return
        }
        if triesRemaining <= 0 {
            end(
                "Antigravity 仍在运行",
                "请先处理原版窗口中的保存确认或更新流程并正常退出，再打开中文启动器。"
            )
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            self.waitForExit(target, node, triesRemaining - 1)
        }
    }

    private func start(_ node: String) {
        guard aliveApps.isEmpty else {
            end("Antigravity 仍在运行", "请先正常退出所有 Antigravity 窗口，再打开中文启动器。")
            return
        }
        guard let scriptURL = Bundle.main.url(forResource: "helper", withExtension: "js") else {
            end("启动器文件不完整", "缺少内置翻译辅助脚本 helper.js，请重新构建或解压启动器。")
            return
        }

        helper.executableURL = URL(fileURLWithPath: node)
        helper.arguments = [scriptURL.path, applicationPath]
        var env = ProcessInfo.processInfo.environment
        for key in env.keys where key.hasPrefix("NODE_") || key.hasPrefix("DYLD_") || key.hasPrefix("ELECTRON_") {
            env.removeValue(forKey: key)
        }
        helper.environment = env
        helper.currentDirectoryURL = URL(fileURLWithPath: "/")
        helper.standardInput = FileHandle.nullDevice
        helper.standardError = FileHandle.nullDevice
        helper.standardOutput = statusPipe

        statusPipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            let chunk = String(decoding: data, as: UTF8.self)
            DispatchQueue.main.async {
                self.receive(chunk)
            }
        }

        helper.terminationHandler = { process in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                if self.shownError { return }
                if !self.ready && (process.terminationStatus != 0 || self.childPID == 0) {
                    self.end(
                        "启动器未能完成中文加载",
                        "原版 Antigravity 文件和自动更新设置未更改；若原版窗口已打开，将继续以英文运行。"
                    )
                } else if !self.alertOpen {
                    self.end()
                }
            }
        }

        do {
            try helper.run()
        } catch {
            end("无法启动翻译组件", "请直接打开原版 Antigravity。")
        }
    }

    private func receive(_ chunk: String) {
        buffer += chunk
        while let newlineIndex = buffer.firstIndex(of: "\n") {
            let line = String(buffer[..<newlineIndex]).trimmingCharacters(in: .whitespacesAndNewlines)
            buffer.removeSubrange(...newlineIndex)
            handleStatusLine(line)
            if shownError {
                return
            }
        }
    }

    private func handleStatusLine(_ line: String) {
        if line.hasPrefix("pid ") {
            childPID = Int32(line.dropFirst(4)) ?? 0
            return
        }
        switch line {
        case "ready":
            ready = true
            if childPID > 0, let active = aliveApps.first(where: { $0.processIdentifier == childPID }) {
                focusAntigravity(active)
            }
        case "waiting":
            if !ready && !waitingPromptShown && helper.isRunning {
                waitingPromptShown = true
                _ = prompt(
                    "中文界面仍在等待加载",
                    "官方 Antigravity 将继续以英文运行（未强制结束进程）。若窗口始终显示英文，可在当前任务完成后正常退出，再重新打开中文启动器。"
                )
                if !helper.isRunning && !ready && !shownError {
                    end()
                }
            }
        case "disconnected":
            if ready {
                end(
                    "中文翻译连接已断开",
                    "官方 Antigravity 将继续以英文运行（未强制结束进程）。如需恢复中文，请先保存工作并正常退出应用，再重新打开中文启动器。"
                )
            } else {
                end(
                    "无法连接中文翻译组件",
                    "官方 Antigravity 将继续以英文运行（未强制结束进程）。如需重新启用中文，请先正常退出应用，再打开中文启动器。"
                )
            }
        case "failed verify":
            end("无法验证 Google 官方签名", "请确认官方原版已完成更新，或从 Google 官网重新安装后再试。")
        case "failed spawn", "failed":
            end("无法打开 Antigravity", "请直接启动原版 Antigravity 检查运行状态。")
        default:
            break
        }
    }
}

let app = NSApplication.shared
let delegate = Launcher()
app.delegate = delegate
app.run()
