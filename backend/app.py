# -*- coding: utf-8 -*-
"""
SQL 报表与大屏系统 / Easy-report
- 数据源接入：MySQL / PostgreSQL / SQLite / 自定义 SQLAlchemy URL
- 参数化 SQL 模板，只读护栏，动态下拉选项
- 报表配置 + 下钻 + 大屏画布布局持久化
"""
import os
import re
import json
import time
import sqlite3
import hashlib
import random
import datetime
import traceback
import threading
from pathlib import Path
from urllib.parse import quote_plus

from flask import Flask, request, jsonify, render_template, session
from sqlalchemy import create_engine, text, inspect
from cryptography.fernet import Fernet

import secrets
import hmac
import shutil
import importlib.util

ROOT = Path(__file__).resolve().parent.parent        # 项目根目录（backend/ 的上一级）
BASE = ROOT                                          # 兼容既有逻辑：BASE 恒指项目根
CODE_DIR = ROOT / "backend"                          # 后端代码目录
FRONT_DIR = ROOT / "frontend"                        # 前端代码目录
# 代码与数据物理分离：升级只替换代码，data/ 永不覆盖
DATA_DIR = Path(os.environ.get("EASY_REPORT_DATA_DIR", str(BASE / "data")))
if not DATA_DIR.is_absolute():
    DATA_DIR = BASE / DATA_DIR
META_DB = DATA_DIR / "report_meta.db"
DEMO_DB = DATA_DIR / "demo.db"
KEY_FILE = DATA_DIR / ".secret.key"
SESSION_KEY_FILE = DATA_DIR / ".session.key"
BACKUP_DIR = DATA_DIR / "backups"
VERSION_FILE = CODE_DIR / "VERSION.txt"

def read_port():
    v = os.environ.get("PORT")
    if v:
        return int(v)
    try:
        return int((DATA_DIR / "port.conf").read_text(encoding="utf-8").strip())
    except Exception:
        return 8090


PORT = read_port()
MAX_ROWS_CAP = int(os.environ.get("MAX_ROWS_CAP", "20000"))
AUTH_ENABLED = os.environ.get("EASY_REPORT_AUTH", "1") == "1"   # 默认开启登录
SESSION_DAYS = int(os.environ.get("EASY_REPORT_SESSION_DAYS", "7"))
DEFAULT_ADMIN = os.environ.get("EASY_REPORT_ADMIN", "admin")
DEFAULT_ADMIN_PASSWORD = os.environ.get("EASY_REPORT_ADMIN_PASSWORD", "")  # 无硬编码密码；留空时由 install.py 随机生成


def read_release_version():
    try:
        for line in VERSION_FILE.read_text(encoding="utf-8").splitlines():
            if line.startswith("release:"):
                return line.split(":", 1)[1].strip()
    except Exception:
        pass
    return "dev"


APP_VERSION = read_release_version()


def init_data_dir():
    """幂等创建数据目录，并把旧版放在根目录的运行时数据一次性迁入（不删除原件）"""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    moved = []
    for name, target in (("report_meta.db", META_DB), ("demo.db", DEMO_DB),
                         (".secret.key", KEY_FILE), (".session.key", SESSION_KEY_FILE)):
        old = BASE / name
        if old.exists() and not target.exists():
            shutil.copy2(str(old), str(target))
            for suffix in ("-wal", "-shm"):
                w = BASE / (name + suffix)
                if w.exists():
                    try:
                        shutil.copy2(str(w), str(DATA_DIR / (name + suffix)))
                    except Exception:
                        pass
            moved.append(name)
    return moved


MIGRATED_FILES = init_data_dir()

app = Flask(__name__,
            template_folder=str(FRONT_DIR),
            static_folder=str(FRONT_DIR / "static"),
            static_url_path="/static")
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["JSON_AS_ASCII"] = False
app.json.ensure_ascii = False

if SESSION_KEY_FILE.exists():
    app.secret_key = SESSION_KEY_FILE.read_bytes()
else:
    app.secret_key = os.urandom(32)
    SESSION_KEY_FILE.write_bytes(app.secret_key)

if KEY_FILE.exists():
    _fernet = Fernet(KEY_FILE.read_bytes())
else:
    _key = Fernet.generate_key()
    KEY_FILE.write_bytes(_key)
    _fernet = Fernet(_key)

_engine_lock = threading.Lock()
_engine_cache = {}   # ds_id -> {"sig": str, "engine": Engine}


# --------------------------------------------------------------------------
# 基础工具
# --------------------------------------------------------------------------
def enc(raw):
    if not raw:
        return ""
    return _fernet.encrypt(str(raw).encode("utf-8")).decode("ascii")


def dec(token):
    if not token:
        return ""
    try:
        return _fernet.decrypt(token.encode("ascii")).decode("utf-8")
    except Exception:
        return ""


