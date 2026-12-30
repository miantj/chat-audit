#!/usr/bin/env bash
# 安装 / 卸载本地补跑 HTTP 服务（launchd KeepAlive，与 daily-update 定时任务独立）
#   ./scripts/install-rerun-server.sh          # 安装并启用
#   ./scripts/install-rerun-server.sh uninstall
# 默认监听 http://0.0.0.0:18765（局域网可访问，如 http://192.168.4.213:18765）
#
# 注意：仓库若在 Desktop，launchd/xpcproxy 写不了 Desktop 日志（TCC → EX_CONFIG）。
# 因此 stdout/err 放 ~/Library/Logs/qiyu，并用 ~/Library/Application Support/qiyu 下的包装脚本启动。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# 解析软链，包装脚本里写真实路径，避免 argv/import.meta 不一致
REAL_ROOT="$(cd "$ROOT" && pwd -P)"
LABEL="com.qiyu.rerun-server"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
UID_NUM="$(id -u)"
SUPPORT_DIR="$HOME/Library/Application Support/qiyu"
LAUNCHER="$SUPPORT_DIR/rerun-server-launch.sh"
LAUNCHD_LOG_DIR="$HOME/Library/Logs/qiyu"
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  for c in /opt/homebrew/bin/node /usr/local/bin/node; do
    [[ -x "$c" ]] && NODE_BIN="$c" && break
  done
fi
if [[ -z "$NODE_BIN" ]]; then
  echo "找不到 node" >&2
  exit 1
fi

uninstall() {
  if launchctl print "gui/${UID_NUM}/${LABEL}" &>/dev/null; then
    launchctl bootout "gui/${UID_NUM}/${LABEL}" || true
  fi
  rm -f "$PLIST"
  echo "已卸载 ${LABEL}"
}

install() {
  mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs" "$LAUNCHD_LOG_DIR" "$SUPPORT_DIR"
  chmod +x "$ROOT/scripts/manual-rerun.sh" "$ROOT/scripts/install-rerun-server.sh"

  cat >"$LAUNCHER" <<EOF
#!/bin/bash
exec "${NODE_BIN}" "${REAL_ROOT}/scripts/rerun-server.mjs"
EOF
  chmod +x "$LAUNCHER"

  cat >"$PLIST" <<PLIST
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
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LAUNCHD_LOG_DIR}/rerun-server.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LAUNCHD_LOG_DIR}/rerun-server.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/Users/mingmacmini/.npm-global/bin:/usr/bin:/bin</string>
    <key>QIYU_RERUN_HOST</key>
    <string>0.0.0.0</string>
    <key>QIYU_RERUN_PORT</key>
    <string>18765</string>
    <key>QIYU_RERUN_COOLDOWN_MS</key>
    <string>300000</string>
  </dict>
</dict>
</plist>
PLIST

  if launchctl print "gui/${UID_NUM}/${LABEL}" &>/dev/null; then
    launchctl bootout "gui/${UID_NUM}/${LABEL}" || true
  fi
  launchctl bootstrap "gui/${UID_NUM}" "$PLIST"
  launchctl enable "gui/${UID_NUM}/${LABEL}" || true

  echo "已安装 ${LABEL}"
  echo "  plist: $PLIST"
  echo "  启动器: $LAUNCHER"
  echo "  脚本: $REAL_ROOT/scripts/rerun-server.mjs"
  echo "  监听: http://0.0.0.0:18765（局域网）"
  echo "  触发当天: curl 'http://192.168.4.213:18765/qiyu/rerun'"
  echo "  指定日: curl 'http://192.168.4.213:18765/qiyu/rerun?day=2026-11-02'"
  echo "  本机: curl 'http://127.0.0.1:18765/qiyu/rerun'"
  echo "  探活: curl 'http://127.0.0.1:18765/health'"
  echo "  提示: 不传 day → 当天 Asia/Shanghai；忙/限频时 rerun 响应体含当前 status；无 /qiyu/status"
  echo "  提示: 若浏览器打不开，检查 macOS 防火墙是否放行 node/18765"
  echo "  launchd 日志: $LAUNCHD_LOG_DIR/rerun-server.*.log"
  echo "  业务日志: $ROOT/logs/"
  echo "  卸载: $0 uninstall"
}

case "${1:-install}" in
  install) uninstall >/dev/null 2>&1 || true; install ;;
  uninstall) uninstall ;;
  *)
    echo "用法: $0 [install|uninstall]" >&2
    exit 1
    ;;
esac
