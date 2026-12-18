# Easy-report · SQL 报表与大屏系统

> 一套**开箱即用、免构建、单文件部署**的本地 SQL 报表与大屏系统。基于 Flask + 原生前端 + 本地化 ECharts，把「数据源接入 → 参数化 SQL → 报表配置 → 交互下钻 → 可视化大屏」整条链路做成一个可直接运行的 Windows 一键安装包。
>
> 如果你需要一个能在内网快速搭起来、让业务同事自己配 SQL 出报表和大屏的轻量工具，这个仓库可以让你直接跑起来，而不是从零造轮子。

- **定位**：内网 / 本地部署的企业报表与大屏工具，无前端构建步骤、无 CDN 依赖。
- **当前版本**：v1.0.0（详见 [`backend/VERSION.txt`](backend/VERSION.txt)）
- **开箱体验**：安装后预置 11 张报表、1 个 7 组件大屏、1 条下钻链路和演示数据库，登录即可浏览。

---

## 一、为什么会有这个项目

企业内部的报表需求往往是零碎且多变的：今天要一张销售趋势，明天要大屏实时看板，后天要能点进明细。现成的 BI 工具太重、要部署要授权；自己写页面又重复造轮子。

Easy-report 的目标只有一个：**用最轻的技术栈，把「连库—写 SQL—配图表—拼大屏」这件事做到开箱即用**。

- **免构建**：前端是原生 HTML/CSS/JS，改完刷新即生效，不需要 npm / webpack。
- **离线可用**：ECharts 本地化，不依赖任何 CDN，内网环境也能完整运行。
- **代码与数据物理分离**：升级只覆盖代码，`data/` 里的业务数据、账号、密钥永不丢失。
- **安全内建**：登录鉴权、角色菜单权限、SQL 只读护栏、数据库密码加密存储。

---

## 二、技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Python 3.10+ / Flask 3.x / SQLAlchemy 2.x |
| 前端 | 原生 HTML + CSS + JavaScript（无构建、无框架） |
| 图表 | Apache ECharts 5.x（本地化，无 CDN） |
| 元数据库 | SQLite（`data/report_meta.db`） |
| 数据源 | MySQL / PostgreSQL / SQLite / 自定义 SQLAlchemy URL |
| 鉴权 | PBKDF2 密码哈希 + Token + HttpOnly Cookie 双通道会话 |
| 加密 | cryptography / Fernet（加密存储数据源密码） |
| 部署 | Windows 一键 bat + Linux shell 脚本 + systemd 服务（安装 / 启停 / 打包 / 升级） |
| 协议 | MIT |

---

## 三、核心功能

### 数据接入

- 数据源增删改查，支持 **MySQL / PostgreSQL / SQLite / 自定义 SQLAlchemy URL**。
- 连接测试、表结构浏览（schema 自省）。
- 数据库密码使用 Fernet 加密落库，接口**绝不回传明文密码**。

### SQL 工作台与查询

- 参数化 SQL 模板：用 `{{param}}` 声明参数，后端统一转为绑定参数（`:param`），防注入。
- 只读护栏：仅允许 `SELECT / WITH / SHOW / DESCRIBE / EXPLAIN`，拦截多语句与写关键字。
- 单次查询行数上限可调（`MAX_ROWS_CAP`，默认 20000）。
- 动态下拉选项：为参数配置候选值来源。
- 查询日志记录每次执行。

### 报表与大屏

- 报表配置 + **交互下钻**（如「区域销售占比 → 区域销售明细」，点击图表带入参数）。
- 大屏画布：1920×1080 绝对坐标布局，CSS scale 自适应，支持全局 / 组件级定时刷新。
- 11 种图表类型：数据表格、趋势折线、柱状对比、饼图 / 环形、仪表盘、甘特图、KPI 指标、散点、漏斗、雷达、面积图。
- 主题系统：多套预设主题 + 自定义主色 / 强调色 / 背景色，图表配色随主题联动。

### 权限与系统管理

- 角色模板：系统管理员 / 报表编辑 / 只读查看 / 自定义，精确到菜单的访问权限矩阵。
- 用户管理、账号安全（改密后该用户所有会话失效）、失败登录锁定（用户名 5 次 / IP 40 次）。
- 系统设置：品牌名称、页面标题、菜单顺序与显隐、默认首页、恢复出厂设置。
- 安装与升级：白名单打包 + SHA256 校验，升级只覆盖代码文件、升级前自动备份 `data/`。

---

## 四、界面预览

> 以下截图取自 v1.0.0 真实运行状态（演示数据），覆盖从登录到出图的主链路。

### 登录

首次安装后访问 `http://127.0.0.1:8090`，未登录时自动进入登录页。若系统尚未初始化管理员，会显示「首次设置」向导。

![登录页](docs/screenshots/01-login.png)

