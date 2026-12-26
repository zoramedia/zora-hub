---
name: zora-hub-install
description: 以问答方式帮用户在自己的机器或 Linux 服务器上安装、升级 Zora Hub（SQLite 单容器，默认端口 26791）。本 Skill 自带 docker-compose.yml 和 .env 默认模板，不需要 git clone、不需要下载源码；Linux 服务器会先给用户一张可直接填写的 SSH 表单（IP/host、端口、用户名、密码，可选其他登录方式）。用户选了 NAS 品牌时，会按常见 NAS 数据目录参考推荐路径。触发关键词「部署」：用户说“部署”“部署 zora-hub”“帮我部署”“部署到我的服务器”时就要调用此 Skill；说“帮我装 Zora Hub”“把 Zora Hub 装到服务器上”，或给出本文件/链接并要求照做时也使用。
---

# 给用户安装 Zora Hub

> **调用条件**：用户只要说出关键词「部署」（例如“部署”“部署 zora-hub”“帮我部署”“部署到我的服务器”），就应加载并执行本 Skill：按本文流程先问部署目标与 SSH 账号密码，不要跳过。

你负责把 Zora Hub 装起来：**先问清用户要部署到哪里（服务器 SSH 地址、端口、用户名、密码）和部署目录**，再按对话答案修改本文自带的 Docker Compose / `.env` 默认模板，写文件、启动、验证。全程用用户的语言，默认中文。

**安装只需要两个文件：`docker-compose.yml` 和 `.env`。** 不需要 `git clone`、不需要下载源码、不需要 Node/PostgreSQL，也不需要 `docker compose build`；直接用 Docker Hub 镜像 `pengnanke/zora-hub:latest`。

Zora Hub 是 Zora 的 AI 模型、片源、TMDB 与外部媒体库 Webhook 聚合网关。单容器 + SQLite，默认宿主机端口 **26791**，数据在 Docker 卷 `zorahub_zorahub_appdata` 的 `/app/data/zora-hub.sqlite`。

仓库（只供参考，安装时不用访问）：https://github.com/zoramedia/zora-hub

## 核心纪律

- 只在用户明确授权的主机/账号上操作。不要尝试登录未知主机或扫描别人的网络。
- SSH 密码按用户提供在本次安装里使用，只放在临时环境变量 / 内存中，不写入文件、日志或最终报告；能用 SSH key / agent 就用 key。
- 不猜 SSH 地址、端口、账号。用户没给全就先问。
- 任何破坏性操作先问：删数据卷、`docker compose down -v`、覆盖已有目录、清空数据库、重启生产服务。
- 默认只在本机 127.0.0.1 验证，不自行改防火墙、不自行开公网端口。
- 本文件里的命令是给你执行的，不是让用户照着抄的。

## 交互式流程

### 第 1 步：先问「部署到哪里」——Linux 服务器直接发 SSH 表单

用户只说“帮我装 / 部署 zora-hub”时，**第一条回复**先问“要部署到普通 Linux 服务器、NAS（哪个品牌），还是本机？”，并把下面这张表单一起发过去。一次问完，允许用户回“用推荐”。

如果用户说部署到 **Linux 服务器**（或还没说明），直接给一张可以直接复制回填的 SSH 表单，不要拆成很多来回问：

```text
请复制下面表单，把冒号后面的内容改好发我：
- 服务器 IP 或 host：
- 设备类型 / NAS 品牌（普通 Linux 写“Linux”；NAS 可填 群晖 Synology / 威联通 QNAP / 华芸 ASUSTOR / 铁威马 TerraMaster / 绿联 UGREEN / 飞牛 fnOS / 极空间 / 万由 U-NAS / TrueNAS / Unraid / CasaOS / ZimaOS / 其他；不知道可不填）：
- SSH 端口（默认 22）：
- SSH 用户名：
- SSH 密码：
- 其他登录方式（可选；例如 SSH 密钥路径、ssh-agent、其他）：
- 部署目录（可留空，我连上后按磁盘空间/权限推荐）：
- 管理员用户名（默认 admin）：
- 管理员密码（可留空，我生成）：
- HUB 端口（默认 26791）：
```

- 用户用 SSH key / ssh-agent / 其他方式登录时：让他在「其他登录方式」里写清楚（例如密钥路径、登录命令、云平台登录方式），不一定用密码。
- 用户给了完整 ssh 命令时直接解析使用。
- 用户是 NAS：记下品牌，推荐路径时先看下面的《常见 NAS 的 Docker 数据目录参考》，仍以 SSH 实测为准。
- 如果用户要装本机，跳过表单，问清部署目录、管理员账号密码、端口即可。
- 用户已经给全的信息不要重复问。

