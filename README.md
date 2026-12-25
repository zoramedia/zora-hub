# Zora Hub

**Zora 的 AI 模型网关与片源聚合网关。**

Zora Hub 把多个大模型上游、多个片源、TMDB 与外部媒体库 Webhook 收拢到一个自托管服务：Zora 只需一个地址和一个访问 Key，Hub 负责挑选上游、依次故障转移、并发聚合、记录调用。

- 技术栈：Node.js 22 · TypeScript (ESM) · Fastify 5 · PostgreSQL 16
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

## 快速部署（Docker Compose）

要求：Docker Engine + Compose v2。

### 方式一：简单部署（只需管理员账号和密码）

```bash
git clone https://github.com/zoramedia/zora-hub.git
cd zora-hub
cp .env.example.simple .env
# 只改 .env 里的 HUB_ADMIN_USERNAME 和 HUB_ADMIN_PASSWORD
docker compose -p zorahub up -d --build
```

- 管理后台：`http://<主机>:26791/login` → `/admin`，用刚设置的管理员账号 / 密码登录。
- 统一访问 Key 自动生成，在「设置」页查看 / 复制。
- `CONFIG_ENCRYPTION_KEY` 无需设置：首次启动自动生成 256 位随机密钥，并保存到应用数据卷 `zorahub_appdata` 的 `/app/data/config-encryption-key`；重启 / 重建容器会继续使用。
- 内置 PostgreSQL 只在 Docker 私有网络中使用 `POSTGRES_HOST_AUTH_METHOD=trust`，**不设数据库密码，5432 也不映射到宿主机**。需要自定义数据库账号密码请用高级部署。
- 数据卷：`zorahub_zorahub_pgdata`（数据库）和 `zorahub_zorahub_appdata`（自动生成的加密密钥）；不要删除，不要 `docker compose down -v`。

### 方式二：高级部署（自定义数据库账号密码等）

```bash
git clone https://github.com/zoramedia/zora-hub.git
cd zora-hub
cp .env.example .env
# 编辑 .env：至少设置 HUB_ADMIN_PASSWORD，并按需自定义其余项
docker compose -p zorahub up -d --build
```

高级可配置项（完整示例见 `.env.example`）：

- `DB_USER` / `DB_NAME` / `DB_PASSWORD`：自定义内置 PostgreSQL 的账号 / 库名 / 密码；`POSTGRES_HOST_AUTH_METHOD=scram-sha-256`
- `CONFIG_ENCRYPTION_KEY`：可显式指定；留空同样会自动生成并持久化
- `HUB_ACCESS_KEY` / `PUBLIC_BASE_URL` / `HUB_PORT` 等

> `DB_USER` / `DB_NAME` / `DB_PASSWORD` 和 `POSTGRES_HOST_AUTH_METHOD` 只在**空数据卷首次初始化**时生效，之后改环境变量不会改变已有数据库。想换请先备份并迁移数据。

生成可选的加密密钥：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 直接 Docker 部署（不使用 Compose）

先构建镜像并创建资源：

```bash
docker build -t zorahub-app:local .
docker network create zorahub_net
docker volume create zorahub_pgdata
docker volume create zorahub_appdata
```

> 直接 Docker 的 db 必须带 `--privileged`（与 `docker-compose.yml` 的 db 配置一致）；不要把 5432 发布到宿主机。

**简单模式**（只设置管理员账号 / 密码）：

```bash
docker run -d --name zorahub-db --restart unless-stopped \
  --privileged \
  --network zorahub_net \
  -e POSTGRES_USER=zorahub -e POSTGRES_DB=zorahub \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  -v zorahub_pgdata:/var/lib/postgresql/data \
  postgres:16-alpine

until docker exec zorahub-db pg_isready -U zorahub -d zorahub; do sleep 1; done

docker run -d --name zorahub-app --restart unless-stopped \
  --network zorahub_net -p 26791:3000 \
  -e PGHOST=zorahub-db -e PGPORT=5432 -e PGUSER=zorahub -e PGDATABASE=zorahub \
  -e HUB_ADMIN_USERNAME=admin \
  -e HUB_ADMIN_PASSWORD='你的管理员密码' \
  -e HUB_DATA_DIR=/app/data \
  -v zorahub_appdata:/app/data \
  zorahub-app:local
```

**高级模式**（自己设置数据库账号密码等）：

```bash
docker run -d --name zorahub-db --restart unless-stopped \
  --privileged \
  --network zorahub_net \
  -e POSTGRES_USER=myuser -e POSTGRES_DB=mydb -e POSTGRES_PASSWORD='数据库密码' \
  -v zorahub_pgdata:/var/lib/postgresql/data \
  postgres:16-alpine

until docker exec zorahub-db pg_isready -U myuser -d mydb; do sleep 1; done

docker run -d --name zorahub-app --restart unless-stopped \
  --network zorahub_net -p 26791:3000 \
  -e PGHOST=zorahub-db -e PGPORT=5432 -e PGUSER=myuser -e PGDATABASE=mydb -e PGPASSWORD='数据库密码' \
  -e HUB_ADMIN_USERNAME=admin -e HUB_ADMIN_PASSWORD='管理员密码' \
  -e HUB_DATA_DIR=/app/data \
  -v zorahub_appdata:/app/data \
  zorahub-app:local
```

