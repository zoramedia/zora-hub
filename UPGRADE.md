# Zora 更新、补装 Hub 与手动升级

> 第一次看这篇？先看「一分钟看懂」。目录里已有更新脚本的，直接运行 `bash ./update.sh` 就行。

## 一分钟看懂

| 你想做的事 | 怎么做 |
| --- | --- |
| 更新 **Zora Web** | Zora 后台 →「设置 → 安全（或安全&远程访问）→ 软件更新」→「检查更新」→「立即更新到 latest」。不用终端，不用 update.sh |
| 更新 **updater** 或 **已装的 Zora Hub** | 进入安装目录：`cd <Zora安装目录> && bash ./update.sh`。已装 Hub 时默认同时更新 updater 和 Hub |
| 安装 Zora 时**没选 Hub**，现在想补装 | 同一个命令：`bash ./update.sh`。脚本会检测到没装 Hub，并询问「要现在安装并自动接入 Zora 吗？（推荐）[Y/n]」；也可以直接 `bash ./update.sh install-hub` |
| 只看帮助 / 有哪些模式 | `bash ./update.sh --help` |

**安装完成后，我的信息在哪？** 脚本每次结束都会打印具体文件路径；通常在这个目录（安装时自动生成）：

- `<Zora安装目录>/ZORA-INSTALL-GUIDE.txt`：**完整安装记录**，含 Zora 访问密码、Hub 管理员密码、统一访问 Key、地址、部署目录；补装 Hub 后也会追加到这里。权限 600，**不要公开分享**。
- `<Zora安装目录>/ZORA-UPDATE-LOG.txt`：每次手动更新 / 补装 Hub 的时间与结果。
- `<Zora安装目录>/update.sh`：更新 / 补装 Hub 脚本。
- `<Zora安装目录>/UPGRADE.md`：本说明的本地副本。
- 安装了 Hub 时，`<Hub安装目录>` 里还会放一份 `update.sh`、`.zora-install.env` 和 `ZORA-INSTALL-GUIDE.txt`，方便从 Hub 目录执行。

查看安装记录：`cat "<Zora安装目录>/ZORA-INSTALL-GUIDE.txt"`（里面的密码和 Key 请妥善保管）。

## 补装 Zora Hub（安装时没选 Hub）

在 Zora 安装目录直接运行：

~~~bash
cd <Zora安装目录>
bash ./update.sh
~~~

脚本开场会先**检测 Hub 是否已经安装**：

- 已经安装：显示 `已检测到 Zora Hub：<目录>`，然后正常更新 updater + Hub（相当于不带参数的全部更新）。
- 没有安装：提示 `未检测到 Zora Hub`，并询问是否**现在安装并自动接入 Zora**。直接回车 = 安装（推荐）；输入 `n` = 只更新 updater。非交互环境可设 `ZORA_YES=1` 自动同意，或显式执行 `bash ./update.sh install-hub`。

补装流程和你最初一键安装一样省事：先确认部署目录和端口（默认 `../zora-hub` / `26791`，管理员 admin，密码可自动生成），然后拉 Hub 镜像、启动并验证健康检查，再**自动把 Hub 地址、统一访问 Key、模型组 v1 和模型/TMDB/片源三个开关写入 Zora**，并重启 Zora Web 让配置立刻生效。

安装结束会在终端打印 Hub 管理后台地址、管理员用户名 / 密码、统一访问 Key，并把完整信息写进 `ZORA-INSTALL-GUIDE.txt`（同时复制一份到 Hub 目录）；最后打印文件位置。

补装不覆盖已有 Hub：如果目标目录已有 `docker-compose.yml` 或 `.env`，脚本会停止。旧安装请设 `ZORA_HUB_INSTALL_DIR`（或在状态文件里已有）后用 `bash ./update.sh hub` 更新。

## 平时更新

~~~bash
cd <Zora安装目录>
bash ./update.sh            # 自动检测：已装 Hub → 更新 updater + Hub；没装 → 询问是否补装
bash ./update.sh updater    # 只更新 updater
bash ./update.sh hub        # 更新已装 Hub；没装时会询问是否补装
bash ./update.sh install-hub # 直接补装 Hub 并自动接入 Zora
~~~