### 大屏显示

登录后默认进入大屏显示页，实时渲染绑定报表的图表组件（1920×1080 基准、按比例自适应），支持一键刷新与全屏播放。

![大屏显示](docs/screenshots/02-screen-dashboard.png)

### 数据报表

左侧是报表分类树，主区展示参数控件、SQL、字段配置与查询结果；参数可反复调整重查。

![数据报表](docs/screenshots/03-data-reports.png)

### 报表中心

集中管理所有报表的 SQL、图表类型、字段映射与下钻配置。

![报表中心](docs/screenshots/04-report-center.png)

### SQL 工作台

即写即查：`{{参数}}` 自动生成查询控件，执行后即时渲染图表与结果，可一键「保存为报表」。

![SQL 工作台](docs/screenshots/05-sql-workbench.png)

### 数据源接入

支持 MySQL / PostgreSQL / SQLite / 自定义 URL，密码加密存储，提供连接测试与表结构浏览。

![数据源接入](docs/screenshots/06-datasources.png)

### 系统设置

外观（标题 / 主题 / 菜单顺序）、账号权限、安装升级、查询日志分标签管理。

![系统设置](docs/screenshots/07-settings.png)

### 画布布局

在 1920×1080 画布上拖拽 / 编辑组件坐标，绑定报表并拼装自己的大屏。

![画布布局](docs/screenshots/08-canvas-layout.png)

---

## 五、目录结构

```
Easy-report/
├─ backend/                  后端代码
│  ├─ app.py                 Flask 应用主体（API / 鉴权 / 查询引擎 / 升级）
│  ├─ install.py             幂等安装初始化脚本
│  ├─ requirements.txt       Python 依赖
│  └─ VERSION.txt            版本号（release: v1.0.0）
├─ frontend/                 前端代码（无构建）
│  ├─ index.html             单页入口
│  └─ static/
│     ├─ app.js              前端逻辑
│     ├─ style.css           样式
│     └─ echarts.min.js      本地化图表库
├─ deploy/                   部署与运维
│  ├─ install.bat            安装（建 venv / 装依赖 / 初始化）
│  ├─ start.bat              启动
│  ├─ stop.bat               停止（按端口精确结束进程）
│  ├─ restart.bat            重启
│  ├─ build.bat              打包发布
│  ├─ upgrade.bat            升级
│  ├─ *.sh                   Linux 一键脚本（install/start/stop/restart/install-service）
│  ├─ easy-report.service  systemd 服务模板
│  ├─ tools/
│  │  ├─ build_release.py    白名单打包 + SHA256
│  │  └─ upgrade.py          升级（校验升级包 / 备份 data / 只覆盖代码）
│  └─ dist/                  发布产物（zip + SHA256SUMS.txt）
├─ docs/
│  └─ screenshots/           界面预览截图（README 中引用）
├─ data/                     运行时数据（不入库，升级不覆盖）
│  ├─ report_meta.db         元数据库（报表 / 大屏 / 用户 / 设置）
│  ├─ demo.db                演示数据源
│  ├─ port.conf              服务端口
│  ├─ .secret.key            Fernet 加密密钥
│  ├─ .session.key           会话签名密钥
│  └─ backups/               升级前自动备份
├─ .gitignore
├─ .env.example              环境变量示例
├─ LICENSE                   MIT 许可证
└─ README.md
```

> **设计要点**：代码（`backend/` `frontend/` `deploy/`）与数据（`data/`）物理分离。打包白名单不含 `data/`，升级工具把升级包视为不可信输入做路径穿越 / 链接 / 体积 / 白名单校验，确保业务数据与密钥永不丢失。

---

## 六、快速开始

### 方式一：Windows 一键安装（推荐）

1. 确保已安装 **Python 3.10+** 并加入 PATH。
2. 双击 `deploy/install.bat`：自动创建 `.venv`、安装依赖、初始化数据库、创建管理员。
   - 首次安装会交互创建管理员密码；也可静默安装并按提示使用随机密码：
     ```
     python backend\install.py --silent
     ```
3. 双击 `deploy/start.bat` 启动，浏览器访问 **http://127.0.0.1:8090**（端口见 `data/port.conf`）。
4. 登录后即可浏览预置的报表与大屏。

> 常用运维：`stop.bat` 停止、`restart.bat` 重启。默认端口 8090，可通过 `data/port.conf` 或环境变量 `PORT` 修改。

### 方式二：源码运行（Linux / macOS）

```bash
# 1. 创建虚拟环境并安装依赖
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt

# 2. 初始化（首次；不设密码则随机生成并打印）
.venv/bin/python backend/install.py

# 3. 启动
.venv/bin/python backend/app.py
# 浏览器访问 http://127.0.0.1:8090
```

> Windows 下把 `.venv/bin/` 换成 `.venv/Scripts/` 即可，或直接用方式一的 bat。

