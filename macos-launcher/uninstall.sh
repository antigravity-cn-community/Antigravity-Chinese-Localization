#!/usr/bin/env bash
set -euo pipefail

CALLER_PWD="$(pwd)"
APP_NAME="Antigravity 中文版.app"
TARGET_DIR=""
ASSUME_YES=0

usage() {
  cat <<'EOF'
Usage: uninstall.sh [options]

Remove only the Chinese launcher ("Antigravity 中文版.app").
Official Antigravity.app, user accounts, settings, and history are never touched.

Options:
  --path <dir>   Remove launcher only from the specified directory
  -y, --yes      Skip confirmation prompt
  -h, --help     Show this help message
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
    --path)
      [[ $# -ge 2 ]] || { echo "Error: --path requires a directory argument." >&2; exit 1; }
      TARGET_DIR="$(resolve_path "$2")"
      shift 2
      ;;
    -y|--yes)
      ASSUME_YES=1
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

declare -a CANDIDATES=()
if [[ -n "$TARGET_DIR" ]]; then
  CANDIDATES+=("$TARGET_DIR/$APP_NAME")
else
  CANDIDATES+=("/Applications/$APP_NAME" "$HOME/Applications/$APP_NAME")
fi

declare -a FOUND=()
for item in "${CANDIDATES[@]}"; do
  if [[ -d "$item" ]]; then
    FOUND+=("$item")
  fi
done

if [[ ${#FOUND[@]} -eq 0 ]]; then
  echo "未发现已安装的「$APP_NAME」。"
  exit 0
fi

echo "将仅移除以下中文启动器应用（不会影响 Google 官方 Antigravity.app 及账号/配置数据）："
for item in "${FOUND[@]}"; do
  echo "  - $item"
done

if [[ "$ASSUME_YES" -ne 1 ]]; then
  read -r -p "输入 y 确认移除，其他输入取消: " answer
  case "$answer" in
    y|Y) ;;
    *) echo "已取消。"; exit 0 ;;
  esac
fi

for item in "${FOUND[@]}"; do
  rm -rf "$item"
  echo "已移除: $item"
done