- 更新镜像会按「Docker Hub 直连 + 多个镜像加速源」重试，成功后打回 `.env` 里的原镜像名。
- 更新 Hub 前会把 `/app/data` 备份到 `<Hub目录>/backups/zorahub-data-<时间>.tgz`；备份失败默认中止。确认可跳过才设 `ZORA_SKIP_BACKUP=1`。
- 可设 `ZORA_MIRRORS="..."` 自定义镜像源（空格分隔）。
- 不执行 `docker compose down -v`，不删除任何数据卷；Hub 的 SQLite 迁移在容器启动时自动执行。

## 手动升级（不用 update.sh）

### Zora updater

~~~bash
cd <Zora安装目录>
docker compose pull updater
docker compose up -d --pull never updater
~~~

updater 不映射宿主机端口，不用在浏览器打开。拉不到时，把 `pengnanke/zora-media-updater:latest` 换成可用镜像源前缀，拉完再 `docker tag` 回原名。
更新助手镜像是多架构（amd64 + arm64），由 zora 仓库 `.github/workflows/build-zora-updater.yml` 单独构建：Actions 手动运行或推 `updater-YYYYMMDD` tag；不跟随 `build-*` 的 web 构建。一键安装 / update.sh 继续使用同一个 `pengnanke/zora-media-updater:latest`，不需要按架构改脚本。

### Zora Hub

先备份 Hub 数据（SQLite、WAL/SHM 与加密密钥都在 `/app/data`）：

~~~bash
cd <Hub安装目录>
mkdir -p backups
docker compose exec -T app tar -czf - -C /app/data . > "backups/zorahub-data-$(date +%Y%m%d-%H%M%S).tgz"
~~~

然后拉新镜像、重建并验证：

~~~bash
cd <Hub安装目录>
docker compose pull app
docker compose up -d --pull never app
docker compose ps app
curl -fsS http://127.0.0.1:26791/health
~~~

后端端口以 `.env` 的 `HUB_PORT` 为准；健康检查期望返回 `{"status":"ok","service":"zora-hub"}`。
镜像拉不动时对照架构：amd64 = `pengnanke/zora-hub:latest`，arm64 = `pengnanke/zora-hub-arm:latest`；可换镜像源前缀拉取后 `docker tag` 回原名。

### Zora Web（不建议手动）

优先用页面一键更新。若页面无法更新，按 `skills/zora-install/SKILL.md` 的「升级已有安装 → 手动升级」：备份 Postgres → 拉当前架构的 `ZORA_WEB_IMAGE` → `docker compose up -d --pull never` → 重写 updater 的 `/state/current-web-digest`。**不要**对已有实例重复调用设置密码 API，也不要 `down -v`。

## 更新后检查

~~~bash
curl -fsS http://127.0.0.1:<WEB_PORT>/api/health
curl -fsS http://127.0.0.1:<HUB_PORT>/health
curl -fsS -H "Authorization: Bearer <统一访问Key>" http://127.0.0.1:<HUB_PORT>/hub-info.json
~~~

`/hub-info.json` 返回 Hub 可用模型组（`groups`）、模型 / TMDB 源 / 片源启用计数；Zora 用它决定空 Hub 时自动回退本机配置。

## 一键安装后的自动配置（参考）

选择一起安装 Hub 时，`install.sh` 会先部署 Hub，再部署 Zora；Zora 的 `.env` 写入 `ZORA_HUB_BASE_URL`、`ZORA_HUB_ACCESS_KEY`、`ZORA_HUB_MODEL_GROUP=v1` 与三个 `ZORA_HUB_USE_* =1` 开关。

装完打开 Zora 就是 MVP：2 个默认片源已启用，TMDB 和模型有本机/默认回退；不用再进「聚合网关」手填。页面里的三个开关仍可手动改；模型/TMDB 在 Hub 没配置或请求失败时用自己的配置，片源 = 本机配置 + Hub 配置合并使用。
