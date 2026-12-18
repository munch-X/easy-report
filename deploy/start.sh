#!/usr/bin/env bash
# Easy-report - 前台启动（调试用；生产请用 systemd）
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x ".venv/bin/python" ]; then
  echo "[ERROR] 尚未安装，请先运行 ./deploy/install.sh"; exit 1
fi

PORT="$(cat data/port.conf 2>/dev/null || echo 8090)"
echo "[START] Easy-report  http://127.0.0.1:${PORT}"
echo "[TIP ] Ctrl+C 停止；生产环境请用 sudo systemctl start easy-report"
exec .venv/bin/python backend/app.py
