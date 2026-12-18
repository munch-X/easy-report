# -*- coding: utf-8 -*-
"""
系统升级：把安装包当作不可信输入校验，只覆盖代码文件，绝不碰 data/。
- 路径穿越 / 绝对路径 / 盘符 / 链接 / 体积上限 / 顶层白名单 / py_compile 语法预检
- 版本只升不降（--force 可强制）
- 覆盖前备份整个 data/ 到 data/backups/backup-<时间戳>/
- 覆盖 VERSION.txt（修正「升级后版本文件不更新」的常见坑）
用法: .venv\\Scripts\\python.exe deploy\\tools\\upgrade.py --package deploy\\dist\\easy-report-v1.0.0.zip
也可被 app.py 调用: apply_package(raw_bytes, root, data_dir, meta_db, force, dry_run)
"""
import argparse
import datetime
import io
import json
import os
import py_compile
import re
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path

MAX_PACKAGE = 48 * 1024 * 1024
UPGRADE_FILES = {
    "app.py", "install.py", "requirements.txt", "VERSION.txt",
    "install.bat", "start.bat", "stop.bat", "restart.bat",
    "build.bat", "upgrade.bat",
}
UPGRADE_DIRS = ("templates/", "static/", "tools/")
SKIP_TOP = {"README.txt", "SHA256SUMS.txt", "__MACOSX", ".DS_Store", "LICENSE"}
REQUIRED = ("app.py", "static/app.js", "templates/index.html")


class UpgradeError(Exception):
    pass


def version_tuple(v):
    nums = re.findall(r"\d+", v or "")
    return tuple(int(x) for x in nums[:3]) if nums else (0,)


def read_release(text):
    for line in (text or "").splitlines():
        if line.startswith("release:"):
            return line.split(":", 1)[1].strip()
    return ""


def safe_rel(name):
    n = (name or "").replace("\\", "/").lstrip("/")
    if not n or re.match(r"^[A-Za-z]:", n) or ".." in n.split("/"):
        raise UpgradeError("安装包包含非法路径：%s" % name)
    return n


def inspect_package(raw):
    if len(raw) > MAX_PACKAGE:
        raise UpgradeError("安装包超过 48 MB 上限")
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except Exception as e:
        raise UpgradeError("不是有效的 zip 安装包：%s" % e)
    with zf:
        infos = [i for i in zf.infolist() if not i.is_dir()]
        total = sum(i.file_size for i in infos)
        if total > MAX_PACKAGE * 2:
            raise UpgradeError("解压后体积过大，已拒绝")
        for i in infos:
            if (i.external_attr >> 16) & 0o170000 == 0o120000:   # symlink
                raise UpgradeError("安装包包含符号链接，已拒绝")
        names = [i.filename for i in infos]
        app_members = [n for n in names
                       if n.replace("\\", "/").split("/")[-1] == "app.py"]
        if len(app_members) != 1:
            raise UpgradeError("安装包结构异常：应包含且仅包含一个 app.py")
        prefix = app_members[0].replace("\\", "/")[:-len("app.py")]

        version_text = ""
        items = []
        for i in infos:
            full = safe_rel(i.filename)
            if prefix and not full.startswith(prefix):
                raise UpgradeError("安装包包含白名单外的顶层内容：%s" % full)
            rel = full[len(prefix):] if prefix else full
            if not rel:
                continue
            if any(rel.startswith(p) for p in ("data/", ".venv/", "backups/", ".git/")):
                raise UpgradeError("安装包不得包含运行时数据目录：" + rel)
            if rel == "VERSION.txt":
                version_text = zf.read(i).decode("utf-8", "ignore")
            if rel in UPGRADE_FILES or rel.startswith(UPGRADE_DIRS):
                items.append((rel, zf.read(i)))
            elif rel in SKIP_TOP or rel.split("/")[0] in SKIP_TOP:
                continue
            else:
                raise UpgradeError("安装包包含不允许覆盖的文件：%s" % rel)

        rels = {n for n, _ in items}
        for req in REQUIRED:
            if req not in rels:
                raise UpgradeError("安装包缺少必需文件：" + req)

        # 语法预检：坏包绝不落盘
        with tempfile.TemporaryDirectory() as td:
            for rel, data in items:
                if not rel.endswith(".py"):
                    continue
                p = Path(td) / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)
                try:
                    py_compile.compile(str(p), doraise=True)
                except Exception as e:
                    raise UpgradeError("代码语法检查未通过：%s (%s)" % (rel, e))

        return {"tag": read_release(version_text), "items": items}


