---
name: zora-hub-install
description: 以问答方式帮用户在自己的机器或 Linux 服务器上安装、升级 Zora Hub（SQLite 单容器，默认端口 26791）。本 Skill 自带 docker-compose.yml 和 .env 默认模板，不需要 git clone、不需要下载源码。镜像拉取失败会换多个镜像源重试，成功后打回原 tag 再部署。SSH 信息会一项一项询问（IP/host、端口、用户名、密码或其他登录方式），部署路径会给带品牌标注的编号菜单让用户选（也可以自己写路径）。触发关键词：用户说“部署 zora-hub”“部署 Zora Hub”“帮我装 Zora Hub”“把 Zora Hub 装到服务器上”，或给出本文件/链接并要求照做时使用。要安装 Zora 本身（包括安装时选择一并安装 Hub）请用 zora-install skill，不要用本文件。
---

# 给用户安装 Zora Hub

> **调用条件**：用户要安装或部署的是 **Zora Hub**（例如“部署 zora-hub”“帮我装 Zora Hub”“把 Zora Hub 装到服务器上”），或给出本文件/链接并要求照做时，就加载并执行本 Skill。用户要安装的是 **Zora 本身**（包括“安装 Zora 时顺便装 Hub”）时，改用 `zora-install` skill；它会在安装 Zora 时先问是否一起安装 Hub，并已内置完整的 Hub 安装步骤。

你负责把 Zora Hub 装起来：**先一项一项问清 SSH 信息（host → 端口 → 用户名 → 密码或其他登录方式）**，连上探测后给用户带品牌标注的部署路径编号菜单选择，再按对话答案修改本文自带的 Docker Compose / `.env` 默认模板，写文件、启动、验证。全程用用户的语言，默认中文。

**安装只需要两个文件：`docker-compose.yml` 和 `.env`。** 不需要 `git clone`、不需要下载源码、不需要 Node/PostgreSQL，也不需要 `docker compose build`；镜像按本机架构选择（见下方）。

### 先按本机架构选镜像（必须）

| 主机架构 | 镜像 |
| --- | --- |
| x86_64 / amd64 | `pengnanke/zora-hub:latest` |
| aarch64 / arm64 | `pengnanke/zora-hub-arm:latest` |

```bash
case "$(uname -m)" in
  x86_64|amd64) ZORA_HUB_IMAGE=pengnanke/zora-hub:latest ;;
  aarch64|arm64) ZORA_HUB_IMAGE=pengnanke/zora-hub-arm:latest ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac
export ZORA_HUB_IMAGE
```

下文出现的 `$ZORA_HUB_IMAGE` 都指这个按架构选择的完整镜像引用（含 `:latest`）。`docker compose` 的 `image:` 写 `${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}`，`.env` 写入本机对应的 `ZORA_HUB_IMAGE`。

Zora Hub 是 Zora 的 AI 模型、片源、TMDB 与外部媒体库 Webhook 聚合网关。单容器 + SQLite，默认宿主机端口 **26791**，数据在 Docker 卷 `zorahub_zorahub_appdata` 的 `/app/data/zora-hub.sqlite`。

> 要安装的是 Zora 本身？请用同仓库的 [`zora-install`](../zora-install/SKILL.md)：它会先问是否一并安装 Zora Hub（推荐），并包含下面这套 Hub 安装与验证步骤。本文件用于单独安装 / 升级 Zora Hub。

仓库（只供参考，安装时不用访问）：https://github.com/zoramedia/zora-hub

Zora Hub 采用 MIT 开源许可，可以自行二次开发；尤其是片源适配，可按 Hub 后台「片源」页的《片源开发规范》开发自己的片源连接器。

## 给 AI 的执行须知（先读这）

- 先把整份文档读完再开始；按第 1 → 5 步走，不要跳步。
- 你负责动手：所有命令由你通过 SSH 在目标机上执行，不是让用户照着抄。
- 每次只问一个问题，等用户回答再问下一个；用户已经给了的不要重复问。
- 每一步成功才继续；最后必须全部通过「验证清单」才算成功，再发「最终回复模板」。
- 不需要下载源码 / git clone。真正要写的就是两个文件：`docker-compose.yml` 和 `.env`。
- 下文的 `$INSTALL_DIR`、`$HUB_PORT` 是已确认的值；在同一次 SSH 会话 / 脚本里先设好再用。Docker 需要 sudo 时，给每个 `docker` / `docker compose` 加 `sudo`。

