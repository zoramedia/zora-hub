# Zora Hub

**Zora 的 AI 模型网关与片源聚合网关。**


- 技术栈：Node.js 22 · TypeScript (ESM) · Fastify 5 · SQLite（Node 内置 `node:sqlite`，无需外部数据库）
- 中文管理后台：`/admin`，默认宿主机端口 `26791`

## 亮点

| 能力 | Zora 中填写 | 说明 |
| --- | --- | --- |
| 模型网关 | `http://<hub>:26791/v1`，Model ID 填 `auto` | 每个路由组一个 OpenAI Chat Completions 兼容地址，组内模型按顺序故障转移 |
| 片源连接器 | `http://<hub>:26791/connector` | 把 PanSou / Prowlarr / 纸鸢磁力 / TPB (Apibay) / 海搜 / TG 频道 / 观影 / 不太灵 / RE0 / 癫影 聚合成一个 Zora Connector v1 连接器 |
| TMDB API 代理 | `http://<hub>:26791/3` | 按顺序尝试多个 TMDB 源，支持 API Key / Bearer / 无认证 |
| TMDB 图片代理 | `http://<hub>:26791/img/t/p` | 匿名访问，默认直接回源官方 `image.tmdb.org/t/p`；显式 `image_base_url` 可覆盖，带 24 小时缓存头 |
| 健康检查 | `http://<hub>:26791/health` | 无需 Key，返回 `{ "status": "ok", "service": "zora-hub" }` |

- **模型网关**：模型池统一维护上游（内置 DeepSeek、通义千问、Kimi、智谱 GLM、OpenAI、Anthropic、Gemini、Ollama、Kilo 免费池等预设），路由组按顺序故障转移，连续失败进入冷却；支持流式透传；Anthropic 原生 Messages 上游会自动转成 OpenAI Chat Completions（含 SSE）。
- **片源连接器**：后台管理各片源凭据并可「检测」；聚合搜索并发调用所有启用片源，单源失败不影响其它源，结果带 `ok` / `degraded` / `fault` 状态；实现 Zora Connector v1（`manifest.json`、`/search`、字幕接口）。
- **TMDB 代理**：多源故障转移；`400` / `404` 正常返回不切换；全部失败 502、没有启用源 503。

## 快速部署（Docker Compose，传统方式）

要求：Docker Engine + Compose v2。x86_64 / amd64 使用 Docker Hub 镜像 **pengnanke/zora-hub:latest**，aarch64 / arm64 使用 **pengnanke/zora-hub-arm:latest**。只需一个容器和一个数据卷：数据库使用 Node 内置的 SQLite（`node:sqlite`），不再需要 PostgreSQL 容器或外部数据库。

> **SeedHub 搜索需要 Chromium sidecar（增强）。** 标准版 zora-hub 镜像约 **69 MB** 下载（arm64 约 69 MB 左右），只有一个 app 容器。标准版不包含浏览器；SeedHub 遇 Cloudflare 验证时无法完成搜索。需要 SeedHub 请用 **Chromium sidecar（增强）**：多一个 `zorahub-browser` 浏览器助手容器，浏览器镜像约 **432 MB** 下载（arm64 约 421 MB，解压后约 1.6 GB）；标准 app + 浏览器合计约 **500 MB** 下载，首次安装/升级会明显更久，并需要更多磁盘和内存。用一键安装脚本时，选用 Zora Hub 后会再选择「标准版」或「Chromium sidecar（增强）」，并显示这些体积和耗时。

~~~bash
git clone https://github.com/zoramedia/zora-hub.git
cd zora-hub
cp .env.example.simple .env
# 只改 HUB_ADMIN_USERNAME 和 HUB_ADMIN_PASSWORD
docker compose up -d
~~~

