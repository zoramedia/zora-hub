# Zora Hub

**Zora 的 AI 模型网关与片源聚合网关。**

Zora Hub 把多个大模型上游、多个片源、TMDB 与外部媒体库 Webhook 收拢到一个自托管服务：Zora 只需一个地址和一个访问 Key，Hub 负责挑选上游、依次故障转移、并发聚合、记录调用。

- 技术栈：Node.js 22 · TypeScript (ESM) · Fastify 5 · SQLite（Node 内置 `node:sqlite`，无需外部数据库）
- 中文管理后台：`/admin`，默认宿主机端口 `26791`
- 一个统一访问 Key 覆盖模型、片源、TMDB API、Webhook 总线（TMDB 图片与 `/health` 免 Key）

## 亮点

| 能力 | Zora 中填写 | 说明 |
| --- | --- | --- |
| 模型网关 | `http://<hub>:26791/v1`，Model ID 填 `auto` | 每个路由组一个 OpenAI Chat Completions 兼容地址，组内模型按顺序故障转移 |
| 片源连接器 | `http://<hub>:26791/connector` | 把 PanSou / Prowlarr / 纸鸢磁力 / 海搜 聚合成一个 Zora Connector v1 连接器 |
| TMDB API 代理 | `http://<hub>:26791/3` | 按顺序尝试多个 TMDB 源，支持 API Key / Bearer / 无认证 |
| TMDB 图片代理 | `http://<hub>:26791/img/t/p` | 匿名访问，按源顺序回退图片地址，带 24 小时缓存头 |
| 外部库 Webhook 总线 | `http://<hub>:26791/webhook/library-landed` | 一次回调分发给所有启用的 Emby / Jellyfin / Plex / 自定义 Webhook |
| 健康检查 | `http://<hub>:26791/health` | 无需 Key，返回 `{ "status": "ok", "service": "zora-hub" }` |

- **模型网关**：模型池统一维护上游（内置 DeepSeek、通义千问、Kimi、智谱 GLM、OpenAI、Anthropic、Gemini、Ollama、Kilo 免费池等预设），路由组按顺序故障转移，连续失败进入冷却；支持流式透传；Anthropic 原生 Messages 上游会自动转成 OpenAI Chat Completions（含 SSE）。
- **片源连接器**：后台管理各片源凭据并可「检测」；聚合搜索并发调用所有启用片源，单源失败不影响其它源，结果带 `ok` / `degraded` / `fault` 状态；实现 Zora Connector v1（`manifest.json`、`/search`、字幕接口）。
- **TMDB 代理**：多源故障转移；`400` / `404` 正常返回不切换；全部失败 502、没有启用源 503。
- **外部库 Webhook**：Emby / Jellyfin 调 `Library/Refresh`，Plex 按分库逐个刷新，自定义 Webhook 原样转发 `library.landed` JSON；所有启用目标并发调用，单目标失败不影响其它目标。
- **管理后台与安全**：模型池、路由组、片源、TMDB 源、Webhooks、调用日志、设置一应俱全；敏感配置用 AES-256-GCM 加密入库，管理员密码 scrypt，会话 Cookie + CSRF。

## 快速部署（Docker Compose，传统方式）

要求：Docker Engine + Compose v2。默认直接使用 Docker Hub 镜像 **pengnanke/zora-hub:latest**。只需一个容器和一个数据卷：数据库使用 Node 内置的 SQLite（`node:sqlite`），不再需要 PostgreSQL 容器或外部数据库。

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

> `HUB_ADMIN_PASSWORD` 只在首次创建管理员时生效。

### AI 交互式安装（Skill）

不想自己敲命令？把 [`skills/zora-hub-install/SKILL.md`](./skills/zora-hub-install/SKILL.md) 交给你的 AI（或提供该文件的 raw URL），说「按这个 skill 帮我安装 Zora Hub」。这个 Skill 自带 `docker-compose.yml` 和 `.env` 默认模板：AI 会先检查环境、给出推荐的部署路径和端口，问清服务器信息和管理员账号，按对话答案改好模板后直接拉 Docker Hub 镜像启动并验证——**不需要 clone 代码或本地构建**。上面的 Docker Compose 传统方式仍然可用。

要安装 Zora 本身？把 [`skills/zora-install/SKILL.md`](./skills/zora-install/SKILL.md) 交给 AI，说「按这个 skill 安装 Zora」。它不需要源码，纯拉取远程镜像；安装时会先问是否一并安装 Zora Hub（推荐），装完还会说明如何配置 Zora「设置 → 聚合网关」。

### 脚本一键安装（第二种方式）

不想经过 AI，也可以直接在 Linux 服务器终端运行：

```bash
bash -c "$(curl -sSLf https://raw.githubusercontent.com/zoramedia/zora-hub/main/skills/zora-install/install.sh)"
```

脚本会检查 Linux amd64/arm64 + Docker，先问是否一起安装 Zora Hub（推荐），再问目录、端口和密码，纯拉取远程镜像并验证，最后输出聚合网关配置说明，并把完整安装信息（含访问密码和聚合网关配置）保存到 `$INSTALL_DIR/ZORA-INSTALL-GUIDE.txt`。脚本源码在 [`skills/zora-install/install.sh`](./skills/zora-install/install.sh)，支持的环境变量见文件头部。