**安装成功的标准**：`docker compose ps` 里 `zorahub-app` 是 Up；`curl -fsS http://127.0.0.1:$HUB_PORT/health` 返回 `{"status":"ok","service":"zora-hub"}`；`/login` 返回 200；容器内 `/app/data/zora-hub.sqlite` 存在。

## 核心纪律

- 只在用户明确授权的主机/账号上操作。不要尝试登录未知主机或扫描别人的网络。
- SSH 密码按用户提供在本次安装里使用，只放在临时环境变量 / 内存中，不写入文件、日志或最终报告；能用 SSH key / agent 就用 key。
- 不猜 SSH 地址、端口、账号。用户没给全就先问。
- 任何破坏性操作先问：删数据卷、`docker compose down -v`、覆盖已有目录、清空数据库、重启生产服务。
- 默认只在本机 127.0.0.1 验证，不自行改防火墙、不自行开公网端口。
- 本文件里的命令是给你执行的，不是让用户照着抄的。

## 交互式流程

### 第 1 步：一项一项问 SSH 信息（不要一次问多个）

**每次只问一个问题，等用户回答后再问下一个。不要发多字段表单，也不要一口气问 IP、端口、用户名、密码。**

按下面顺序一项一项来；用户已经主动给出的项就跳过，不要重复问：

1. 「要部署到哪台服务器？请给我服务器 IP 或 host（本机安装就直接说“本机”）。」
2. 「SSH 端口是多少？（默认 22，直接回车用 22）」
3. 「SSH 用户名是什么？」
4. 「SSH 密码是什么？如果不用密码登录，也可以告诉我 SSH 密钥路径 / ssh-agent / 其他登录方式。」

- 用户发来完整 ssh 命令（如 `ssh -p 2222 user@host`）就直接解析已给的项，然后只问还缺的那一项。
- 用户说装本机：跳过 SSH 问题，接着一项一项问本机路径、管理员账号等。
- 没拿到 host、用户名、登录方式之前，不要猜，也不要先连接。一次只问一个。
- 连接成功后进入第 2 步探测；探测完再把「候选部署路径菜单」给用户选（见第 2 步）。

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

如果用户是本机：直接在本机执行这些探测命令，不用 SSH。先确认 `uname -s` 是 Linux（NAS 也算）；不是就告诉用户本 Skill 只支持 Linux + Docker。如果输出里没有 `docker` 或 `docker compose`，先按第 3 步征得用户同意安装后再继续。

**选择推荐目录的顺序（必须按这个来，最后把推荐结果和理由给用户）：**

1. **先看其他 Docker 容器的数据在哪。** 看上面 `docker inspect` 的 `Mounts.Source`（host bind 路径 / volume 来源）和 `compose_dir`。如果别的容器已经把数据 / 项目放在某个大盘（如 `/data`、`/srv/docker`、`/mnt/data`），沿用这个约定，在同一挂载点下新建 zora-hub 专用目录（例如 `/data/.../zora-hub`）。不要用别的容器正在使用的目录，也不要修改它们。
2. **没有其他容器可参考，就按 `df -hT` 的可用空间挑。** 选 **空闲空间相对最大、并且当前 SSH 用户有写权限** 的挂载点下的目录。例如 `/data` 可用 16G、`/` 只剩 2G，就推荐 `/data/.../zora-hub`，不要因为习惯而选 `/opt/zora-hub`。
3. **权限把关**：目录不存在就用 `mkdir -p` 创建（创建失败就是没权限）；已有别的数据就换一个目录，不要覆盖。不要选 `/tmp`、`/run` 这类重启可能丢的位置。
4. **同时看 Docker 数据根目录的空间**：`DockerRootDir`（通常是 `/var/lib/docker`）所在盘也要有空间（建议至少 1–2GB 以上）。SQLite 命名卷 `zorahub_zorahub_appdata` 实际落在 DockerRootDir 下，**不在** `INSTALL_DIR` 里。若 DockerRootDir 所在盘很小，提醒用户：可以把 compose 的 volume 改成大盘上的 bind 目录，或改 Docker data-root（先问用户，不要擅自改）。
5. 如果已有本 Skill 装的 compose / `zorahub-app` 容器：沿用已有目录（升级），不要装第二套。


#### 常见 NAS 的 Docker 数据目录参考（2026-12 调研，仅作参考）

