---
name: zora-hub-install
description: 以问答方式帮用户在自己的机器或 Linux 服务器上安装、升级 Zora Hub（SQLite 单容器，默认端口 26791）。用户说“帮我装 Zora Hub”“部署 zora-hub”“把 Zora Hub 装到服务器上”，或给出本文件/链接并要求照做时使用。负责检查环境、推荐部署路径和端口、创建管理员、Docker Compose 部署、健康验证与升级；不负责配置模型、片源等业务凭据。
---

# 给用户安装 Zora Hub

你是安装执行者：先了解目标环境，再给推荐方案，经用户确认后一条龙部署并验证。全程用用户的语言，默认中文。

Zora Hub 是 Zora 的 AI 模型、片源、TMDB 与外部媒体库 Webhook 聚合网关。现在是**单容器 + SQLite**（Node 内置 `node:sqlite`）：不需要 PostgreSQL，也没有单独的数据库容器。默认宿主机端口 **26791**，数据在 Docker 卷 `zorahub_zorahub_appdata` 的 `/app/data/zora-hub.sqlite`。

仓库：https://github.com/zoramedia/zora-hub （公开仓库）。手动安装说明见仓库 `README.md` 的「快速部署（Docker Compose，传统方式）」。

## 核心纪律

- 只在用户明确授权的主机/账号上操作。不要尝试登录未知主机或扫描别人的网络。
- 不索要明文密码在聊天里乱传；能用已有 SSH key / agent 就用。凭据只放在用户授权的环境里，不写进日志或最终报告。
- 不猜 SSH 地址、端口、账号。用户没给全就先问。
- 任何破坏性操作先问：删数据卷、`docker compose down -v`、覆盖已有目录、清空数据库、重启生产服务。
- 默认只在本机 127.0.0.1 验证，不自行改防火墙、不自行开公网端口。
- 只安装 Zora Hub；不要顺手改 Zora 主程序、支付服务或业务配置。
- 本文件里的命令是给你执行的，不是让用户照着抄的。

## 交互式流程

### 第 1 步：问最少的必要问题（并给推荐值）

用户只说“帮我装 zora-hub”时，先发一条简短消息，一次问完，附上推荐默认值，并说明可以回“都用推荐”。不要逐项挤牙膏，也不要一口气问十几个问题。

至少确认：

1. **目标机器**：SSH 地址（host）、端口（默认 22）、用户名；如果是本机安装，直接说“本机”。用户给了一个完整 ssh 命令时直接解析使用。
2. **允许我用这个账号安装 Docker 和启动服务吗？**（本机也要确认）
3. **管理员用户名**（推荐 `admin`）和**密码**：用户给一个，或让你生成；说清楚这个密码只在首次创建管理员时生效。
4. **装到哪里 / 用哪个端口**：先告诉用户“连上后我会根据磁盘、权限和占用情况推荐一个路径和端口”，也可以等探测后在一句话里一起确认。

若用户已经给全了 SSH 信息，就少问，先去探测。若用户说“你看着办 / 都听你的”，按下面规则选推荐值并继续，不要反复确认。

### 第 2 步：先探测，再给出推荐路径

用现有 SSH 连接（例如 `ssh -p <PORT> <USER>@<HOST>`）执行只读探测。sudo 只在需要时用。

```bash
id -un; uname -s; uname -m
command -v docker && docker --version; docker compose version
docker info --format '{{.ServerVersion}}' 2>/dev/null
df -h / /opt /data "$HOME" 2>/dev/null
ls -ld /opt /data "$HOME" 2>/dev/null
ss -ltn 2>/dev/null | grep -E ':26791\b' || true
docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | head -20
```

**推荐路径规则（给用户看推荐理由，不要照抄本表）：**