def meta():
    conn = sqlite3.connect(str(META_DB), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def jdump(obj):
    return json.dumps(obj, ensure_ascii=False)


def jload(raw, fallback=None):
    if not raw:
        return fallback if fallback is not None else {}
    try:
        return json.loads(raw)
    except Exception:
        return fallback if fallback is not None else {}


def now():
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def serialize(v):
    if v is None:
        return None
    if isinstance(v, (datetime.datetime, datetime.date, datetime.time)):
        return v.isoformat(sep=" ") if isinstance(v, datetime.datetime) else v.isoformat()
    if isinstance(v, (int, float, bool, str)):
        return v
    if isinstance(v, bytes):
        try:
            return v.decode("utf-8")
        except Exception:
            return "<binary>"
    if hasattr(v, "as_tuple"):       # Decimal
        return float(v)
    return str(v)


def ok(**kw):
    d = {"ok": True}
    d.update(kw)
    return jsonify(d)


def fail(msg, code=400):
    return jsonify({"ok": False, "error": str(msg)}), code


def safe_error(e):
    msg = str(e)
    msg = re.sub(r"://[^\s'\"]+", "://***", msg)
    return msg[:600]


# --------------------------------------------------------------------------
# 元数据表 + 演示数据 + 预置报表
# --------------------------------------------------------------------------
SCHEMA = """
CREATE TABLE IF NOT EXISTS datasources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'mysql',
  host TEXT DEFAULT '', port INTEGER DEFAULT 3306,
  database TEXT DEFAULT '', username TEXT DEFAULT '',
  password_enc TEXT DEFAULT '', url TEXT DEFAULT '',
  options TEXT DEFAULT '{}', created_at TEXT
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, ds_id INTEGER, sql_text TEXT NOT NULL,
  chart_type TEXT DEFAULT 'table', config TEXT DEFAULT '{}',
  params TEXT DEFAULT '[]', drill TEXT DEFAULT '{}',
  refresh_sec INTEGER DEFAULT 0, remark TEXT DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS dashboards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, layout TEXT DEFAULT '[]',
  refresh_sec INTEGER DEFAULT 60, title TEXT DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS query_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT, source TEXT, ds_id INTEGER, report_id INTEGER,
  sql_text TEXT, ok INTEGER, rows INTEGER, elapsed_ms REAL, message TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  skey TEXT PRIMARY KEY, svalue TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  menus TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT, last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
  created_at TEXT, expires_at TEXT
);
-- 简洁报表：分类与报表共用一棵树（参考 EasyReport 的 reporting 单表建模）
CREATE TABLE IF NOT EXISTS er_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pid INTEGER NOT NULL DEFAULT 0,
  path TEXT NOT NULL DEFAULT '',
  flag INTEGER NOT NULL DEFAULT 0,      -- 0 分类 / 1 报表
  name TEXT NOT NULL,
  ds_id INTEGER,
  sql_text TEXT DEFAULT '',
  meta_columns TEXT DEFAULT '[]',       -- 数据列配置 JSON
  query_params TEXT DEFAULT '[]',
  header_group TEXT DEFAULT '',         -- 合并表头分组标题
  max_rows INTEGER DEFAULT 2000,
  sequence INTEGER DEFAULT 0,
  remark TEXT DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_er_nodes_pid ON er_nodes(pid);
"""

# --------------------------------------------------------------------------
# 系统设置：标题 / 配色 / 菜单顺序
# --------------------------------------------------------------------------
MENU_ITEMS = [
    {"key": "easy", "label": "数据报表", "icon": "▩"},
    {"key": "dashboards", "label": "画布布局", "icon": "▦"},
    {"key": "screen", "label": "大屏显示", "icon": "▣"},
    {"key": "reports", "label": "报表中心", "icon": "▤"},
    {"key": "workbench", "label": "SQL 工作台", "icon": "⌘"},
    {"key": "datasources", "label": "数据源", "icon": "⛁"},
]
MENU_KEYS = [m["key"] for m in MENU_ITEMS]


def normalize_menu_order(order):
    """补齐新增菜单，并按默认相对位置插入，不打乱用户已调整的顺序"""
    out = [k for k in (order or []) if k in MENU_KEYS]
    for k in [x for x in MENU_KEYS if x not in out]:
        pos = 0
        for j in range(MENU_KEYS.index(k) - 1, -1, -1):
            if MENU_KEYS[j] in out:
                pos = out.index(MENU_KEYS[j]) + 1
                break
        out.insert(pos, k)
    return out

THEME_PRESETS = [
    {"key": "business", "label": "商务蓝", "color_primary": "#204e78",
     "color_accent": "#3c74a8", "color_bg": "#f5f7fa"},
    {"key": "aurora", "label": "极光蓝", "color_primary": "#4d8dff",
     "color_accent": "#a78bfa", "color_bg": "#080d1a"},
    {"key": "violet", "label": "紫罗兰", "color_primary": "#a78bfa",
     "color_accent": "#f472b6", "color_bg": "#100a1e"},
    {"key": "emerald", "label": "翡翠绿", "color_primary": "#34d399",
     "color_accent": "#22d3ee", "color_bg": "#061612"},
    {"key": "amber", "label": "暮色橙", "color_primary": "#fb923c",
     "color_accent": "#fbbf24", "color_bg": "#170e08"},
    {"key": "steel", "label": "深空灰", "color_primary": "#7d9bd1",
     "color_accent": "#9aa8c4", "color_bg": "#0b1018"},
    {"key": "white", "label": "简约白色", "color_primary": "#2f6bd8",
     "color_accent": "#7c5cd6", "color_bg": "#f4f7fc"},
    {"key": "fresh", "label": "清爽绿", "color_primary": "#53b125",
     "color_accent": "#7ac943", "color_bg": "#f5f8f2"},
]

DEFAULT_SETTINGS = {
    "brand_name": "Easy-report",
    "brand_sub": "SQL 报表与大屏系统",
    "page_title": "Easy-report · SQL 报表与大屏",
    "screen_title": "经营数据驾驶舱",
    "report_title_prefix": "",
    "theme": "business",
    "color_primary": "#204e78",
    "color_accent": "#3c74a8",
    "color_bg": "#f5f7fa",
    "menu_order": list(MENU_KEYS),
    "menu_hidden": [],
    "home_view": "easy",
    "simple_mode": False,          # 极简模式：顶部只保留「数据报表」
    "canvas_size": "2400x1080",
}
SETTING_KEYS = set(DEFAULT_SETTINGS.keys())


def get_settings():
    out = dict(DEFAULT_SETTINGS)
    out["menu_order"] = list(MENU_KEYS)
    out["menu_hidden"] = []
    try:
        con = meta()
        for row in con.execute("SELECT skey, svalue FROM settings"):
            if row["skey"] in SETTING_KEYS:
                out[row["skey"]] = jload(row["svalue"], DEFAULT_SETTINGS[row["skey"]])
        con.close()
    except Exception:
        pass
    # 兜底：过滤非法菜单项并补齐缺失项
    out["menu_order"] = normalize_menu_order(out.get("menu_order"))
    out["menu_hidden"] = [k for k in (out.get("menu_hidden") or []) if k in MENU_KEYS]
    if out.get("home_view") not in MENU_KEYS:
        out["home_view"] = "easy"
    out["simple_mode"] = bool(out.get("simple_mode"))
    return out


def validate_settings(data):
    clean = {}
    for k in SETTING_KEYS:
        if k in data:
            clean[k] = data[k]
    for k in ("brand_name", "brand_sub", "page_title", "screen_title", "report_title_prefix"):
        if k in clean:
            clean[k] = str(clean[k] or "")[:120]
    for k in ("color_primary", "color_accent", "color_bg"):
        if k in clean:
            v = str(clean[k] or "").strip()
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", v):
                raise ValueError("颜色值必须是 #RRGGBB 格式：" + k)
            clean[k] = v.lower()
    if "theme" in clean:
        clean["theme"] = str(clean["theme"] or "custom")[:40]
    if "menu_order" in clean:
        order = clean["menu_order"]
        if not isinstance(order, list):
            raise ValueError("菜单顺序必须是列表")
        clean["menu_order"] = normalize_menu_order(order)
    if "menu_hidden" in clean:
        hidden = clean["menu_hidden"]
        if not isinstance(hidden, list):
            raise ValueError("菜单隐藏项必须是列表")
        clean["menu_hidden"] = [k for k in hidden if k in MENU_KEYS]
    if "home_view" in clean and clean["home_view"] not in MENU_KEYS:
        clean["home_view"] = "easy"
    if "simple_mode" in clean:
        clean["simple_mode"] = bool(clean["simple_mode"])
    if "canvas_size" in clean:
        v = str(clean["canvas_size"] or "")
        if v not in ("1920x1080", "2400x1080", "2560x1440"):
            raise ValueError("画布尺寸不支持")
        clean["canvas_size"] = v
    return clean


def save_settings(data):
    clean = validate_settings(data)
    con = meta()
    for k, v in clean.items():
        con.execute(
            "INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?) "
            "ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue,updated_at=excluded.updated_at",
            (k, jdump(v), now()))
    con.commit()
    con.close()
    return get_settings()


def get_setting(key, default=None):
    con = meta()
    row = con.execute("SELECT svalue FROM settings WHERE skey=?", (key,)).fetchone()
    con.close()
    return jload(row["svalue"], default) if row else default


def set_setting(key, value):
    con = meta()
    con.execute(
        "INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?) "
        "ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue,updated_at=excluded.updated_at",
        (key, jdump(value), now()))
    con.commit()
    con.close()


# --------------------------------------------------------------------------
# 登录鉴权 / 会话 / 菜单权限
# --------------------------------------------------------------------------
from flask import g

ROLE_TEMPLATES = [
    {"key": "admin", "label": "系统管理员", "menus": list(MENU_KEYS),
     "desc": "全部菜单 + 用户管理 + 系统设置与升级"},
    {"key": "editor", "label": "报表编辑",
     "menus": ["easy", "dashboards", "screen", "reports", "workbench"],
     "desc": "可设计保存报表、组装大屏、写 SQL、看日志，不能管数据源与用户"},
    {"key": "viewer", "label": "只读查看",
     "menus": ["easy", "dashboards", "screen", "reports"],
     "desc": "仅查看大屏与报表，不能修改任何配置"},
    {"key": "custom", "label": "自定义", "menus": [],
     "desc": "逐项勾选可访问菜单"},
]
ROLE_MAP = {r["key"]: r for r in ROLE_TEMPLATES}
LOGIN_WINDOW = 600          # 10 分钟
LOGIN_LIMIT_USER = 5
LOGIN_LIMIT_IP = 40
_login_fail_user, _login_fail_ip = {}, {}
_login_lock = threading.Lock()


def hash_password(pwd, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", str(pwd).encode("utf-8"), bytes.fromhex(salt), 120000).hex()
    return salt + "$" + digest


def verify_password(pwd, stored):
    try:
        salt, digest = (stored or "").split("$", 1)
        check = hashlib.pbkdf2_hmac(
            "sha256", str(pwd).encode("utf-8"), bytes.fromhex(salt), 120000).hex()
        return hmac.compare_digest(check, digest)
    except Exception:
        return False


def clean_menus(menus, role):
    if role == "admin":
        return list(MENU_KEYS)
    arr = [m for m in (menus or []) if m in MENU_KEYS]
    return list(dict.fromkeys(arr))


def public_user(row):
    d = dict(row)
    d.pop("password", None)
    d["menus"] = clean_menus(jload(d.get("menus"), []), d.get("role"))
    d["active"] = bool(d.get("active"))
    return d


def user_by_name(username):
    con = meta()
    row = con.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    con.close()
    return dict(row) if row else None


def user_by_id(uid):
    con = meta()
    row = con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    con.close()
    return dict(row) if row else None


def needs_setup():
    try:
        con = meta()
        n = con.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        con.close()
        return n == 0
    except Exception:
        return False


def client_ip():
    return request.headers.get("X-Forwarded-For", request.remote_addr or "?").split(",")[0].strip()


def login_blocked(username, ip):
    ts = time.time()
    with _login_lock:
        for bucket, key, limit in ((_login_fail_user, username, LOGIN_LIMIT_USER),
                                  (_login_fail_ip, ip, LOGIN_LIMIT_IP)):
            rec = bucket.get(key)
            if rec and ts - rec[0] <= LOGIN_WINDOW and rec[1] >= limit:
                return True
    return False


def note_login_fail(username, ip):
    ts = time.time()
    with _login_lock:
        for bucket, key in ((_login_fail_user, username), (_login_fail_ip, ip)):
            rec = bucket.get(key)
            if not rec or ts - rec[0] > LOGIN_WINDOW:
                rec = [ts, 0]
            rec[1] += 1
            bucket[key] = rec


def clear_login_fail(username, ip):
    with _login_lock:
        _login_fail_user.pop(username, None)
        _login_fail_ip.pop(ip, None)


def issue_session(uid):
    token = secrets.token_urlsafe(32)
    exp = (datetime.datetime.now() +
           datetime.timedelta(days=SESSION_DAYS)).strftime("%Y-%m-%d %H:%M:%S")
    con = meta()
    con.execute("DELETE FROM sessions WHERE expires_at < ?", (now(),))
    con.execute("INSERT INTO sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)",
                (token, uid, now(), exp))
    con.commit()
    con.close()
    return token


def resolve_session():
    token = request.headers.get("X-ER-Token") or request.cookies.get("erid") or ""
    if not token:
        return None
    con = meta()
    row = con.execute("SELECT * FROM sessions WHERE token=?", (token,)).fetchone()
    if not row:
        con.close()
        return None
    if row["expires_at"] < now():
        con.execute("DELETE FROM sessions WHERE token=?", (token,))
        con.commit()
        con.close()
        return None
    u = con.execute("SELECT * FROM users WHERE id=?", (row["user_id"],)).fetchone()
    con.close()
    if not u or not u["active"]:
        return None
    return dict(u)


def current_user():
    if not AUTH_ENABLED:
        return {"id": 0, "username": "admin", "name": "本地免登录",
                "role": "admin", "menus": list(MENU_KEYS), "active": True,
                "is_bypass": True}
    return getattr(g, "user", None)


def user_can(menu_key):
    u = current_user()
    if not u:
        return False
    return u.get("role") == "admin" or menu_key in (u.get("menus") or [])


def create_user(data, allow_admin=False):
    username = (data.get("username") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{3,32}", username):
        raise ValueError("登录名需为 3-32 位字母、数字、_ . -")
    pwd = str(data.get("password") or "")
    if len(pwd) < 8:
        raise ValueError("密码至少 8 位")
    role = data.get("role") or "viewer"
    if role not in ROLE_MAP or (role == "admin" and not allow_admin):
        raise ValueError("角色不合法")
    menus = data.get("menus")
    if not isinstance(menus, list):
        menus = ROLE_MAP[role]["menus"]
    menus = clean_menus(menus, role)
    con = meta()
    if con.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
        con.close()
        raise ValueError("登录名已存在")
    cur = con.execute(
        """INSERT INTO users (username,name,password,role,menus,active,created_at,last_login_at)
           VALUES (?,?,?,?,?,?,?,?)""",
        (username, (data.get("name") or username).strip()[:40],
         hash_password(pwd), role, jdump(menus), 1 if data.get("active", True) else 0,
         now(), ""))
    uid = cur.lastrowid
    con.commit()
    con.close()
    return uid


def build_demo_db():
    if DEMO_DB.exists():
        return
    con = sqlite3.connect(str(DEMO_DB))
    cur = con.cursor()
    cur.executescript("""
    CREATE TABLE sales_order (
      id INTEGER PRIMARY KEY, order_date TEXT, region TEXT, channel TEXT,
      category TEXT, product TEXT, sales_amount REAL, profit REAL,
      quantity INTEGER, status TEXT
    );
    CREATE TABLE project_task (
      id INTEGER PRIMARY KEY, project TEXT, task TEXT, owner TEXT,
      start_date TEXT, end_date TEXT, progress INTEGER, status TEXT
    );
    CREATE TABLE device_metric (
      id INTEGER PRIMARY KEY, ts TEXT, device TEXT,
      cpu REAL, memory REAL, temperature REAL
    );
    """)
    rnd = random.Random(20261108)
    regions = ["华东", "华南", "华北", "西南", "华中"]
    channels = ["抖音", "快手", "视频号", "小红书", "私域"]
    cats = ["短剧", "小说", "会员", "周边"]
    products = ["A套餐", "B套餐", "C套餐", "年卡", "季卡"]
    statuses = ["已支付", "已支付", "已支付", "已退款", "待支付"]
    start = datetime.date(2026, 1, 1)
    rows = []
    oid = 1
    for d in range(304):
        day = start + datetime.timedelta(days=d)
        for _ in range(rnd.randint(3, 8)):
            amount = round(rnd.uniform(88, 2680), 2)
            rows.append((
                oid, day.isoformat(), rnd.choice(regions), rnd.choice(channels),
                rnd.choice(cats), rnd.choice(products), amount,
                round(amount * rnd.uniform(0.12, 0.42), 2),
                rnd.randint(1, 6), rnd.choice(statuses)))
            oid += 1
    cur.executemany("INSERT INTO sales_order VALUES (?,?,?,?,?,?,?,?,?,?)", rows)

    projects = ["AI自动成片", "海外发行平台", "数据中台"]
    owners = ["张伟", "李娜", "王强", "陈晨", "刘洋"]
    tasks = ["需求评审", "原型设计", "接口开发", "联调测试", "灰度上线"]
    trows, tid = [], 1
    for pi, p in enumerate(projects):
        base = datetime.date(2026, 8, 1) + datetime.timedelta(days=pi * 12)
        for ti, t in enumerate(tasks):
            s = base + datetime.timedelta(days=ti * 11)
            e = s + datetime.timedelta(days=rnd.randint(7, 14))
            trows.append((tid, p, t, rnd.choice(owners), s.isoformat(),
                          e.isoformat(), rnd.randint(20, 100),
                          "已完成" if rnd.random() > 0.6 else "进行中"))
            tid += 1
    cur.executemany("INSERT INTO project_task VALUES (?,?,?,?,?,?,?,?)", trows)

    mrows, mid = [], 1
    devices = ["服务器-A", "服务器-B", "服务器-C"]
    for d in range(30):
        day = datetime.date(2026, 10, 1) + datetime.timedelta(days=d)
        for di, dev in enumerate(devices):
            for hour in (9, 13, 18, 22):
                mrows.append((mid, f"{day.isoformat()} {hour:02d}:00", dev,
                              round(rnd.uniform(22, 88) + di * 3, 1),
                              round(rnd.uniform(35, 82), 1),
                              round(rnd.uniform(38, 68), 1)))
                mid += 1
    cur.executemany("INSERT INTO device_metric VALUES (?,?,?,?,?,?)", mrows)
    con.commit()
    con.close()


DATE_PARAMS = [
    {"name": "start_date", "label": "开始日期", "type": "date", "default": "2026-01-01"},
    {"name": "end_date", "label": "结束日期", "type": "date", "default": "2026-10-31"},
]

SEED_REPORTS = [
    {
        "name": "月度销售趋势（分区域）", "chart_type": "line",
        "sql_text": """SELECT substr(order_date, 1, 7) AS 月份,
       region AS 区域,
       ROUND(SUM(sales_amount), 2) AS 销售额
FROM sales_order
WHERE order_date >= {{start_date}}
  AND order_date <= {{end_date}}
  AND ({{region}} = '' OR region = {{region}})
GROUP BY substr(order_date, 1, 7), region
ORDER BY 月份""",
        "params": DATE_PARAMS + [
            {"name": "region", "label": "区域", "type": "select", "default": "",
             "empty": "全部区域",
             "options_sql": "SELECT DISTINCT region FROM sales_order ORDER BY region"}],
        "config": {"x": "月份", "y": "销售额", "series": "区域", "agg": "sum",
                   "smooth": True, "unit": "元", "show_label": False, "area": False},
        "remark": "趋势图 · 支持日期区间与区域下拉，SQL 参数化非写死",
    },
    {
        "name": "区域销售占比", "chart_type": "pie",
        "sql_text": """SELECT region AS 区域, ROUND(SUM(sales_amount), 2) AS 销售额
FROM sales_order
WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}
GROUP BY region ORDER BY 销售额 DESC""",
        "params": DATE_PARAMS,
        "config": {"x": "区域", "y": "销售额", "agg": "sum", "donut": True, "show_label": True},
        "remark": "饼图 · 点击扇区可下钻到区域明细",
        "_drill": "区域销售明细",
    },
    {
        "name": "区域销售明细", "chart_type": "table",
        "sql_text": """SELECT order_date AS 日期, channel AS 渠道, product AS 商品,
       quantity AS 数量, sales_amount AS 销售额, profit AS 利润, status AS 状态
FROM sales_order
WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}
  AND ({{region}} = '' OR region = {{region}})
ORDER BY order_date DESC
LIMIT 500""",
        "params": DATE_PARAMS + [
            {"name": "region", "label": "区域", "type": "text", "default": ""}],
        "config": {"page_size": 12},
        "remark": "下钻目标报表 · 接收父级点击的区域值",
    },
    {
        "name": "渠道业绩对比", "chart_type": "bar",
        "sql_text": """SELECT channel AS 渠道,
       ROUND(SUM(sales_amount), 2) AS 销售额,
       ROUND(SUM(profit), 2) AS 利润
FROM sales_order
WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}
GROUP BY channel ORDER BY 销售额 DESC""",
        "params": DATE_PARAMS,
        "config": {"x": "渠道", "y": "销售额,利润", "series": "", "agg": "sum",
                   "unit": "元", "show_label": False, "horizontal": False},
        "remark": "柱状图 · 多指标并列",
    },
    {
        "name": "设备资源负载", "chart_type": "gauge",
        "sql_text": """SELECT device AS 设备,
       ROUND(AVG(cpu), 1) AS CPU负载,
       ROUND(AVG(memory), 1) AS 内存占用
FROM device_metric
WHERE ({{device}} = '' OR device = {{device}})
GROUP BY device ORDER BY 设备""",
        "params": [{"name": "device", "label": "设备", "type": "select", "default": "",
                    "empty": "全部设备",
                    "options_sql": "SELECT DISTINCT device FROM device_metric ORDER BY device"}],
        "config": {"x": "设备", "y": "CPU负载", "agg": "sum", "gauge_max": 100,
                   "gauge_unit": "%", "warn": 70, "danger": 85},
        "remark": "仪表盘 · 多台设备自动网格排布，阈值变色",
    },
    {
        "name": "项目排期甘特", "chart_type": "gantt",
        "sql_text": """SELECT project AS 项目, task AS 任务, owner AS 负责人,
       start_date AS 开始日期, end_date AS 结束日期,
       progress AS 进度, status AS 状态
FROM project_task
ORDER BY start_date
LIMIT 12""",
        "params": [],
        "config": {"gantt": {"name": "任务", "group": "项目", "start": "开始日期",
                              "end": "结束日期", "progress": "进度", "label": "负责人"}},
        "remark": "甘特图 · 基于 ECharts 堆叠条实现，悬停看负责人与进度",
    },
    {
        "name": "核心经营指标", "chart_type": "kpi",
        "sql_text": """SELECT ROUND(SUM(sales_amount), 2) AS 销售额,
       ROUND(SUM(profit), 2) AS 利润,
       COUNT(*) AS 订单数,
       ROUND(AVG(quantity), 1) AS 平均件数
FROM sales_order
WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}""",
        "params": DATE_PARAMS,
        "config": {"unit": "元", "y": "销售额,利润,订单数,平均件数"},
        "remark": "指标卡 · 首行多字段自动铺开",
    },
    {
        "name": "销售额-利润分布", "chart_type": "scatter",
        "sql_text": """SELECT region AS 区域,
       ROUND(SUM(sales_amount), 2) AS 销售额,
       ROUND(SUM(profit), 2) AS 利润
FROM sales_order
GROUP BY region""",
        "params": [],
        "config": {"x": "销售额", "y": "利润", "series": "区域", "agg": "sum"},
    },
    {
        "name": "转化漏斗", "chart_type": "funnel",
        "sql_text": """SELECT '曝光' AS 阶段, 120000 AS 数量
UNION ALL SELECT '点击', 48000
UNION ALL SELECT '加购', 19600
UNION ALL SELECT '下单', 8600
UNION ALL SELECT '支付', 6420""",
        "params": [],
        "config": {"x": "阶段", "y": "数量", "agg": "sum"},
    },
    {
        "name": "区域能力雷达", "chart_type": "radar",
        "sql_text": """SELECT region AS 维度, ROUND(SUM(sales_amount)/1000, 1) AS 规模
FROM sales_order GROUP BY region ORDER BY 维度""",
        "params": [],
        "config": {"x": "维度", "y": "规模", "agg": "sum", "radar_max": 0},
    },
    {
        "name": "订单明细（工作台示例）", "chart_type": "table",
        "sql_text": """SELECT id AS 单号, order_date AS 日期, region AS 区域,
       channel AS 渠道, product AS 商品, sales_amount AS 销售额, status AS 状态
FROM sales_order
WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}
ORDER BY order_date DESC
LIMIT 200""",
        "params": DATE_PARAMS,
        "config": {"page_size": 15},
    },
]


# 报表「合集」：按业务主题归类，支持在报表配置里自由修改
REPORT_GROUP_MAP = {
    "月度销售趋势（分区域）": "销售分析",
    "区域销售占比": "销售分析",
    "区域销售明细": "销售分析",
    "渠道业绩对比": "销售分析",
    "订单明细（工作台示例）": "销售分析",
    "核心经营指标": "经营指标",
    "销售额-利润分布": "经营指标",
    "区域能力雷达": "经营指标",
    "转化漏斗": "转化分析",
    "项目排期甘特": "项目排期",
    "设备资源负载": "设备监控",
}


# --------------------------------------------------------------------------
# 简洁报表：演示数据表（对应「线上短剧-YouTube 报白播放量统计」输出列）
# --------------------------------------------------------------------------
ER_RAW_SQL = """SELECT
  CONCAT (@rank := @rank + 1, ' ') AS '序号',
  '详情' AS '详情列',
  a.*
FROM (
SELECT t1.mobile                                                      AS 账号,
       CASE
           WHEN t1.site = 'YouTuBe_WEB' THEN CONCAT('https://www.youtube.com/', t1.mobile)
           ELSE NULL
           END                                                        AS 账号主页链接,
       SUM(CASE WHEN t1.status IN (10) THEN 1 ELSE 0 END)             AS 总作品数,
       COALESCE(SUM(t2.playCount), 0)                                 AS 播放数,
       CASE
           WHEN t1.site = 'YouTuBe_WEB' AND MAX(CASE WHEN t2.playCount = tmp.max_play THEN t2.vid_raw END) IS NOT NULL
               THEN CONCAT('https://www.youtube.com/watch?v=',
                           MAX(CASE WHEN t2.playCount = tmp.max_play THEN t2.vid_raw END))
           ELSE NULL
           END                                                        AS 爆款视频链接,
       COALESCE(MAX(t2.playCount), 0)                                 AS 单视频最大播放数,
       COALESCE(fs.follower_count, 0)                                 AS 粉丝数,
       COALESCE(fs.today_add_fans, 0)                                 AS 今日新增粉,
       COALESCE(fs.yesterday_add_fans, 0)                             AS 昨日新增粉,
       COALESCE(fs.before_yesterday_add_fans, 0) AS 前天新增粉,
       COALESCE(fs.this_week_add_fans, 0)                             AS 本周新增粉,
       COALESCE(fs.last_week_add_fans, 0)                             AS 上周新增粉,
       COALESCE(fs.before_last_week_add_fans, 0) AS 前周新增粉,
       COALESCE(fs.this_month_add_fans, 0)                            AS 当月新增粉,
       COALESCE(fs.last_month_add_fans, 0)                           AS 上月新增粉
FROM feishu.dy_task t1
         INNER JOIN (SELECT '@สุริยาสังคะทิพย์ถดไกปกแแๅไปกหห' AS mobile
                     UNION ALL SELECT '@SmarBaulch'
                     UNION ALL SELECT '@SmallFilm-x4p'
                     UNION ALL SELECT '@JasptOuinn'
                     UNION ALL SELECT '@pornpispolyiam8438'
                     UNION ALL SELECT '@TrendyDramaCo'
                     UNION ALL SELECT '@QuickHorror-q4u'
                     UNION ALL SELECT '@AthenaStudios-d9m'
                     UNION ALL SELECT '@ValerieStudios-n6r'
                     UNION ALL SELECT '@srrduvcgdt') ta ON t1.mobile = ta.mobile
         LEFT JOIN feishu.tiktok_video_data t2 ON t2.vid = t1.videoID
         LEFT JOIN (SELECT uniqueId,
                           MAX(follower_count) AS follower_count,
                           SUM(CASE WHEN ymd = DATE_FORMAT(CURDATE(), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS today_add_fans,
                           SUM(CASE WHEN ymd = DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 DAY), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS yesterday_add_fans,
                           SUM(CASE WHEN ymd = DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 2 DAY), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS before_yesterday_add_fans,
                           SUM(CASE WHEN ymd BETWEEN DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), '%Y-%m-%d') AND DATE_FORMAT(CURDATE(), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS this_week_add_fans,
                           SUM(CASE WHEN ymd BETWEEN DATE_FORMAT(DATE_SUB(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 DAY), '%Y-%m-%d') AND DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) + 1 DAY), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS last_week_add_fans,
                           SUM(CASE WHEN ymd BETWEEN DATE_FORMAT(DATE_SUB(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 14 DAY), '%Y-%m-%d') AND DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) + 8 DAY), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS before_last_week_add_fans,
                           SUM(CASE WHEN ymd BETWEEN DATE_FORMAT(CURDATE(), '%Y-%m-01') AND DATE_FORMAT(CURDATE(), '%Y-%m-%d') THEN follower_add ELSE 0 END) AS this_month_add_fans,
                           SUM(CASE WHEN ymd BETWEEN DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01') AND LAST_DAY(DATE_SUB(CURDATE(), INTERVAL 1 MONTH)) THEN follower_add ELSE 0 END) AS last_month_add_fans
                    FROM feishu.tiktok_fans_his
                    WHERE uniqueId IN ('@สุริยาสังคะทิพย์ถดไกปกแแๅไปกหห','@SmarBaulch','@SmallFilm-x4p','@JasptOuinn','@pornpispolyiam8438','@TrendyDramaCo','@QuickHorror-q4u','@AthenaStudios-d9m','@ValerieStudios-n6r','@srrduvcgdt')
                    GROUP BY uniqueId) fs ON t1.mobile = fs.uniqueId
         LEFT JOIN (SELECT t1_sub.mobile, COALESCE(MAX(t2_sub.playCount), 0) AS max_play
                    FROM feishu.dy_task t1_sub
                             LEFT JOIN feishu.tiktok_video_data t2_sub ON t2_sub.vid = t1_sub.videoID
                    WHERE t1_sub.mobile IN ('@สุริยาสังคะทิพย์ถดไกปกแแๅไปกหห','@SmarBaulch','@SmallFilm-x4p','@JasptOuinn','@pornpispolyiam8438','@TrendyDramaCo','@QuickHorror-q4u','@AthenaStudios-d9m','@ValerieStudios-n6r','@srrduvcgdt')
                      AND t1_sub.site = 'YouTuBe_WEB'
                    GROUP BY t1_sub.mobile) tmp ON t1.mobile = tmp.mobile
WHERE t1.site = 'YouTuBe_WEB'
GROUP BY t1.mobile
ORDER BY 播放数 DESC
LIMIT 2000
) AS a,
(SELECT @rank := 0) AS rank
WHERE 1=1
LIMIT 2000;"""


def er_col(name, text, kind, dtype, width, align="left", group="", optional=False):
    return {"name": name, "text": text, "kind": kind, "dataType": dtype,
            "width": width, "decimals": 0, "align": align, "sort": "default",
            "group": group, "hidden": False, "percent": False, "optional": optional}


ER_DEMO_COLUMNS = [
    er_col("序号", "序号", "rowno", "VARCHAR", 60, "center"),
    er_col("账号", "账号", "text", "VARCHAR", 190),
    er_col("详情列", "详情", "detail", "VARCHAR", 64, "center"),
    er_col("账号主页链接", "账号主页链接", "link", "VARCHAR", 230, group="详情"),
    er_col("总作品数", "总作品数", "number", "BIGINT", 90, "right", "详情"),
    er_col("播放数", "播放数", "number", "BIGINT", 110, "right", "详情"),
    er_col("爆款视频链接", "爆款视频链接", "link", "VARCHAR", 260, group="详情"),
    er_col("单视频最大播放数", "单视频最大播放数", "number", "BIGINT", 140, "right", "详情", True),
    er_col("粉丝数", "粉丝数", "number", "BIGINT", 110, "right", "", True),
    er_col("今日新增粉", "今日新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("昨日新增粉", "昨日新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("前天新增粉", "前天新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("本周新增粉", "本周新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("上周新增粉", "上周新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("前周新增粉", "前周新增粉", "number", "BIGINT", 100, "right", "", True),
    er_col("当月新增粉", "当月新增粉", "number", "BIGINT", 110, "right", "", True),
    er_col("上月新增粉", "上月新增粉", "number", "BIGINT", 110, "right", "", True),
]


def ensure_easy_demo():
    """幂等：给演示库补一张 YouTube 账号统计表（老库也能自动拥有）"""
    build_demo_db()
    con = sqlite3.connect(str(DEMO_DB))
    con.execute("""CREATE TABLE IF NOT EXISTS yt_account_stat (
      序号 INTEGER, 详情列 TEXT, 账号 TEXT, 账号主页链接 TEXT,
      总作品数 INTEGER, 播放数 INTEGER, 爆款视频链接 TEXT, 单视频最大播放数 INTEGER,
      粉丝数 INTEGER, 今日新增粉 INTEGER, 昨日新增粉 INTEGER, 前天新增粉 INTEGER,
      本周新增粉 INTEGER, 上周新增粉 INTEGER, 前周新增粉 INTEGER,
      当月新增粉 INTEGER, 上月新增粉 INTEGER
    )""")
    if con.execute("SELECT COUNT(*) FROM yt_account_stat").fetchone()[0] == 0:
        data = [
            ("@pornpispolyiam8438", 862, 813815, "qV8nYb_zM"),
            ("@JasptOuinn", 797, 753175, "gDuOAinh2hg"),
            ("@TrendyDramaCo", 604, 724840, "hslZaZygvoQ"),
            ("@สุริยาสังคะทิพย์ถดไกปกแแๅไปกหห", 981, 647796, "L0Ado3gn_D0"),
            ("@ValerieStudios-n6r", 372, 462105, "GgYIuSPr6-s"),
            ("@SmallFilm-x4p", 533, 375520, "ADPi2S0hV0"),
            ("@srrduvcgdt", 389, 351401, "XuVpL06TI"),
            ("@SmarBaulch", 411, 252413, "wI8pxv67No"),
            ("@QuickHorror-q4u", 438, 233114, "oVSaI07tns8"),
            ("@AthenaStudios-d9m", 161, 118630, "pgUD8VbunYy"),
        ]
        for i, (mobile, works, plays, vid) in enumerate(data, 1):
            home = "https://www.youtube.com/" + mobile
            hot = "https://www.youtube.com/watch?v=" + vid
            fans = int(plays * 0.42)
            con.execute(
                """INSERT INTO yt_account_stat VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (i, "详情", mobile, home, works, plays, hot, int(plays * 0.09),
                 fans, int(fans * .004), int(fans * .006), int(fans * .005),
                 int(fans * .025), int(fans * .031), int(fans * .028),
                 int(fans * .11), int(fans * .13)))
    con.commit()
    con.close()


def seed_meta():
    con = meta()
    con.executescript(SCHEMA)
    if con.execute("SELECT COUNT(*) FROM datasources").fetchone()[0] == 0:
        con.execute(
            "INSERT INTO datasources (name,type,database,created_at) VALUES (?,?,?,?)",
            ("本地演示库（SQLite）", "sqlite", "demo.db", now()))
    ds_id = con.execute("SELECT id FROM datasources ORDER BY id LIMIT 1").fetchone()[0]

    if con.execute("SELECT COUNT(*) FROM reports").fetchone()[0] == 0:
        ids = {}
        for r in SEED_REPORTS:
            cfg = dict(r.get("config", {}))
            cfg["group"] = REPORT_GROUP_MAP.get(r["name"], "其他")
            cur = con.execute(
                """INSERT INTO reports
                   (name,ds_id,sql_text,chart_type,config,params,drill,refresh_sec,remark,created_at,updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (r["name"], ds_id, r["sql_text"], r["chart_type"],
                 jdump(cfg), jdump(r.get("params", [])),
                 "{}", 0, r.get("remark", ""), now(), now()))
            ids[r["name"]] = cur.lastrowid
        # 饼图 -> 明细 下钻链路
        drill = {
            "enabled": True, "target_id": ids["区域销售明细"], "mode": "drawer",
            "label": "查看该区域明细",
            "mapping": {"region": "${name}",
                        "start_date": "${param:start_date}",
                        "end_date": "${param:end_date}"},
        }
        con.execute("UPDATE reports SET drill=? WHERE id=?",
                    (jdump(drill), ids["区域销售占比"]))

        widgets = []
        layout_def = [
            ("月度销售趋势（分区域）", 30, 30, 1100, 400),
            ("区域销售占比", 1150, 30, 740, 400),
            ("设备资源负载", 30, 450, 400, 300),
            ("渠道业绩对比", 450, 450, 700, 300),
            ("项目排期甘特", 1170, 450, 720, 300),
            ("核心经营指标", 30, 770, 540, 280),
            ("订单明细（工作台示例）", 590, 770, 1300, 280),
        ]
        for i, (nm, x, y, w, h) in enumerate(layout_def):
            widgets.append({"id": "w%d" % (i + 1), "report_id": ids[nm],
                            "x": x, "y": y, "w": w, "h": h, "refresh_sec": 0})
        con.execute(
            """INSERT INTO dashboards (name,layout,refresh_sec,title,created_at,updated_at)
               VALUES (?,?,?,?,?,?)""",
            ("经营分析总览大屏", jdump(widgets), 60,
             "经营分析总览 · 实时数据驾驶舱", now(), now()))

    # 老库一次性回填报表合集（标记位保证只执行一次，不覆盖用户自定义分组）
    if not con.execute("SELECT 1 FROM settings WHERE skey='app:report_groups_v1'").fetchone():
        for row in con.execute("SELECT id,name,config FROM reports").fetchall():
            cfg = jload(row["config"], {}) or {}
            if not cfg.get("group"):
                cfg["group"] = REPORT_GROUP_MAP.get(row["name"], "其他")
                con.execute("UPDATE reports SET config=? WHERE id=?",
                            (jdump(cfg), row["id"]))
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?)",
                    ("app:report_groups_v1", jdump(True), now()))

    # 简洁报表：预置分类树与示例报表（只在树为空时创建，不覆盖用户数据）
    if con.execute("SELECT COUNT(*) FROM er_nodes").fetchone()[0] == 0:
        def add_node(pid, flag, name, seq, **kw):
            cols = {"pid": pid, "flag": flag, "name": name, "sequence": seq,
                    "path": "", "created_at": now(), "updated_at": now()}
            cols.update(kw)
            keys = list(cols)
            cur = con.execute(
                "INSERT INTO er_nodes (%s) VALUES (%s)" %
                (",".join(keys), ",".join("?" for _ in keys)),
                [cols[k] for k in keys])
            nid = cur.lastrowid
            ppath = "0"
            if pid:
                p = con.execute("SELECT path FROM er_nodes WHERE id=?", (pid,)).fetchone()
                ppath = (p["path"] if p and p["path"] else str(pid))
            con.execute("UPDATE er_nodes SET path=? WHERE id=?",
                        (ppath + "," + str(nid), nid))
            return nid

        c_root = add_node(0, 0, "线上短剧", 1)
        c_yt = add_node(c_root, 0, "YouTube 运营", 1)
        c_tt = add_node(c_root, 0, "TikTok 运营", 2)
        c_biz = add_node(0, 0, "经营分析", 2)
        c_demo = add_node(0, 0, "系统示例", 3)

        biz = con.execute(
            "SELECT id FROM datasources WHERE type='mysql' ORDER BY id LIMIT 1").fetchone()
        biz_ds_id = biz["id"] if biz else ds_id
        demo_sql = "SELECT * FROM yt_account_stat ORDER BY 播放数 DESC LIMIT 2000"
        add_node(c_yt, 1, "线上短剧-YouTube报白播放量统计（演示）", 1,
                 ds_id=ds_id, sql_text=demo_sql,
                 meta_columns=jdump(ER_DEMO_COLUMNS), header_group="详情",
                 max_rows=2000, remark="演示数据，可直接执行；列配置已按业务含义设好")
        add_node(c_yt, 1, "线上短剧-YouTube报白播放量统计（原始 SQL）", 2,
                 ds_id=biz_ds_id, sql_text=ER_RAW_SQL,
                 meta_columns=jdump(ER_DEMO_COLUMNS), header_group="详情",
                 max_rows=2000,
                 remark="用户提供的完整业务 SQL，查询 feishu 库；请先在「数据源」配置对应 MySQL，再把本报表的数据源切过去执行")
        add_node(c_tt, 1, "TikTok 账号粉丝增长", 1,
                 ds_id=ds_id,
                 sql_text=("SELECT 账号, 粉丝数, 今日新增粉, 昨日新增粉, "
                           "本周新增粉, 上周新增粉, 当月新增粉, 上月新增粉 "
                           "FROM yt_account_stat ORDER BY 粉丝数 DESC"),
                 meta_columns="[]", max_rows=1000,
                 remark="列配置留空，点「执行 SQL」可自动生成数据列")
        add_node(c_biz, 1, "销售订单明细", 1,
                 ds_id=ds_id, sql_text="SELECT * FROM sales_order ORDER BY order_date DESC LIMIT 200",
                 meta_columns="[]", max_rows=200,
                 remark="列配置留空，执行后自动生成")
        add_node(c_demo, 1, "项目排期清单", 1,
                 ds_id=ds_id, sql_text="SELECT * FROM project_task LIMIT 100",
                 meta_columns="[]", max_rows=100,
                 remark="演示：粘 SQL → 执行 → 自动出数据列 → 出表格")

    # 一次性迁移：把「原始 SQL」业务报表指向 MySQL 数据源（用户手动改过则不再覆盖）
    if not con.execute("SELECT 1 FROM settings WHERE skey='app:er_raw_ds_v1'").fetchone():
        md = con.execute(
            "SELECT id FROM datasources WHERE type='mysql' ORDER BY id LIMIT 1").fetchone()
        if md:
            con.execute(
                "UPDATE er_nodes SET ds_id=? WHERE flag=1 AND name LIKE '%原始 SQL%'",
                (md["id"],))
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?)",
                    ("app:er_raw_ds_v1", jdump(True), now()))

    # 一次性迁移：给已有账号补「数据报表」菜单权限，并把默认首页切到简洁工作台
    if not con.execute("SELECT 1 FROM settings WHERE skey='app:easy_menu_v1'").fetchone():
        for row in con.execute("SELECT id, role, menus FROM users").fetchall():
            if row["role"] in ("admin", "custom"):
                continue
            arr = jload(row["menus"], []) or []
            if "easy" not in arr:
                arr.insert(0, "easy")
                con.execute("UPDATE users SET menus=? WHERE id=?", (jdump(arr), row["id"]))
        hv = con.execute("SELECT svalue FROM settings WHERE skey='home_view'").fetchone()
        if hv and jload(hv["svalue"], "") == "dashboards":
            con.execute("UPDATE settings SET svalue=? WHERE skey='home_view'", (jdump("easy"),))
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?)",
                    ("app:easy_menu_v1", jdump(True), now()))

    # 一次性迁移：全站视觉统一。旧出厂深色主题切到「清爽绿」浅色，与数据报表页一致；
    # 用户已自选浅色或自定义背景时不覆盖，之后所有页面（含数据报表）都跟随同一主题。
    if not con.execute("SELECT 1 FROM settings WHERE skey='app:theme_unify_v1'").fetchone():
        dark_presets = {"aurora", "violet", "emerald", "amber", "steel"}
        row = con.execute("SELECT svalue FROM settings WHERE skey='theme'").fetchone()
        cur_theme = jload(row["svalue"], "aurora") if row else "aurora"
        if cur_theme in dark_presets:
            for k, v in (("theme", "fresh"), ("color_primary", "#53b125"),
                         ("color_accent", "#7ac943"), ("color_bg", "#f5f8f2")):
                con.execute(
                    "INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?) "
                    "ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue,"
                    "updated_at=excluded.updated_at", (k, jdump(v), now()))
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?)",
                    ("app:theme_unify_v1", jdump(True), now()))

    # 一次性迁移：整体视觉升级为「正式商务」风格（商务蓝 / 干净浅底）。
    # 用户可能此前自选过主题；本次为产品级视觉重做，统一切到商务预设一次，
    # 之后仍可在「设置 → 外观」自由切换。
    if not con.execute("SELECT 1 FROM settings WHERE skey='app:business_theme_v2'").fetchone():
        for k, v in (("theme", "business"), ("color_primary", "#204e78"),
                     ("color_accent", "#3c74a8"), ("color_bg", "#f5f7fa")):
            con.execute(
                "INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?) "
                "ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue,"
                "updated_at=excluded.updated_at", (k, jdump(v), now()))
        con.execute("INSERT INTO settings (skey,svalue,updated_at) VALUES (?,?,?)",
                    ("app:business_theme_v2", jdump(True), now()))
    con.commit()
    con.close()


