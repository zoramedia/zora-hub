#!/usr/bin/env bash
# Zora 手动更新脚本（和 install.sh 同目录；安装时也会保存到 $INSTALL_DIR/update.sh）。
# 用法：
#   bash update.sh                 # 更新 updater + 已安装的 Zora Hub
#   bash update.sh updater         # 只更新 Zora 更新助手
#   bash update.sh hub             # 只更新 Zora Hub
#   bash update.sh --help
#
# Zora Web 不需要本脚本：打开 Zora →「设置 → 安全/软件更新」→「检查更新」→「立即更新」。
# 环境变量：ZORA_UPDATE_STATE_FILE、ZORA_MIRRORS、ZORA_SKIP_BACKUP=1。

set -Eeuo pipefail
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

if [ -t 1 ]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'; C_CYAN=$'\033[36m'
else
  C_RESET=''; C_BOLD=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_CYAN=''
fi
info() { printf '%s[Zora更新]%s %s\n' "$C_CYAN" "$C_RESET" "$*"; }
ok() { printf '%s[ OK ]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
fail() { printf '%s[FAIL]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

if [ "$#" -gt 0 ]; then
  case "$1" in
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    all) MODE=all ;;
    updater) MODE=updater ;;
    hub) MODE=hub ;;
    *) fail "未知参数：$1（用法：bash update.sh [all|updater|hub]）" ;;
  esac
else
  MODE=all
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
STATE_FILE="$SCRIPT_DIR/.zora-install.env"
if [ -n "${ZORA_UPDATE_STATE_FILE:-}" ]; then STATE_FILE="$ZORA_UPDATE_STATE_FILE"; fi
if [ -f "$STATE_FILE" ]; then
  # shellcheck disable=SC1090
  . "$STATE_FILE"
fi
if [ -z "${ZORA_INSTALL_DIR:-}" ]; then fail "找不到安装信息。请把 update.sh 放在安装目录，或设置 ZORA_UPDATE_STATE_FILE 指向 .zora-install.env。"; fi
if [ ! -f "$ZORA_INSTALL_DIR/docker-compose.yml" ]; then fail "Zora 安装目录无效：$ZORA_INSTALL_DIR"; fi

if have docker && docker info >/dev/null 2>&1; then
  DOCKER="docker"
elif have sudo && sudo docker info >/dev/null 2>&1; then
  DOCKER="sudo docker"
else
  fail "Docker daemon 不可用（需要 root 或当前用户有 docker 权限）。"
fi
if ! $DOCKER compose version >/dev/null 2>&1; then fail "未检测到 Docker Compose v2（docker compose）。"; fi

MIRRORS="${ZORA_MIRRORS:-} docker.1panel.dev docker.1ms.run docker.1panel.live dockerproxy.net docker.m.daocloud.io dockerproxy.cool docker.gmssh.com hub.zstack.dpdns.org docker.xuanyuan.me free.hubfast.cn dockerproxy.com docker.lefu.men docker.rimuru.cc docker.sparkcr.cn docker.mrxn.net hub.rat.dev docker.awsl9527.cn"
PULL_LOG="$(mktemp -t zora-update-pull.XXXXXX)"
cleanup() { rm -f "$PULL_LOG"; }
trap cleanup EXIT

pull_image() {
  local image="$1" mirror_path="$2" src try ok
  if [ -z "$mirror_path" ]; then mirror_path="$image"; fi
  for mirror in "" $MIRRORS; do
    if [ -z "$mirror" ]; then src="$image"; else src="$mirror/$mirror_path"; fi
    try=1
    while [ "$try" -le 3 ]; do
      info "拉取 $src（$try/3）"
      if have timeout; then timeout 120 $DOCKER pull "$src" >"$PULL_LOG" 2>&1 && ok=1 || ok=0; else $DOCKER pull "$src" >"$PULL_LOG" 2>&1 && ok=1 || ok=0; fi
      if [ "$ok" = 1 ]; then
        if [ "$src" != "$image" ]; then $DOCKER tag "$src" "$image" || return 1; fi
        if $DOCKER image inspect "$image" >/dev/null 2>&1; then ok "拉取成功：$image"; return 0; fi
      fi
      warn "拉取失败：$(tail -n 1 "$PULL_LOG" 2>/dev/null || true)"
      try=$((try + 1))
      sleep 2
    done
  done
  return 1
}