- 管理后台：http://<主机>:26791/login → /admin；健康检查：http://127.0.0.1:26791/health
- 统一访问 Key 自动生成，登录后在「设置」页查看
- 最简部署只需要改管理员账号密码；更多可选项见 `.env.example` 与下方「配置项」
- CONFIG_ENCRYPTION_KEY 留空即可：首次启动自动生成并保存到 `zorahub_appdata` 卷，重启继续使用
- 数据卷：`zorahub_zorahub_appdata`（内为 `/app/data/zora-hub.sqlite` 和自动生成的加密密钥）。不要执行 `docker compose down -v`
- 旧版 PostgreSQL 的 `DB_USER` / `DB_PASSWORD` / `DATABASE_URL` / `POSTGRES_*` 配置已废弃；旧 PG 数据不会自动导入新版 SQLite 库

常用命令：

~~~bash
docker compose logs -f app
docker compose pull && docker compose up -d   # 更新 Docker Hub 镜像
docker compose build                          # 本地改代码后构建同名本地镜像，再 docker compose up -d
docker compose down                           # 停止（保留数据卷）
~~~

### Chromium sidecar（增强，SeedHub 需要）

需要 SeedHub 时使用同目录的 [`docker-compose.chromium.yml`](./docker-compose.chromium.yml)。它和标准版共用 `zorahub` 项目名、`zorahub_appdata` 数据卷和 `zorahub-app` 容器，不会丢数据。它比标准版多一个 `browser` 服务（容器 `zorahub-browser`，内部端口 3100），app 通过 `ZORA_SEEDHUB_BROWSER_URL=http://browser:3100` 调用它。

~~~bash
# 在已有标准版上切换为 Chromium sidecar（增强）；会自动重建 app 并启动 browser
docker compose -f docker-compose.chromium.yml up -d

# 本地改代码后的构建（app 使用 Dockerfile，browser 使用 Dockerfile.chrom）
docker compose -f docker-compose.chromium.yml build
docker compose -f docker-compose.chromium.yml up -d

# 查看浏览器助手日志
docker compose -f docker-compose.chromium.yml logs -f browser
~~~

- **体积/耗时**：amd64 的 `pengnanke/zora-hub-chrom:latest` 约 432 MB 下载、约 1.6 GB 解压；arm64 的 `pengnanke/zora-hub-chrom-arm:latest` 约 421 MB 下载。加标准 app 后合计约 500 MB 下载，首次安装明显更慢。
- **env**：amd64 用 `ZORA_HUB_IMAGE=pengnanke/zora-hub:latest` 和 `ZORA_SEEDHUB_BROWSER_IMAGE=pengnanke/zora-hub-chrom:latest`；arm64 改为 `pengnanke/zora-hub-arm:latest` 和 `pengnanke/zora-hub-chrom-arm:latest`。
- **已有安装升级**：一键安装脚本（`install.sh`）会在装 Hub 时询问「标准版 / Chromium sidecar（增强）」。已安装标准版后，运行 `bash update.sh hub-chrom`（或 `bash update.sh install-hub-chrom`）即可升级：它会保留数据卷，写入 `docker-compose.override.yml`，将 app 保持在标准小镜像，并新增 browser 服务。首次升级会额外下载约 430 MB，明显更久。之后普通 `bash update.sh hub` 会同时更新 app 和浏览器助手；`docker compose -f docker-compose.chromium.yml up -d` 也可手动切换。
- 只想回标准版：`docker compose -f docker-compose.yml up -d --remove-orphans`（SeedHub 会因缺少浏览器而不可用）。

> `HUB_ADMIN_PASSWORD` 只在首次创建管理员时生效。

### AI 交互式安装（Skill）

不想自己敲命令？把 [`skills/zora-hub-install/SKILL.md`](./skills/zora-hub-install/SKILL.md) 交给你的 AI（或提供该文件的 raw URL），说「按这个 skill 帮我安装 Zora Hub」。这个 Skill 自带 `docker-compose.yml` 和 `.env` 默认模板：AI 会先检查环境、给出推荐的部署路径和端口，问清服务器信息和管理员账号，按对话答案改好模板后直接拉 Docker Hub 镜像启动并验证——**不需要 clone 代码或本地构建**。上面的 Docker Compose 传统方式仍然可用。