## 多架构镜像（amd64 / arm64）

`pengnanke/zora-media-web:latest`、`pengnanke/zora-media-updater:latest`、`pengnanke/zora-hub:latest` 都同时发布 `linux/amd64` 和 `linux/arm64`（arm64/v8）。一键脚本支持 `x86_64` / `amd64` / `aarch64` / `arm64` 主机；`armv7l` 等 32 位 ARM 不支持。

维护者在 amd64 主机上重建多架构镜像时，先用 QEMU 注册 arm64 binfmt（一次即可），并创建 `docker-container` 驱动的 Buildx builder：

```bash
docker run --privileged --rm tonistiigi/binfmt --install arm64
docker buildx create --name zora-multi --driver docker-container --use --bootstrap
docker buildx inspect zora-multi   # Platforms 应包含 linux/amd64 和 linux/arm64
```

Web 与 updater（在 Zora 镜像源码目录；先 `docker login`）：

```bash
docker buildx build --platform linux/amd64,linux/arm64 \
  --build-arg IMAGE_TAG=latest --build-arg GIT_SHA=<当前提交SHA> \
  --build-arg DOCKER_MIRROR=docker.1ms.run \
  -t pengnanke/zora-media-web:latest --push .

docker buildx build --platform linux/amd64,linux/arm64 \
  -f updater/Dockerfile --build-arg DOCKER_MIRROR=docker.1ms.run \
  -t pengnanke/zora-media-updater:latest --push updater
```

Zora Hub（本仓库）：

```bash
docker buildx build --platform linux/amd64,linux/arm64 \
  -t pengnanke/zora-hub:latest --push .
```

- 多平台构建并推送要用 `docker-container` 等支持多架构 manifest 的 builder，并加 `--push`；默认 `docker` 驱动的 builder 只适合本机单架构。
- 建议先用临时 tag 验证；确认没问题后再更新 `latest`。用 `docker buildx imagetools inspect <image>:latest` 查看，`Platform` 必须同时有 `linux/amd64` 和 `linux/arm64`。
- 只补 ARM64 时，可先 `--platform linux/arm64 -t <repo>:arm64-test --push`，再用 `docker buildx imagetools create` 把原 amd64 manifest 和新 arm64 manifest 合成新的 `latest`；完成后删除临时 tag。
- QEMU 下 `npm ci` 和 Next.js 构建较慢、占磁盘（4 核 8GB 机器约半小时），构建前确认 Docker 数据盘空间充足；ARM 原生机器会快很多。
- 2026-12-28：三个 `latest` 均已包含 amd64 + arm64；web digest `sha256:011d9580d030a21228cb0e9ab10b751f6c6ed292aeca22361aa10eb6521faa0a`，updater digest `sha256:f2d71d2a1db9a01ff8e8aaf6dcc6213238774df9441fffe0eefa68b20d5cd26d`，hub digest `sha256:eaa7a3ae1231ea6e4450fc28eb5248afc67939e927fca25edbbbe87962df803b`。

## 接入 Zora

在 Zora「设置 → 聚合网关」填 Hub 根地址、统一访问 Key 和模型组路径，按需勾选模型 / 片源 / TMDB 优先走 Hub；连接失败会回退 Zora 本机配置。

| Zora 侧设置 | 填写内容 |
| --- | --- |
| 聚合网关 → Hub 地址 | `http://<服务器局域网IP>:26791`（**根地址，不要带 `/v1` 或 `/connector`**；把 `<服务器局域网IP>` 换成服务器的局域网 IP；Hub 在另一台机器时填那台机器的 IP 或域名） |
| 统一访问 Key | Hub 管理后台 →「设置」页查看；模型、片源、TMDB API、Webhook 共用 |
| 模型组路径 | `v1`（或 `v2`、`v3`… 对应的路由组名，不带斜杠；Model ID 自动使用 `auto`） |
| Hub 超时 | 默认 `15000`；填完点「保存」→「测试连接」 |

Zora 会根据根地址和模型组路径自动拼接 `/v1/...`、`/connector`、`/3`、`/img/t/p` 与 `/webhook/library-landed`。先把 Hub 的模型池 / 路由组、片源、TMDB 源配好再测试。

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

## 管理后台

| 页面 | 路径 |
| --- | --- |
| 概览 | `/admin` |
| 模型池 | `/admin/models` |
| 路由组 | `/admin/groups` |
| 片源 | `/admin/sources`（片源开发规范：`/admin/sources/guide`） |
| TMDB 源 | `/admin/tmdb` |
| 外部库 Webhooks | `/admin/webhooks` |
| 调用日志 | `/admin/logs` |
| 设置 | `/admin/settings` |