env_value() {
  local file="$1" key="$2" value=""
  if [ -f "$file" ]; then
    value="$(grep -E "^$key=" "$file" | tail -n 1 | cut -d= -f2- | tr -d '\"\r' || true)"
  fi
  printf '%s' "$value"
}

update_updater() {
  local file="$ZORA_INSTALL_DIR/.env" image=""
  image="$(env_value "$file" ZORA_UPDATER_IMAGE)"
  if [ -z "$image" ]; then image="pengnanke/zora-media-updater:latest"; fi
  info "更新 Zora 更新助手：$image"
  if ! pull_image "$image" ""; then fail "更新助手镜像拉取失败。"; fi
  if ! (cd "$ZORA_INSTALL_DIR" && $DOCKER compose up -d --pull never updater); then fail "更新助手重启失败。"; fi
  ok "Zora 更新助手已更新。下一次 Zora 页面内「检查更新」会使用新助手。"
}

update_hub() {
  local dir="$ZORA_HUB_INSTALL_DIR" file image port i backup
  if [ -z "$dir" ] || [ ! -f "$dir/docker-compose.yml" ]; then fail "未找到 Zora Hub 安装（ZORA_HUB_INSTALL_DIR=$dir）。"; fi
  file="$dir/.env"
  image="$(env_value "$file" ZORA_HUB_IMAGE)"
  if [ -z "$image" ]; then
    case "$(uname -m)" in aarch64|arm64) image="pengnanke/zora-hub-arm:latest" ;; *) image="pengnanke/zora-hub:latest" ;; esac
  fi
  port="$(env_value "$file" HUB_PORT)"
  if [ -z "$port" ]; then port=26791; fi

  if [ "${ZORA_SKIP_BACKUP:-0}" != "1" ]; then
    mkdir -p "$dir/backups"
    backup="$dir/backups/zorahub-data-$(date +%Y%m%d-%H%M%S).tgz"
    info "备份 Hub SQLite 数据到 $backup ..."
    if (cd "$dir" && $DOCKER compose exec -T app tar -czf - -C /app/data .) > "$backup" 2>/dev/null; then
      ok "Hub 数据已备份"
    else
      rm -f "$backup"
      fail "Hub SQLite 备份失败；为避免丢数据已中止。确认可跳过时设 ZORA_SKIP_BACKUP=1 后重试。"
    fi
  fi

  info "更新 Zora Hub：$image"
  if ! pull_image "$image" ""; then fail "Zora Hub 镜像拉取失败。"; fi
  if ! (cd "$dir" && $DOCKER compose up -d --pull never app); then fail "Zora Hub 重启失败。"; fi
  i=1
  while [ "$i" -le 60 ]; do
    if curl -fsS --max-time 3 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"service":"zora-hub"'; then
      ok "Zora Hub 已更新并通过健康检查（端口 $port）。"
      return 0
    fi
    sleep 2
    i=$((i + 1))
  done
  fail "Zora Hub 健康检查超时，请查看 $dir 下的 docker compose logs app。"
}

case "$MODE" in
  all)
    update_updater
    if [ -n "${ZORA_HUB_INSTALL_DIR:-}" ]; then update_hub; else info "未安装 Zora Hub，跳过 Hub 更新。"; fi
    ;;
  updater) update_updater ;;
  hub) update_hub ;;
esac

printf '\n%s更新完成。Zora Web 自身：在 Zora 页面「设置 → 安全/软件更新」点「检查更新」→「立即更新到 latest」。%s\n' "$C_BOLD" "$C_RESET"
