---
name: zora-install
description: >-
  以问答方式帮用户在自己的 Linux 机器或 NAS 上安装、升级 Zora（私人影院，Docker Compose，默认端口 3000）。
  本 Skill 自带远程镜像版 docker-compose.yml 和 .env 默认模板：不需要源码、git clone 或本地构建，
  按本机架构直接拉取对应的 Zora Web 镜像（amd64: pengnanke/zora-web，arm64: pengnanke/zora-web-arm）、pengnanke/zora-media-updater 和 postgres 的远程镜像。
  安装时会先问用户是否一并安装 Zora Hub 聚合网关（推荐）；如选一起安装，还会让用户选择 Hub **标准版**（约 69MB 下载）或 **Chromium sidecar（增强）**（合计约 500MB，首次安装更久，SeedHub 搜索需要它）。选一起安装时脚本会先部署 Hub，再把地址、统一访问 Key 和三个开关自动写入 Zora。完成后确认开箱即可用，不再让用户手填。
  SSH 信息会一项一项询问（IP/host、端口、用户名、密码或其他登录方式），部署路径会给带品牌标注的编号菜单让用户选。
  触发关键词：「安装 Zora」「部署 Zora」「把 Zora 装到服务器」「装个 Zora」「帮我安装 Zora」；给出本文件/链接并要求照做时也使用。
---

# 给用户安装 Zora

> **调用条件**：用户说「安装 Zora」「部署 Zora」「把 Zora 装到服务器」「帮我部署 Zora」，或给出本文件/链接要求照做时，就应加载并执行本 Skill。按本文流程先问是否安装 Zora Hub，再问 SSH 账号密码，不要跳步。

## AI 部署速查卡（先读这一小块）

- **必问（没答案别开始）**：部署到哪台机器？本机终端，还是 SSH（host / 端口 / 用户名 / 登录方式）？按第 2 步逐项问，不要一口气表单式追问；用户已给的不要重复问。
- **带默认的偏好（用推荐值，但等用户点头）**：要不要一起安装 Zora Hub？（推荐：一起装）；部署目录/端口（探测后给编号菜单）；网盘、AI 模型、通知等可选配置都可以跳过，以后再补。
- **首选执行**：照本文用同一仓库的 install.sh 一键路径执行，不再手写 compose；失败时按故障表继续排查，不要猜着重跑或虚报成功。
- **最后必须输出**：① 成功或失败；② Zora 地址、访问密码；③ **安装记录文件完整路径**（含密码，请勿公开）和更新说明路径；④ Hub 是否已安装/已自动接入；⑤ 以后更新方法（Zora 页面检查更新，updater / Hub 用 update.sh）。**若没选 Hub，也要告诉用户：以后运行 update.sh 可以补装，脚本会检测并给出安装选项，装好自动接入 Zora。**
- 用户没选 Hub 时，不需要让用户自己去「聚合网关」手填；这正是 update.sh 补装会完成的事。

你负责把 Zora 装起来：**先问用户是否一起安装 Zora Hub 聚合网关（推荐）**，再一项一项问清 SSH 信息，连上探测后给带品牌标注的部署路径编号菜单选择。**最省事且最可靠的是直接运行同仓库的 install.sh**：它会按「先 Hub、后 Zora」顺序部署并把 Hub 地址、统一访问 Key、模型组 v1 与三个开关写进 Zora 的 .env，同时把 update.sh 存到安装目录。最后确认聚合网关已自动配置好（或只装 Zora 时说明以后接入方式）。全程用用户的语言，默认中文。

> **第二种方式：终端脚本。** 用户如果不在 AI 对话里，也可以直接在 Linux 终端运行同目录的 [`install.sh`](./install.sh)：
>
> ```bash
> bash -c "$(curl -sSLf https://pay.zoramedia.top/skills/zora-install/install.sh)"
> ```
>
> 脚本会交互询问同样的问题并自动完成安装。用户是把本文件交给 AI 时，继续按本文执行。

**安装只需要两个文件：`docker-compose.yml` 和 `.env`。** 不需要 `git clone`、不需要下载 Zora 源码、不需要 Node/PostgreSQL/本地构建，也不要执行 `docker compose build`。本 Skill 只拉远程镜像：

| 服务 | 默认远程镜像 | 作用 |
| --- | --- | --- |
| `web` | `$ZORA_WEB_IMAGE`（amd64=`pengnanke/zora-web:latest`；arm64=`pengnanke/zora-web-arm:latest`） | Zora Web 和进程内 worker；容器内 3000，宿主机默认 `3000` |
| `postgres` | `postgres:16-alpine` | Zora 数据库；不映射宿主机端口 |
| `updater` | `pengnanke/zora-media-updater:latest` | 一键更新助手，以及远程访问等辅助功能；不映射宿主机端口。它挂载 `docker.sock`、安装目录和 `updater-state` 卷 |

- Zora Web 镜像按 CPU 架构分仓库发布：`x86_64` / `amd64` 用 `pengnanke/zora-web:latest`，`aarch64` / `arm64` 用 `pengnanke/zora-web-arm:latest`；不再是一个多架构 manifest。ARMv7（`armv7l`）不支持，要如实告诉用户，不要改成源码构建。
- 可选 **Zora Hub**：独立安装，amd64 镜像 `pengnanke/zora-hub:latest`、arm64 镜像 `pengnanke/zora-hub-arm:latest`，宿主机默认端口 **26791**，单容器 + SQLite，数据卷 `zorahub_zorahub_appdata`。本次 Skill 会问用户是否一起装（**推荐**）；不装 Hub 时 Zora 本机配置照常可用。
- **Zora Hub 可自行二次开发**：它是 MIT 开源项目，源码在 https://github.com/zoramedia/zora-hub 。尤其是片源适配，可以按 Hub 后台「片源」页的《片源开发规范》开发自己的片源连接器。
- 数据卷（项目名 `zora`）：`zora_pgdata`（Postgres）、`zora_zora-data`（应用数据，容器内 `/app/data`）、`zora_updater-state`（更新状态）。不要随手 `docker compose down -v`。

### 先按本机架构选对镜像（必须）

```bash
case "$(uname -m)" in
  x86_64|amd64) ZORA_WEB_IMAGE_REPO=pengnanke/zora-web; ZORA_HUB_IMAGE_REPO=pengnanke/zora-hub ;;
  aarch64|arm64) ZORA_WEB_IMAGE_REPO=pengnanke/zora-web-arm; ZORA_HUB_IMAGE_REPO=pengnanke/zora-hub-arm ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac
export ZORA_WEB_IMAGE="$ZORA_WEB_IMAGE_REPO:latest"
export ZORA_HUB_IMAGE="$ZORA_HUB_IMAGE_REPO:latest"
export ZORA_UPDATER_IMAGE=pengnanke/zora-media-updater:latest
```

- 本文后面出现的 `$ZORA_WEB_IMAGE`、`$ZORA_WEB_IMAGE_REPO`、`$ZORA_HUB_IMAGE` 都是这里按 CPU 架构选出来的值；amd64 和 arm64 的仓库不能混用。
- 更新助手 `pengnanke/zora-media-updater:latest` 仍是多架构镜像；`ZORA_WEB_IMAGE_REPO` 会交给 updater 选择同一个架构的 Web 仓库。
  - 更新助手由 zora 仓库的 `.github/workflows/build-zora-updater.yml` 单独构建（改动 `updater/` 后 Actions 手动运行，或推 `updater-YYYYMMDD` tag，不跟 `build-*` 的 web 发布）；一键安装 / update.sh 用的是同一个多架构 tag，无需按架构改 `ZORA_UPDATER_IMAGE`。

## 给 AI 的执行须知（先读这）