- **模型池**：统一维护所有上游模型。常用厂商有预设（自动填 Base URL、协议、默认模型）；支持 OpenAI 兼容与 Anthropic 原生协议，超时默认 30 秒，可加额外请求头。
- **路由组**：每个组暴露 `{hub}/<slug>`（默认 `v1`、`v2`）。在组详情里把模型加入故障转移链，拖拽排序后点**保存顺序**；只尝试已启用的组和模型。
- **片源**：支持 PanSou（115 / quark / uc / guangya / 123 / tianyi / magnet）、Prowlarr（magnet）、纸鸢磁力（magnet，新建后需手动勾选启用）、海搜（quark / uc / 115 / tianyi / 123 / guangya）。添加后可「检测」，失败会写入状态与错误。
- **TMDB 源**：按列表顺序依次尝试；填 Base URL（只填域名会自动补 `/3`）、图片地址、认证方式与密钥，可「检测」。
- **外部库 Webhooks**：Emby / Jellyfin / Plex 填服务根地址，自定义 Webhook 填目标 URL；同类可添加多个。地址不要带查询参数。
- **调用日志**：记录 `chat` / `tmdb` / `source.search` / `source.subtitles` / `webhook`，后台显示最近 150 条。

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
| `POST /webhook/library-landed` | 入库 Webhook 总线 |
| `GET /health` | 健康检查（免 Key） |

- 模型响应头带 `x-zora-hub-group` 与 `x-zora-hub-model`；链路全部失败返回 `502`（错误里带每次尝试的 `attempts`），没有启用模型返回 `503`。
- 片源搜索响应 `status` 为 `ok` / `degraded` / `fault`，最多 500 条；单源默认最多 100 条、超时 20 秒。
- 模型故障转移按组内顺序；失败会冷却 15 秒 × 连续失败次数（最高 120 秒），全部在冷却中仍会整链尝试。流式请求只在收到上游首个事件前可切换模型。
- Webhook 单目标超时 15 秒、不跟随重定向；`2xx` 只表示接收方接受刷新请求，不代表媒体库已完成索引。

## 安全与数据

- `CONFIG_ENCRYPTION_KEY` 经 SHA-256 派生 256 位密钥，用 AES-256-GCM 加密模型 API Key、片源凭据、TMDB 密钥、Webhook 密钥、统一访问 Key。
- 管理员密码用 scrypt 哈希保存；后台会话随机生成、存 `hub_sessions`、有效期 7 天；修改类请求要求 `_csrf`。
- 访问 Key 形如 `zh_…`，在「设置」页可轮换；轮换后旧 Key 立即失效，需要同步更新 Zora。
- 数据表：`hub_admins`、`hub_sessions`、`hub_settings`、`hub_groups`、`hub_models`、`hub_group_models`、`hub_sources`、`hub_subtitle_refs`、`hub_tmdb_sources`、`hub_webhook_targets`、`hub_logs`。
- 日志表不会自动清理，后台只显示最近 150 条；日志不会主动写密码 / Key / Token，但会保存上游错误摘要，数据库仍应按敏感数据管理。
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
  server.ts            Fastify 入口：后台页面、模型网关、连接器、TMDB、Webhook 路由
  gateway.ts           路由组加载、故障转移、超时、冷却、流式转发
  anthropic-compat.ts  OpenAI Chat Completions ↔ Anthropic Messages（含 SSE）
  llm-presets.ts       模型厂商预设
  sources.ts           片源适配器、能力清单、聚合搜索、字幕聚合
  tmdb-proxy.ts        TMDB API / 图片代理与失败切换
  webhook-bus.ts       外部库 Webhook 分发
  db.ts / crypto.ts / config.ts / templates.ts / source-dev-guide.ts
```

## 已知限制

- 单管理员：无多用户、权限或改密界面；`HUB_ADMIN_PASSWORD` 只在首次初始化时生效。
- 后台片源表单目前只提供 PanSou、Prowlarr、纸鸢磁力、海搜；`zora_connector` 适配器与字幕聚合能力存在，但没有后台录入入口。
- 片源的 `timeout_ms` / `max_results` 新建后固定为 20000 / 100，后台表单暂不提供修改。
- Anthropic 兼容层只覆盖文本与工具调用，多模态内容块、`response_format` 等不转发，`max_tokens` 默认 8192。
- 流式故障转移只在首个事件前可切换。
- 模型厂商预设是静态列表，模型 ID 可能过期，可在编辑页手动改；调用日志无自动清理。
- 海搜每日额度标记与纸鸢 token / 规则缓存保存在进程内存，重启后清空。

## 开源许可证与二次开发

本项目采用 [MIT License](./LICENSE) 开源。你可以自由使用、复制、修改、合并、发布、分发、再许可和销售本项目的副本，也可以二次开发；只需在副本或实质性部分中保留原始版权声明和本许可证文本。

- 许可证全文：[`LICENSE`](./LICENSE)
- 二次开发：Fork 后修改 `src/`，本地 `npm run dev` 调试；Docker 部署时先 `docker compose build`，再 `docker compose up -d`。
- 片源适配：Hub 后台「片源」页有《片源开发规范》，可以按规范开发自己的片源连接器；源码与 Issue：https://github.com/zoramedia/zora-hub 。
- 欢迎提交 Issue 和 Pull Request。
