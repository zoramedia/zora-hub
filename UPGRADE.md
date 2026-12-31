# Zora 服务更新与手动升级

> 适用：通过 `install.sh` 安装的 Zora（Zora Web + updater）+ 可选 Zora Hub。
> Zora Hub 仓库、官网 wiki 和 zora-pay 的公开 skill 使用同一份更新说明。

## 先记住：哪个服务怎么更新

| 服务 | 推荐更新方式 | 是否用 update.sh |
| --- | --- | --- |
| Zora Web | Zora 后台 →「设置 → 安全（或安全&远程访问）→ 软件更新」→「检查更新」→「立即更新到 latest」 | **不用**。系统内自带检查更新与 updater，自动备份与失败回滚 |
| Zora updater（更新助手） | `bash <Zora目录>/update.sh updater` | 用脚本，或按下文手动升级 |
| Zora Hub | `bash <Zora目录>/update.sh hub` | 用脚本（默认先备份 SQLite），或按下文手动升级 |
| 两者一起 | `bash <Zora目录>/update.sh`（不带参数） | 默认同时升级 updater 和已安装的 Hub |

**Zora Web 不需要 update.sh**：它的 updater 会拉对应架构的新镜像、备份数据库、只替换 web 容器，验证失败自动回滚。不要把 Zora Web 也塞进 update.sh 重复升级。

## update.sh（安装时已自动保存）

`install.sh` 在安装时会顺便下载 `update.sh` 到：

- `<Zora安装目录>/update.sh`（主副本）
- `<Hub安装目录>/update.sh`（如果一起装了 Hub，也放一份）

安装信息写在 `<Zora安装目录>/.zora-install.env`（Hub 目录也有副本）。脚本靠它定位 updater 与 Hub；如果你的安装目录是自定义位置，直接进入该目录运行即可，或设置 `ZORA_UPDATE_STATE_FILE` 指向那份 `.zora-install.env`。

~~~bash
cd <Zora安装目录>
bash ./update.sh            # updater + 已安装的 Zora Hub
bash ./update.sh updater    # 只更新 updater 镜像并重建 updater 容器
bash ./update.sh hub        # 只更新 Hub（会先备份 SQLite，再拉镜像、重建、等 /health）
bash ./update.sh --help
~~~

行为：

- 更新镜像会按「Docker Hub 直连 + 多个镜像加速源」重试，拉取后重新 tag 回 `.env` 里的原镜像名。
- 更新 Hub 前执行 `docker compose exec -T app tar ... /app/data`，备份到 `<Hub目录>/backups/zorahub-data-<时间>.tgz`；备份失败默认中止。确认可跳过才设 `ZORA_SKIP_BACKUP=1`。
- 可设 `ZORA_MIRRORS="..."` 自定义镜像源（空格分隔）。
- 不执行 `docker compose down -v`，不删除任何数据卷。
- 脚本只升级镜像和重建对应容器；Hub 的数据库迁移在容器启动时自动执行（向前兼容的 DDL）。

## 手动升级（不用 update.sh）

### 1) Zora updater

~~~bash
cd <Zora安装目录>
docker compose pull updater
docker compose up -d --pull never updater
docker compose ps updater
~~~

如果拉不到，可把 `pengnanke/zora-media-updater:latest` 换成可用镜像源前缀，拉完再 `docker tag` 回原名。updater 本身不映射宿主机端口，不用在浏览器打开。

### 2) Zora Hub

先备份 Hub 数据（SQLite + WAL/SHM 与加密密钥都在 `/app/data`）：

~~~bash
cd <Hub安装目录>
mkdir -p backups
docker compose exec -T app tar -czf - -C /app/data . > "backups/zorahub-data-$(date +%Y%m%d-%H%M%S).tgz"
~~~

然后拉新镜像、重建并验证：

~~~bash
cd <Hub安装目录>
docker compose pull app                      # 按 .env 的 ZORA_HUB_IMAGE（amd64/arm64）
docker compose up -d --pull never app
docker compose ps app
curl -fsS http://127.0.0.1:26791/health       # 你的 HUB_PORT；期望 {"status":"ok","service":"zora-hub"}
~~~

镜像拉不动时，用 `.env` 中的 `ZORA_HUB_IMAGE` 对照架构：amd64 = `pengnanke/zora-hub:latest`，arm64 = `pengnanke/zora-hub-arm:latest`；可换镜像源前缀拉取后 `docker tag` 回原名，再 `docker compose up -d --pull never app`。

### 3) Zora Web（不建议手动）

首选上面的页面一键更新。若页面无法更新，按 Zora 的 `skills/zora-install/SKILL.md` 的「升级已有安装 → 手动升级」：备份 Postgres 后拉取当前架构的 `ZORA_WEB_IMAGE`，再 `docker compose up -d --pull never`，最后重新写入 updater 的 `/state/current-web-digest`。**不要**在已有实例上重复调设置密码 API，不要 `down -v`。

## 更新后检查

~~~bash
# Zora
curl -fsS http://127.0.0.1:<WEB_PORT>/api/health

# Hub
curl -fsS http://127.0.0.1:<HUB_PORT>/health
curl -fsS -H "Authorization: Bearer <统一访问Key>" http://127.0.0.1:<HUB_PORT>/hub-info.json
~~~

`/hub-info.json` 会返回 Hub 当前可用模型组（`groups`）、模型 / TMDB 源 / 片源的启用计数，Zora 用它决定空 Hub 时自动回退本机配置。

## 一键安装后的自动配置（参考）

选择一起安装 Hub 时，`install.sh` 会先部署 Hub，再部署 Zora；Zora 的 `.env` 写入：

- `ZORA_HUB_BASE_URL=http://<局域网IP>:<HUB_PORT>`
- `ZORA_HUB_ACCESS_KEY=zh_...`（安装时生成，同时写入 Hub `HUB_ACCESS_KEY`）
- `ZORA_HUB_MODEL_GROUP=v1`
- `ZORA_HUB_USE_MODELS=1`、`ZORA_HUB_USE_SOURCES=1`、`ZORA_HUB_USE_TMDB=1`

所以装完打开 Zora 就是 MVP：4 个默认片源已启用、TMDB 和模型有本机/默认回退；不需要再进「聚合网关」手填。页面里的三个开关仍可手动改；Zora 的模型/TMDB 在 Hub 没配置或请求失败时自动用自己的配置，片源 = 本机配置 + Hub 配置合并使用。
