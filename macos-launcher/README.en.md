# macOS Native Chinese Launcher (Signature-Preserving)

English | [中文](README.md)

Wraps the repository's existing `--launch-signed` mechanism (`src/macos-launch.js`) and localization engine (`src/dictionary.js`, `src/dom-translator.js`, `src/build-injection.js`) into a double-clickable macOS application bundle: **`Antigravity 中文版.app`**.

## Features

- **One-Click Launch**: Double-click to open without manually running terminal commands or keeping a terminal window open.
- **Preserves Google's Signature & Native Updater**: Never modifies `app.asar`, never re-signs Google's `Antigravity.app`, and never strips quarantine attributes.
- **Anonymous Inter-Process Pipe**: Uses `--remote-debugging-pipe` with an isolated JS world and opens zero TCP debugging ports.
- **Uses Existing Account & Data**: Shares your official Antigravity installation, login session, settings, and conversation history.
- **Reliable Process Detection & Graceful Restart**:
  - Pairs `NSRunningApplication` with read-only `getpgid(2)` / `ESRCH` liveness checks so exited Antigravity processes are not misreported as still running;
  - Prompts before quitting an already-running official instance (reminding you to save work and let any active update finish) and only uses graceful `terminate()` (never `SIGKILL` / `forceTerminate`);
  - Clicking the launcher again while already in Chinese mode focuses the existing window instead of spawning duplicate helpers;
  - Preserves the running Antigravity app in English if translation loading times out or disconnects.
- **Broad Node.js Runtime Discovery**: Automatically detects Node.js `>= 18.18.0` from `ANTIGRAVITY_NODE_BIN`, Homebrew (`/opt/homebrew` & `/usr/local`), MacPorts, Volta, asdf, mise, fnm, nvm, `PATH`, and login shells.

## Build & Install

Run on macOS 13.0+ with Xcode Command Line Tools (`swiftc`, `iconutil`) and Node.js `>= 18.18.0`:

```bash
./macos-launcher/build.sh --install
```

Options:

- `./macos-launcher/build.sh` — build to `macos-launcher/dist/Antigravity 中文版.app`.
- `./macos-launcher/build.sh --install` — build and install into `/Applications` (falls back to `~/Applications` if `/Applications` is not writable).
- `./macos-launcher/build.sh --install --install-dir "$HOME/Applications"` — install to a custom folder.
- `./macos-launcher/build.sh --app-path "/custom/path/Antigravity.app"` — embed a custom official app path in `Info.plist` (or set `ANTIGRAVITY_APP_PATH` at runtime).
- `./macos-launcher/build.sh --clean` — remove local `build/` and `dist/` artifacts before building.

## Usage & Uninstall

- Launch **`Antigravity 中文版.app`** from Applications.
- To run the untouched English version again, quit Antigravity normally (`⌘Q`) and open the official `Antigravity.app`.
- To uninstall only the launcher (never touching `Antigravity.app` or user data):

```bash
./macos-launcher/uninstall.sh
```

## Compatibility & Verification Scope

- **Verified**: Built, code-signed (ad-hoc for the launcher bundle only), and verified on macOS Apple Silicon with official Antigravity `2.41.1`.
- **Not Yet Verified on Hardware**: Intel Macs and future official Antigravity releases. Because `Antigravity.app` remains unmodified, Google's built-in updater mechanism is expected to remain intact; after an update restarts into English, quit normally and relaunch `Antigravity 中文版.app` (dictionary or `src/macos-launch.js` updates may still be needed if upstream UI or protocol changes).
