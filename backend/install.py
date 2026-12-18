# -*- coding: utf-8 -*-
"""
Easy-report 安装初始化（幂等）
- 建库 / 建表 / 演示数据 / 预置报表与大屏（重复运行不覆盖已有数据）
- 生成 data/port.conf
- 首次安装创建系统管理员；已有用户时绝不改动账号
用法: .venv\\Scripts\\python.exe install.py [--silent] [--user admin] [--password xxx] [--port 8090]
"""
import argparse
import getpass
import os
import secrets
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import app as A  # noqa: E402  (触发数据目录初始化与迁移)


def ask(prompt, default):
    try:
        v = input(prompt).strip()
        return v or default
    except (EOFError, KeyboardInterrupt):
        return default


def random_password():
    """生成一个随机的强初始密码（>= 8 位）；仅在未提供环境变量/参数时使用。"""
    return secrets.token_urlsafe(18)


def main():
    ap = argparse.ArgumentParser(description="Easy-report install / init")
    ap.add_argument("--silent", action="store_true", help="no prompt, use defaults")
    ap.add_argument("--user", default=os.environ.get("EASY_REPORT_ADMIN", "admin"))
    ap.add_argument("--password", default=os.environ.get("EASY_REPORT_ADMIN_PASSWORD", ""))
    ap.add_argument("--port", type=int, default=0)
    args = ap.parse_args()

    print("=" * 68)
    print("  Easy-report 安装初始化   %s" % A.APP_VERSION)
    print("=" * 68)

    A.build_demo_db()
    A.seed_meta()
    print("  [OK] 数据目录 : %s" % A.DATA_DIR)
    if A.MIGRATED_FILES:
        print("  [OK] 旧版数据已迁移 : %s" % ", ".join(A.MIGRATED_FILES))
    print("  [OK] 表结构 / 演示库 / 预置报表已就绪（幂等，不覆盖已有数据）")

    port = args.port or A.PORT
    (A.DATA_DIR / "port.conf").write_text(str(port) + "\n", encoding="utf-8")
    print("  [OK] 服务端口 : %d (data/port.conf)" % port)

    created = False
    generated_pwd = None
    if A.needs_setup():
        if args.silent:
            user, name, pwd = args.user, "系统管理员", args.password
        else:
            print("")
            print("  首次安装：创建系统管理员（拥有全部菜单与用户管理权限）")
            user = ask("  登录名 [admin]: ", "admin")
            name = ask("  显示名 [系统管理员]: ", "系统管理员")
            while True:
                try:
                    pwd = getpass.getpass("  密码（至少 8 位，回车随机生成）: ")
                except (EOFError, KeyboardInterrupt):
                    pwd = ""
                if len(pwd) >= 8:
                    break
                if pwd:
                    print("  密码太短，请重新输入")
                    continue
                break  # 回车 -> 随机生成
        # 未提供密码（环境变量 / 参数 / 交互输入均为空）时随机生成强密码
        if not pwd:
            pwd = random_password()
            generated_pwd = pwd
        try:
            A.create_user({"username": user, "name": name, "password": pwd,
                           "role": "admin", "menus": list(A.MENU_KEYS)},
                          allow_admin=True)
            created = True
            print("  [OK] 管理员已创建 : %s" % user)
        except ValueError as e:
            print("  [!!] 创建管理员失败：%s" % e)
            print("       可在浏览器打开系统，按「首次设置」向导创建。")
    else:
        print("  [OK] 已存在用户，跳过创建管理员（不改动任何现有账号）")

    print("")
    print("  安装完成。Windows 运行 deploy/start.bat，Linux/macOS 运行 ./deploy/start.sh 启动")
    print("  访问 http://127.0.0.1:%d" % port)
    if generated_pwd:
        print("  [!!] 已随机生成初始密码（仅显示这一次，请立即保存）：%s" % generated_pwd)
    if created:
        print("  首次登录后请尽快在「设置 → 账号安全」中修改密码。")
    print("=" * 68)


if __name__ == "__main__":
    main()