- 先把整份文档读完再开始；按第 1 → 7 步走，不要跳步。
- **第一件事是询问用户是否一起安装 Zora Hub（推荐）**，见第 1 步。必须让用户明确回答；不要擅自帮用户选，也不要问完就忘。
- 你负责动手：所有命令由你通过 SSH 在目标机上执行，不是让用户照着抄。
- 每次只问一个问题，等用户回答再问下一个；用户已经给了的不要重复问。
- 每一步成功才继续；最后必须全部通过「验证清单」才算成功，再发「最终回复模板」。
- **不要下载源码、不要 clone、不要 build、不要访问源码仓库。** 真正要写的就是两个文件：`docker-compose.yml` 和 `.env`。
- 下文的 `$INSTALL_DIR`、`$WEB_PORT`、`$HUB_INSTALL_DIR`、`$HUB_PORT`、`$ZORA_ACCESS_PASSWORD` 等都是已确认的值；在同一次 SSH 会话 / 脚本里先设好再用。Docker 需要 sudo 时，给每个 `docker` / `docker compose` / 写文件 / 建目录命令加 `sudo`。
- **不能漏发聚合网关状态**：选一起安装时告知已经自动配置好（Hub 地址、统一 Key、三个开关都已写入 Zora）；只装 Zora 时按第 7 步说明以后接入方式。不要引导用户重复手填已经自动写入的值。

**安装成功的标准**：`docker compose ps -a` 里 `web` 为 running/healthy、`postgres` 为 healthy、`updater` 为 running；`curl -fsS http://127.0.0.1:$WEB_PORT/api/health` 返回 `{"status":"ok"}`；`/login` 返回 200；`/api/auth/bootstrap` 返回 200（按用户意愿设好密码后 `passwordSet:true`）；Postgres 可接受连接；`/app/data` 挂载存在。若选了 Hub，还要通过第 6 步的 Hub 验证清单。

## 核心纪律

- 只在用户明确授权的主机/账号上操作。不要尝试登录未知主机或扫描别人的网络。
- SSH 密码按用户提供在本次安装里使用，只放在临时环境变量 / 内存中，不写入文件、日志或最终报告；能用 SSH key / agent 就用 key。
- 不猜 SSH 地址、端口、账号。用户没给全就先问。
- 任何破坏性操作先问：删数据卷、`docker compose down -v`、覆盖已有目录、清空数据库、重启生产服务。
- 默认只在本机 127.0.0.1 验证，不自行改防火墙、不自行开公网端口。不要把 Hub 管理后台或 Zora 管理端口无密码暴露到公网。
- 本文件里的命令是给你执行的，不是让用户照着抄的。
- 不打印 / 不写入日志或最终报告：SSH 密码、统一访问 Key、`/updater-state/token`、用户明确说不要复述的密码。由你生成的 Zora 访问密码只在最终私聊回复里给一次。
- `updater` 为了“无源码一键更新”会挂载 `/var/run/docker.sock`（等于 Docker 权限），这是本 Skill 默认的远程镜像部署方式；它不映射宿主机端口。用户问起时要说明这一点；不要把它暴露到公网。
- 如果用户本机是 Windows/macOS 而没有 Linux + Docker 环境：告诉用户本 Skill 只支持 Linux + Docker（NAS 也算）；可以改用一台 Linux 主机 / 虚拟机。


> **2026-12-31 起：** 一键脚本的顺序是**先部署 Zora Hub，再部署 Zora**，然后自动把 Hub 地址、统一访问 Key、模型组 `v1` 和模型/TMDB/片源的三个开关写入 Zora 的 `.env`。选一起安装时不需要再手工填「聚合网关」。脚本还会下载 `update.sh` 到安装目录，供以后手动更新 updater 和 Hub；Zora Web 自己在页面里点检查更新。详细更新说明见 `UPGRADE.md`。下面的手工流程如与脚本不一致，以 `install.sh` 行为为准。

## 第 1 步：先问是否一起安装 Zora Hub（推荐）

**在问 SSH 信息之前，先只问这一个问题，等用户回答：**

> 这次要一起安装 **Zora Hub 聚合网关** 吗？**推荐一起安装**：一个统一访问 Key 就能管理模型、片源、TMDB 和外部库 Webhook，模型和 TMDB 优先走 Hub（Hub 没配置或失败时自动回退本机），片源同时使用 Hub 与 Zora 本机配置；不接 Hub 也能完整使用。
>
> 1. ★ 推荐：一起安装 Zora Hub（同一台服务器，默认端口 26791）
> 2. 只安装 Zora（以后想用聚合网关再单独装 Hub）

- 用户选 1：记下 `INSTALL_HUB=yes`，还要让用户选 Hub 版本（见下），后面走第 6 步。用户选 2 或说“以后再说”：记 `INSTALL_HUB=no`，跳过第 6 步。
- 用户回答含糊：只重问这一个问题，不要自己默认。
- 推荐归推荐，**必须让用户本人选**。不要一口气再说 SSH 问题。

**当用户选一起安装 Hub 时，再问一次版本（只问这一个）：**

> Zora Hub 要 **标准版** 还是 **Chromium sidecar（增强）**？
> 1. ★ 标准版：约 **69MB** 下载，安装较快；不包含 SeedHub 浏览器验证。
> 2. Chromium sidecar（增强）：标准版 + Chromium 浏览器助手，合计约 **500MB** 下载（额外约 430MB）；**首次安装更久**，支持 SeedHub 搜索。

- 标准版记 `ZORA_HUB_VARIANT=standard`，增强版记 `ZORA_HUB_VARIANT=chromium`。之后仍可用 `bash <INSTALL_DIR>/update.sh hub-chrom` 从标准版升级为 Chromium sidecar（增强）。
- 用户没回答版本就不要替用户默认，必须让用户本人选；用户已明确指定版本则跳过此问。

## 第 2 步：一项一项问 SSH 信息（不要一次问多个）

**每次只问一个问题，等用户回答后再问下一个。不要发多字段表单，也不要一口气问 IP、端口、用户名、密码。**

按下面顺序一项一项来；用户已经主动给出的项就跳过，不要重复问：

1. 「要部署到哪台服务器？请给我服务器 IP 或 host（本机安装就直接说“本机”）。」
2. 「SSH 端口是多少？（默认 22，直接回车用 22）」
3. 「SSH 用户名是什么？」
4. 「SSH 密码是什么？如果不用密码登录，也可以告诉我 SSH 密钥路径 / ssh-agent / 其他登录方式。」

- 用户发来完整 ssh 命令（如 `ssh -p 2222 user@host`）就直接解析已给的项，然后只问还缺的那一项。
- 用户说装本机：跳过 SSH 问题，接着一项一项问本机路径、访问密码等。
- 没拿到 host、用户名、登录方式之前，不要猜，也不要先连接。一次只问一个。
- 连接成功后进入第 3 步探测；探测完再把带品牌标注的候选路径菜单给用户选。

## 第 3 步：探测环境，按「空间 + 已有容器参考 + 权限」给推荐路径

拿到 SSH 地址、端口、用户名和密码（或其他登录方式）后，用非交互方式连接并执行只读探测：例如 `sshpass -e ssh -p <PORT> <USER>@<HOST>` 或 Python paramiko；密码放临时环境变量，不写进命令行历史、文件或日志。也可以直接用已配置的 SSH key。密码登录失败就如实告诉用户，不要反复乱试。sudo 只在需要时用。

```bash
id -un; uname -s; uname -m
command -v docker && docker --version; docker compose version
docker info --format 'ServerVersion={{.ServerVersion}} DockerRootDir={{.DockerRootDir}} Architecture={{.Architecture}}'
df -hT
df -hT / /opt /data "$HOME" "$(docker info --format '{{.DockerRootDir}}')" 2>/dev/null
ls -ld /opt /data "$HOME" 2>/dev/null
ss -ltn 2>/dev/null | grep -E ':(3000|26791)\b' || true
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Ports}}' | head -30
docker inspect $(docker ps -aq | head -30) --format '{{.Name}} | {{range .Mounts}}{{.Type}}:{{.Source}} => {{.Destination}} {{end}} | compose_dir={{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null | head -40
docker system df 2>/dev/null | head -20
```