要安装 Zora 本身？把 `skills/zora-install/SKILL.md` 交给 AI，说「按这个 skill 安装 Zora」。它不需要源码，纯拉取远程镜像；安装时会先问是否一并安装 Zora Hub（推荐）。选择一起安装时，脚本会先部署 Hub，再自动把 Hub 地址、统一访问 Key、模型组 v1 和模型/TMDB/片源三个开关写入 Zora，并把 update.sh 保存到安装目录。

#### 想让 AI 直接替你部署？把这段发给它

> 你要部署 Zora（自托管私人影院）。请先完整读取这个 Skill：`skills/zora-install/SKILL.md`，然后直接帮我部署，别让我抄命令。
>
> **先确认（没有答案别开始）**：部署到哪台机器？我该怎么登录/操作它（本机终端，还是 SSH host / 端口 / 用户名 / 登录方式）？
> **带默认的偏好（请先给推荐，再等我确认）**：要不要一起安装 Zora Hub？（推荐：一起装）；部署目录和端口（探测后给我编号选项）；网盘、AI 模型、通知这些可选配置现在做还是以后做（都可以跳过）。
> **然后**：优先按 Skill 里的 `install.sh` 一键流程执行并做完全部验证；失败就按 Skill 的故障表继续排查，不要虚报成功。
> **最后请原样告诉我**：Zora 地址、访问密码；安装记录文件的完整路径；有没有安装 Hub、是否已自动接入；以后怎么更新（Zora 页面检查更新，updater / Hub 用 update.sh）。如果没选 Hub，也要告诉我以后可以运行 update.sh 补装并自动接入。


### 脚本一键安装（第二种方式）

不想经过 AI，也可以直接在 Linux 服务器终端运行：

```bash
bash -c "$(curl -sSLf https://pay.zoramedia.top/skills/zora-install/install.sh)"
```

脚本会检查 Linux amd64/arm64 + Docker，先问是否一起安装 Zora Hub（推荐），再问目录、端口和密码，纯拉取远程镜像并验证。一起安装时会**先起 Hub**（用可访问的局域网 IP+端口），再把 Hub 地址、统一访问 Key、模型组 v1 和三个开关自动写入 Zora 的 `.env`，无需手工填「聚合网关」：装好即 MVP 可用。完整安装信息（含访问密码、Hub 地址和统一 Key）保存到 `$INSTALL_DIR/ZORA-INSTALL-GUIDE.txt`。`update.sh` 会同时下载到 `$INSTALL_DIR/update.sh`（Hub 目录也有一个副本）。脚本源码在 [`skills/zora-install/install.sh`](./skills/zora-install/install.sh)，支持的环境变量见文件头部。

### 更新脚本（update.sh）

安装脚本会把 `skills/zora-install/update.sh` 下载到 `$INSTALL_DIR/update.sh`；同时保存安装记录 `ZORA-INSTALL-GUIDE.txt`、更新记录 `ZORA-UPDATE-LOG.txt` 和本说明的本地副本 `UPGRADE.md`。每次结束都会打印这些文件的完整路径。

不带参数启动时，脚本会先检测 Hub 是否已安装：已装就更新 **updater** 和 **Zora Hub**（拉镜像、更新前备份 Hub SQLite、重建容器并等健康检查）；**没装会问你要不要现在补装 Zora Hub**（推荐，装好会自动写入 Zora 聚合网关配置并重启 Web），也可直接 `bash update.sh install-hub`。只更新一个可加参数 `updater` 或 `hub`。**Zora Web 不用此脚本**：在 Zora「设置 → 软件更新」点「检查更新 → 立即更新」即可。详细步骤见 [UPGRADE.md](./UPGRADE.md)。

> **一键安装时没选 Hub？** 完全没问题。以后在安装目录运行 `bash update.sh`（或 `bash update.sh install-hub`），它检测到未安装 Hub 后会给出补装选项；完成后会把 Hub 地址、统一访问 Key 和管理员密码写回安装记录文件，并把文件位置打印出来。

## 按 CPU 架构分别发布的镜像

镜像按 CPU 架构发布到不同仓库，不再合并成多架构 manifest：

| 主机架构 | Zora Hub | Zora Web |
| --- | --- | --- |
| x86_64 / amd64 | `pengnanke/zora-hub:latest` | `pengnanke/zora-web:latest` |
| aarch64 / arm64 | `pengnanke/zora-hub-arm:latest` | `pengnanke/zora-web-arm:latest` |