# --------------------------------------------------------------------------
# SQL 引擎
# --------------------------------------------------------------------------
TPL_QUOTED = re.compile(r"'\{\{\s*([A-Za-z_]\w*)\s*\}\}'")
TPL = re.compile(r"\{\{\s*([A-Za-z_]\w*)\s*\}\}")
FORBIDDEN = re.compile(
    r"\b(insert|update|delete|drop|alter|create|truncate|replace|grant|revoke|"
    r"call|exec|execute|attach|detach|pragma|outfile|dumpfile|load_file|"
    r"set|lock|rename|merge|into)\b", re.I)


def render_sql(tpl, params=None):
    """{{param}} -> :param，支持 '{{param}}' 写法并自动去掉字面量引号"""
    params = params or {}
    names = set(TPL.findall(tpl or ""))
    sql = TPL_QUOTED.sub(lambda m: ":" + m.group(1), tpl or "")
    sql = TPL.sub(lambda m: ":" + m.group(1), sql)
    binds = {}
    for n in names:
        v = params.get(n, "")
        if v is None:
            v = ""
        if isinstance(v, (list, dict)):
            v = jdump(v)
        binds[n] = v
    return sql, binds


def ensure_readonly(sql):
    s = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    s = re.sub(r"--[^\n]*", " ", s)
    s = re.sub(r"#[^\n]*", " ", s)
    s = s.strip()
    if len(s) > 30000:
        raise ValueError("SQL 过长（上限 30000 字符）")
    if s.endswith(";"):
        s = s[:-1].strip()
    if ";" in s:
        raise ValueError("为保证安全，一次只允许执行一条 SQL 语句")
    if not re.match(r"^\s*(select|with|show|describe|desc|explain)\b", s, re.I):
        raise ValueError("仅允许只读查询：SELECT / WITH / SHOW / DESCRIBE / EXPLAIN")
    hit = FORBIDDEN.search(s)
    if hit:
        raise ValueError("检测到写操作或危险关键字「%s」，已拦截" % hit.group(0))
    if not s:
        raise ValueError("SQL 不能为空")