def physical_rel(rel):
    """升级包内逻辑路径 -> 分层后的物理路径。
    包内仍沿用扁平结构(app.py / static/ / templates/ / tools/)，
    以兼容历史安装包；落盘时映射到 backend/ + frontend/ + deploy/。"""
    r = (rel or "").replace("\\", "/")
    if r in ("app.py", "install.py", "requirements.txt", "VERSION.txt"):
        return "backend/" + r
    if r.startswith("tools/"):
        return "deploy/" + r
    if r.startswith("templates/"):
        return "frontend/" + r[len("templates/"):]
    if r.startswith("static/"):
        return "frontend/" + r
    if r.endswith(".bat"):
        return "deploy/" + r
    return r   # README 等仍在项目根


def backup_data(data_dir, meta_db):
    try:
        con = sqlite3.connect(str(meta_db), timeout=5)
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        con.close()
    except Exception:
        pass
    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = data_dir / "backups" / ("backup-" + ts)
    shutil.copytree(str(data_dir), str(dest),
                    ignore=shutil.ignore_patterns("backups"))
    return str(dest)


def apply_package(raw, root, data_dir, meta_db, force=False, dry_run=False):
    root, data_dir, meta_db = Path(root), Path(data_dir), Path(meta_db)
    inspected = inspect_package(raw)
    tag = inspected["tag"]
    current = "dev"
    try:
        current = read_release((root / "backend" / "VERSION.txt").read_text(encoding="utf-8")) or "dev"
    except Exception:
        pass
    if (tag and current != "dev" and not force
            and version_tuple(tag) < version_tuple(current)):
        raise UpgradeError("安装包版本 %s 低于当前版本 %s，已拒绝降级（可用 --force）"
                           % (tag, current))

    items = inspected["items"]
    at = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if dry_run:
        return {"dry_run": True, "tag": tag, "from": current,
                "files": len(items), "at": at, "backup": "",
                "message": "校验通过（未写入）：%d 个代码文件可升级" % len(items)}

    backup = backup_data(data_dir, meta_db)
    written = 0
    for rel, data in items:
        target = root / physical_rel(rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".er_tmp")
        tmp.write_bytes(data)
        os.replace(str(tmp), str(target))
        written += 1

    # 命令行升级与页面升级共用同一份「上次升级」记录
    try:
        con = sqlite3.connect(str(meta_db), timeout=5)
        con.execute("CREATE TABLE IF NOT EXISTS settings "
                    "(skey TEXT PRIMARY KEY, svalue TEXT, updated_at TEXT)")
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?) "
                    "ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue,"
                    "updated_at=excluded.updated_at",
                    ("app:last_upgrade",
                     json.dumps({"from": current, "tag": tag, "files": written,
                                 "at": at, "backup": backup}, ensure_ascii=False), at))
        con.commit()
        con.close()
    except Exception:
        pass

    return {"dry_run": False, "tag": tag, "from": current, "files": written,
            "at": at, "backup": backup,
            "message": "升级完成：%s → %s，覆盖 %d 个代码文件。请运行 deploy/restart.bat 重启服务后生效。"
                       % (current, tag or "dev", written)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--package", required=True, help="官方安装包 zip 路径")
    ap.add_argument("--force", action="store_true", help="允许降级")
    ap.add_argument("--dry-run", action="store_true", help="只校验不写入")
    a = ap.parse_args()
    root = Path(__file__).resolve().parent.parent.parent   # deploy/tools/ -> 项目根
    data_dir = root / "data"
    raw = Path(a.package).read_bytes()
    try:
        result = apply_package(raw, root, data_dir, data_dir / "report_meta.db",
                               force=a.force, dry_run=a.dry_run)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except UpgradeError as e:
        print("[FAIL] %s" % e)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