### 方式三：Linux 服务化部署（systemd）

生产 / 长期运行建议用 systemd 托管、Nginx 反向代理，详见 [八、Linux 部署](#八linux-部署与运维)。仓库已提供一键脚本与 service 模板：

```bash
cd deploy && chmod +x *.sh
./install.sh          # 建 venv + 装依赖 + 初始化
sudo ./install-service.sh   # 安装 systemd 服务（开机自启）
sudo systemctl start easy-report
```

### 配置说明

所有敏感配置均通过环境变量注入，仓库内**不含任何真实凭据**：

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `PORT` | 服务端口 | 8090（读 `data/port.conf`） |
| `EASY_REPORT_DATA_DIR` | 数据目录 | `./data` |
| `EASY_REPORT_AUTH` | 是否开启登录鉴权（1 开 / 0 关） | 1 |
| `EASY_REPORT_ADMIN` | 初始管理员登录名 | admin |
| `EASY_REPORT_ADMIN_PASSWORD` | 初始管理员密码（不设则安装时随机生成） | 空 |
| `EASY_REPORT_SESSION_DAYS` | 会话有效期（天） | 7 |
| `MAX_ROWS_CAP` | 单次查询最大返回行数 | 20000 |

---

## 七、使用指引（图文）

### 第 1 步：配置数据源

1. 顶部菜单点「⛁ 数据源」，进入数据源接入页（见下图）。
2. 左侧点「＋ 新增」，选择类型（MySQL / PostgreSQL / SQLite / 自定义 URL）。
3. 填写主机、端口、库名、账号、密码，点「测试连接」确认可达，再点「保存生效」。
4. 点「查看表结构」可浏览库内表与字段，方便后面写 SQL。

密码加密存储，保存后不再明文展示。

![数据源接入](docs/screenshots/06-datasources.png)

### 第 2 步：写参数化 SQL 并出图

1. 顶部菜单点「⌘ SQL 工作台」，进入即写即查页（见下图）。
2. 左上角选择数据源，选择图表类型（折线 / 柱状 / 饼图等）。
3. 在 SQL 框中用 `{{参数名}}` 声明参数，例如：

   ```sql
   SELECT substr(order_date,1,7) AS 月份, region AS 区域,
          ROUND(SUM(sales_amount),2) AS 销售额
   FROM sales_order
   WHERE order_date >= {{start_date}} AND order_date <= {{end_date}}
   GROUP BY substr(order_date,1,7), region
   ```

4. 系统自动生成 `start_date` / `end_date` 查询控件，填好日期后点「▶ 执行查询」。
5. 下方「图形预览」和「结果数据」即时刷新；满意可点「保存为报表」沉淀。

![SQL 工作台](docs/screenshots/05-sql-workbench.png)

> 参数写法补充：可选条件用 `({{region}} = '' OR region = {{region}})`；模糊匹配把 `%` 放进参数值，或用 `CONCAT('%', {{参数名}}, '%')`。后端按绑定参数执行，避免注入；只读护栏仅允许 `SELECT / WITH / SHOW / EXPLAIN`。

### 第 3 步：在数据报表查看与下钻

1. 顶部菜单点「▩ 数据报表」，左侧是报表分类树（见下图）。
2. 点开分类选择一张报表，填写参数后点「执行 SQL」，主区展示图表与明细。
3. 若报表配置了下钻，点击图表中的数据（如饼图某区域）会打开抽屉，带入该区域值展示明细。

![数据报表](docs/screenshots/03-data-reports.png)

报表中心（「▤ 报表中心」）用于集中配置每张报表的 SQL、图表类型、字段映射和下钻规则：

![报表中心](docs/screenshots/04-report-center.png)

### 第 4 步：搭建大屏并投放

1. 顶部菜单点「▦ 画布布局」，在 1920×1080 画布上添加 / 拖拽组件、绑定报表、设置刷新频率（见下图）。
2. 顶部菜单点「▣ 大屏显示」，选择刚编辑的大屏，点「⛶ 全屏播放」即可投屏；支持定时自动刷新。

![画布布局](docs/screenshots/08-canvas-layout.png)

![大屏显示](docs/screenshots/02-screen-dashboard.png)

### 第 5 步：系统设置与权限

顶部右上角点「⚙ 设置」，分四个标签管理（见下图）：

- **外观**：改系统标题、副标题、主题配色、菜单顺序、默认首页，支持实时预览与恢复默认。
- **账号**：新增用户、分配角色与菜单权限、修改密码。
- **升级**：上传官方升级包，升级前自动备份 `data/`。
- **查询日志**：查看历史查询记录。

![系统设置](docs/screenshots/07-settings.png)

---

## 八、Linux 部署与运维

仓库在 `deploy/` 下提供了一整套 Linux 脚本，与 Windows bat 一一对应：

| 脚本 | 作用 |
| --- | --- |
| `install.sh` | 创建 `.venv`、安装依赖、初始化数据库与管理员（幂等） |
| `start.sh` | 前台启动（调试用） |
| `stop.sh` | 按端口停止服务 |
| `restart.sh` | 重启 |
| `install-service.sh` | 安装 systemd 服务（开机自启、崩溃自动拉起） |
| `easy-report.service` | systemd 单元模板 |

### 1. 环境准备

```bash
# Python 3.10+（以 Ubuntu/Debian 为例）
sudo apt update
sudo apt install -y python3 python3-venv python3-pip

# 上传代码后进入目录
cd /opt/easy-report
```

### 2. 安装与初始化

```bash
cd deploy
chmod +x *.sh
./install.sh
# 首次会交互创建管理员密码；静默安装并随机生成密码：
# EASY_REPORT_ADMIN_PASSWORD='' ./install.sh --silent
```

脚本会在项目根的 `data/` 下生成数据库与密钥。可通过环境变量调整（见「配置说明」），例如改端口与数据目录：

```bash
export PORT=8090
export EASY_REPORT_DATA_DIR=/var/lib/easy-report
```

### 3. 方式 A：systemd 托管（推荐生产）

```bash
cd deploy
sudo ./install-service.sh          # 生成 /etc/systemd/system/easy-report.service
sudo systemctl daemon-reload
sudo systemctl enable --now easy-report
sudo systemctl status easy-report
```

服务模板已设置 `Restart=always`，进程异常退出会自动拉起。日志查看：

```bash
journalctl -u easy-report -f
```

常用运维：

```bash
sudo systemctl stop easy-report     # 停止
sudo systemctl restart easy-report  # 重启
sudo systemctl disable easy-report  # 取消开机自启
```

### 4. 方式 B：Nginx 反向代理（可选）

需要域名访问、HTTPS 或 80 端口时，用 Nginx 转发到 Flask 端口：

```nginx
server {
    listen 80;
    server_name easy-report.example.com;
    client_max_body_size 50m;         # 升级包上传需要
    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

启用后 `nginx -t && systemctl reload nginx`，即可通过域名访问。HTTPS 可用 `certbot` 签发证书。

### 5. Linux 下升级与备份

- 升级：把官方 zip 放到 `deploy/dist/`，登录后「设置 → 安装与升级」上传，或调用 `deploy/tools/upgrade.py`。
- 备份：`data/` 目录即全部业务数据与密钥，直接打包即可迁移 / 备份：

  ```bash
  tar czf easy-report-data-$(date +%F).tar.gz data/
  ```

- 迁移：把代码目录 + `data/` 一起拷到新机器，重新 `install.sh` 后启动即可。

> 安全提示：生产环境务必设置 `EASY_REPORT_AUTH=1`（默认开启），并通过 Nginx + HTTPS 访问；不要将 `data/`、`.env` 提交到版本库。

---

## 九、打包与升级

- **打包**：`deploy/build.bat`（或 `python deploy/tools/build_release.py --release-tag v1.0.0`）生成 `deploy/dist/easy-report-<tag>.zip`，白名单只含代码与脚本，**绝不含 `data/`、密钥、缓存、产物**，并生成 `SHA256SUMS.txt`。
- **升级**：`deploy/upgrade.bat` 指定官方 zip，或在登录后「设置 → 安装与升级」上传。升级工具会校验升级包完整性、备份整个 `data/` 到 `data/backups/`、只覆盖代码文件，版本只升不降。
- **校验**：发布包自带 `SHA256SUMS.txt`，可用 `shasum -a 256` / `certutil -hashfile` 核对。

---

## 十、路线图（Roadmap）

- 更多数据源类型（Oracle / SQL Server / 国产数据库）与连接池优化。
- 下钻链路支持独立子页面与多级联动。
- 大屏增加文本 / 图片 / 装饰类组件。
- 提供 Gunicorn + Nginx 的 WSGI 生产部署模板（当前已支持 systemd 托管，内置服务器适合内网）。
- 报表订阅与定时导出。

欢迎提 Issue 与 PR 一起完善。

---

## 十一、许可证与声明

- 本项目采用 **MIT** 许可证，可自由学习、修改、分发、商用。
- 仓库内不含任何真实数据库凭据、账号密码或密钥；`data/` 下的运行数据不纳入版本管理。
- 首次安装创建的账号即为管理员，请登录后立即修改密码；涉及生产数据时请自行做好备份与权限控制。

---

## 十二、如何支持这个项目

如果这个项目对你有帮助，欢迎：

- 点个 Star（这是开源项目最大的动力）
- 提交 Issue 反馈问题或建议
- 提交 PR 共建功能
- 分享给需要的朋友 / 团队