def ds_row(ds_id):
    con = meta()
    row = con.execute("SELECT * FROM datasources WHERE id=?", (ds_id,)).fetchone()
    con.close()
    if not row:
        raise ValueError("数据源不存在：%s" % ds_id)
    return dict(row)


def make_url(cfg, password=None):
    t = (cfg.get("type") or "mysql").lower()
    if t == "sqlite":
        raw = cfg.get("database") or "demo.db"
        p = Path(raw)
        if not p.is_absolute():
            # 代码数据分离：相对路径优先落在 data/（升级不覆盖），兼容早期放在根目录的旧库
            in_data = DATA_DIR / p
            p = in_data if (in_data.exists() or not (BASE / p).exists()) else (BASE / p)
        return "sqlite:///" + str(p).replace("\\", "/"), {}
    if t == "mysql":
        u = quote_plus(cfg.get("username") or "")
        pw = quote_plus(password if password is not None else dec(cfg.get("password_enc")))
        host = cfg.get("host") or "127.0.0.1"
        port = int(cfg.get("port") or 3306)
        dbn = cfg.get("database") or ""
        return (f"mysql+pymysql://{u}:{pw}@{host}:{port}/{dbn}?charset=utf8mb4",
                {"connect_timeout": 6, "read_timeout": 30})
    if t == "postgresql":
        u = quote_plus(cfg.get("username") or "")
        pw = quote_plus(password if password is not None else dec(cfg.get("password_enc")))
        host = cfg.get("host") or "127.0.0.1"
        port = int(cfg.get("port") or 5432)
        dbn = cfg.get("database") or ""
        return (f"postgresql+psycopg2://{u}:{pw}@{host}:{port}/{dbn}",
                {"connect_timeout": 6})
    if t == "url":
        return cfg.get("url") or "", {}
    raise ValueError("不支持的数据源类型：%s" % t)


