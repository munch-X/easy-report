#!/usr/bin/env bash
# Easy-report - 停止服务（按端口结束进程；systemd 托管时请用 systemctl stop）
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="$(cat data/port.conf 2>/dev/null || echo 8090)"
PIDS="$(lsof -t -iTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
if [ -z "${PIDS}" ]; then
  # 无 lsof 时用 fuser 兜底
  PIDS="$(fuser "${PORT}/tcp" 2>/dev/null || true)"
fi
if [ -z "${PIDS}" ]; then
  echo "[DONE] 端口 ${PORT} 上无运行中的服务"
  exit 0
fi
echo "[STOP] 结束端口 ${PORT} 上的进程: ${PIDS}"
kill ${PIDS} 2>/dev/null || true
sleep 1
echo "[DONE] 已发送停止信号"