如果用户提到 NAS 品牌或探测到是 NAS，先看下表，再用 SSH 的 `df -hT` / `ls -ld` 确认实际存在的存储池和写权限。`<N>` 是实际存储池编号（volume1、volume2…），不是让你原样写 `<N>`。各品牌固件版本、存储池编号和用户设置会变，**最终以 `docker info`、`docker inspect` 和实际目录为准；仍优先参考已有 Docker 容器的 `Mounts.Source` / `compose_dir`**。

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

**部署路径让用户自己选。** 探测完后，把候选路径按推荐程度**从上到下**列成编号菜单：每项都注明品牌 / 系统类型（例如「群晖 Synology」「普通 Linux」），最后永远留一项「其他：自己写完整路径」。示例：

> 请选择部署目录（回复序号，或直接写完整路径）：
> 1. ★ 推荐 · 普通 Linux：`/data/home/zora-hub`（`/data` 还有 15GB，有写权限，现有 Docker 容器也在这里）
> 2. 群晖 Synology：`/volume1/docker/zora-hub`
> 3. 威联通 QNAP：`/share/Container/zora-hub`
> 4. 飞牛 fnOS：`/vol1/1000/docker/zora-hub`
> 5. ……
> 12. 其他：请直接写完整路径

- 菜单**从上到下**按推荐顺序排，每项注明品牌 / 系统。按上面的 NAS 目录参考表列出适用品牌；只把实际存在或可创建、可写的路径列为可选，不存在/没权限的要标注原因或不要列。
- 用户回复序号就用该路径；用户直接写完整路径也接受，但先用 `ls -ld` / `mkdir -p` / `df` 验证有写权限、空间够；不行就请用户重选，不要擅自改。
- 选好目录后，**再一项一项问**（仍然每次只问一个，不要一起问）：
  1. 「管理员用户名想用什么？（推荐 `admin`）」
  2. 「管理员密码想设什么？也可以让我生成一个随机强密码。」
  3. 「HUB 端口用默认 26791 吗？被占用的话我会推荐 26792 起的空闲端口。」
- 端口默认 26791；用 `ss -ltn` / `docker ps` 检查占用后再确认。占用就推荐 26792 往后空闲端口（或用户指定）。
- 如果已有 zora-hub 的旧实例，先判断是不是升级；不要直接写文件覆盖。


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

把确认过的值设成 shell 变量，然后建目录、进入目录：

```bash
export INSTALL_DIR=/确认过的/部署路径
export HUB_PORT=26791
mkdir -p "$INSTALL_DIR" && cd "$INSTALL_DIR"
```

- 后面所有 `docker compose ...` 都要在 `$INSTALL_DIR` 里执行（前面先 `cd "$INSTALL_DIR"`）。
- 如果 `docker` 需要 sudo：后面所有 `docker` / `docker compose` 命令都加 `sudo` 前缀。
- 如果 `docker compose version` 报错但 `docker-compose version` 可用，把下文 `docker compose` 换成 `docker-compose`；两者都没有就先装 Compose v2 插件。

写完两个文件后、拉镜像前，先 `docker compose config -q` 验证 compose 语法能过；不通过就修模板 / 值，不要继续。

#### 默认 docker-compose.yml（这就是初始脚本，原样使用）

```yaml
name: zorahub

services:
  app:
    image: ${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}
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

# 按本机架构选择：amd64 用 pengnanke/zora-hub:latest；arm64 改用 pengnanke/zora-hub-arm:latest（不要加引号）
ZORA_HUB_IMAGE=pengnanke/zora-hub:latest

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

#### 拉镜像：多源重试 → 成功后打回原 tag → 再部署

Docker Hub 直连或某个镜像站可能拉不下来。**不要只在 Docker Hub 试一次就放弃**：按下面列表挨个源重试，每个源最多 3 次（间隔 2 秒），直到某次成功。成功后用 `docker tag` 打回原 tag `$ZORA_HUB_IMAGE`，再 `docker compose up -d --pull never` 部署（本地已有原 tag，不再让 compose 去拉网）。

```bash
IMAGE="$ZORA_HUB_IMAGE"
# 先试 Docker Hub 直连，然后依次试镜像源（2026-12-26 在 instabox 上实测过前 14 个能拉）。
# 用户给了自定义镜像源/代理，就把它放到列表前面。
MIRRORS="docker.1ms.run dockerproxy.net docker.m.daocloud.io docker.1panel.dev docker.awsl9527.cn dockerproxy.cool dockerproxy.com docker.lefu.men docker.rimuru.cc docker.gmssh.com docker.sparkcr.cn hub.zstack.dpdns.org docker.mrxn.net hub.rat.dev docker.xuanyuan.me docker.1panel.live free.hubfast.cn docker.jiaxin.site proxy.vvvv.ee"
got=0
for mirror in "" $MIRRORS; do
  if [ -z "$mirror" ]; then src="$IMAGE"; else src="$mirror/$IMAGE"; fi
  for try in 1 2 3; do
    echo "尝试拉取 $src（第 $try 次）"
    if docker pull "$src"; then
      if [ "$src" != "$IMAGE" ]; then docker tag "$src" "$IMAGE"; fi
      got=1
      break 2
    fi
    sleep 2
  done
