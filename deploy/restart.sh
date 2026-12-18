#!/usr/bin/env bash
# Easy-report - 重启（systemd 托管时请用 systemctl restart）
set -euo pipefail
cd "$(dirname "$0")"
./stop.sh
./start.sh