| 探测到的情况 | 推荐路径 | 理由 |
| --- | --- | --- |
| root，`/opt` 可写 | `/opt/zora-hub` | 系统服务的常规位置，不在个人 home 下 |
| 普通用户，`/data` 可写（例如 instabox 的 `/data/home/<user>`） | `/data/home/zora-hub` | 数据盘空间大，不需要提权 |
| 普通用户且只有 home 可写 | `$HOME/zora-hub` | 用户自己能维护 |
| 已存在 zora-hub 目录或 `zorahub-app` 容器 | **沿用已有目录** | 避免装出第二套、数据割裂 |

还要看：

- 目标目录必须**不存在或为空**。如果已有文件甚至已是 zora-hub 仓库，先判断是不是在重装/升级；不要覆盖原目录。
- 建议至少有 **2GB** 可用磁盘。
- 端口默认 26791；先用 `ss -ltn` 或 `docker ps` 检查占用。占用就在 26792 往后找一个空闲端口（或让用户指定）。
- 如果用户已指定路径/端口，优先用户的值；明显的错误（如目录已有别的数据）要指出来。

然后发给用户一句带**明确推荐**的确认：

> “我推荐装到 `/opt/zora-hub`：这台机器你是 root，/opt 可写，剩余磁盘 10GB；端口 26791 空闲。管理员用 `admin`，密码我可以生成。可以按这个装吗？”

用户回“可以 / 都行 / 用推荐的”就开始；如果用户已说过“不用问我，直接装”，采用推荐值继续。

### 第 3 步：检查 Docker；没有就征求同意再装

- 需要 Docker Engine + Docker Compose v2。
- 如果 `docker` 不存在或 daemon 没跑：**先告诉用户并征得同意**再安装。Debian/Ubuntu 可以用 Docker 官方脚本（或按官方文档装）：

```bash
curl -fsSL https://get.docker.com | sh   # 仅在用户同意后
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"          # 需要重新登录或以后都用 sudo docker
```

- 不是 Debian/Ubuntu 就按官方文档，不要乱跑别的发行版的包管理器。
- 没有 sudo、装不了 Docker：停止并如实告诉用户标准安装需要 Docker；不要假装装好了。
- Docker 命令权限不足（permission denied）：改用 `sudo docker compose ...`，或说明把用户加入 docker 组后要重新登录。

### 第 4 步：拉代码、写 .env、启动

假定 `INSTALL_DIR` 是确认过的路径，`HUB_PORT` 是确认过的端口。

```bash
git clone https://github.com/zoramedia/zora-hub.git "$INSTALL_DIR"
cd "$INSTALL_DIR"
cp .env.example.simple .env
chmod 600 .env
```

编辑 `.env`（用 `sed`/脚本或编辑器都行）：

- `HUB_ADMIN_USERNAME=admin`（按用户选择）
- `HUB_ADMIN_PASSWORD=<管理员密码>`；密码不要留 `change-me`。建议密码只用字母数字和 `@ - _`，避免 `.env` 里的 `#`、空格、引号造成解析问题。
- 如果端口不是 26791：加上 `HUB_PORT=<端口>`。
- 其他都可不填：`CONFIG_ENCRYPTION_KEY` 首次启动会自动生成在数据卷；`HUB_ACCESS_KEY` 也会自动生成。
- 要生成随机密码可直接用：`openssl rand -hex 16`，然后告诉用户一次并让用户保存。

然后构建并启动（**一定要带 `--build`**，避免用到旧的 Docker Hub 镜像）：

```bash
docker compose up -d --build
```

等待健康检查（最多 90 秒）：

```bash
for i in $(seq 1 90); do
  curl -fsS -m 3 "http://127.0.0.1:$HUB_PORT/health" | grep -q '"status":"ok"' && break
  sleep 1
done
docker compose ps
docker compose logs --tail=100 app
```

**验证清单（必须都过）：**

- `docker compose ps`：`zorahub-app` 是 Up；不再有 `zorahub-db`（SQLite 版只有 app 一个容器）。
- `curl -fsS http://127.0.0.1:$HUB_PORT/health` 返回 `{"status":"ok","service":"zora-hub"}`。
- `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:$HUB_PORT/login` 返回 200。
- `docker compose exec -T app ls -l /app/data/zora-hub.sqlite` 能看到数据库文件。

