#!/usr/bin/env bash
# 安装 / 卸载 macOS launchd：每天 13:00 / 16:00 / 18:00 / 00:00 跑 scripts/daily-update.sh
#   ./scripts/install-daily-update.sh          # 安装并启用
#   ./scripts/install-daily-update.sh uninstall
#
# 仓库在 Desktop 时，launchd 不能直接读 Desktop 脚本/工作目录（TCC）。
# 用 ~/Library/Application Support/qiyu 包装脚本 + ~/Library/Logs/qiyu 日志。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REAL_ROOT="$(cd "$ROOT" && pwd -P)"
LABEL="com.qiyu.daily-update"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
UID_NUM="$(id -u)"
SUPPORT_DIR="$HOME/Library/Application Support/qiyu"
LAUNCHER="$SUPPORT_DIR/daily-update-launch.sh"
LAUNCHD_LOG_DIR="$HOME/Library/Logs/qiyu"

uninstall() {
  if launchctl print "gui/${UID_NUM}/${LABEL}" &>/dev/null; then
    launchctl bootout "gui/${UID_NUM}/${LABEL}" || true
  fi
  rm -f "$PLIST"
  echo "已卸载 ${LABEL}"
}

install() {
  mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs" "$LAUNCHD_LOG_DIR" "$SUPPORT_DIR"
  chmod +x "$REAL_ROOT/scripts/daily-update.sh"

  cat >"$LAUNCHER" <<EOF
#!/bin/bash
cd "${REAL_ROOT}" || exit 1
exec /bin/bash "${REAL_ROOT}/scripts/daily-update.sh"
EOF
  chmod +x "$LAUNCHER"

  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${LAUNCHER}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${SUPPORT_DIR}</string>
  <key>StartCalendarInterval</key>
  <array>
    <dict>
      <key>Hour</key>
      <integer>13</integer>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
    <dict>
      <key>Hour</key>
      <integer>16</integer>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
    <dict>
      <key>Hour</key>
      <integer>18</integer>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
    <dict>
      <key>Hour</key>
      <integer>0</integer>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
  </array>
  <key>StandardOutPath</key>
  <string>${LAUNCHD_LOG_DIR}/daily-update.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LAUNCHD_LOG_DIR}/daily-update.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/Users/mingmacmini/.npm-global/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
EOF

  if launchctl print "gui/${UID_NUM}/${LABEL}" &>/dev/null; then
    launchctl bootout "gui/${UID_NUM}/${LABEL}" || true
  fi
  launchctl bootstrap "gui/${UID_NUM}" "$PLIST"
  launchctl enable "gui/${UID_NUM}/${LABEL}" || true

  echo "已安装 ${LABEL}"
  echo "  plist:  $PLIST"
  echo "  启动器: $LAUNCHER"
  echo "  脚本:   $REAL_ROOT/scripts/daily-update.sh"
  echo "  计划:   每天 13:00 / 16:00 / 18:00 / 00:00（本机时区）拉取当日数据"
  echo "          （00:00 对应 24 点档，取刚结束的那天）"
  echo "  launchd 日志: $LAUNCHD_LOG_DIR/daily-update.*.log"
  echo "  业务日志: $ROOT/logs/"
  echo "  试跑:   $LAUNCHER"
  echo "  卸载:   $0 uninstall"
}

case "${1:-install}" in
  install) uninstall >/dev/null 2>&1 || true; install ;;
  uninstall) uninstall ;;
  *)
    echo "用法: $0 [install|uninstall]" >&2
    exit 1
    ;;
esac