> **从旧多架构镜像升级**：ARM64 旧安装的 compose 若仍写死 `image: pengnanke/zora-hub:latest`，现在会拉到仅供 amd64 的镜像。先把 `image:` 改成 `${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}`，并在 `.env` 加 `ZORA_HUB_IMAGE=pengnanke/zora-hub-arm:latest`（amd64 实例写 `pengnanke/zora-hub:latest`），再拉镜像重启；不要重建数据卷。

更新助手仍是 `pengnanke/zora-media-updater:latest`（amd64 + arm64）。一键脚本会按 `uname -m` 把对应镜像写入 `ZORA_HUB_IMAGE`（以及 Zora 侧的 `ZORA_WEB_IMAGE` / `ZORA_WEB_IMAGE_REPO`）。单独安装 Hub 时，compose 中保留 `${ZORA_HUB_IMAGE:-pengnanke/zora-hub:latest}` 的变量写法，由 `.env` 按架构覆盖。

更新助手的发布流程独立于 web：zora 仓库的 `.github/workflows/build-zora-updater.yml` 在 `updater/` 有改动时用 QEMU 构建 amd64 + arm64 多架构的 `pengnanke/zora-media-updater:latest`（Actions 手动运行，或推 `updater-YYYYMMDD` tag）；推新 latest 前同样会先备份旧 latest 为日期 tag。

Zora Hub 的镜像由 GitHub Actions 的**原生** amd64 / arm64 runner 构建，工作流是 `.github/workflows/build-zora-hub.yml`。每次构建前会清理无关 SDK、Docker 垃圾并删除旧的已完成运行；不使用持久 Actions 缓存。可以在 Actions 页面手动运行，或推送 `build-YYYYMMDD` 形式的 tag 触发。触发后工作流会先拉取当前的 `latest`，给它打日期备份 tag 并推送（同名已存在则顺延 `-2`、`-3`，不覆盖其他镜像），然后再构建新镜像、以 `IMAGE_TAG=latest` 只推送 `latest`。推 `build-YYYYMMDD` tag 触发时，日期部分就是旧 `latest` 的备份 tag；在 Actions 页面手动运行时可填 `backup_tag` 指定旧的备份日期 tag，留空则自动按旧镜像构建日期（Asia/Shanghai）生成；`source_ref` 选择要构建的代码。不再在 amd64 主机上用 QEMU 编译 ARM 镜像。

**Chromium sidecar（增强）构建**：使用 `.github/workflows/build-zora-hub-chrom.yml`，推 `chrom-YYYYMMDD-N` 形式的 tag 或 Actions 手动运行；它只构建 `pengnanke/zora-hub-chrom:latest`（amd64）和 `pengnanke/zora-hub-chrom-arm:latest`（arm64），不会触发标准版 workflow。对应 Dockerfile 是 `Dockerfile.chrom`（Node 22 Alpine + Chromium + Xvfb，提供 `src/seedhub-browser-server.ts` 浏览器助手）。本地构建同一镜像：

~~~bash
docker build -f Dockerfile.chrom -t pengnanke/zora-hub-chrom:latest .
docker compose -f docker-compose.chromium.yml up -d
~~~
## 接入 Zora

在 Zora「设置 → 聚合网关」填 Hub 根地址、统一访问 Key 和模型组路径。**模型与 TMDB 优先走 Hub**，Hub 没有配置可用模型 / TMDB 源或请求失败时自动使用 Zora 自己的配置；**片源同时使用 Zora 本机的片源配置和 Hub 聚合片源**，结果合并去重。通过 `install.sh` 同时安装 Hub 时，这些会自动配置好。

| Zora 侧设置 | 填写内容 |
| --- | --- |
| 聚合网关 → Hub 地址 | `http://<服务器局域网IP>:26791`（**根地址，不要带 `/v1` 或 `/connector`**；把 `<服务器局域网IP>` 换成服务器的局域网 IP；Hub 在另一台机器时填那台机器的 IP 或域名） |
| 模型组路径 | `v1`（或 `v2`、`v3`… 对应的路由组名，不带斜杠；Model ID 自动使用 `auto`） |
| Hub 超时 | 默认 `15000`；填完点「保存」→「测试连接」 |


