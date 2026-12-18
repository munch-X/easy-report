#!/usr/bin/env bash
# Easy-report - 安装 systemd 服务（开机自启 + 崩溃自动拉起）
# 用法: sudo ./install-service.sh [服务名]
set -euo pipefail
DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$DEPLOY_DIR")"
SERVICE_NAME="${1:-easy-report}"
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"

if [ "$(id -u)" -ne 0 ]; then
  echo "[ERROR] 需要 root 权限，请用 sudo 运行"; exit 1
fi
if [ ! -x "${ROOT_DIR}/.venv/bin/python" ]; then
  echo "[ERROR] 未检测到 .venv，请先运行 ./install.sh"; exit 1
fi

echo "[1/3] 生成 service 文件 -> ${SERVICE_FILE}"
sed "s|__ROOT__|${ROOT_DIR}|g" "${DEPLOY_DIR}/easy-report.service" > "${SERVICE_FILE}"
chmod 644 "${SERVICE_FILE}"

echo "[2/3] 重载 systemd ..."
systemctl daemon-reload

echo "[3/3] 设置开机自启并立即启动 ..."
systemctl enable --now "${SERVICE_NAME}"

echo ""
echo "[DONE] 服务已安装并启动"
echo "  状态 : systemctl status ${SERVICE_NAME}"
echo "  日志 : journalctl -u ${SERVICE_NAME} -f"
echo "  停止 : systemctl stop ${SERVICE_NAME}"
echo "  重启 : systemctl restart ${SERVICE_NAME}"