**判定环境：**

- 如果用户是本机：直接在本机执行这些探测命令，不用 SSH。先确认 `uname -s` 是 Linux。不是 Linux 就告诉用户本 Skill 只支持 Linux + Docker；不要硬装。
- **架构门槛**：`uname -m` 必须是 `x86_64` / `amd64` 或 `aarch64` / `arm64`（arm64/v8）。`armv7l` 等其他架构直接停下，告诉用户目前只支持 linux/amd64 和 linux/arm64 远程镜像。
- 需要 Docker Engine + Docker Compose v2。若输出里没有 `docker` 或 `docker compose`，或 daemon 没跑，先按下面的「Docker 缺失」处理，用户同意后再装。
- 若 `docker` 报 permission denied：后续改成 `sudo docker compose ...` / `sudo docker ...`。

### Docker 缺失时（先征得用户同意）

- 需要 Docker Engine + Docker Compose v2。如果 `docker` 不存在或 daemon 没跑：**先告诉用户并征得同意**再安装。Debian/Ubuntu 可用 Docker 官方安装脚本（或按官方文档）：

```bash
curl -fsSL https://get.docker.com | sh   # 仅在用户同意后
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"          # 需要重新登录或用 sudo docker
```

- 其他发行版按官方文档；不要乱用包管理器。没有 sudo、装不了 Docker：如实告诉用户标准安装需要 Docker，不要假装装好了。
- 如果 `docker compose version` 报错但 `docker-compose version` 可用，下文 `docker compose` 换成 `docker-compose`；两者都没有就先装 Compose v2 插件。

### 选择推荐目录的顺序（必须按这个来，最后把推荐结果和理由给用户）

1. **先看其他 Docker 容器的数据在哪。** 看上面 `docker inspect` 的 `Mounts.Source`（host bind 路径 / volume 来源）和 `compose_dir`。如果别的容器已经把数据 / 项目放在某个大盘（如 `/data`、`/srv/docker`、`/mnt/data`），沿用这个约定，在同一挂载点下新建 Zora 专用目录（例如 `/data/.../zora`）。不要用别的容器正在使用的目录，也不要修改它们。
2. **没有其他容器可参考，就按 `df -hT` 的可用空间挑。** 选 **空闲空间相对最大、并且当前 SSH 用户有写权限** 的挂载点下的目录。例如 `/data` 可用 16G、`/` 只剩 2G，就推荐 `/data/.../zora`，不要因为习惯而选 `/opt/zora`。
3. **权限把关**：目录不存在就用 `mkdir -p` 创建（创建失败就是没权限）；已有别的数据就换一个目录，不要覆盖。不要选 `/tmp`、`/run` 这类重启可能丢的位置。
4. **同时看 Docker 数据根目录的空间**：`DockerRootDir`（通常 `/var/lib/docker`）所在盘也要有空间。`zora_pgdata` 命名卷实际落在 DockerRootDir 下，**不在** `INSTALL_DIR` 里。若 DockerRootDir 所在盘很小，提醒用户：可以把 compose 的 volume 改成大盘上的 bind 目录，或改 Docker data-root（先问用户，不要擅自改）。
5. 如果已有 Zora 的 compose / `zora-web` 容器：沿用已有目录（升级），不要装第二套。**不要覆盖已有 `.env`。**
6. 可用空间建议至少 **4GB**（三个镜像 + 数据库；媒体文件仍在网盘，不存这里）。

#### 常见 NAS 的 Docker 数据目录参考（2026-12 调研，仅作参考）

如果用户提到 NAS 品牌或探测到是 NAS，先看下表，再用 SSH 的 `df -hT` / `ls -ld` 确认实际存在的存储池和写权限。`<N>` 是实际存储池编号（volume1、volume2…），不是让你原样写 `<N>`。各品牌固件版本、存储池编号和用户设置会变，**最终以 `docker info`、`docker inspect` 和实际目录为准；仍优先参考已有 Docker 容器的 `Mounts.Source` / `compose_dir`**。

| NAS 品牌 | 常见 Docker / Compose 数据目录（参考） | 推荐做法 |
| --- | --- | --- |
| 群晖 Synology | `/volume<N>/docker/<project>`（DSM Container Manager 的 docker 共享文件夹）；DockerRootDir 常见 `/volume<N>/@docker` | 用 `/volume1/docker/zora`（先确认哪个 volume 可用） |
| 威联通 QNAP | `/share/Container/<project>`（Container Station 的共享文件夹，文件管理器可见）；物理位置在 `/share/CACHEDEV<N>_DATA/...`，Docker root 常见 `/share/CACHEDEV1_DATA/.qpkg/container-station` | 用 `/share/Container/zora` |
| 华芸 ASUSTOR | `/volume<N>/Docker/<project>`（Docker 共享文件夹，D 大写） | 用 `/volume1/Docker/zora` |
| 铁威马 TerraMaster | TOS 6 常见 `/Volume<N>/docker/<project>`；TOS 5 可能是 `/Volume<N>/User/docker/<project>`；官方 App 数据在 `/Volume<N>/DockerAppData/<appid>/` | 先 `ls /Volume*` 看实际目录，通常 `/Volume1/docker/zora` |
| 绿联 UGREEN（UGOS Pro） | `/volume<N>/docker/<project>`（官方示例 `/volume1/docker/memos`）；旧版另有 `.ugreen_nas` 路径 | 用 `/volume1/docker/zora` |
| 飞牛 fnOS | `/vol<N>/<用户ID>/docker/<project>`，首个用户通常是 `1000`；Docker data-root 常见 `/vol1/docker`（系统目录，别放项目） | 用 `/vol1/1000/docker/zora`，先确认 `ls -ld /vol1/1000` |
| CasaOS / ZimaOS | `/DATA/AppData/<app>`（ZimaOS 可重定向 AppData，用 `readlink -f /DATA/AppData` 看真实位置） | 用 `/DATA/AppData/zora` |
| Unraid | `/mnt/user/appdata/<app>`（appdata 共享）；也可能在 `/mnt/cache/...` 或 `/mnt/disk*/...` | 用 `/mnt/user/appdata/zora` |
| TrueNAS SCALE | 数据池在 `/mnt/<pool>/`；新版 Docker 应用在隐藏的 `/mnt/.ix-apps`，旧版在 `/mnt/<pool>/ix-applications`，**不要直接往这些系统目录写** | 在 `/mnt/<pool>/apps/zora` 建 dataset（或用户已有的 apps 目录）；用 `zfs list` / `df -hT` 确认 |
| 万由 U-NAS | `/mnt/unas/data/docker/<project>` | 用 `/mnt/unas/data/docker/zora` |
| 极空间 | 与版本、存储池、手机号相关（社区见 `/tmp/zfsv3/sata*/<手机号>/data/docker/<project>`），不固定 | 不要写死；用 `docker inspect` 看现有 Docker 目录，或让用户在 UI 新建后给路径 |