## 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| HUB_ADMIN_USERNAME / HUB_ADMIN_PASSWORD | admin / 必填 | 首次启动管理员账号 / 密码 |
| HUB_PORT | 26791 | 宿主机访问端口 |
| PUBLIC_BASE_URL | 空 | 对外地址前缀；留空按请求 Host 生成 |
| HUB_ACCESS_KEY | 空 | 统一访问 Key；留空自动生成 zh_… |
| CONFIG_ENCRYPTION_KEY | 首次启动自动生成 | 空时生成并保存到 HUB_DATA_DIR/config-encryption-key（Compose 挂载 zorahub_appdata）；已有数据后不要换 |
| HUB_DATA_DIR | 工作目录下 data（容器内 /app/data） | 应用数据目录：SQLite 数据库文件、自动生成的加密密钥 |
| HUB_DB_PATH | `HUB_DATA_DIR/zora-hub.sqlite` | 可选：自定义 SQLite 数据库文件路径（容器内默认 `/app/data/zora-hub.sqlite`） |
| PORT | 3000 | 应用容器内监听端口 |
| ZORA_HUB_IMAGE | `pengnanke/zora-hub:latest`（amd64）/ `pengnanke/zora-hub-arm:latest`（arm64） | compose 使用的 Hub 镜像；一键脚本按 CPU 架构写入 .env |

## 管理后台

| 页面 | 路径 |
| --- | --- |
| 概览 | `/admin` |
| 模型池 | `/admin/models` |
| 路由组 | `/admin/groups` |
| 片源 | `/admin/sources`（片源开发规范：`/admin/sources/guide`） |
| TMDB 源 | `/admin/tmdb` |
| 调用日志 | `/admin/logs` |
| 设置 | `/admin/settings` |

- **模型池**：统一维护所有上游模型。常用厂商有预设（自动填 Base URL、协议、默认模型）；支持 OpenAI 兼容与 Anthropic 原生协议，超时默认 30 秒，可加额外请求头。
- **路由组**：每个组暴露 `{hub}/<slug>`（默认 `v1`、`v2`）。在组详情里把模型加入故障转移链，拖拽排序后点**保存顺序**；只尝试已启用的组和模型。
 - **片源**：支持 PanSou（115 / quark / uc / guangya / 123 / tianyi / magnet）、Prowlarr（magnet）、纸鸢磁力（magnet）、TPB (Apibay)（magnet）、海搜（quark / uc / 115 / tianyi / 123 / guangya）、TG 频道（115 / magnet）。添加后可「检测」，失败会写入状态与错误。
 - **默认片源（示例）**：数据库首次初始化会内置启用三个测试用示例片源：示例(测试用) · TPB (Apibay)、示例(测试用) · 纸鸢磁力 与 示例(测试用) · SeedHub。同类型已有片源时不会重复添加；之后手动删除或停用，重启也不会重新加回。
 - **TPB (Apibay)**：直接请求 `https://apibay.org/q.php?q=<关键词>&cat=0`（无鉴权、无分页），过滤 `id=0` 的无结果哨兵，把 `size/seeders/leechers/added` 转成数字，磁力链用 `info_hash + 标题` 本地拼装。**只支持英文 / 罗马音关键词**：中文关键词会先用 Zora 传来的 `mediaContext.tmdbId` 调 TMDB `/{movie|tv}/{id}?language=en-US` 取英文标题（电影取 `title`，剧集 / 动画取 `name`）再搜索，结果缓存 24 小时；没有 tmdbId 或 TMDB 取不到时返回 `unsupported_context`。中英混合查询会与 `q=%` 的默认列表比对，命中兜底列表时按 0 条处理。上游有频率限制，不要高频调用。
