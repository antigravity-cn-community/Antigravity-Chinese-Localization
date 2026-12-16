#!/usr/bin/env bash
set -euo pipefail

CALLER_PWD="$(pwd)"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
APP_NAME="Antigravity 中文版.app"
BUNDLE_ID="io.github.antigravity-cn-community.zh-launcher"

OUTPUT_DIR="$SCRIPT_DIR/dist"
INSTALL=0
INSTALL_DIR=""
APP_PATH=""
CLEAN=0

usage() {
  cat <<'EOF'
Usage: build.sh [options]

Build a signature-preserving macOS Chinese launcher ("Antigravity 中文版.app")
from the shared repository translation engine and signed-launch module.

Options:
  --output <dir>       Output directory for the built .app (default: macos-launcher/dist)
  --install            Install the built .app after building
  --install-dir <dir>  Target Applications directory (default: /Applications if writable, else ~/Applications)
  --app-path <path>    Optional custom Antigravity.app path to embed as AntigravityAppPath in Info.plist
  --clean              Remove build/ and dist/ artifacts under macos-launcher/ before building
  -h, --help           Show this help message
EOF
}

resolve_path() {
  local raw="$1"
  if [[ "$raw" = /* ]]; then
    printf '%s\n' "$raw"
  else
    printf '%s/%s\n' "$CALLER_PWD" "$raw"
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output)
      [[ $# -ge 2 ]] || { echo "Error: --output requires a directory argument." >&2; exit 1; }
      OUTPUT_DIR="$(resolve_path "$2")"
      shift 2
      ;;
    --install)
      INSTALL=1
      shift
      ;;
    --install-dir)
      [[ $# -ge 2 ]] || { echo "Error: --install-dir requires a directory argument." >&2; exit 1; }
      INSTALL_DIR="$(resolve_path "$2")"
      shift 2
      ;;
    --app-path)
      [[ $# -ge 2 ]] || { echo "Error: --app-path requires a path argument." >&2; exit 1; }
      APP_PATH="$(resolve_path "$2")"
      shift 2
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: macos-launcher/build.sh can only run on macOS (Darwin)." >&2
  exit 1
fi

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

for tool in swiftc iconutil codesign plutil node; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: Required tool '$tool' was not found in PATH." >&2
    exit 1
  fi
done

if ! node -e 'const [M, m] = process.versions.node.split(".").map(Number); process.exit((M > 18 || (M === 18 && m >= 18)) ? 0 : 1)'; then
  echo "Error: Node.js >= 18.18.0 is required (found $(node -v))." >&2
  exit 1
fi

for required_file in \
  "$REPO_ROOT/package.json" \
  "$REPO_ROOT/LICENSE" \
  "$REPO_ROOT/src/macos-launch.js" \
  "$REPO_ROOT/src/build-injection.js" \
  "$REPO_ROOT/src/dictionary.js" \
  "$REPO_ROOT/src/dom-translator.js" \
  "$SCRIPT_DIR/helper.js" \
  "$SCRIPT_DIR/swift/Icon.swift" \
  "$SCRIPT_DIR/swift/Launcher.swift"; do
  if [[ ! -f "$required_file" ]]; then
    echo "Error: Required source file missing: $required_file" >&2
    exit 1
  fi
done

if [[ "$CLEAN" -eq 1 ]]; then
  rm -rf "$SCRIPT_DIR/build" "$SCRIPT_DIR/dist"
fi

TMP_BASE="${TMPDIR:-/tmp}"
TMP_BASE="${TMP_BASE%/}"
WORK_TMP="$(mktemp -d "${TMP_BASE}/antigravity-zh-launcher.XXXXXXXX")"
cleanup() {
  rm -rf "$WORK_TMP"
}
trap cleanup EXIT

SWIFT_CACHE="$WORK_TMP/swift-cache"
ICONSET_DIR="$WORK_TMP/Chinese.iconset"
ICON_BIN="$WORK_TMP/IconGen"
ICNS_PATH="$WORK_TMP/Chinese.icns"
LAUNCHER_BIN="$WORK_TMP/ZhLauncher"
mkdir -p "$SWIFT_CACHE" "$ICONSET_DIR"

echo "1. Generating launcher icon..."
swiftc -module-cache-path "$SWIFT_CACHE" "$SCRIPT_DIR/swift/Icon.swift" -o "$ICON_BIN"
"$ICON_BIN" "$ICONSET_DIR"
iconutil -c icns "$ICONSET_DIR" -o "$ICNS_PATH"

echo "2. Compiling native Swift launcher..."
swiftc -module-cache-path "$SWIFT_CACHE" -O "$SCRIPT_DIR/swift/Launcher.swift" -o "$LAUNCHER_BIN"

APP_BUNDLE="$OUTPUT_DIR/$APP_NAME"
CONTENTS_DIR="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
SRC_DIR="$RESOURCES_DIR/src"

echo "3. Assembling $APP_BUNDLE..."
rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$SRC_DIR"

cp "$LAUNCHER_BIN" "$MACOS_DIR/ZhLauncher"
chmod 755 "$MACOS_DIR/ZhLauncher"
cp "$ICNS_PATH" "$RESOURCES_DIR/Chinese.icns"
cp "$REPO_ROOT/LICENSE" "$RESOURCES_DIR/LICENSE"
cp "$SCRIPT_DIR/helper.js" "$RESOURCES_DIR/helper.js"

for js_file in macos-launch.js build-injection.js dictionary.js dom-translator.js; do
  cp "$REPO_ROOT/src/$js_file" "$SRC_DIR/$js_file"
done

echo "4. Generating Info.plist and checking JavaScript syntax..."
node - "$REPO_ROOT/package.json" "$CONTENTS_DIR/Info.plist" "$BUNDLE_ID" "$APP_PATH" <<'NODE'
'use strict';
const fs = require('fs');

const [pkgPath, plistPath, bundleId, appPath] = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = String(pkg.version || '1.0.0').trim();
const numericParts = version.replace(/[^0-9.]/g, '').split('.').filter(Boolean);
const buildVersion = numericParts.length ? numericParts.join('.') : '1';

const escapeXml = str => String(str)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const optionalAppPath = appPath
  ? `\t<key>AntigravityAppPath</key>\n\t<string>${escapeXml(appPath)}</string>\n`
  : '';

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDevelopmentRegion</key>
\t<string>zh-Hans</string>
\t<key>CFBundleDisplayName</key>
\t<string>Antigravity 中文版</string>
\t<key>CFBundleExecutable</key>
\t<string>ZhLauncher</string>
\t<key>CFBundleIconFile</key>
\t<string>Chinese.icns</string>
\t<key>CFBundleIdentifier</key>
\t<string>${escapeXml(bundleId)}</string>
\t<key>CFBundleInfoDictionaryVersion</key>
\t<string>6.0</string>
\t<key>CFBundleName</key>
\t<string>Antigravity 中文版</string>
\t<key>CFBundlePackageType</key>
\t<string>APPL</string>
\t<key>CFBundleShortVersionString</key>
\t<string>${escapeXml(version)}</string>
\t<key>CFBundleVersion</key>
\t<string>${escapeXml(buildVersion)}</string>
\t<key>LSMinimumSystemVersion</key>
\t<string>13.0</string>
\t<key>LSUIElement</key>
\t<true/>
\t<key>NSHighResolutionCapable</key>
\t<true/>
${optionalAppPath}</dict>
</plist>
`;

fs.writeFileSync(plistPath, plist, 'utf8');
NODE

plutil -lint "$CONTENTS_DIR/Info.plist" >/dev/null
node --check "$RESOURCES_DIR/helper.js"
for js_file in macos-launch.js build-injection.js dictionary.js dom-translator.js; do
  node --check "$SRC_DIR/$js_file"
done

echo "5. Signing and verifying launcher bundle (official Antigravity.app is never modified)..."
codesign --force --sign - --timestamp=none "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

echo "Built: $APP_BUNDLE"

if [[ "$INSTALL" -eq 1 ]]; then
  if [[ -z "$INSTALL_DIR" ]]; then
    if [[ -w "/Applications" ]]; then
      INSTALL_DIR="/Applications"
    else
      INSTALL_DIR="$HOME/Applications"
    fi
  fi
  mkdir -p "$INSTALL_DIR"
  DEST_APP="$INSTALL_DIR/$APP_NAME"
  rm -rf "$DEST_APP"
  ditto "$APP_BUNDLE" "$DEST_APP"
  codesign --verify --deep --strict "$DEST_APP"
  echo "Installed: $DEST_APP"
fi