高级直接 Docker 也可加 `-e CONFIG_ENCRYPTION_KEY=...`、`-e HUB_ACCESS_KEY=...`、`-e PUBLIC_BASE_URL=...`；不设 `CONFIG_ENCRYPTION_KEY` 时同样首次启动自动生成。

启动后：

- 管理后台：`http://<主机>:26791/login` → `/admin`。
- 健康检查：`curl http://127.0.0.1:26791/health`。
- 查看日志：`docker logs -f zorahub-app`。
- Compose 部署容器名：`zorahub-app`（应用 / API）和 `zorahub-db`（PostgreSQL 16），宿主机 `26791` → 容器 `3000`。
- 首次启动幂等建表、创建管理员、创建默认路由组 `v1` 与 `v2`；没有 `HUB_ACCESS_KEY` 时自动生成 `zh_…` 访问 Key。
- 更新已有部署：`git pull --ff-only && docker compose -p zorahub up -d --build`。

**上线前必读：**

- `CONFIG_ENCRYPTION_KEY` 在已有加密数据后**不要更换**：可显式设置，也可留空让应用自动生成并保存到 `zorahub_appdata` 卷。丢失该卷或换错密钥会无法解密已保存的模型 API Key、片源凭据、TMDB 密钥、Webhook 密钥、访问 Key。
- `HUB_ADMIN_PASSWORD` 只在首次初始化管理员时生效，修改环境变量不会更新已有管理员的密码；后台目前没有改密界面。
- 默认 HTTP 适合内网；公网部署请放在 HTTPS 反向代理之后，并自行限制 `/login` 的访问频率。
- 不要 `docker compose down -v`，会删除数据库卷和 `zorahub_appdata`（加密密钥）卷。

## 接入 Zora

在 Zora「设置 → 聚合网关」填 Hub Base URL 和统一访问 Key，按需开启模型 / 片源 / TMDB；连接失败会回退 Zora 本机配置。

| Zora 侧设置 | 填写内容 |
| --- | --- |
| 聚合网关 → Hub Base URL | `http://<hub-host>:26791/v1`（或 `/v2`、`/v3`… 对应不同路由组） |
| 模型选择 → Model ID | `auto`（请求里的 `model` 会被忽略） |
| 片源 → 连接服务 | `http://<hub-host>:26791/connector` |
| TMDB API 地址 | `http://<hub-host>:26791/3` |
| TMDB 图片地址 | `http://<hub-host>:26791/img/t/p` |
| 外部库 Webhook 总线 | `http://<hub-host>:26791/webhook/library-landed` |

以上主机端口换成 Hub 实际可访问的地址。访问 Key 填 Hub「设置」页的统一访问 Key，模型、片源、TMDB API、Webhook 总线共用。

## 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `DATABASE_URL` | 空 | 可选：显式 PostgreSQL 连接串（设置后覆盖下面的 PG*） |
| `PGHOST` / `PGPORT` / `PGUSER` / `PGPASSWORD` / `PGDATABASE` | Compose 注入 | 连接内置 PostgreSQL；应用通过 pg 环境变量读取 |
| `CONFIG_ENCRYPTION_KEY` | 首次启动自动生成 | 加密 API Key / Token / 访问 Key 的主密钥；空时生成并保存到 `HUB_DATA_DIR/config-encryption-key`，已有数据后不要换 |
| `HUB_DATA_DIR` | 工作目录下 `data`（容器内 `/app/data`） | 应用数据目录；保存自动生成的加密密钥。Compose 挂载 `zorahub_appdata` |
| `HUB_ADMIN_USERNAME` | `admin` | 首次创建管理员的用户名 |
| `HUB_ADMIN_PASSWORD` | 空 | 首次创建管理员的密码（必填）；已有管理员后不再使用 |
| `HUB_ACCESS_KEY` | 空 | 首次生成访问 Key 时可指定；不填自动生成 `zh_…` |
| `PUBLIC_BASE_URL` | 空 | 管理后台展示 / 复制对接地址用的对外前缀；为空时按请求 Host 生成 |
| `DB_USER` / `DB_NAME` / `DB_PASSWORD` | `zorahub` / `zorahub` / 空 | Compose 内置 PostgreSQL 的账号 / 库名 / 密码（高级模式；仅首次初始化生效） |
| `POSTGRES_HOST_AUTH_METHOD` | `scram-sha-256` | 简单模式模板设为 `trust`（仅私有 Docker 网络）；高级模式用密码认证 |
| `HUB_PORT` | `26791` | Compose 映射的宿主机端口 |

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

## 本地开发

要求 Node.js 22+、npm、PostgreSQL 16（`docker-compose.yml` 的 `db` 没有向宿主机暴露 5432，需要自备 PostgreSQL，或临时给 `db` 加 `ports` 映射）。

```bash
npm install
# 在 .env 中写 DATABASE_URL 和 HUB_ADMIN_PASSWORD；CONFIG_ENCRYPTION_KEY 可不填（自动生成到 ./data）
npm run dev     # tsx src/server.ts，改代码后需重启
npm run build   # tsc 编译到 dist/
npm start       # node dist/server.js
```

没有自动化测试脚本，`npm run build` 可作为类型检查。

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
- 二次开发：Fork 后修改 `src/`，本地 `npm run dev` 调试；部署时重新执行 `docker compose -p zorahub up -d --build`。
- 欢迎提交 Issue 和 Pull Request。