- **TG 频道**：在「片源 → 添加片源 → TG 频道」填公开频道清单（每行一个，最多查 20 个），抓 `t.me/s/<频道>?q=<片源>` 的公开网页，不用 Telegram 登录。代理在「设置 → 片源代理」里配置，可保存多个（每行 `名称|http://IP:端口` 或 `名称|socks5://IP:端口`，支持 HTTP(S) / SOCKS5），TG 源里的「代理」下拉选择一个。
- **观影（直接对接）**：站点地址 + 必填的观影 Cookie（浏览器登录后复制）；不再支持账号密码登录或代理字段。
- **不太灵（直接对接）**：站点地址 + access_token（VIP Token）；调用 getVideoList / getVideoDetail。遇到 GoEdge WAF 滑块时需要浏览器通道（报错提示）。
- **RE0（直接对接）**：站点地址 + OAuth client_id / 应用 Secret / access_token / refresh_token；access_token 过期会用 refresh_token 自动刷新并写回加密凭据。**RE0 需要代理时在「设置 → 片源代理」里配置并在 RE0 的「代理」下拉里选**。
- **癫影（直接对接）**：站点地址 + 邮箱密码（或浏览器登录后的 Cookie）；请求带 browser proof + ECDSA P-256 签名，解锁/请求 /unlock 会消耗积分（勾「自动解锁」才会对未解锁条目调用）。
以上四个都要求 mediaContext.tmdbId（观影 / RE0 / 癫影；不太灵可不带）。
- **TMDB 源**：按列表顺序依次尝试；填 Base URL（只填域名会自动补 /3）、图片地址、认证方式与密钥，可检测。Hub 不再自动添加默认 TMDB 源（Zora 有内置 TMDB）；TMDB 源由管理员按需自行添加，仍可用于 Apibay 的英文片名转换。

## API 速查

