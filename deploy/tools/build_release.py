# -*- coding: utf-8 -*-
"""
白名单打包：产出 dist/easy-report-<tag>.zip + SHA256SUMS.txt
包内只含代码与脚本，绝不包含 data/（业务数据与密钥）、.venv、缓存、产物。
用法: .venv\\Scripts\\python.exe deploy\\tools\\build_release.py --release-tag v1.0.0
"""
import argparse
import hashlib
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent   # deploy/tools/ -> 项目根
DIST = ROOT / "deploy" / "dist"
PKG_ROOT = "easy-report"

INCLUDE_FILES = [
    "app.py", "install.py", "requirements.txt", "VERSION.txt",
    "install.bat", "start.bat", "stop.bat", "restart.bat",
    "build.bat", "upgrade.bat",
]
# 逻辑包内路径 -> 前后端分离后的源目录（包内路径保持扁平，兼容历史升级工具）
INCLUDE_DIRS = [
    ("templates", ROOT / "frontend"),        # 包内 templates/ <- frontend/*.html
    ("static", ROOT / "frontend" / "static"),  # 包内 static/ <- frontend/static/*
    (    "tools", ROOT / "deploy" / "tools"),   # 包内 tools/ <- deploy/tools/*
]
FILE_SRC = {
    "app.py": ROOT / "backend" / "app.py",
    "install.py": ROOT / "backend" / "install.py",
    "requirements.txt": ROOT / "backend" / "requirements.txt",
    "VERSION.txt": ROOT / "backend" / "VERSION.txt",
    "install.bat": ROOT / "deploy" / "install.bat",
    "start.bat": ROOT / "deploy" / "start.bat",
    "stop.bat": ROOT / "deploy" / "stop.bat",
    "restart.bat": ROOT / "deploy" / "restart.bat",
    "build.bat": ROOT / "deploy" / "build.bat",
    "upgrade.bat": ROOT / "deploy" / "upgrade.bat",
}
EXCLUDE_NAMES = {"__pycache__", ".venv", "data", "dist", "backups", "tests",
                 ".git", ".workbuddy", ".claude", ".cache", ".test-data"}
EXCLUDE_SUFFIX = {".pyc", ".pyo", ".db", ".db-wal", ".db-shm", ".key",
                  ".log", ".zip", ".gz", ".conf"}


def default_tag():
    try:
        for line in (ROOT / "backend" / "VERSION.txt").read_text(encoding="utf-8").splitlines():
            if line.startswith("release:"):
                return line.split(":", 1)[1].strip()
    except Exception:
        pass
    return "v1.0.0"


def collect():
    items = []
    for name in INCLUDE_FILES:
        p = FILE_SRC[name]   # 后端代码从 backend/ 读，部署脚本从 deploy/ 读
        if p.is_file():
            items.append((name, p.read_bytes()))
    for logical_dir, base in INCLUDE_DIRS:
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if not p.is_file():
                continue
            rel_parts = p.relative_to(base).parts
            if any(part in EXCLUDE_NAMES or part.startswith(".") for part in rel_parts):
                continue
            # templates 源为整个 frontend/，只取顶层 html，避免把 static/ 重复打进 templates/
            if logical_dir == "templates" and rel_parts[0] == "static":
                continue
            rel = logical_dir + "/" + p.relative_to(base).as_posix()
            if any(rel.endswith(s) for s in EXCLUDE_SUFFIX):
                continue
            items.append((rel, p.read_bytes()))
    return items


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def add(zf, name, data):
    zi = zipfile.ZipInfo(PKG_ROOT + "/" + name, date_time=(2020, 1, 1, 0, 0, 0))
    zi.compress_type = zipfile.ZIP_DEFLATED
    zi.create_system = 3
    zi.external_attr = 0o100644 << 16
    zf.writestr(zi, data)


def build(tag):
    if not re.fullmatch(r"v\d+\.\d+\.\d+[A-Za-z0-9._-]*", tag):
        raise ValueError("版本号格式应为 v1.0.0（可带后缀）")
    DIST.mkdir(parents=True, exist_ok=True)
    items = collect()
    names = {n for n, _ in items}
    for required in ("app.py", "install.py", "static/app.js", "templates/index.html"):
        if required not in names:
            raise RuntimeError("打包缺少必需文件：" + required)

    version_txt = ("package: easy-report\nrelease: %s\nkind: windows-install\n"
                   "built-by: tools/build_release.py\n" % tag).encode("utf-8")
    readme = (
        "Easy-report · SQL 报表与大屏系统  %s\n"
        "==========================================\n\n"
        "【安装】双击 install.bat（自动创建 .venv、安装依赖、初始化数据库、创建管理员）\n"
        "【启动】双击 start.bat，浏览器访问 http://127.0.0.1:8090\n"
        "【停止】双击 stop.bat（按端口精确结束进程）；restart.bat 可重启\n"
        "【升级】双击 upgrade.bat 输入新版本 zip 路径，或登录后\n"
        "        在「设置 → 安装与升级」上传安装包（仅管理员）\n"
        "【数据】所有业务数据、配置、账号与密钥都在 data/ 目录，\n"
        "        升级只覆盖代码文件，升级前自动备份到 data/backups/\n"
        "【账号】首次安装创建的账号即管理员；请登录后立即修改默认密码\n"
        "【校验】同目录 SHA256SUMS.txt 提供安装包校验和\n"
    ) % tag

    out = DIST / ("easy-report-%s.zip" % tag)
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in items:
            if name == "VERSION.txt":
                continue
            add(zf, name, data)
        add(zf, "VERSION.txt", version_txt)
        add(zf, "README.txt", readme.encode("utf-8"))

    sums = []
    for p in sorted(DIST.glob("easy-report-*.zip")):
        sums.append("%s  %s" % (sha256(p), p.name))
    (DIST / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")

    print("[OK] 打包完成 : %s" % out)
    print("     文件数   : %d" % (len(items) + 1))
    print("     大小     : %.2f MB" % (out.stat().st_size / 1024 / 1024))
    print("     校验和   : %s" % sha256(out))
    print("     清单     : %s" % (DIST / "SHA256SUMS.txt"))
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--release-tag", default=default_tag())
    a = ap.parse_args()
    build(a.release_tag)