def get_engine(cfg, password=None):
    url, connect_args = make_url(cfg, password)
    if not url:
        raise ValueError("连接串为空")
    ds_id = cfg.get("id") or "tmp"
    sig = hashlib.sha256((url + jdump(connect_args)).encode()).hexdigest()
    with _engine_lock:
        cached = _engine_cache.get(ds_id)
        if cached and cached["sig"] == sig:
            return cached["engine"]
        if cached:
            try:
                cached["engine"].dispose()
            except Exception:
                pass
        eng = create_engine(url, pool_pre_ping=True, pool_recycle=300,
                            connect_args=connect_args, future=True)
        _engine_cache[ds_id] = {"sig": sig, "engine": eng}
        return eng


def execute_sql(ds_id, sql_tpl, params=None, max_rows=5000, log_extra=None):
    max_rows = max(1, min(int(max_rows or 5000), MAX_ROWS_CAP))
    cfg = ds_row(ds_id)
    sql, binds = render_sql(sql_tpl, params)
    ensure_readonly(sql)
    eng = get_engine(cfg)
    t0 = time.perf_counter()
    result = {"columns": [], "rows": [], "elapsed_ms": 0,
              "row_count": 0, "truncated": False, "sql": sql}
    try:
        with eng.connect() as conn:
            rs = conn.execute(text(sql), binds)
            result["columns"] = [str(c) for c in rs.keys()]
            fetched = rs.fetchmany(max_rows)
            result["rows"] = [[serialize(v) for v in row] for row in fetched]
            result["truncated"] = rs.fetchone() is not None
        result["row_count"] = len(result["rows"])
        result["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 1)
        log_query(cfg["id"], sql, True, result["row_count"],
                  result["elapsed_ms"], "", log_extra)
        return result
    except Exception as e:
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        log_query(cfg["id"], sql, False, 0, elapsed, safe_error(e), log_extra)
        raise


def log_query(ds_id, sql, success, rows, elapsed_ms, message, extra=None):
    extra = extra or {}
    try:
        con = meta()
        con.execute(
            """INSERT INTO query_logs
               (ts,source,ds_id,report_id,sql_text,ok,rows,elapsed_ms,message)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            (now(), extra.get("source", "workbench"), ds_id,
             extra.get("report_id"), (sql or "")[:4000],
             1 if success else 0, rows, elapsed_ms, (message or "")[:500]))
        con.commit()
        con.close()
    except Exception:
        pass


def public_ds(row):
    d = dict(row)
    d.pop("password_enc", None)
    d["has_password"] = bool(row["password_enc"])
    d["options"] = jload(row["options"], {})
    return d


def public_report(row):
    d = dict(row)
    d["config"] = jload(d["config"], {})
    d["params"] = jload(d["params"], [])
    d["drill"] = jload(d["drill"], {})
    return d


def public_dashboard(row):
    d = dict(row)
    d["layout"] = jload(d["layout"], [])
    return d


# --------------------------------------------------------------------------
# 鉴权（默认关闭，EASY_REPORT_AUTH=1 开启）
# --------------------------------------------------------------------------
PUBLIC_PATHS = {"/api/health", "/api/login", "/api/logout",
                "/api/setup_state", "/api/setup", "/favicon.ico"}
WRITE_PERM_PREFIX = (
    ("/api/ds", "datasources"),
    ("/api/reports", "reports"),
    ("/api/dashboards", "dashboards"),
    ("/api/collections", "reports"),
    ("/api/er", "easy"),
    ("/api/settings", "admin"),
    ("/api/users", "admin"),
    ("/api/upgrade", "admin"),
)
QUERY_PATHS = ("/api/query", "/api/options", "/api/sql/params")


@app.before_request
def auth_guard():
    path = request.path
    if path.startswith("/static/") or path in PUBLIC_PATHS:
        return None
    if not path.startswith("/api/"):
        return None                       # 页面外壳由前端登录态控制
    if not AUTH_ENABLED:
        g.user = current_user()
        return None
    g.user = resolve_session()
    if not g.user:
        return jsonify({"ok": False, "error": "未登录或会话已失效",
                        "need_login": True}), 401
    if g.user["role"] == "admin":
        return None
    menus = clean_menus(jload(g.user.get("menus"), []), g.user.get("role"))
    # 查询类接口：登录后即可（SQL 只读护栏另行兜底）
    if (path.startswith(QUERY_PATHS)
            or re.search(r"^/api/reports/\d+/run$", path)
            or re.search(r"^/api/er/nodes/\d+/(run|columns)$", path)):
        return None
    if path == "/api/password":
        return None                       # 任何登录用户都可改自己的密码
    if g.user["role"] == "viewer" and request.method != "GET":
        return jsonify({"ok": False, "error": "只读账号不允许修改配置"}), 403
    if request.method != "GET":
        for prefix, need in WRITE_PERM_PREFIX:
            if path.startswith(prefix):
                if need == "admin" or need not in menus:
                    return jsonify({"ok": False, "error": "没有「" + need + "」模块的操作权限",
                                    "need_menu": need}), 403
    # 查询日志已合并进系统设置，与设置/用户/升级一样仅管理员可访问
    if path.startswith(("/api/settings", "/api/users", "/api/upgrade", "/api/logs")):
        return jsonify({"ok": False, "error": "仅管理员可访问"}), 403
    return None


@app.route("/api/setup_state")
def api_setup_state():
    return ok(setup_required=needs_setup(), auth=AUTH_ENABLED,
              version=APP_VERSION, service="Easy-report")


def _login_response(u, token):
    resp = ok(token=token, user=public_user(u), version=APP_VERSION)
    resp.set_cookie("erid", token, max_age=SESSION_DAYS * 86400,
                    httponly=True, samesite="Lax")
    return resp


@app.route("/api/setup", methods=["POST"])
def api_setup():
    if not needs_setup():
        return fail("系统已完成初始化，请直接登录", 409)
    b = request.get_json(silent=True) or {}
    try:
        uid = create_user({"username": b.get("user") or b.get("username") or "admin",
                           "name": b.get("name") or "系统管理员",
                           "password": b.get("password"),
                           "role": "admin", "menus": list(MENU_KEYS)},
                          allow_admin=True)
        u = user_by_id(uid)
        return _login_response(u, issue_session(uid))
    except ValueError as e:
        return fail(str(e))


@app.route("/api/login", methods=["POST"])
def api_login():
    b = request.get_json(silent=True) or {}
    username = (b.get("user") or b.get("username") or "").strip()
    pwd = str(b.get("password") or "")
    ip = client_ip()
    if login_blocked(username, ip):
        return fail("登录失败次数过多，请 10 分钟后再试", 429)
    u = user_by_name(username)
    if not u or not u["active"] or not verify_password(pwd, u["password"]):
        note_login_fail(username, ip)
        return fail("用户名或密码不正确", 401)
    clear_login_fail(username, ip)
    con = meta()
    con.execute("UPDATE users SET last_login_at=? WHERE id=?", (now(), u["id"]))
    con.commit()
    con.close()
    return _login_response(user_by_id(u["id"]), issue_session(u["id"]))


@app.route("/api/logout", methods=["POST"])
def api_logout():
    token = request.headers.get("X-ER-Token") or request.cookies.get("erid") or ""
    if token:
        con = meta()
        con.execute("DELETE FROM sessions WHERE token=?", (token,))
        con.commit()
        con.close()
    resp = ok()
    resp.set_cookie("erid", "", max_age=0)
    return resp


@app.route("/api/me")
def api_me():
    u = current_user()
    return ok(user=public_user(u) if u else None, version=APP_VERSION,
              auth=AUTH_ENABLED, setup_required=needs_setup())


@app.route("/api/users", methods=["GET", "POST"])
def api_users():
    u = current_user()
    if not u or u.get("role") != "admin":
        return fail("仅管理员可管理用户", 403)
    if request.method == "GET":
        con = meta()
        rows = con.execute("SELECT * FROM users ORDER BY id").fetchall()
        con.close()
        return ok(items=[public_user(r) for r in rows],
                  role_templates=ROLE_TEMPLATES, menu_meta=MENU_ITEMS)
    try:
        uid = create_user(request.get_json(silent=True) or {}, allow_admin=True)
        return ok(id=uid)
    except ValueError as e:
        return fail(str(e))


@app.route("/api/users/<int:uid>", methods=["PUT", "DELETE"])
def api_user_detail(uid):
    me = current_user()
    if not me or me.get("role") != "admin":
        return fail("仅管理员可管理用户", 403)
    target = user_by_id(uid)
    if not target:
        return fail("用户不存在", 404)
    con = meta()
    if request.method == "DELETE":
        if uid == me.get("id"):
            con.close()
            return fail("不能删除当前登录账号")
        if target["role"] == "admin":
            n = con.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1").fetchone()[0]
            if n <= 1:
                con.close()
                return fail("必须保留至少一个启用的管理员")
        con.execute("DELETE FROM users WHERE id=?", (uid,))
        con.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
        con.commit()
        con.close()
        return ok()
    b = request.get_json(silent=True) or {}
    role = b.get("role") or target["role"]
    if role not in ROLE_MAP:
        con.close()
        return fail("角色不合法")
    menus = clean_menus(b.get("menus") if isinstance(b.get("menus"), list)
                        else jload(target["menus"], []), role)
    name = (b.get("name") or target["name"]).strip()[:40]
    active = 1 if b.get("active", bool(target["active"])) else 0
    pwd_sql, pwd_arg = "", []
    if b.get("password"):
        if len(str(b["password"])) < 8:
            con.close()
            return fail("密码至少 8 位")
        pwd_sql = ",password=?"
        pwd_arg = [hash_password(str(b["password"]))]
        con.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
    con.execute("UPDATE users SET name=?,role=?,menus=?,active=? " + pwd_sql +
                " WHERE id=?", [name, role, jdump(menus), active] + pwd_arg + [uid])
    con.commit()
    con.close()
    return ok()


@app.route("/api/password", methods=["POST"])
def api_password():
    u = current_user()
    if not u or u.get("is_bypass"):
        return fail("免登录模式不支持修改密码")
    b = request.get_json(silent=True) or {}
    if not verify_password(b.get("old") or "", u["password"]):
        return fail("原密码不正确")
    new = str(b.get("new") or "")
    if len(new) < 8:
        return fail("新密码至少 8 位")
    con = meta()
    con.execute("UPDATE users SET password=? WHERE id=?", (hash_password(new), u["id"]))
    con.execute("DELETE FROM sessions WHERE user_id=?", (u["id"],))
    con.commit()
    con.close()
    return ok(message="密码已修改，请重新登录")


# --------------------------------------------------------------------------
# 页面
# --------------------------------------------------------------------------
@app.route("/")
def index():
    st = get_settings()
    theme_json = jdump({k: st.get(k) for k in
                        ("theme", "color_primary", "color_accent", "color_bg")}).replace("<", "\\u003c")
    return render_template("index.html", auth_required=False, theme_json=theme_json)


@app.route("/health")
@app.route("/api/health")
def health():
    return ok(service="Easy-report", version=APP_VERSION,
              auth=AUTH_ENABLED, time=now())


@app.route("/api/bootstrap")
def bootstrap():
    con = meta()
    ds = [public_ds(r) for r in con.execute("SELECT * FROM datasources ORDER BY id")]
    reports = [public_report(r) for r in con.execute("SELECT * FROM reports ORDER BY id")]
    dbs = [public_dashboard(r) for r in con.execute("SELECT * FROM dashboards ORDER BY id")]
    groups = get_collections()
    con.close()
    u = current_user()
    user_out = dict(u) if u else None
    if user_out:
        user_out.pop("password", None)
    return ok(datasources=ds, reports=reports, dashboards=dbs,
              chart_types=CHART_TYPES, max_rows_cap=MAX_ROWS_CAP,
              settings=get_settings(), menu_meta=MENU_ITEMS,
              theme_presets=THEME_PRESETS, report_groups=groups,
              collections=groups, user=user_out,
              version=APP_VERSION, data_dir=str(DATA_DIR),
              role_templates=ROLE_TEMPLATES,
              last_upgrade=get_setting("app:last_upgrade", None))


@app.route("/api/settings", methods=["GET", "PUT"])
def api_settings():
    if request.method == "GET":
        return ok(settings=get_settings(), menu_meta=MENU_ITEMS,
                  theme_presets=THEME_PRESETS)
    b = request.get_json(silent=True) or {}
    try:
        if b.get("reset"):
            con = meta()
            con.execute("DELETE FROM settings")
            con.commit()
            con.close()
            return ok(settings=get_settings(), menu_meta=MENU_ITEMS,
                      theme_presets=THEME_PRESETS)
        st = save_settings(b)
        return ok(settings=st, menu_meta=MENU_ITEMS, theme_presets=THEME_PRESETS)
    except Exception as e:
        return fail(str(e))


CHART_TYPES = [
    {"key": "table", "label": "数据表格"},
    {"key": "line", "label": "趋势折线"},
    {"key": "bar", "label": "柱状对比"},
    {"key": "pie", "label": "饼图 / 环形"},
    {"key": "gauge", "label": "仪表盘"},
    {"key": "gantt", "label": "甘特图"},
    {"key": "kpi", "label": "指标卡"},
    {"key": "scatter", "label": "散点图"},
    {"key": "funnel", "label": "漏斗图"},
    {"key": "radar", "label": "雷达图"},
    {"key": "area", "label": "面积趋势"},
]


# --------------------------------------------------------------------------
# 数据源
# --------------------------------------------------------------------------
@app.route("/api/ds", methods=["GET", "POST"])
def ds_list_or_create():
    if request.method == "GET":
        con = meta()
        rows = con.execute("SELECT * FROM datasources ORDER BY id").fetchall()
        con.close()
        return ok(items=[public_ds(r) for r in rows])
    b = request.get_json(silent=True) or {}
    name = (b.get("name") or "").strip()
    if not name:
        return fail("数据源名称不能为空")
    con = meta()
    cur = con.execute(
        """INSERT INTO datasources
           (name,type,host,port,database,username,password_enc,url,options,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (name, b.get("type") or "mysql", b.get("host") or "",
         int(b.get("port") or 3306), b.get("database") or "",
         b.get("username") or "", enc(b.get("password") or ""),
         b.get("url") or "", jdump(b.get("options") or {}), now()))
    rid = cur.lastrowid
    con.commit()
    con.close()
    with _engine_lock:
        _engine_cache.pop(rid, None)
    return ok(id=rid)


@app.route("/api/ds/<int:ds_id>", methods=["PUT", "DELETE"])
def ds_update_or_delete(ds_id):
    con = meta()
    if request.method == "DELETE":
        con.execute("DELETE FROM datasources WHERE id=?", (ds_id,))
        con.commit()
        con.close()
        with _engine_lock:
            _engine_cache.pop(ds_id, None)
        return ok()
    b = request.get_json(silent=True) or {}
    old = con.execute("SELECT * FROM datasources WHERE id=?", (ds_id,)).fetchone()
    if not old:
        con.close()
        return fail("数据源不存在", 404)
    pwd = (b.get("password") or "").strip()
    pwd_enc = enc(pwd) if pwd else old["password_enc"]
    con.execute(
        """UPDATE datasources SET name=?,type=?,host=?,port=?,database=?,
           username=?,password_enc=?,url=?,options=? WHERE id=?""",
        (b.get("name") or old["name"], b.get("type") or old["type"],
         b.get("host") or "", int(b.get("port") or 3306),
         b.get("database") or "", b.get("username") or "", pwd_enc,
         b.get("url") or "", jdump(b.get("options") or {}), ds_id))
    con.commit()
    con.close()
    with _engine_lock:
        _engine_cache.pop(ds_id, None)
    return ok()


@app.route("/api/ds/test", methods=["POST"])
def ds_test():
    b = request.get_json(silent=True) or {}
    t0 = time.perf_counter()
    try:
        if b.get("id"):
            cfg = ds_row(b["id"])
            if b.get("password"):
                cfg["password_enc"] = enc(b["password"])
        else:
            cfg = dict(b)
            cfg["password_enc"] = enc(b.get("password") or "")
            cfg["id"] = "tmp"
        eng = get_engine(cfg)
        with eng.connect() as conn:
            conn.execute(text("SELECT 1"))
        if b.get("id"):
            with _engine_lock:
                _engine_cache.pop(b["id"], None)
        return ok(message="连接成功", elapsed_ms=round((time.perf_counter() - t0) * 1000, 1))
    except Exception as e:
        return fail("连接失败：" + safe_error(e))


@app.route("/api/ds/<int:ds_id>/schema")
def ds_schema(ds_id):
    try:
        cfg = ds_row(ds_id)
        eng = get_engine(cfg)
        insp = inspect(eng)
        tables = insp.get_table_names()[:200]
        out = []
        for t in tables:
            try:
                cols = [{"name": c["name"], "type": str(c["type"])}
                        for c in insp.get_columns(t)]
            except Exception:
                cols = []
            out.append({"table": t, "columns": cols})
        return ok(items=out, count=len(tables))
    except Exception as e:
        return fail("读取表结构失败：" + safe_error(e))


# --------------------------------------------------------------------------
# 查询
# --------------------------------------------------------------------------
@app.route("/api/query", methods=["POST"])
def api_query():
    b = request.get_json(silent=True) or {}
    try:
        r = execute_sql(b.get("ds_id"), b.get("sql") or "",
                        b.get("params") or {}, b.get("max_rows") or 5000,
                        {"source": b.get("source") or "workbench",
                         "report_id": b.get("report_id")})
        return ok(**r)
    except Exception as e:
        return fail(safe_error(e))


@app.route("/api/options", methods=["POST"])
def api_options():
    """下拉框动态选项：执行 options_sql，取第一列"""
    b = request.get_json(silent=True) or {}
    try:
        r = execute_sql(b.get("ds_id"), b.get("sql") or "", {}, 500,
                        {"source": "options"})
        col = r["columns"][0] if r["columns"] else ""
        return ok(items=[row[0] for row in r["rows"]], column=col)
    except Exception as e:
        return fail(safe_error(e))


@app.route("/api/sql/params", methods=["POST"])
def api_sql_params():
    b = request.get_json(silent=True) or {}
    names = list(dict.fromkeys(TPL.findall(b.get("sql") or "")))
    return ok(names=names)


# --------------------------------------------------------------------------
# 报表
# --------------------------------------------------------------------------
@app.route("/api/reports", methods=["GET", "POST"])
def reports_list_or_create():
    if request.method == "GET":
        con = meta()
        rows = con.execute("SELECT * FROM reports ORDER BY id").fetchall()
        con.close()
        return ok(items=[public_report(r) for r in rows])
    b = request.get_json(silent=True) or {}
    if not (b.get("name") or "").strip():
        return fail("报表名称不能为空")
    con = meta()
    cur = con.execute(
        """INSERT INTO reports
           (name,ds_id,sql_text,chart_type,config,params,drill,refresh_sec,remark,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (b["name"].strip(), b.get("ds_id"), b.get("sql_text") or "",
         b.get("chart_type") or "table", jdump(b.get("config") or {}),
         jdump(b.get("params") or []), jdump(b.get("drill") or {}),
         int(b.get("refresh_sec") or 0), b.get("remark") or "", now(), now()))
    rid = cur.lastrowid
    con.commit()
    con.close()
    return ok(id=rid)


@app.route("/api/reports/<int:rid>", methods=["GET", "PUT", "DELETE"])
def report_detail(rid):
    con = meta()
    row = con.execute("SELECT * FROM reports WHERE id=?", (rid,)).fetchone()
    if not row:
        con.close()
        return fail("报表不存在", 404)
    if request.method == "GET":
        con.close()
        return ok(item=public_report(row))
    if request.method == "DELETE":
        con.execute("DELETE FROM reports WHERE id=?", (rid,))
        con.commit()
        con.close()
        return ok()
    b = request.get_json(silent=True) or {}
    con.execute(
        """UPDATE reports SET name=?,ds_id=?,sql_text=?,chart_type=?,config=?,
           params=?,drill=?,refresh_sec=?,remark=?,updated_at=? WHERE id=?""",
        (b.get("name") or row["name"], b.get("ds_id") or row["ds_id"],
         b.get("sql_text") if "sql_text" in b else row["sql_text"],
         b.get("chart_type") or row["chart_type"],
         jdump(b["config"]) if "config" in b else row["config"],
         jdump(b["params"]) if "params" in b else row["params"],
         jdump(b["drill"]) if "drill" in b else row["drill"],
         int(b.get("refresh_sec") or 0), b.get("remark") or "", now(), rid))
    con.commit()
    con.close()
    return ok()


@app.route("/api/reports/<int:rid>/run", methods=["POST"])
def report_run(rid):
    con = meta()
    row = con.execute("SELECT * FROM reports WHERE id=?", (rid,)).fetchone()
    con.close()
    if not row:
        return fail("报表不存在", 404)
    rep = public_report(row)
    b = request.get_json(silent=True) or {}
    params = {}
    for p in rep["params"]:
        params[p["name"]] = p.get("default", "")
    params.update(b.get("params") or {})
    try:
        r = execute_sql(rep["ds_id"], rep["sql_text"], params,
                        b.get("max_rows") or 5000,
                        {"source": "report", "report_id": rid})
        return ok(**r, report=rep)
    except Exception as e:
        return fail(safe_error(e))


# --------------------------------------------------------------------------
# 大屏
# --------------------------------------------------------------------------
@app.route("/api/dashboards", methods=["GET", "POST"])
def dashboards_list_or_create():
    if request.method == "GET":
        con = meta()
        rows = con.execute("SELECT * FROM dashboards ORDER BY id").fetchall()
        con.close()
        return ok(items=[public_dashboard(r) for r in rows])
    b = request.get_json(silent=True) or {}
    con = meta()
    cur = con.execute(
        """INSERT INTO dashboards (name,layout,refresh_sec,title,created_at,updated_at)
           VALUES (?,?,?,?,?,?)""",
        (b.get("name") or "新建大屏", jdump(b.get("layout") or []),
         int(b.get("refresh_sec") or 0), b.get("title") or b.get("name") or "",
         now(), now()))
    rid = cur.lastrowid
    con.commit()
    con.close()
    return ok(id=rid)


@app.route("/api/dashboards/<int:did>", methods=["GET", "PUT", "DELETE"])
def dashboard_detail(did):
    con = meta()
    row = con.execute("SELECT * FROM dashboards WHERE id=?", (did,)).fetchone()
    if not row:
        con.close()
        return fail("大屏不存在", 404)
    if request.method == "GET":
        con.close()
        return ok(item=public_dashboard(row))
    if request.method == "DELETE":
        con.execute("DELETE FROM dashboards WHERE id=?", (did,))
        con.commit()
        con.close()
        return ok()
    b = request.get_json(silent=True) or {}
    con.execute(
        """UPDATE dashboards SET name=?,layout=?,refresh_sec=?,title=?,updated_at=?
           WHERE id=?""",
        (b.get("name") or row["name"],
         jdump(b["layout"]) if "layout" in b else row["layout"],
         int(b.get("refresh_sec") or 0),
         b.get("title") if "title" in b else row["title"], now(), did))
    con.commit()
    con.close()
    return ok()


# --------------------------------------------------------------------------
# 日志
# --------------------------------------------------------------------------
# --------------------------------------------------------------------------
# 报表合集（可自由新增 / 重命名 / 删除）
# --------------------------------------------------------------------------
COLLECTIONS_KEY = "app:report_collections"


# --------------------------------------------------------------------------
# 简洁报表（EasyReport 工作流）：单表分类树 + SQL + 数据列配置 + 表格
# --------------------------------------------------------------------------
def er_public(row, full=False):
    d = dict(row)
    d["flag"] = int(d.get("flag") or 0)
    d["sequence"] = int(d.get("sequence") or 0)
    d["max_rows"] = int(d.get("max_rows") or 2000)
    if full:
        d["meta_columns"] = jload(d.get("meta_columns"), [])
        d["query_params"] = jload(d.get("query_params"), [])
    else:
        d["has_sql"] = bool(d.get("sql_text"))
        d["column_count"] = len(jload(d.get("meta_columns"), []))
        for k in ("sql_text", "meta_columns", "query_params", "remark"):
            d.pop(k, None)
    return d


def er_path(con, pid):
    if not pid:
        return "0"
    p = con.execute("SELECT path FROM er_nodes WHERE id=?", (pid,)).fetchone()
    if not p:
        raise ValueError("上级分类不存在")
    prefix = (p["path"] + ",") if p["path"] and p["path"] != "0" else ""
    return prefix + str(pid)


def er_rebuild_paths(con, node_id, parent_path):
    """拖拽/改父节点后，递归刷新自身与所有子孙的物化路径"""
    path = (parent_path + "," if parent_path and parent_path != "0" else "") + str(node_id)
    con.execute("UPDATE er_nodes SET path=? WHERE id=?", (path, node_id))
    children = con.execute("SELECT id FROM er_nodes WHERE pid=?", (node_id,)).fetchall()
    for c in children:
        er_rebuild_paths(con, c["id"], path)


def er_infer_columns(cols, sample):
    """执行 SQL 后按列名与样本值自动推断数据列配置（无需手工逐个填）"""
    out = []
    for i, c in enumerate(cols):
        name = str(c)
        vals = [r[i] for r in sample[:20] if i < len(r) and r[i] is not None]
        numeric = bool(vals) and all(isinstance(v, (int, float)) and not isinstance(v, bool)
                                     for v in vals)
        link = any(isinstance(v, str) and re.match(r"^https?://", v.strip(), re.I)
                   for v in vals)
        kind = "number" if numeric else ("link" if link else "text")
        if name in ("序号", "No", "NO", "no", "rowno") or (numeric and name.endswith("序号")):
            kind = "rowno"
        elif "详情" in name:
            kind = "detail"
        if numeric:
            dtype = "BIGINT" if all(isinstance(v, int) for v in vals) else "DECIMAL"
        else:
            dtype = "VARCHAR"
        longest = max([len(str(v)) for v in vals] + [0])
        width = min(320, max(72, len(name) * 15 + 34, longest * 8 + 24))
        out.append({"name": name, "text": name, "kind": kind, "dataType": dtype,
                    "width": width, "decimals": 0,
                    "align": "right" if numeric else ("center" if kind in ("rowno", "detail") else "left"),
                    "sort": "default", "group": "", "hidden": False,
                    "percent": False, "optional": False})
    return out


def er_execute(ds_id, sql_tpl, params, max_rows, node_id=None, preview=False):
    """原样执行整段 SQL；无模板参数时走 exec_driver_sql，避免 MySQL @var := 被误判为绑定变量"""
    cfg = ds_row(ds_id)
    sql, binds = render_sql(sql_tpl, params)
    ensure_readonly(sql)
    cap = max(1, min(int(max_rows or 2000), MAX_ROWS_CAP))
    if preview:
        cap = min(cap, 20)
    eng = get_engine(cfg)
    t0 = time.perf_counter()
    try:
        with eng.connect() as conn:
            # text() 会按 dialect 自动转义字面 %（MySQL 的 DATE_FORMAT '%Y-%m-%d'），
            # 同时把 {{param}} 变成安全的绑定变量，避免 pymysql 误把 % 当占位符
            rs = conn.execute(text(sql), binds)
            cols = [str(c) for c in rs.keys()]
            fetched = rs.fetchmany(cap)
            rows = [[serialize(v) for v in row] for row in fetched]
            truncated = rs.fetchone() is not None
    except Exception as e:
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        log_query(cfg["id"], sql, False, 0, elapsed, safe_error(e),
                  {"source": "easy", "report_id": node_id})
        raise
    elapsed = round((time.perf_counter() - t0) * 1000, 1)
    log_query(cfg["id"], sql, True, len(rows), elapsed, "",
              {"source": "easy", "report_id": node_id})
    return {"columns": cols, "rows": rows, "row_count": len(rows),
            "truncated": truncated, "elapsed_ms": elapsed, "sql": sql}


@app.route("/api/er/tree")
def er_tree():
    con = meta()
    items = [er_public(r) for r in con.execute(
        "SELECT * FROM er_nodes ORDER BY sequence, id")]
    con.close()
    return ok(items=items)


@app.route("/api/er/nodes/<int:nid>")
def er_node_get(nid):
    con = meta()
    row = con.execute("SELECT * FROM er_nodes WHERE id=?", (nid,)).fetchone()
    con.close()
    if not row:
        return fail("节点不存在", 404)
    return ok(item=er_public(row, True))


@app.route("/api/er/nodes", methods=["POST"])
def er_node_create():
    b = request.get_json(silent=True) or {}
    name = str(b.get("name") or "").strip()[:120]
    if not name:
        return fail("名称不能为空")
    flag = 1 if int(b.get("flag") or 0) == 1 else 0
    pid = int(b.get("pid") or 0)
    con = meta()
    try:
        if pid:
            p = con.execute("SELECT flag FROM er_nodes WHERE id=?", (pid,)).fetchone()
            if not p or p["flag"] != 0:
                return fail("只能挂在分类下", 400)
        seq = con.execute("SELECT COALESCE(MAX(sequence),0)+1 FROM er_nodes WHERE pid=?",
                          (pid,)).fetchone()[0]
        path = er_path(con, pid)
        ds_id = b.get("ds_id")
        if ds_id is None:
            row = con.execute("SELECT id FROM datasources ORDER BY id LIMIT 1").fetchone()
            ds_id = row["id"] if row else None
        cur = con.execute(
            """INSERT INTO er_nodes
               (pid,path,flag,name,ds_id,sql_text,meta_columns,query_params,
                header_group,max_rows,sequence,remark,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (pid, path, flag, name, ds_id, str(b.get("sql_text") or ""),
             jdump(b.get("meta_columns") or []), jdump(b.get("query_params") or []),
             str(b.get("header_group") or ""), int(b.get("max_rows") or 2000),
             seq, str(b.get("remark") or ""), now(), now()))
        con.execute("UPDATE er_nodes SET path=? WHERE id=?",
                    (path + "," + str(cur.lastrowid), cur.lastrowid))
        con.commit()
        nid = cur.lastrowid
    except Exception as e:
        con.close()
        return fail(safe_error(e))
    con.close()
    return ok(id=nid, name=name, flag=flag)


@app.route("/api/er/nodes/<int:nid>", methods=["PUT"])
def er_node_update(nid):
    b = request.get_json(silent=True) or {}
    con = meta()
    row = con.execute("SELECT * FROM er_nodes WHERE id=?", (nid,)).fetchone()
    if not row:
        con.close()
        return fail("节点不存在", 404)
    allowed = ("name", "ds_id", "sql_text", "header_group", "max_rows",
               "sequence", "remark", "pid", "meta_columns", "query_params")
    sets, args = [], []
    for k in allowed:
        if k not in b:
            continue
        v = b[k]
        if k in ("meta_columns", "query_params"):
            v = jdump(v or [])
        elif k in ("name", "header_group", "remark"):
            v = str(v or "")[:120] if k == "name" else str(v or "")[:4000]
        elif k in ("ds_id", "max_rows", "sequence", "pid"):
            v = int(v or 0)
            if k == "pid" and v == nid:
                con.close()
                return fail("不能把节点挂到自己下面")
        sets.append(k + "=?")
        args.append(v)
    if not sets:
        con.close()
        return ok(id=nid)
    sets.append("updated_at=?")
    args.append(now())
    args.append(nid)
    try:
        con.execute("UPDATE er_nodes SET %s WHERE id=?" % ",".join(sets), args)
        if "pid" in b:
            new_pid = int(b["pid"] or 0)
            p = con.execute("SELECT path FROM er_nodes WHERE id=?", (new_pid,)).fetchone()
            parent_path = p["path"] if p and new_pid else "0"
            er_rebuild_paths(con, nid, parent_path)
        con.commit()
    except Exception as e:
        con.close()
        return fail(safe_error(e))
    con.close()
    return ok(id=nid)


@app.route("/api/er/nodes/<int:nid>", methods=["DELETE"])
def er_node_delete(nid):
    cascade = request.args.get("cascade") == "1"
    con = meta()
    kids = con.execute("SELECT COUNT(*) FROM er_nodes WHERE pid=?", (nid,)).fetchone()[0]
    if kids and not cascade:
        con.close()
        return fail("该分类下还有 %d 个节点，请先移走或勾选级联删除" % kids)
    ids = [nid]
    if kids and cascade:
        frontier = [nid]
        while frontier:
            cur = frontier.pop()
            for c in con.execute("SELECT id FROM er_nodes WHERE pid=?", (cur,)):
                ids.append(c["id"])
                frontier.append(c["id"])
    con.execute("DELETE FROM er_nodes WHERE id IN (%s)" %
                ",".join("?" for _ in ids), ids)
    con.commit()
    con.close()
    return ok(deleted=len(ids))


@app.route("/api/er/nodes/<int:nid>/copy", methods=["POST"])
def er_node_copy(nid):
    b = request.get_json(silent=True) or {}
    con = meta()
    src = con.execute("SELECT * FROM er_nodes WHERE id=?", (nid,)).fetchone()
    if not src:
        con.close()
        return fail("节点不存在", 404)
    pid = int(b.get("pid") or src["pid"] or 0)
    try:
        path = er_path(con, pid)
        seq = con.execute("SELECT COALESCE(MAX(sequence),0)+1 FROM er_nodes WHERE pid=?",
                          (pid,)).fetchone()[0]
        name = (str(src["name"]) + " 副本")[:120]
        cur = con.execute(
            """INSERT INTO er_nodes
               (pid,path,flag,name,ds_id,sql_text,meta_columns,query_params,
                header_group,max_rows,sequence,remark,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (pid, path, src["flag"], name, src["ds_id"], src["sql_text"],
             src["meta_columns"], src["query_params"], src["header_group"],
             src["max_rows"], seq, src["remark"], now(), now()))
        new_id = cur.lastrowid
        con.execute("UPDATE er_nodes SET path=? WHERE id=?",
                    (path + "," + str(new_id), new_id))
        # 分类：连同子树一起复制
        if src["flag"] == 0 and b.get("deep", True):
            def clone_children(old_pid, new_pid):
                for ch in con.execute(
                        "SELECT * FROM er_nodes WHERE pid=? ORDER BY sequence,id", (old_pid,)).fetchall():
                    c = con.execute(
                        """INSERT INTO er_nodes
                           (pid,path,flag,name,ds_id,sql_text,meta_columns,query_params,
                            header_group,max_rows,sequence,remark,created_at,updated_at)
                           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (new_pid, "", ch["flag"], ch["name"], ch["ds_id"], ch["sql_text"],
                         ch["meta_columns"], ch["query_params"], ch["header_group"],
                         ch["max_rows"], ch["sequence"], ch["remark"], now(), now()))
                    clone_children(ch["id"], c.lastrowid)
            clone_children(nid, new_id)
        con.commit()
    except Exception as e:
        con.close()
        return fail(safe_error(e))
    con.close()
    return ok(id=new_id, name=name)


@app.route("/api/er/nodes/<int:nid>/columns", methods=["POST"])
def er_node_columns(nid):
    """只取少量样本，按列名/值自动推断数据列配置"""
    b = request.get_json(silent=True) or {}
    con = meta()
    row = con.execute("SELECT * FROM er_nodes WHERE id=?", (nid,)).fetchone()
    con.close()
    if not row:
        return fail("报表不存在", 404)
    sql = b.get("sql") if b.get("sql") is not None else row["sql_text"]
    ds_id = int(b.get("ds_id") or row["ds_id"] or 0)
    try:
        r = er_execute(ds_id, sql, b.get("params") or {}, 20, nid, preview=True)
        return ok(columns=r["columns"], suggested=er_infer_columns(r["columns"], r["rows"]),
                  row_count=r["row_count"], elapsed_ms=r["elapsed_ms"])
    except Exception as e:
        return fail(safe_error(e))


@app.route("/api/er/nodes/<int:nid>/run", methods=["POST"])
def er_node_run(nid):
    """执行整段 SQL 并返回数据；未保存的 SQL / 数据源可随请求覆盖"""
    b = request.get_json(silent=True) or {}
    con = meta()
    row = con.execute("SELECT * FROM er_nodes WHERE id=?", (nid,)).fetchone()
    con.close()
    if not row:
        return fail("报表不存在", 404)
    if row["flag"] != 1:
        return fail("请选择一个报表节点")
    sql = b.get("sql") if b.get("sql") is not None else row["sql_text"]
    ds_id = int(b.get("ds_id") or row["ds_id"] or 0)
    if not str(sql or "").strip():
        return fail("SQL 语句为空，请先填写")
    max_rows = int(b.get("max_rows") or row["max_rows"] or 2000)
    try:
        r = er_execute(ds_id, sql, b.get("params") or {}, max_rows, nid)
        r["suggested"] = er_infer_columns(r["columns"], r["rows"])
        r["report_name"] = row["name"]
        return ok(**r)
    except Exception as e:
        return fail(safe_error(e))


def get_collections():
    custom = [str(x) for x in (get_setting(COLLECTIONS_KEY, []) or [])]
    used = []
    con = meta()
    for row in con.execute("SELECT config FROM reports ORDER BY id"):
        g = (jload(row["config"], {}) or {}).get("group") or "未分组"
        if g not in used:
            used.append(g)
    con.close()
    out = []
    for g in custom + used:
        if g and g not in out:
            out.append(g)
    return out


def rewrite_reports_group(old, new):
    con = meta()
    changed = 0
    for row in con.execute("SELECT id,config FROM reports").fetchall():
        cfg = jload(row["config"], {}) or {}
        if (cfg.get("group") or "未分组") == old:
            cfg["group"] = new
            con.execute("UPDATE reports SET config=? WHERE id=?", (jdump(cfg), row["id"]))
            changed += 1
    con.commit()
    con.close()
    return changed


@app.route("/api/collections", methods=["GET", "POST"])
def api_collections():
    if request.method == "GET":
        return ok(items=get_collections())
    b = request.get_json(silent=True) or {}
    name = (b.get("name") or "").strip()[:40]
    if not name:
        return fail("合集名称不能为空")
    if name in get_collections():
        return fail("该合集已存在")
    cur = get_setting(COLLECTIONS_KEY, []) or []
    cur.append(name)
    set_setting(COLLECTIONS_KEY, cur)
    return ok(items=get_collections())


@app.route("/api/collections/<path:name>", methods=["PUT", "DELETE"])
def api_collection_detail(name):
    name = (name or "").strip()
    if not name or name not in get_collections():
        return fail("合集不存在", 404)
    if request.method == "PUT":
        b = request.get_json(silent=True) or {}
        new = (b.get("name") or "").strip()[:40]
        if not new:
            return fail("新名称不能为空")
        if new != name and new in get_collections():
            return fail("该合集已存在")
        changed = rewrite_reports_group(name, new) if new != name else 0
        cur = [new if x == name else x for x in (get_setting(COLLECTIONS_KEY, []) or [])]
        if new not in cur:
            cur.append(new)
        set_setting(COLLECTIONS_KEY, cur)
        return ok(items=get_collections(), changed=changed)
    changed = rewrite_reports_group(name, "未分组")
    cur = [x for x in (get_setting(COLLECTIONS_KEY, []) or []) if x != name]
    set_setting(COLLECTIONS_KEY, cur)
    return ok(items=get_collections(), changed=changed)


def load_upgrade_module():
    p = ROOT / "deploy" / "tools" / "upgrade.py"
    if not p.exists():
        raise RuntimeError("缺少 deploy/tools/upgrade.py，无法执行升级")
    spec = importlib.util.spec_from_file_location("er_upgrade", str(p))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@app.route("/api/upgrade", methods=["POST"])
def api_upgrade():
    import base64
    me = current_user()
    if not me or me.get("role") != "admin":
        return fail("仅管理员可执行系统升级", 403)
    b = request.get_json(silent=True) or {}
    if not b.get("package"):
        return fail("缺少安装包内容")
    try:
        raw = base64.b64decode(b["package"])
    except Exception:
        return fail("安装包编码无效")
    try:
        mod = load_upgrade_module()
        result = mod.apply_package(raw, BASE, DATA_DIR, META_DB,
                                  force=bool(b.get("force")),
                                  dry_run=bool(b.get("dry_run")))
        if not result.get("dry_run"):
            set_setting("app:last_upgrade", {
                "from": result.get("from"), "tag": result.get("tag"),
                "files": result.get("files", 0), "at": now(),
                "backup": result.get("backup", "")})
        return ok(**result)
    except Exception as e:
        return fail("升级失败：" + safe_error(e))


@app.route("/api/logs")
def api_logs():
    con = meta()
    rows = con.execute("SELECT * FROM query_logs ORDER BY id DESC LIMIT 100").fetchall()
    total = con.execute("SELECT COUNT(*) FROM query_logs").fetchone()[0]
    con.close()
    return ok(items=[dict(r) for r in rows], total=total)


@app.errorhandler(Exception)
def handle_error(e):
    app.logger.error(traceback.format_exc())
    if hasattr(e, "code") and e.code in (404, 405):
        return jsonify({"ok": False, "error": str(e)}), e.code
    return jsonify({"ok": False, "error": safe_error(e)}), 500


def main():
    ensure_easy_demo()
    seed_meta()
    lan = ""
    try:
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        lan = s.getsockname()[0]
        s.close()
    except Exception:
        pass
    print("=" * 68)
    print("  Easy-report · SQL 报表与大屏系统   %s" % APP_VERSION)
    print("  本机访问 : http://127.0.0.1:%d" % PORT)
    if lan:
        print("  局域网   : http://%s:%d" % (lan, PORT))
    print("  数据目录 : %s   (升级不会覆盖)" % DATA_DIR)
    if MIGRATED_FILES:
        print("  已迁移旧数据 : %s" % ", ".join(MIGRATED_FILES))
    print("  登录鉴权 : %s" % ("开启" if AUTH_ENABLED else "关闭 (EASY_REPORT_AUTH=0)"))
    if AUTH_ENABLED and needs_setup():
        print("  首次使用 : 打开页面后按向导创建管理员账号")
    print("=" * 68)
    app.run(host="0.0.0.0", port=PORT, debug=False, threaded=True)


if __name__ == "__main__":
    main()