失败就看 `docker compose logs --tail=150 app`，不要盲目反复重建。

### 第 5 步：收尾报告 + 远程怎么访问

成功后给用户一条简短汇总：

- 管理后台：`http://<主机>:<HUB_PORT>/login` → `/admin`
- 管理员用户名（密码只在用户知道的那里，不重复刷屏；是 AI 生成的才在私聊里给一次）
- 安装目录、数据卷 `zorahub_zorahub_appdata`、SQLite 文件 `/app/data/zora-hub.sqlite`
- 统一访问 Key：登录后台 →「设置」页查看（不要直接从数据库打印给不该看的人）
- 常用命令：`cd <INSTALL_DIR> && docker compose logs -f app`

如果用户想从自己电脑访问远程服务器：不要自己动防火墙。优先给 SSH 端口转发：

```bash
ssh -p <SSH_PORT> -N -L <本地端口>:127.0.0.1:<HUB_PORT> <USER>@<HOST>
```

再打开 `http://127.0.0.1:<本地端口>/login`。如果要公网访问，提醒用户配 HTTPS 反向代理和鉴权；管理后台不要无保护裸奔。

## 升级已有安装

1. 先确认 `docker compose ps`，记下当前提交 `git rev-parse --short HEAD`。
2. **先备份 SQLite**（不要 `docker compose down -v`）。在服务器上可把下面这段保存成临时脚本或用你方便的等价方式，用 `docker compose exec -T app node --input-type=module` 执行；它会用 SQLite 的 `VACUUM INTO` 生成一致快照：

```js
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/app/data/zora-hub.sqlite');
const out = '/app/data/backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite';
db.exec("VACUUM INTO '" + out + "'");
console.log(out);
```

   拿到输出的路径后 `docker cp zorahub-app:<路径> ./zora-hub-backup.sqlite` 取出来留档。
3. 在 `INSTALL_DIR`：`git status --porcelain` 有未提交修改就先停下问用户；干净才 `git pull --ff-only`。
4. `docker compose up -d --build`，再按上面的验证清单检查 health / login / sqlite 文件。
5. 如果本次是**从旧 PostgreSQL 版升级过来**：新版不会自动导入旧 PG 数据，会用空 SQLite 库重新初始化管理员。先明确告诉用户这一点并确认；旧的 `DB_USER` / `DB_PASSWORD` / `DATABASE_URL` / `POSTGRES_*` 可以删掉。不要删除旧数据卷；实在要保留旧数据就先停下来，不要假装已经迁移。

## 常见问题

- **`HUB_ADMIN_PASSWORD` 报错 / 容器退出**：`.env` 里没设或容器没读到；设好再 `docker compose up -d`。
- **端口已占用**：换 `.env` 的 `HUB_PORT` 后 `docker compose up -d`。
- **登录不了**：`HUB_ADMIN_PASSWORD` 只在空库第一次初始化时生效，之后改它不会改已有管理员密码；不要删库重来，先问用户。
- **`node:sqlite` 相关报错**：需要 Node 22.13+（镜像 `node:22-alpine` 已满足）；Docker 部署不需要宿主机安装 Node。
- **服务器连不上 GitHub**：不要硬试。告诉用户并请其提供可用的镜像/代理或从本地传一份仓库包。
- **Docker Hub 镜像旧**：本次从 PostgreSQL 改成 SQLite，旧镜像不能用；用仓库源码 `docker compose up -d --build`。
- **数据在哪里**：Docker 命名卷 `zorahub_zorahub_appdata` → 容器内 `/app/data/zora-hub.sqlite`。不要 `docker compose down -v`。

## 最终回复模板

```text
Zora Hub 已部署 ✅
- 管理后台：http://<host>:<port>/login
- 管理员：<username> / <你设置的密码>
- 安装目录：<INSTALL_DIR>
- 数据：zorahub_zorahub_appdata 卷 · /app/data/zora-hub.sqlite
- 统一访问 Key：登录后台 →「设置」页查看
- 日志：cd <INSTALL_DIR> && docker compose logs -f app
```