拿到 SSH 地址、端口、用户名和密码（或其他登录方式）之前，**不要猜，也不要先连接**。如果用户只说“帮我装”，第一条回复必须包含上面的表单，或明确问：“要部署到哪台服务器（host:端口）？SSH 用户名和密码是多少？要部署到哪个目录？”

若用户回“你看着办 / 都听你的”，能用推荐值的地方用推荐值，但 SSH 地址和账号密码（或登录方式）仍要问清。

### 第 2 步：探测环境，按「空间 + 已有容器参考 + 权限」给推荐路径

拿到 SSH 地址、端口、用户名和密码（或其他登录方式）后，用非交互方式连接并执行只读探测：例如 `sshpass -e ssh -p <PORT> <USER>@<HOST>` 或 Python paramiko；密码放临时环境变量，不写进命令行历史、文件或日志。也可以直接使用已配置的 SSH key。密码登录失败就如实告诉用户，不要反复乱试。sudo 只在需要时用。

```bash
id -un; uname -s; uname -m
command -v docker && docker --version; docker compose version
docker info --format 'ServerVersion={{.ServerVersion}} DockerRootDir={{.DockerRootDir}}'
df -hT
df -hT / /opt /data "$HOME" "$(docker info --format '{{.DockerRootDir}}')" 2>/dev/null
ls -ld /opt /data "$HOME" 2>/dev/null
ss -ltn 2>/dev/null | grep -E ':26791\b' || true
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Ports}}' | head -30
docker inspect $(docker ps -aq | head -30) --format '{{.Name}} | {{range .Mounts}}{{.Type}}:{{.Source}} => {{.Destination}} {{end}} | compose_dir={{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null | head -40
docker system df 2>/dev/null | head -20
```

**选择推荐目录的顺序（必须按这个来，最后把推荐结果和理由给用户）：**

1. **先看其他 Docker 容器的数据在哪。** 看上面 `docker inspect` 的 `Mounts.Source`（host bind 路径 / volume 来源）和 `compose_dir`。如果别的容器已经把数据 / 项目放在某个大盘（如 `/data`、`/srv/docker`、`/mnt/data`），沿用这个约定，在同一挂载点下新建 zora-hub 专用目录（例如 `/data/.../zora-hub`）。不要用别的容器正在使用的目录，也不要修改它们。
2. **没有其他容器可参考，就按 `df -hT` 的可用空间挑。** 选 **空闲空间相对最大、并且当前 SSH 用户有写权限** 的挂载点下的目录。例如 `/data` 可用 16G、`/` 只剩 2G，就推荐 `/data/.../zora-hub`，不要因为习惯而选 `/opt/zora-hub`。
3. **权限把关**：目录不存在就用 `mkdir -p` 创建（创建失败就是没权限）；已有别的数据就换一个目录，不要覆盖。不要选 `/tmp`、`/run` 这类重启可能丢的位置。
4. **同时看 Docker 数据根目录的空间**：`DockerRootDir`（通常是 `/var/lib/docker`）所在盘也要有空间（建议至少 1–2GB 以上）。SQLite 命名卷 `zorahub_zorahub_appdata` 实际落在 DockerRootDir 下，**不在** `INSTALL_DIR` 里。若 DockerRootDir 所在盘很小，提醒用户：可以把 compose 的 volume 改成大盘上的 bind 目录，或改 Docker data-root（先问用户，不要擅自改）。
5. 如果已有本 Skill 装的 compose / `zorahub-app` 容器：沿用已有目录（升级），不要装第二套。


#### 常见 NAS 的 Docker 数据目录参考（2026-12 调研，仅作参考）

用户选了 NAS 品牌时，先看下表，再用 SSH 的 `df -hT` / `ls -ld` 确认实际存在的存储池和写权限。`<N>` 是实际存储池编号（volume1、volume2…），不是让你原样写 `<N>`。各品牌固件版本、存储池编号和用户设置会变，**最终以 `docker info`、`docker inspect` 和实际目录为准；仍优先参考已有 Docker 容器的 `Mounts.Source` / `compose_dir`**。