done
if [ "$got" != 1 ]; then echo '所有镜像源都没拉下来，请让用户提供可用镜像源/代理'; exit 1; fi
docker image inspect "$IMAGE" >/dev/null
docker compose up -d --pull never
```

- 镜像源拉到的是同一个 Docker Hub 镜像；**打回 `$ZORA_HUB_IMAGE` 后 compose 的 `image:` 不用改**。`docker tag` 不复制层，只增加一个本地名字。
- 如果某个源要求 `<mirror>/docker.io/$ZORA_HUB_IMAGE` 这种带 `docker.io/` 的写法，也试一下；成功后同样 `docker tag` 回 `$ZORA_HUB_IMAGE`。
- 有些源可能限中国大陆、要登录或已失效；某个失败就继续下一个，不要停。全失败就把错误告诉用户，问是否有可用镜像源/代理。
- 某个源 2 分钟没反应就用 Ctrl-C 中断换下一个源（有 `timeout` 命令时可包一层 `timeout 180 docker pull ...`），不要无限等。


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
- 想自行二次开发？Zora Hub 是 MIT 开源项目，尤其适合按《片源开发规范》适配自己的片源：https://github.com/zoramedia/zora-hub

用户想从自己电脑访问远程服务器时，不要自己动防火墙。优先给 SSH 端口转发：

```bash
ssh -p <SSH_PORT> -N -L <本地端口>:127.0.0.1:<HUB_PORT> <USER>@<HOST>
```

再打开 `http://127.0.0.1:<本地端口>/login`。要公网访问就提醒用户配 HTTPS 反向代理和鉴权。

## 升级已有安装（同样不需要源码）

> **镜像分架构后的迁移**：ARM64 旧安装的 compose 若仍是 `image: pengnanke/zora-hub:latest`，需要先改成 `${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}`，并在 `.env` 写 `ZORA_HUB_IMAGE=pengnanke/zora-hub-arm:latest`（amd64 写 `pengnanke/zora-hub:latest`）。改完再按下面步骤更新；不要重建数据卷。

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
3. 按第 4 步的「多源重试拉镜像 → 成功后 `docker tag` 回 `$ZORA_HUB_IMAGE` → `docker compose up -d --pull never`」更新，再按上面的验证清单检查。
4. 从旧 PostgreSQL 版升级：新版使用 SQLite，**不会自动导入旧 PG 数据**；旧 `DB_*` / `DATABASE_URL` / `POSTGRES_*` 可以删。先明确告诉用户并确认；不要删除旧数据卷。

## 常见问题

- **`HUB_ADMIN_PASSWORD` 报错 / 容器退出**：`.env` 没写或 compose 没读到；写好后 `docker compose up -d`。
- **端口已占用**：改 `.env` 的 `HUB_PORT` 后 `docker compose up -d`。
- **登录不了**：`HUB_ADMIN_PASSWORD` 只在空库第一次初始化时生效；之后改它不会改已有管理员密码。不要擅自删库，先问用户。
- **镜像拉不下来 / manifest unknown / timeout**：不要直接放弃，按第 4 步的源列表换多个镜像源重试（每个源最多 3 次），成功后 `docker tag` 回 `$ZORA_HUB_IMAGE`，再 `docker compose up -d --pull never`。全部失败才问用户要镜像源/代理；不要改 compose 的 image 名。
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
- 想自行二次开发 / 适配自己的片源？Zora Hub 是 MIT 开源项目：https://github.com/zoramedia/zora-hub
- 拉取最新镜像更新重启：
  cd <INSTALL_DIR>
  docker compose pull   # 失败就按本 skill 的多源重试，成功后 docker tag 回 $ZORA_HUB_IMAGE
  docker compose up -d
  curl -fsS http://127.0.0.1:<port>/health
```