- 表中 `volume1` / `vol1` / `Volume1` 只是常见示例：先 `ls -d /volume* /vol* /Volume* /share/* /mnt/* 2>/dev/null` 和 `df -hT` 找实际存在的池，选空闲空间大、当前 SSH 用户可写的那个。
- **不要把部署文件放进 DockerRootDir 这类系统目录**（如 `/volume1/@docker`、`/share/CACHEDEV1_DATA/.qpkg/container-station`、`/vol1/docker`）；数据库相关命名卷（`zora_pgdata`、`zora_zora-data`）已由 Docker 管理。
- 用户说“其他品牌 / 不知道品牌”就别猜，回到上面的通用方法看 `df -hT` 和 `docker inspect`。有些 NAS 默认关闭 SSH：告诉用户在 NAS 设置里开启 SSH 后再继续，或让用户提供可用的登录方式/控制台。
- 参考来源（2026-12-26 查询）：[社区 NAS 路径说明](https://github.com/kwebi/nas-compose/blob/main/volumes.md)、[Synology Container Manager 官方文章](https://kb.synology.com/en-au/insights/Use_Container_Manager_to_run_web_app)、[Unraid 官方文档](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/)、[TerraMaster 开发者文档](https://help.terra-master.com/cn/developer/development-docs/permission-model)、[UGREEN 官方示例](https://ai.ugreen.com/blogs/how-to/install-memos-ugreen-nas)、[TrueNAS 论坛说明](https://forums.truenas.com/t/mnt-ix-apps-vs-mnt-pool-ix-applications/55851)、[ZimaOS 文档](https://shop.zimaspace.com/pages/zimaos-docker-app-paths-plex-host-container-volumes)。


**一键安装脚本的默认值：** `/vol1` 存在且可写时，`install.sh` 默认 Zora 部署目录为 `/vol1/zora`（Hub 同级默认 `/vol1/zora-hub`）；否则回退 `$HOME/zora`。可用 `ZORA_INSTALL_DIR` 覆盖；以脚本提示为准。

**兜底推荐（只用于还没探测到更好选择时）：** root 且 `/opt` 可写 → `/opt/zora`；普通用户且有可写 `/data` → `/data/home/zora`；只有 home 可写 → `$HOME/zora`。但 **要先看磁盘空间，不要只凭「root 就放 /opt」**。

### 给部署路径编号菜单

探测完后，把候选路径按推荐程度**从上到下**列成编号菜单：每项都注明品牌 / 系统类型（例如「群晖 Synology」「普通 Linux」），最后永远留一项「其他：自己写完整路径」。示例：

> 请选择 Zora 的部署目录（回复序号，或直接写完整路径）：
> 1. ★ 推荐 · 普通 Linux：`/data/home/zora`（`/data` 还有 15GB，有写权限，现有 Docker 容器也在这里）
> 2. 群晖 Synology：`/volume1/docker/zora`
> 3. 威联通 QNAP：`/share/Container/zora`
> 4. 飞牛 fnOS：`/vol1/1000/docker/zora`
> 5. 其他：请直接写完整路径

- 菜单**从上到下**按推荐顺序排，每项注明品牌 / 系统。只把实际存在或可创建、可写的路径列为可选，不存在 / 没权限的要标注原因或不要列。
- 用户回复序号就用该路径；用户直接写完整路径也接受，但先用 `ls -ld` / `mkdir -p` / `df` 验证有写权限、空间够；不行就请用户重选，不要擅自改。
- 如果第 1 步选了安装 Hub：也用同样的规则给 Hub 一个候选路径编号菜单，项目名写 `zora-hub`；**推荐放在 `$(dirname "$INSTALL_DIR")/zora-hub`（Zora 的同级目录）**，但不能和 Zora 的 `INSTALL_DIR` 相同。


## 第 4 步：收集 Zora（以及 Hub）的值

路径选好后，**仍然每次只问一个**；用户已给出的项不要重复问：

1. 「Zora 的访问密码想设什么？至少 6 位；用字母、数字和 `@ - _ .` 最省事。也可以让我生成一个随机强密码。」
2. 「Zora 的 Web 端口用默认 3000 吗？被占用的话我会推荐 3001 起第一个空闲端口。」
3. 仅当用户选了安装 Hub：「Zora Hub 的管理员用户名想用什么？（推荐 `admin`）」
4. 仅当用户选了安装 Hub：「Zora Hub 管理员密码想设什么？也可以让我生成随机强密码。」
5. 仅当用户选了安装 Hub：「Zora Hub 端口用默认 26791 吗？被占用的话我会推荐 26792 起第一个空闲端口。」
6. 仅当用户选了安装 Hub：「Zora Hub 的部署目录用哪一个？」（用第 3 步的候选菜单 / 确认推荐的同级目录）

- 端口用 `ss -ltn` / `docker ps` 检查占用；**`WEB_PORT` 不能等于 `HUB_PORT`**。如果 3000 被占用，推荐 3001 起空闲端口；如果 26791 被占用，推荐 26792 起空闲端口（或用户指定）。
- Zora 访问密码至少 6 位。建议只用字母、数字和 `@ - _ .`：下文自动设密脚本用 `printf` 直接拼 JSON，含双引号、反斜杠或换行的密码会出问题。如果用户给了别的字符，就用 Python/Node 正确做 JSON 转义，或请用户换一个。
- 需要生成密码可用 `openssl rand -hex 16`（生成 32 位十六进制），也可以 `LC_ALL=C tr -dc "A-Za-z0-9" </dev/urandom | head -c 24; echo`。把值只放在临时的 `$ZORA_ACCESS_PASSWORD` / `$HUB_ADMIN_PASSWORD` 变量里；**不要写进 `.env`、文件或日志，也不要 echo 到日志**。
- 用户想先不设 Zora 访问密码也可以：跳过设密步骤，最后提醒「首次设密只能在局域网/SSH 隧道打开的页面完成」。但要在最终回复里说明尚未设置。
- 如果已有 Zora 旧实例：先判断是不是升级，不要直接写文件覆盖；见「升级已有安装」。

## 第 5 步：写 Zora 配置 → 拉远程镜像 → 启动 → 验证

### 5.1 建目录和设变量

```bash
export INSTALL_DIR=/确认过的/zora目录
export WEB_PORT=3000
export ZORA_ACCESS_PASSWORD=用户给的或你生成的访问密码
export ZORA_WEB_IMAGE="${ZORA_WEB_IMAGE_REPO}:latest"
export ZORA_WEB_IMAGE_REPO="$ZORA_WEB_IMAGE_REPO"
export ZORA_HUB_IMAGE="${ZORA_HUB_IMAGE_REPO}:latest"
export ZORA_UPDATER_IMAGE=pengnanke/zora-media-updater:latest
mkdir -p "$INSTALL_DIR" && cd "$INSTALL_DIR"
```

- 后面所有 `docker compose ...` 都要在 `$INSTALL_DIR` 里执行。另开 SSH 会话时，先重新 export 这些变量并 `cd "$INSTALL_DIR"`。
- 如果 `$INSTALL_DIR` 已经有 `docker-compose.yml` 或 `.env`：不要覆盖。先 `docker compose ps` 判断是不是已有的 Zora 安装；是就转升级。不是就换一个目录。
- 如果 Docker 需要 sudo，后面的 `docker` / `docker compose` 都加 `sudo`。

### 5.2 默认 docker-compose.yml（原样写这个远程镜像版，不要加 build:）

```yaml
name: zora

x-default-logging: &default-logging
  driver: json-file
  options:
    max-size: "10m"
    max-file: "3"

services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: zora
      POSTGRES_USER: zora
      POSTGRES_PASSWORD: zora
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U zora -d zora"]
      interval: 5s
      timeout: 3s
      retries: 12
    logging: *default-logging

  web:
    image: ${ZORA_WEB_IMAGE:-pengnanke/zora-web:latest}
    container_name: zora-web
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      ZORA_POSTGRES_URL: postgres://zora:zora@postgres:5432/zora
      ZORA_SEARCH_PROVIDER: tmdb
      ZORA_WORKFLOW_ADAPTER: connector
      ZORA_EXA_MCP: ${ZORA_EXA_MCP:-0}
      ZORA_STORAGE_ADAPTER: "115"
      ZORA_AGENT_ADAPTER: vercel-ai
      ZORA_DEMO_SEED: "0"
      ZORA_DATA_DIR: /app/data
      ZORA_REMOTE_ACCESS: ${ZORA_REMOTE_ACCESS:-1}
      ZORA_TAILNET: ${ZORA_TAILNET:-1}
      TUNNEL_TOKEN: ${TUNNEL_TOKEN:-}
      ZORA_UPDATER_URL: http://updater:8787
    env_file:
      - path: .env
        required: false
    volumes:
      - updater-state:/updater-state:ro
      - zora-data:/app/data
    ports:
      - "${WEB_PORT:-3000}:3000"
    healthcheck:
      test:
        - CMD-SHELL
        - node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 40s
    logging: *default-logging

  updater:
    image: ${ZORA_UPDATER_IMAGE:-pengnanke/zora-media-updater:latest}
    container_name: zora-updater
    restart: unless-stopped
    environment:
      UPDATER_WEB_BASE: http://web:3000
      UPDATER_REPO_DIR: /repo
      UPDATER_STATE_DIR: /state
      UPDATER_WEB_IMAGE_REPO: ${ZORA_WEB_IMAGE_REPO:-}
      UPDATER_HTTPS_PROXY: ${HTTPS_PROXY:-}
      UPDATER_HTTP_PROXY: ${HTTP_PROXY:-}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - .:/repo
      - updater-state:/state
    logging: *default-logging

volumes:
  pgdata:
  updater-state:
  zora-data:
```

说明：`image: ${ZORA_WEB_IMAGE:-...}` 必须保留这个变量写法——一键更新助手会改写 `.env` 的 `ZORA_WEB_IMAGE` 并只重建 `web`。`updater` 挂载 `/var/run/docker.sock` 和当前目录，不映射宿主机端口。

### 5.3 默认 .env（写出后按对话答案改端口）

```dotenv
# 远程镜像（不要加引号；更新助手的脚本会改写 ZORA_WEB_IMAGE，保持这种写法）
# 按本机架构选：amd64 用第一组，arm64 用第二组（注释掉 amd64 那组即可）
ZORA_WEB_IMAGE=pengnanke/zora-web:latest
ZORA_WEB_IMAGE_REPO=pengnanke/zora-web
# ARM64: ZORA_WEB_IMAGE=pengnanke/zora-web-arm:latest
# ARM64: ZORA_WEB_IMAGE_REPO=pengnanke/zora-web-arm
ZORA_UPDATER_IMAGE=pengnanke/zora-media-updater:latest

# 宿主机 Web 端口，不要与 Zora Hub 的 HUB_PORT 相同
WEB_PORT=3000

# 可选：以下已由 compose 提供默认值；想改成非默认值（例如关闭某项）再取消注释并改值，然后 docker compose up -d
# ZORA_REMOTE_ACCESS=1
# ZORA_TAILNET=1
# ZORA_EXA_MCP=0
# ZORA_AGENT_LOG=0
# HTTPS_PROXY=
# HTTP_PROXY=

# 注意：Zora 访问密码由首次设密 API 写入数据库，不要写进 .env。
```

- 把 `WEB_PORT` 改成用户确认的端口。`docker-compose.yml` 的端口映射 `${WEB_PORT:-3000}:3000` 不用改。
- `ZORA_WEB_IMAGE`、`ZORA_WEB_IMAGE_REPO`、`ZORA_UPDATER_IMAGE` 不要加引号、不要在同一行写注释；更新助手会用 shell 脚本改写 `ZORA_WEB_IMAGE`。arm64 时把 `.env` 中 `ZORA_WEB_IMAGE` 和 `ZORA_WEB_IMAGE_REPO` 两项一并改成 `-arm` 仓库。
- `ZORA_ACCESS_PASSWORD` **不要写进 `.env`**；它是通过首次设密 API 写进数据库的。用户提供的 Hub 管理员密码才写进 Hub 的 `.env`。
- 其他可选值默认注释即可：`ZORA_REMOTE_ACCESS`、`ZORA_TAILNET` 只让设置页出现相应选项，不自行开启；`ZORA_AGENT_LOG=1` 会把调试信息写进日志，默认不要开。
- 写盘后用 heredoc 或等价方式确保正确，`chmod 600 .env`。

写完先验证语法：

```bash
docker compose config -q
```

通过才继续；不通过就修模板 / 值，不要盲目拉镜像。

### 5.4 拉镜像：Docker Hub 直连失败就多源重试 → 成功后打回原 tag → 再部署

Docker Hub 直连或某个镜像站可能拉不下来。**不要只在 Docker Hub 试一次就放弃**：下面函数按列表挨个源重试，每个源最多 3 次（间隔 2 秒），直到成功。成功后 `docker tag` 回原 tag（`$ZORA_WEB_IMAGE` 等），再 `docker compose up -d --pull never` 部署。官方 `postgres` 镜像在镜像站走 `library/postgres:16-alpine`，成功后也打回 `postgres:16-alpine`。

```bash
MIRRORS="docker.1panel.dev docker.1ms.run docker.1panel.live dockerproxy.net docker.m.daocloud.io dockerproxy.cool docker.gmssh.com hub.zstack.dpdns.org docker.xuanyuan.me free.hubfast.cn dockerproxy.com docker.lefu.men docker.rimuru.cc docker.sparkcr.cn docker.mrxn.net hub.rat.dev docker.awsl9527.cn"

pull_image() {
  image="$1"
  mirror_path="$2"
  [ -n "$mirror_path" ] || mirror_path="$image"
  for mirror in "" $MIRRORS; do
    if [ -z "$mirror" ]; then src="$image"; else src="$mirror/$mirror_path"; fi
    for try in 1 2 3; do
      echo "尝试拉取 $src（第 $try 次）"
      ok=0
      if command -v timeout >/dev/null 2>&1; then
        timeout 180 docker pull "$src" && ok=1 || ok=0
      else
        docker pull "$src" && ok=1 || ok=0
      fi
      if [ "$ok" = 1 ]; then
        [ "$src" = "$image" ] || docker tag "$src" "$image"
        docker image inspect "$image" >/dev/null && return 0
      fi
      sleep 2
    done
  done
  echo "所有镜像源都没拉下来：$image。请让用户提供可用的镜像源或代理。"
  return 1
}

pull_image $ZORA_WEB_IMAGE || exit 1
pull_image pengnanke/zora-media-updater:latest || exit 1
pull_image postgres:16-alpine library/postgres:16-alpine || exit 1
docker compose up -d --pull never
```

- 镜像源拉到的是同一个 Docker Hub 镜像；**打回原 tag 后 compose 的 `image:` 不用改**。`docker tag` 不复制层，只增加一个本地名字。
- 用户给了自定义镜像源/代理，把它放到 `MIRRORS` 的最前面；某个源要求 `<mirror>/docker.io/pengnanke/...` 这种带 `docker.io/` 的路径时，把该源对应的 `src` 改成 `"$mirror/docker.io/$mirror_path"` 也试一下，成功后同样 `docker tag` 回原 tag。
- 某个源 180 秒没反应就超时换下一个；如果 `timeout` 不存在，脚本会直接 `docker pull`。不要无限等。
- 全部失败：把错误告诉用户，问是否有可用镜像源/代理。不要改成源码构建，也不要改 compose 里的 image 名。

### 5.5 等待健康检查 → 设访问密码 → 写更新状态

`docker compose up -d --pull never` 已在上面执行。下面所有命令都在 `$INSTALL_DIR` 里执行：

```bash
ready=0
for i in $(seq 1 90); do
  if curl -fsS -m 3 "http://127.0.0.1:$WEB_PORT/api/health" 2>/dev/null | grep -q '"status":"ok"'; then ready=1; break; fi
  sleep 2
done
[ "$ready" = 1 ] || { echo 'Zora 健康检查超时'; docker compose logs --tail=150 web; exit 1; }

docker compose ps -a
docker compose exec -T postgres pg_isready -U zora -d zora
curl -fsS "http://127.0.0.1:$WEB_PORT/api/health"; echo
curl -sS -o /dev/null -w 'login=%{http_code}\n' "http://127.0.0.1:$WEB_PORT/login"
curl -fsS "http://127.0.0.1:$WEB_PORT/api/auth/bootstrap"; echo
docker compose exec -T web test -d /app/data && echo 'zora-data OK'
```

**验证清单（必须都过）：**

- `docker compose ps -a`：`web` 是 running 且 healthy，`postgres` 是 healthy，`updater` 是 running（updater 没有宿主机端口映射）。
- `curl -fsS http://127.0.0.1:$WEB_PORT/api/health` 返回 `{"status":"ok"}`。
- `/login` 返回 200；`/api/auth/bootstrap` 返回 200 且包含 `singleUser:true`。
- `docker compose exec -T postgres pg_isready -U zora -d zora` 返回 accepting connections。
- `docker compose exec -T web test -d /app/data` 成功。

如果没通过，看 `docker compose logs --tail=150 web` / `postgres` / `updater`（常见：端口占用、镜像没拉下来、Docker 没权限）。不要盲目反复重建。

#### 首次设置 Zora 访问密码（不是管理员账号）

Zora 是单用户实例，没有 `admin` 用户名，也没有 `ADMIN_PASSWORD` 环境变量。密码必须通过下面这个**从服务器本机 `127.0.0.1` 发出**的首次设密 API 设置（这时算局域网请求，不需要 setup-code）。如果 `bootstrap` 已经显示 `"passwordSet":true`（已有安装），**不要重设**。

```bash
# 仅在 GET /api/auth/bootstrap 显示 "passwordSet":false 时执行；已设过密码就不要重设。
if curl -fsS "http://127.0.0.1:$WEB_PORT/api/auth/bootstrap" | grep -q '"passwordSet":false'; then
  printf '{"password":"%s"}' "$ZORA_ACCESS_PASSWORD" | curl -fsS -X POST "http://127.0.0.1:$WEB_PORT/api/auth/password" \
    -H "Origin: http://127.0.0.1:$WEB_PORT" -H 'Sec-Fetch-Site: same-origin' -H 'Content-Type: application/json' --data-binary @-
  echo
fi
curl -fsS "http://127.0.0.1:$WEB_PORT/api/auth/bootstrap"; echo
```

- 这条请求必须带匹配的 `Origin` 和 `Content-Type: application/json`；用 `127.0.0.1` 的 Host 直连才被视为本机请求。
- 成功后 `/api/auth/bootstrap` 应为 `"passwordSet":true`；如果仍是 false，不要跳过，检查响应与 `docker compose logs web`。
- 如果用户选择先不设密码：跳过这段；最终回复如实说“尚未设置访问密码”，并告诉用户要在局域网打开 `http://<主机>:<WEB_PORT>/` 自行设置，或先用 SSH 端口转发到本机再打开。

#### 给一键更新写入当前镜像 digest（首次安装必做）

新装的 `updater` 需要知道当前 web 镜像的 digest，Zora「设置 → 安全（或 安全&远程访问）→ 软件更新」点“检查更新”后才会给出“立即更新到 latest”。否则它可能一直显示“无法确认当前版本”。在同一个 shell 里执行：

```bash
# 给首次安装的一键更新写入“当前镜像 digest”，否则软件更新页无法比较当前版本。
WEB_DIGEST="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' $ZORA_WEB_IMAGE | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p' | head -n 1)"
if [ -n "$WEB_DIGEST" ]; then
  printf '%s\n' "$WEB_DIGEST" | docker compose exec -T updater sh -c 'cat > /state/current-web-digest'
  echo "current-web-digest=$WEB_DIGEST"
else
  echo '未取得 web 镜像 digest；一键更新检查可能显示未知，不影响 Zora 运行。'
fi
# 不打印 token，只确认 web 能通过共享卷访问 updater。
docker compose exec -T web node -e "const fs=require('fs');const t=fs.readFileSync('/updater-state/token','utf8').trim();fetch('http://updater:8787/status',{headers:{authorization:'Bearer '+t}}).then(async r=>console.log('updater status',r.status,await r.text())).catch(e=>{console.error(e);process.exit(1)})"
```

- 该命令顺便用只读方式确认 `web` 能通过共享卷里的 token 访问 `http://updater:8787/status`；**不要打印 token 文件**。期望看到 `updater status 200 {"phase":"idle",...}`。
- `updater` 日志开头可能出现 `fatal: not a git repository`——这是它探测源码提交号的无害提示；纯镜像安装没有 `.git`，不影响更新或运行。
- 到这里，Zora 验证通过后才继续：若第 1 步选了安装 Hub，进入第 6 步；否则直接进入第 7 步发报告和聚合网关配置说明。


## 第 6 步：一并安装 Zora Hub（仅当第 1 步用户选了「一起安装」）

如果第 1 步选了只安装 Zora，**跳过本步**，直接到第 7 步。本步和 Zora 用同一台服务器、同一套 SSH 凭据，不要重复问 host/SSH 密码。

```bash
export HUB_INSTALL_DIR=/确认过的/zora-hub目录
export HUB_PORT=26791
export HUB_ADMIN_USERNAME=admin
export HUB_ADMIN_PASSWORD=用户给的或你生成的管理员密码
mkdir -p "$HUB_INSTALL_DIR" && cd "$HUB_INSTALL_DIR"
```

- 再次检查 `$HUB_PORT` 没被占用，且和 `$WEB_PORT` 不同。
- 目录已有旧的 Zora Hub compose / `.env` 时不要覆盖；是已有的就改为升级 Hub 的既有安装，不要装第二套。

### 6.1 默认 docker-compose.yml（Zora Hub 单容器 + SQLite）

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

### 6.2 默认 .env（写出后按对话答案改管理员和端口）

```dotenv
# 管理员（首次空库创建时生效）
HUB_ADMIN_USERNAME=admin
HUB_ADMIN_PASSWORD=change-me

# 宿主机端口，和 docker-compose.yml 的端口映射对应
HUB_PORT=26791

# 按本机架构选择：amd64 用 pengnanke/zora-hub:latest；arm64 改用 pengnanke/zora-hub-arm:latest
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

**按对话答案修改：**

- `HUB_ADMIN_USERNAME`、`HUB_ADMIN_PASSWORD`：用用户给的值；密码不要留 `change-me`。建议只用字母数字和 `@ - _`，避免 `.env` 里 `#`、空格、引号引起解析问题。
- `HUB_PORT`：改成确认后的端口；`docker-compose.yml` 的端口映射 `${HUB_PORT:-26791}:3000` 不用改。
- `PUBLIC_BASE_URL`：用户有公网/反代地址才填，例如 `https://hub.example.com`；否则留空。
- `CONFIG_ENCRYPTION_KEY` 和 `HUB_ACCESS_KEY` 留空会自动生成；**不要自己猜或索要统一访问 Key**，最终告诉用户去后台「设置」页查看。
- 写盘后 `chmod 600 .env`，再 `docker compose config -q` 验证。

### 6.3 拉 Hub 镜像并启动

在同一个 shell 里沿用第 5.4 步的 `pull_image` 函数和 `MIRRORS`（如果换了 SSH 会话，先把那段函数重新设好）：

```bash
pull_image $ZORA_HUB_IMAGE || exit 1
docker compose up -d --pull never
```

```bash
for i in $(seq 1 90); do
  curl -fsS -m 3 "http://127.0.0.1:$HUB_PORT/health" 2>/dev/null | grep -q '"status":"ok"' && break
  sleep 1
done
docker compose ps
curl -fsS "http://127.0.0.1:$HUB_PORT/health"; echo
curl -sS -o /dev/null -w 'login=%{http_code}\n' "http://127.0.0.1:$HUB_PORT/login"
docker compose exec -T app ls -l /app/data/zora-hub.sqlite
```

**Zora Hub 验证清单（必须都过）：**

- `docker compose ps`：`zorahub-app` 是 Up（SQLite 版只有 app 一个容器，没有 `zorahub-db`）。
- `curl -fsS http://127.0.0.1:$HUB_PORT/health` 返回 `{"status":"ok","service":"zora-hub"}`。
- `/login` 返回 200。
- `docker compose exec -T app ls -l /app/data/zora-hub.sqlite` 能看到数据库文件。

失败就看 `docker compose logs --tail=150 app`；常见：端口占用、镜像没拉下来、`.env` 没写 `HUB_ADMIN_PASSWORD`。

两套都验证通过后，才进入第 7 步。


## 第 7 步：收尾报告 + 必须告知用户如何配置聚合网关

前面的验证全部通过后，给用户一条简短汇总。**无论用户有没有选安装 Hub，都必须把「聚合网关状态」讲清楚**：选了一起安装就说明已经自动配置好；没选 Hub 就说明以后可以用 update.sh 补装并自动接入。不能只说“装好了”。

如果用户用同一仓库的 `install.sh` 安装，脚本会把完整安装摘要写入 `$INSTALL_DIR/ZORA-INSTALL-GUIDE.txt`（含访问密码和聚合网关配置），同时下载 `update.sh`、`UPGRADE.md`，后续更新追加到 `$INSTALL_DIR/ZORA-UPDATE-LOG.txt`。在最终回复中**必须原样打印**这些文件的完整路径，并告诉用户用 `cat <路径>` 可随时查看。

### 聚合网关状态（必发，按用户选择套用对应模板）

- **入口**：Zora → 「设置 → 聚合网关」，也可以直达 `http://<主机>:<WEB_PORT>/settings?tab=hub`。只有站点所有者可以保存。
- **Hub 地址**：填 **`http://<服务器局域网IP>:<HUB_PORT>`**（把 `<服务器局域网IP>` 换成这台服务器的局域网 IP，端口填 Hub 实际端口）——这就是 Zora 容器要访问的地址。填 **Hub 根地址**，**不要带 `/v1`、`/v2`、`/connector` 或 `/3`**，Zora 界面会自己拼接。**不要填 `http://127.0.0.1:<HUB_PORT>` 或 `localhost`**；Hub 在另一台机器时填那台机器的 IP 或域名（或 Hub 的 HTTPS 反代地址，不要带尾部斜杠）。
- **统一访问 Key**：登录 Hub 管理后台 → 「设置」（`/admin/settings`）→ 「统一访问 Key」点“显示/复制”。统一访问 Key 以 `zh_` 开头，模型、片源、TMDB API、Webhook 共用一个。**不要把它打印在公开日志 / 最终报告里**，只告诉用户去哪里复制。
- **模型组路径**：默认 `v1`；用户建了其他路由组就填那个组名（例如 `v2`），不要带斜杠。勾选「模型优先走 Hub」后，Zora 会自动用 `{Hub地址}/{模型组路径}` 作为模型接口，并把 Model ID 自动设为 `auto`；不需要把 Zora 的主模型改成手动 `auto`，本机模型配置会保留为回退。
- **Hub 超时**：保持默认 `15000` 毫秒即可。
- **优先使用范围**：三个开关分别是「模型优先走 Hub」「片源同时使用 Hub 和本机」「TMDB 优先走 Hub」→ 点「保存」→ 点「测试连接」。默认三项都是勾选的。
- **不用先配齐也能用（MVP）**：Hub 新装有 2 个默认片源和 1 个默认 TMDB 源；模型池可以以后再添加。若 Hub 没有可用模型 / TMDB 源，Zora 会自动改用本机配置，模型组 `v1` 添加模型后自动优先走 Hub。
- **Webhook（可选）**：要用入库通知时，在 Zora「设置 → 播放」的「自定义入库 Webhook」点 `+`，勾选「使用聚合网关 webhook」（无需填 URL）；再到 Hub 的「外部库 Webhooks」维护 Emby / Jellyfin / Plex / 自定义目标。
- **回退说明**：模型与 TMDB 优先走 Hub，Hub 没配置或失败时自动回退 Zora 本机配置；片源同时使用 Zora 本机配置和 Hub 配置并合并结果。不配置 Hub 不影响 Zora 正常使用。
- **二次开发**：Zora Hub 采用 MIT 开源许可，可自行修改、二次开发；尤其适合按 Hub 后台「片源」页的《片源开发规范》适配自己的片源。源码地址：https://github.com/zoramedia/zora-hub 。普通安装不需要 clone 源码。

### 最终回复模板 A：已一起安装 Zora Hub（按实际值替换尖括号）

```text
Zora + Zora Hub 已安装成功 ✅

Zora
- 打开：http://<主机IP或域名>:<WEB_PORT>/
- 访问密码：<ZORA_ACCESS_PASSWORD>（若没有设置，写「尚未设置，请先在局域网打开页面设置」）
- 安装目录：<INSTALL_DIR>
- 数据卷：zora_pgdata、zora_zora-data、zora_updater-state
- 日志：cd <INSTALL_DIR> && docker compose logs -f web
- 安装信息文件：<INSTALL_DIR>/ZORA-INSTALL-GUIDE.txt（含访问密码，请妥善保管）

Zora Hub 聚合网关
- 管理后台：http://<主机IP或域名>:<HUB_PORT>/login
- 管理员：<HUB_ADMIN_USERNAME> / <HUB_ADMIN_PASSWORD>
- 统一访问 Key：<HUB_ACCESS_KEY>（安装时已自动写入 Zora）
- 安装目录：<HUB_INSTALL_DIR> · 数据卷 zorahub_zorahub_appdata · SQLite：/app/data/zora-hub.sqlite
- 日志：cd <HUB_INSTALL_DIR> && docker compose logs -f app

聚合网关已自动配置好（Zora →「设置 → 聚合网关」）
- Hub 地址：http://<服务器局域网IP>:<HUB_PORT>（只填根地址，不带 /v1 或 /connector）
- 统一访问 Key：<HUB_ACCESS_KEY>（zh_ 开头，已自动写入 Zora）
- 模型组路径：v1；「模型优先走 Hub」「片源同时使用 Hub 和本机」「TMDB 优先走 Hub」三个开关全部打开

已启用 MVP：默认片源 TPB (Apibay)、纸鸢磁力；Hub 与本机片源合并使用。
模型/TMDB：Hub 没配置或请求失败自动用 Zora 自己的配置；到 Hub「模型池」添加模型并加入 v1 后自动优先走 Hub。
更新：Zora Web 在页面「设置 → 软件更新」点「检查更新 → 立即更新」；updater / Hub 用 <INSTALL_DIR>/update.sh（不带参数更新两者）。
提示：要用入库通知时，在 Zora「设置 → 播放」的「自定义入库 Webhook」勾选「使用聚合网关 webhook」，再到 Hub「外部库 Webhooks」添加目标。
想接自己的片源？Zora Hub 是 MIT 开源项目，可自行二次开发；后台「片源」页的《片源开发规范》就是入口：https://github.com/zoramedia/zora-hub
```

### 最终回复模板 B：只安装 Zora（仍要告诉用户聚合网关怎么配）

```text
Zora 已安装成功 ✅
- 打开：http://<主机IP或域名>:<WEB_PORT>/
- 访问密码：<ZORA_ACCESS_PASSWORD>（若没有设置，写「尚未设置，请先在局域网打开页面设置」）
- 安装目录：<INSTALL_DIR>
- 数据卷：zora_pgdata、zora_zora-data、zora_updater-state
- 日志：cd <INSTALL_DIR> && docker compose logs -f web
- 安装记录：<INSTALL_DIR>/ZORA-INSTALL-GUIDE.txt
- 更新说明：<INSTALL_DIR>/UPGRADE.md（每次操作的更新记录：<INSTALL_DIR>/ZORA-UPDATE-LOG.txt）

这次没有安装 Zora Hub（不影响 Zora 正常使用）。
以后想补装，直接到安装目录运行：
  cd <INSTALL_DIR> && bash ./update.sh
脚本会检测到未安装 Hub，并问你是否现在安装（推荐）；也可以直接 bash ./update.sh install-hub。
装完会自动写入 Hub 地址、统一访问 Key、模型组 v1 和三个开关，并重启 Zora，无需手填「聚合网关」。
想手动填也可以：Hub 根地址、统一访问 Key（zh_ 开头），模型组路径 v1。
模型/TMDB 优先走 Hub（Hub 没配置或失败自动用 Zora 自己的）；片源同时使用本机和 Hub 配置。
要把入库通知也聚合，在 Zora「设置 → 播放」的「自定义入库 Webhook」勾选「使用聚合网关 webhook」，再到 Hub「外部库 Webhooks」添加目标。
```

**远程访问提醒**：不要自己动防火墙。用户想从自己电脑访问远程服务器时，优先给 SSH 端口转发：

```bash
ssh -p <SSH_PORT> -N -L <本地端口>:127.0.0.1:<WEB_PORT> <USER>@<HOST>
```

然后打开 `http://127.0.0.1:<本地端口>/`。Hub 也一样，把 `<WEB_PORT>` 换成 `<HUB_PORT>`、换一个本地端口。要公网访问就提醒用户配 HTTPS 反向代理和鉴权，不要把管理端口无密码暴露公网。

**常用升级与运维命令**（发给用户时按需选）：

```bash
cd <INSTALL_DIR>
docker compose logs -f web
docker compose ps -a
docker compose down        # 停止；不要加 -v
```


## 升级已有安装（同样不需要源码）

> **镜像分架构后的迁移**：旧安装的 `.env` 里 `ZORA_WEB_IMAGE` 指向旧镜像仓库，旧 updater 也会查旧仓库。升级时先把 `ZORA_WEB_IMAGE` 改成当前架构的新镜像，并在 `.env` 加 `ZORA_WEB_IMAGE_REPO`（amd64=`pengnanke/zora-web`，arm64=`pengnanke/zora-web-arm`）；把 compose 的 updater `environment` 加 `UPDATER_WEB_IMAGE_REPO: ${ZORA_WEB_IMAGE_REPO:-}`，Hub 的 `.env` 加 `ZORA_HUB_IMAGE`（arm64=`pengnanke/zora-hub-arm:latest`，amd64=`pengnanke/zora-hub:latest`），Hub 的 `image:` 用 `${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}`。改完后先手动拉一次新 web 镜像，再刷新更新页。不要删除任何数据卷。

1. 进 `$INSTALL_DIR`，先 `docker compose ps -a` 记下服务状态，**先备份 Postgres**（不要 `docker compose down -v`）：

```bash
mkdir -p backups
docker compose exec -T postgres pg_dump -U zora zora | gzip > "backups/zora-$(date +%Y%m%d-%H%M%S).sql.gz"
ls -lh backups/
```

2. **首选页面一键更新**：Zora →「设置 → 安全」（Pro 可能显示「安全&远程访问」）→「软件更新」→「检查更新」→「立即更新到 latest」。本 Skill 默认装好的 `updater` 会从内置的多个镜像源拉新远程镜像、备份到 `backups/pre-update-*.sql.gz`、只替换 `web`、验证失败自动回滚。不要 `docker compose down -v`。
3. **手动升级**：在 `.env` 把 `ZORA_WEB_IMAGE` 改回 `$ZORA_WEB_IMAGE`，重新执行第 5.4 步的 `pull_image`（至少拉 `$ZORA_WEB_IMAGE`；想更新助手也拉 `pengnanke/zora-media-updater:latest`），再 `docker compose up -d --pull never`，执行第 5.5 步的验证清单（**已有实例不要再次调用设置密码 API**），最后重新执行“写入当前镜像 digest”。
4. 如果也一起装了 Zora Hub：进 `$HUB_INSTALL_DIR` 先备份 SQLite，再用第 6.3 步的方式拉 `$ZORA_HUB_IMAGE` 并 `docker compose up -d --pull never`，重跑 Hub 验证清单。
5. **遇到旧的源码版安装（compose 里有 `build:`、项目名不是 `zora`、或数据卷名不是上面那三个）**：不要直接覆盖模板或运行 `up -d`，否则可能新建一套空卷、看起来像数据丢了。先保存旧 `docker-compose.yml` / `.env`，查明现有卷和项目名，与用户确认迁移方式后再切到远程镜像版。不要删除旧卷。

## 常见问题

- **镜像拉不下来 / manifest unknown / timeout**：不要直接放弃，按第 5.4 步的 `pull_image` 换多个镜像源重试（每个源最多 3 次，成功就 `docker tag` 回原 tag），再 `docker compose up -d --pull never`。全部失败才问用户要镜像源 / 代理。不要改 compose 的 image 名，不要改源码构建。
- **`no matching manifest for linux/arm64`**：确认宿主是 linux/amd64 或 linux/arm64（arm64/v8）；ARMv7（`armv7l`）不支持，换 64 位 ARM 主机或 x86_64 主机，不要改成源码构建。
- **`HUB_ADMIN_PASSWORD` 报错 / 容器退出**：Hub 的 `.env` 没写或 compose 没读到；写好后 `docker compose up -d`。
- **端口已占用**：改 `.env` 的 `WEB_PORT`（或 `HUB_PORT`）后 `docker compose up -d`。两个端口不要相同。
- **Zora `/api/health` 返回 503 `degraded`**：先看 `docker compose ps -a` 与 `docker compose logs --tail=150 web postgres`；通常是 Postgres 还没 healthy、镜像拉错或 `ZORA_POSTGRES_URL` 被覆盖。等数据库通过健康检查再试。
- **访问密码怎么改 / 登录不了**：首次设密 API 只从服务器本机 `127.0.0.1` 调用；已有密码后它不接受匿名修改。`ZORA_ACCESS_PASSWORD` 只存在数据库中，不要写 env；需要时先备份并经用户确认，再执行 `docker compose exec -T web node scripts/reset-password.mjs`（不带参数会随机生成并打印一次新密码；这是账号密码，不是首次设密 API），不要擅自清库。
- **`updater` 日志里的 `fatal: not a git repository`**：纯镜像安装没有 `.git`，这是它探测源码提交号的无害日志，不影响更新或运行。
- **软件更新页显示“无法确认当前版本” / 没有“立即更新到 latest”**：先执行第 5.5 步写入 `current-web-digest` 的命令，再登录后点「检查更新」；若仍查不到，用手动升级。
- **聚合网关“测试连接”失败**：确认 Hub 地址填的是 `http://<服务器局域网IP>:<HUB_PORT>`（不要 `/v1`、`/connector`，也不要 127.0.0.1），并先在 Hub 后台添加并启用模型组 `v1` 的模型、至少一个片源、至少一个 TMDB 源。
- **数据在哪里**：`zora_pgdata`（Postgres）、`zora_zora-data`（容器 `/app/data`）、`zora_updater-state`（更新状态）；Hub 在 `zorahub_zorahub_appdata` 卷的 `/app/data/zora-hub.sqlite`。不要 `docker compose down -v`。
- **一键更新 / 软件更新入口为何需要 `updater` 和 Docker socket**：它负责拉新镜像、备份数据库、替换 web 并回滚；`updater` 只在 compose 内网，不对外暴露端口。
- **想从源码构建**：本 Skill 明确不这么做；只使用远程镜像。