| NAS 品牌 | 常见 Docker / Compose 数据目录（参考） | 推荐做法 |
| --- | --- | --- |
| 群晖 Synology | `/volume<N>/docker/<project>`（DSM Container Manager 的 docker 共享文件夹）；DockerRootDir 常见 `/volume<N>/@docker` | 用 `/volume1/docker/zora-hub`（先确认哪个 volume 可用） |
| 威联通 QNAP | `/share/Container/<project>`（Container Station 的共享文件夹，文件管理器可见）；物理位置在 `/share/CACHEDEV<N>_DATA/...`，Docker root 常见 `/share/CACHEDEV1_DATA/.qpkg/container-station` | 用 `/share/Container/zora-hub` |
| 华芸 ASUSTOR | `/volume<N>/Docker/<project>`（Docker 共享文件夹，D 大写） | 用 `/volume1/Docker/zora-hub` |
| 铁威马 TerraMaster | TOS 6 常见 `/Volume<N>/docker/<project>`；TOS 5 可能是 `/Volume<N>/User/docker/<project>`；官方 App 数据在 `/Volume<N>/DockerAppData/<appid>/` | 先 `ls /Volume*` 看实际目录，通常 `/Volume1/docker/zora-hub` |
| 绿联 UGREEN（UGOS Pro） | `/volume<N>/docker/<project>`（官方示例 `/volume1/docker/memos`）；旧版另有 `.ugreen_nas` 路径 | 用 `/volume1/docker/zora-hub` |
| 飞牛 fnOS | `/vol<N>/<用户ID>/docker/<project>`，首个用户通常是 `1000`；Docker data-root 常见 `/vol1/docker`（系统目录，别放项目） | 用 `/vol1/1000/docker/zora-hub`，先确认 `ls -ld /vol1/1000` |
| CasaOS / ZimaOS | `/DATA/AppData/<app>`（ZimaOS 可重定向 AppData，用 `readlink -f /DATA/AppData` 看真实位置） | 用 `/DATA/AppData/zora-hub` |
| Unraid | `/mnt/user/appdata/<app>`（appdata 共享）；也可能在 `/mnt/cache/...` 或 `/mnt/disk*/...` | 用 `/mnt/user/appdata/zora-hub` |
| TrueNAS SCALE | 数据池在 `/mnt/<pool>/`；新版 Docker 应用在隐藏的 `/mnt/.ix-apps`，旧版在 `/mnt/<pool>/ix-applications`，**不要直接往这些系统目录写** | 在 `/mnt/<pool>/apps/zora-hub` 建 dataset（或用户已有的 apps 目录）；用 `zfs list` / `df -hT` 确认 |
| 万由 U-NAS | `/mnt/unas/data/docker/<project>` | 用 `/mnt/unas/data/docker/zora-hub` |
| 极空间 | 与版本、存储池、手机号相关（社区见 `/tmp/zfsv3/sata*/<手机号>/data/docker/<project>`），不固定 | 不要写死；用 `docker inspect` 看现有 Docker 目录，或让用户在 UI 新建后给路径 |