需要访问 Key 的 API 支持三种写法任选其一：`Authorization: Bearer <Key>`、`api-key: <Key>`、`?api_key=<Key>`。请求体为 JSON，最大 16 MB。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /{version}/models` | 列出路由组的模型（`{version}` 是路由组 slug，如 `v1`） |
| `POST /{version}/chat/completions` | OpenAI 兼容对话；`model` 填 `auto`，支持 `stream: true` |
| `GET /connector/manifest.json` | 聚合所有启用片源的能力清单 |
| `POST /connector/search` | 聚合搜索（`keyword` 必填，可带 `channels`、`mediaContext`、`episode`） |
| `POST /connector/subtitles/search` 与 `/fetch` | 字幕聚合搜索与取字幕正文 |
| `GET /3/*` | TMDB API 代理 |
| `GET /img/*` | TMDB 图片代理（免 Key） |
| `GET /health` | 健康检查（免 Key） |
| `POST /auth/zora/ticket` | Zora「打开聚合网关」用：以 Bearer 统一访问 Key（仅请求头）领取 60 秒一次性登录票据 |
| `GET /auth/zora?ticket=…` | 消费一次性票据，种下管理员会话 Cookie 并 302 到 `/admin`（Zora 自动登录用） |

- 模型响应头带 `x-zora-hub-group` 与 `x-zora-hub-model`；链路全部失败返回 `502`（错误里带每次尝试的 `attempts`），没有启用模型返回 `503`。
- 片源搜索响应 `status` 为 `ok` / `degraded` / `fault`，最多 500 条；单源默认最多 100 条、超时 20 秒。
- 模型故障转移按组内顺序；失败会冷却 15 秒 × 连续失败次数（最高 120 秒），全部在冷却中仍会整链尝试。流式请求只在收到上游首个事件前可切换模型。

## 安全与数据

- 管理员密码用 scrypt 哈希保存；后台会话随机生成、存 `hub_sessions`、有效期 7 天；修改类请求要求 `_csrf`。

### Zora 免密跳转管理后台

Zora「设置 → 聚合网关」的「打开聚合网关」使用一次性登录票据，不需要保存或输入 Hub 管理员密码，改了管理员密码也不影响：

1. Zora 服务端用它保存的统一访问 Key 调 `POST /auth/zora/ticket`（`Authorization: Bearer <Key>`，只认请求头）。Hub 返回随机票据，数据库只存 SHA-256，**60 秒有效、只能用一次**。
2. Zora 在浏览器新标签打开 `<Hub 地址>/auth/zora?ticket=…`。Hub 原子消费票据后建立普通的 `hub_sessions`（7 天）并 Set-Cookie，302 到 `/admin`。
3. 票据失效、已使用或过期时返回 401 提示页，回 Zora 重新点一次即可。`/admin` 的写操作仍走原有 `_csrf` 校验。
4. 轮换统一访问 Key 会清空未使用的票据；把 `.env` 的 `HUB_ZORA_SSO` 设为 `0` 可关闭这两个入口（Zora 端会提示升级/手动登录）。

**统一访问 Key 现在等同于管理后台的信任根**（持有 Key 就能换到一个管理员会话），请像密码一样保管；泄漏时立即在「设置」轮换 Key。
- 访问 Key 形如 `zh_…`，在「设置」页可轮换；轮换后旧 Key 立即失效，需要同步更新 Zora。
- 日志支持按日期区间删除，并可配置每天自动清理 N 天前日志（默认 7 天）；后台只显示最近 150 条，仍应按敏感数据管理。
- SQLite 数据库默认在 `zorahub_appdata` 卷的 `/app/data/zora-hub.sqlite`（WAL 模式）；请按敏感数据管理并定期备份该卷。

## 本地开发

要求 Node.js 22.13+、npm（SQLite 由 Node 内置的 `node:sqlite` 提供，无需安装数据库）。

```bash
npm install
# 在 .env 中写 HUB_ADMIN_PASSWORD；CONFIG_ENCRYPTION_KEY 可不填（自动生成到 ./data）
npm run dev     # tsx src/server.ts，改代码后需重启
npm run build   # tsc 编译到 dist/
npm start       # node dist/server.js
```

SQLite 数据库默认位于 `./data/zora-hub.sqlite`（可用 `HUB_DB_PATH` 覆盖）。`npm run build` 可作为类型检查。

```text
src/
  gateway.ts           路由组加载、故障转移、超时、冷却、流式转发
  anthropic-compat.ts  OpenAI Chat Completions ↔ Anthropic Messages（含 SSE）
  llm-presets.ts       模型厂商预设
  sources.ts           片源适配器、能力清单、聚合搜索、字幕聚合
  tmdb-proxy.ts        TMDB API / 图片代理与失败切换
  db.ts / crypto.ts / config.ts / templates.ts / source-dev-guide.ts
```

## 已知限制

- 单管理员：无多用户、权限或改密界面；`HUB_ADMIN_PASSWORD` 只在首次初始化时生效。
 - 后台片源表单目前提供 PanSou、Prowlarr、纸鸢磁力、TPB (Apibay)、海搜、TG 频道、观影、不太灵、RE0、癫影、帧影、SeedHub；`zora_connector` 适配器与字幕聚合能力存在，但没有后台录入入口。
- 片源的 `timeout_ms` / `max_results` 新建后固定为 20000 / 100，后台表单暂不提供修改。
- Anthropic 兼容层只覆盖文本与工具调用，多模态内容块、`response_format` 等不转发，`max_tokens` 默认 8192。
- 流式故障转移只在首个事件前可切换。
- 模型厂商预设是静态列表，模型 ID 可能过期，可在编辑页手动改；
 - 海搜每日额度标记、纸鸢 token / 规则缓存、TPB (Apibay) 默认列表对比与 TMDB 英文片名缓存保存在进程内存，重启后清空。

## 开源许可证与二次开发

本项目采用 [MIT License](./LICENSE) 开源。你可以自由使用、复制、修改、合并、发布、分发、再许可和销售本项目的副本，也可以二次开发；只需在副本或实质性部分中保留原始版权声明和本许可证文本。

- 许可证全文：[`LICENSE`](./LICENSE)
- 二次开发：Fork 后修改 `src/`，本地 `npm run dev` 调试；Docker 部署时先 `docker compose build`，再 `docker compose up -d`。
- 片源适配：Hub 后台「片源」页有《片源开发规范》，可以按规范开发自己的片源连接器；源码与 Issue：https://github.com/zoramedia/zora-hub 。
- 欢迎提交 Issue 和 Pull Request。
