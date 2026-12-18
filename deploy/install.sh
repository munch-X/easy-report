#!/usr/bin/env bash
# Easy-report - Linux 安装 / 初始化（幂等）
# 用法: ./install.sh [--silent]
#   环境变量: EASY_REPORT_ADMIN / EASY_REPORT_ADMIN_PASSWORD / PORT / EASY_REPORT_DATA_DIR
set -euo pipefail
cd "$(dirname "$0")/.."          # 回到项目根目录

echo "=== Easy-report 安装 / 初始化 ==="

if ! command -v python3 >/dev/null 2>&1; then
  echo "[ERROR] 未找到 python3，请先安装 Python 3.10+"; exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "[1/3] 创建虚拟环境 ..."
  python3 -m venv .venv
else
  echo "[1/3] 虚拟环境已存在，跳过"
fi

echo "[2/3] 安装依赖 ..."
.venv/bin/python -m pip install -q --upgrade pip
.venv/bin/python -m pip install -q -r backend/requirements.txt

echo "[3/3] 初始化数据库与管理员 ..."
.venv/bin/python backend/install.py "$@"

echo "[DONE] 安装完成。调试启动: ./deploy/start.sh；服务化: sudo ./deploy/install-service.sh"