- 表中 `volume1` / `vol1` / `Volume1` 只是常见示例：先 `ls -d /volume* /vol* /Volume* /share/* /mnt/* 2>/dev/null` 和 `df -hT` 找实际存在的池，选空闲空间大、当前 SSH 用户可写的那个。
- **不要把部署文件放进 DockerRootDir 这类系统目录**（如 `/volume1/@docker`、`/share/CACHEDEV1_DATA/.qpkg/container-station`、`/vol1/docker`）；SQLite 命名卷 `zorahub_zorahub_appdata` 已由 Docker 管理。
- 用户说“其他品牌 / 不知道品牌”就别猜，回到上面的通用方法看 `df -hT` 和 `docker inspect`。有些 NAS 默认关闭 SSH：告诉用户在 NAS 设置里开启 SSH 后再继续，或让用户提供可用的登录方式/控制台。
- 参考来源（2026-12-26 查询）：[社区 NAS 路径说明](https://github.com/kwebi/nas-compose/blob/main/volumes.md)、[Synology Container Manager 官方文章](https://kb.synology.com/en-au/insights/Use_Container_Manager_to_run_web_app)、[Unraid 官方文档](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/)、[TerraMaster 开发者文档](https://help.terra-master.com/cn/developer/development-docs/permission-model)、[UGREEN 官方示例](https://ai.ugreen.com/blogs/how-to/install-memos-ugreen-nas)、[TrueNAS 论坛说明](https://forums.truenas.com/t/mnt-ix-apps-vs-mnt-pool-ix-applications/55851)、[ZimaOS 文档](https://shop.zimaspace.com/pages/zimaos-docker-app-paths-plex-host-container-volumes)。

**兜底推荐（只用于还没探测到更好选择时）：** root 且 `/opt` 可写 → `/opt/zora-hub`；普通用户且有可写 `/data` → `/data/home/zora-hub`；只有 home 可写 → `$HOME/zora-hub`。但 **要先看磁盘空间，不要只凭「root 就放 /opt」**。

- 可用空间建议至少 **2GB**。
- 端口默认 26791；用 `ss -ltn` / `docker ps` 检查占用。占用就推荐 26792 往后空闲端口（或用户指定）。
- 如果已有 zora-hub 的旧实例，先判断是不是升级；不要直接写文件覆盖。

然后发一句带**明确推荐**的确认，例如：

> “我推荐装到 `/data/home/zora-hub`：这台机器 `/data` 还有 15GB，空间最大；已有几个 Docker 容器的数据也在 `/data` 下，当前用户有写权限；端口 26791 空闲。管理员用 `admin`，密码我可以生成。可以按这个装吗？”


### 第 3 步：检查 Docker；没有就征求同意再装

- 需要 Docker Engine + Docker Compose v2。
- 如果 `docker` 不存在或 daemon 没跑：**先告诉用户并征得同意**再安装。Debian/Ubuntu 可用 Docker 官方安装脚本（或按官方文档）：

```bash
curl -fsSL https://get.docker.com | sh   # 仅在用户同意后
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"          # 需要重新登录或用 sudo docker
```

- 其他发行版按官方文档；不要乱用包管理器。
- 没有 sudo、装不了 Docker：如实告诉用户标准安装需要 Docker，不要假装装好了。
- 权限不足（permission denied）：改用 `sudo docker compose ...`。

### 第 4 步：用对话答案填模板 → 写文件 → 启动

先在目标机器上建目录：`mkdir -p "$INSTALL_DIR" && cd "$INSTALL_DIR"`。

#### 默认 docker-compose.yml（这就是初始脚本，原样使用）

```yaml
name: zorahub

services:
  app:
    image: pengnanke/zora-hub:latest
    container_name: zorahub-app
    restart: unless-stopped
    environment:
      PORT: 3000
      CONFIG_ENCRYPTION_KEY: ${CONFIG_ENCRYPTION_KEY:-}
      HUB_DATA_DIR: /app/data
      HUB_DB_PATH: ${HUB_DB_PATH:-}
      HUB_ADMIN_USERNAME: ${HUB_ADMIN_USERNAME:-admin}
      HUB_ADMIN_PASSWORD: ${HUB_ADMIN_PASSWORD:?Set HUB_ADMIN_PASSWORD in .env}
      HUB_ACCESS_KEY: ${HUB_ACCESS_KEY:-}
      PUBLIC_BASE_URL: ${PUBLIC_BASE_URL:-}
    volumes:
      - zorahub_appdata:/app/data
    ports:
      - "${HUB_PORT:-26791}:3000"
    networks: [zorahub_net]

volumes:
  zorahub_appdata:

networks:
  zorahub_net:
```

#### 默认 .env（写出后按对话答案改这几项）

```dotenv
# 管理员（首次空库创建时生效）
HUB_ADMIN_USERNAME=admin
HUB_ADMIN_PASSWORD=change-me

# 宿主机端口，和 docker-compose.yml 的端口映射对应
HUB_PORT=26791

# 可选：对外地址前缀；可留空，或填 http://<host>:<端口>
PUBLIC_BASE_URL=

# 可选：留空自动生成并存到数据卷，已有数据后不要再改
CONFIG_ENCRYPTION_KEY=
# 可选：留空自动生成 zh_…，登录后台「设置」页查看
HUB_ACCESS_KEY=
# 可选：SQLite 文件默认 /app/data/zora-hub.sqlite（在 zorahub_appdata 卷）
# HUB_DB_PATH=/app/data/zora-hub.sqlite
```

**按对话答案修改（只改对应的值，不要改动键名）：**

- `HUB_ADMIN_USERNAME`、`HUB_ADMIN_PASSWORD`：用用户给的值；密码不要留 `change-me`。建议只用字母数字和 `@ - _`，避免 `.env` 里 `#`、空格、引号引起解析问题。要生成随机密码可用 `openssl rand -hex 16`，生成后告诉用户保存。
- `HUB_PORT`：改成确认后的端口；`docker-compose.yml` 的端口映射留默认 `${HUB_PORT:-26791}:3000` 即可。
- `PUBLIC_BASE_URL`：用户有公网/反代地址才填，例如 `https://hub.example.com`；否则留空。
- 其他可选值不改；`CONFIG_ENCRYPTION_KEY` 和 `HUB_ACCESS_KEY` 留空会自动生成。
- 已存在旧版 `.env` 里的 `DB_USER` / `DB_PASSWORD` / `DATABASE_URL` / `POSTGRES_*` 已废弃，可删。

写盘（用 heredoc 或等价方式写入确认后的内容），再 `chmod 600 .env`。

然后拉镜像并启动：

```bash
docker compose pull
docker compose up -d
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

- `docker compose ps`：`zorahub-app` 是 Up（SQLite 版只有 app 一个容器，没有 `zorahub-db`）。
- `curl -fsS http://127.0.0.1:$HUB_PORT/health` 返回 `{"status":"ok","service":"zora-hub"}`。
- `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:$HUB_PORT/login` 返回 200。
- `docker compose exec -T app ls -l /app/data/zora-hub.sqlite` 能看到数据库文件。

失败就看 `docker compose logs --tail=150 app`（常见：端口占用、镜像没拉下来、`.env` 没写 HUB_ADMIN_PASSWORD），不要盲目反复重建。

### 第 5 步：收尾报告 + 远程访问

成功后给用户一条简短汇总：

- 管理后台：`http://<主机>:<HUB_PORT>/login` → `/admin`
- 管理员用户名；AI 生成的密码只在私聊里给一次，之后不重复刷屏
- 安装目录、数据卷 `zorahub_zorahub_appdata`、SQLite 文件 `/app/data/zora-hub.sqlite`
- 统一访问 Key：登录后台 →「设置」页查看
- 常用命令：`cd <INSTALL_DIR> && docker compose logs -f app`

用户想从自己电脑访问远程服务器时，不要自己动防火墙。优先给 SSH 端口转发：

```bash
ssh -p <SSH_PORT> -N -L <本地端口>:127.0.0.1:<HUB_PORT> <USER>@<HOST>
```

再打开 `http://127.0.0.1:<本地端口>/login`。要公网访问就提醒用户配 HTTPS 反向代理和鉴权。

## 升级已有安装（同样不需要源码）

1. 进 `INSTALL_DIR` 先 `docker compose ps`，记下当前镜像 `docker compose images`。
2. **先备份 SQLite**（不要 `docker compose down -v`）。用 SQLite 的 `VACUUM INTO` 生成一致快照，例如 `docker compose exec -T app node --input-type=module` 执行：

```js
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/app/data/zora-hub.sqlite');
const out = '/app/data/backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite';
db.exec("VACUUM INTO '" + out + "'");
console.log(out);
```

   拿到输出路径后 `docker cp zorahub-app:<路径> ./zora-hub-backup.sqlite` 留档。
3. `docker compose pull && docker compose up -d`，再按上面的验证清单检查。
4. 从旧 PostgreSQL 版升级：新版使用 SQLite，**不会自动导入旧 PG 数据**；旧 `DB_*` / `DATABASE_URL` / `POSTGRES_*` 可以删。先明确告诉用户并确认；不要删除旧数据卷。

## 常见问题

- **`HUB_ADMIN_PASSWORD` 报错 / 容器退出**：`.env` 没写或 compose 没读到；写好后 `docker compose up -d`。
- **端口已占用**：改 `.env` 的 `HUB_PORT` 后 `docker compose up -d`。
- **登录不了**：`HUB_ADMIN_PASSWORD` 只在空库第一次初始化时生效；之后改它不会改已有管理员密码。不要擅自删库，先问用户。
- **镜像拉不下来 / manifest unknown**：确认服务器能访问 Docker Hub，镜像名是 `pengnanke/zora-hub:latest`；不要改错 tag。
- **数据在哪里**：命名卷 `zorahub_zorahub_appdata` → 容器内 `/app/data/zora-hub.sqlite`。不要 `docker compose down -v`。
- **想从源码构建**：只有源码开发才需要看仓库 README 的「快速部署（传统方式）」，本 Skill 不用下载源码。

## 最终回复模板

```text
Zora Hub 已部署 ✅
- 管理后台：http://<host>:<port>/login
- 管理员：<username> / <你设置的密码>
- 安装目录：<INSTALL_DIR>
- 数据：zorahub_zorahub_appdata 卷 · /app/data/zora-hub.sqlite
- 统一访问 Key：登录后台 →「设置」页查看
- 日志：cd <INSTALL_DIR> && docker compose logs -f app
- 拉取最新镜像更新重启：
  cd <INSTALL_DIR>
  docker compose pull
  docker compose up -d
  curl -fsS http://127.0.0.1:<port>/health
```
