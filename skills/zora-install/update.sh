#!/usr/bin/env bash
# Zora 更新 / 维护脚本（和 install.sh 同目录；安装时也会保存到 $INSTALL_DIR/update.sh）。
#
# 直接运行：
#   bash update.sh               自动检测 Hub 是否安装；没装会询问是否“现在补装 Zora Hub”
#                                （推荐，装好会自动接入 Zora）；已装则更新 updater + Hub。
# 指定操作：
#   bash update.sh updater       只更新 Zora 更新助手
#   bash update.sh hub           更新已安装的 Hub；未装则询问是否现在安装
#   bash update.sh install-hub   补装 Hub 并自动接入 Zora（不用再去「设置 → 聚合网关」手填）
#   bash update.sh hub-chrom     把 Hub 升级为 Chromium sidecar（增强），支持 SeedHub 搜索
#   bash update.sh --help        查看帮助
#
# Zora Web 不用本脚本：在 Zora 页面「设置 → 安全/软件更新」点「检查更新」→「立即更新到 latest」。
# 环境变量：ZORA_UPDATE_STATE_FILE、ZORA_MIRRORS、ZORA_SKIP_BACKUP=1、ZORA_YES=1、ZORA_HUB_VARIANT=standard|chromium。
# 补装 Hub 时还可预填：ZORA_HUB_DIR、ZORA_HUB_PORT、ZORA_HUB_ADMIN_USERNAME、
# ZORA_HUB_ADMIN_PASSWORD、ZORA_HUB_ACCESS_KEY、ZORA_HUB_PUBLIC_URL、ZORA_LAN_IP。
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

usage() {
  cat <<'HELP'
Zora 更新 / 维护脚本

用法：
  bash update.sh                自动检测 Hub；未安装时询问是否现在补装，已安装则更新 updater + Hub
  bash update.sh updater        只更新 Zora 更新助手
  bash update.sh hub            更新 Hub；未安装时询问是否现在安装
  bash update.sh install-hub    补装 Zora Hub 并自动接入 Zora
  bash update.sh hub-chrom      将 Hub 升级为 Chromium sidecar（增强）；支持 SeedHub
  bash update.sh --help         显示本帮助

标准版 zora-hub 镜像约 69MB；Chromium sidecar（增强）额外约 430MB，合计约 500MB，首次安装更久。

Zora Web 的更新请到 Zora 页面「设置 → 安全/软件更新」→「检查更新」→「立即更新到 latest」。
装完 Hub 后会打印并把完整信息写入安装记录文件；更新记录也会保存到文件里。
常用：ZORA_YES=1 对补装提示直接同意。ZORA_SKIP_BACKUP=1 跳过更新 Hub 前的 SQLite 备份（不推荐）。
HELP
}

have_tty() {
  if [ -t 0 ] || [ -t 1 ]; then return 0; fi
  if { exec 3</dev/tty; } 2>/dev/null; then exec 3<&-; return 0; fi
  return 1
}

ANSWER=""
# Use readline's own -p prompt. Printing the prompt separately makes readline
# mis-measure wrapped input, which makes the cursor jump while editing.
ask_text() {
  local prompt="$1" default_value="${2:-}" line=""
  if [ -t 0 ]; then
    IFS= read -r -e -p "$prompt" line || true
  elif { exec 3</dev/tty; } 2>/dev/null; then
    IFS= read -r -e -p "$prompt" line <&3 || true
    exec 3<&-
  else
    printf '%s' "$prompt" >&2
    IFS= read -r line || true
  fi
  if [ -z "$line" ]; then line="$default_value"; fi
  ANSWER="$line"
}
ask_secret() {
  local prompt="$1" line=""
  if [ -t 0 ]; then
    IFS= read -r -s -e -p "$prompt" line || true
    printf '\n' >&2
  elif { exec 3</dev/tty; } 2>/dev/null; then
    IFS= read -r -s -e -p "$prompt" line <&3 || true
    exec 3<&-
    printf '\n' >&2
  else
    printf '%s' "$prompt" >&2
    IFS= read -r line || true
  fi
  ANSWER="$line"
}
is_yes() { case "$1" in 1|y|Y|yes|YES|true|TRUE|是|好) return 0;; *) return 1;; esac; }
valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }
is_safe_password() { [[ "$1" =~ ^[A-Za-z0-9@._-]{6,}$ ]]; }
is_safe_username() { [[ "$1" =~ ^[A-Za-z0-9_.-]+$ ]]; }

port_in_use() {
  local port="$1" listeners=""
  if have ss; then
    listeners="$(ss -ltn 2>/dev/null || true)"
  elif have netstat; then
    listeners="$(netstat -ltn 2>/dev/null || true)"
  else
    (exec 3<>/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1 && return 0
    return 1
  fi
  printf '%s\n' "$listeners" | grep -E "[:.]${port}([[:space:]]|$)" >/dev/null
}
find_free_port() {
  local p="$1" end=$(( $1 + 100 ))
  while [ "$p" -le "$end" ] && [ "$p" -le 65535 ]; do
    if ! port_in_use "$p"; then printf '%s' "$p"; return 0; fi
    p=$(( p + 1 ))
  done
  return 1
}
prompt_port() {
  local label="$1" default_port="$2" env_value="${3:-}" suggested alt
  if [ -n "$env_value" ]; then
    valid_port "$env_value" || fail "$label 端口无效：$env_value"
    if port_in_use "$env_value"; then fail "$label 端口 $env_value 已被占用"; fi
    ANSWER="$env_value"
    return 0
  fi
  suggested="$default_port"
  if port_in_use "$suggested"; then
    alt="$(find_free_port $(( suggested + 1 )) || true)"
    if [ -n "$alt" ]; then warn "$label 默认端口 $suggested 已被占用，推荐 $alt"; suggested="$alt"; fi
  fi
  while :; do
    ask_text "$label 端口 [$suggested]: " "$suggested"
    if ! valid_port "$ANSWER"; then warn "请输入 1-65535 的端口号。"; continue; fi
    if port_in_use "$ANSWER"; then warn "端口 $ANSWER 已被占用，请换一个。"; continue; fi
    return 0
  done
}
generate_password() {
  local p=""
  if have openssl; then p="$(openssl rand -hex 16 2>/dev/null || true)"; fi
  if [ -z "$p" ] && have python3; then p="$(python3 -c 'import secrets; print(secrets.token_hex(16))' 2>/dev/null || true)"; fi
  if [ -z "$p" ]; then p="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-32 || true)"; fi
  printf '%s' "$p"
}

# 选择 Zora 能从容器里访问到 Hub 的地址：优先局域网 IP，其次主机名解析地址，最后回退默认路由网关/环回。
detect_lan_ip() {
  local ip=""
  if [ -n "${ZORA_LAN_IP:-}" ]; then printf '%s' "$ZORA_LAN_IP"; return 0; fi
  if have ip; then
    ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  fi
  if [ -z "$ip" ] && have hostname; then
    ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+(\.[0-9]+){3}$' | grep -v '^127\.' | head -n1 || true)"
  fi
  if [ -z "$ip" ] && have ip; then ip="$(ip -4 route 2>/dev/null | awk '/^default/ {print $3; exit}' || true)"; fi
  if [ -z "$ip" ]; then ip="127.0.0.1"; fi
  printf '%s' "$ip"
}

CHROM_HUB=0
if [ "$#" -gt 0 ]; then
  case "$1" in
    -h|--help) usage; exit 0 ;;
    all|auto) MODE=auto ;;
    updater) MODE=updater ;;
    hub) MODE=hub ;;
    install-hub|add-hub) MODE=install-hub ;;
    hub-chrom|install-hub-chrom|chrom) CHROM_HUB=1; MODE=install-hub ;;
    *) fail "未知参数：$1（bash update.sh --help 查看用法）" ;;
  esac
else
  MODE=auto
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

GUIDE_FILE="$ZORA_INSTALL_DIR/ZORA-INSTALL-GUIDE.txt"
UPDATE_LOG="$ZORA_INSTALL_DIR/ZORA-UPDATE-LOG.txt"
UPGRADE_FILE="$ZORA_INSTALL_DIR/UPGRADE.md"
HUB_INSTALLED=0
if [ -n "${ZORA_HUB_INSTALL_DIR:-}" ] && [ -f "$ZORA_HUB_INSTALL_DIR/docker-compose.yml" ]; then HUB_INSTALLED=1; fi
if [ "$HUB_INSTALLED" = 0 ]; then
  hub_guess="$(dirname -- "$ZORA_INSTALL_DIR")/zora-hub"
  if [ -f "$hub_guess/docker-compose.yml" ] && [ -f "$hub_guess/.env" ]; then
    ZORA_HUB_INSTALL_DIR="$hub_guess"
    HUB_INSTALLED=1
    info "在 $hub_guess 发现 Zora Hub 安装，按已安装处理。"
  fi
fi
if [ "$HUB_INSTALLED" = 0 ] && [ -n "${ZORA_HUB_INSTALL_DIR:-}" ]; then
  warn "状态里的 Hub 目录不存在或缺少 compose 文件：$ZORA_HUB_INSTALL_DIR（按未安装处理）"
  ZORA_HUB_INSTALL_DIR=""
fi
if [ ! -f "$UPDATE_LOG" ]; then
  printf '# Zora 更新记录\n# 位置：%s\n' "$UPDATE_LOG" > "$UPDATE_LOG" 2>/dev/null || true
  chmod 600 "$UPDATE_LOG" 2>/dev/null || true
fi

if have docker && docker info >/dev/null 2>&1; then
  DOCKER="docker"
elif have sudo && sudo docker info >/dev/null 2>&1; then
  DOCKER="sudo docker"
else
  fail "Docker daemon 不可用（需要 root 或当前用户有 docker 权限）。"
fi
if ! $DOCKER compose version >/dev/null 2>&1; then fail "未检测到 Docker Compose v2（docker compose）。"; fi

if [ "$HUB_INSTALLED" = 1 ]; then ok "已检测到 Zora Hub：$ZORA_HUB_INSTALL_DIR"; else info "未检测到 Zora Hub 本地安装（有需要可以现在补装）。"; fi

should_install_hub() {
  if [ "${ZORA_YES:-0}" = "1" ]; then return 0; fi
  if ! have_tty; then return 1; fi
  ask_text "未检测到 Zora Hub。要现在安装并自动接入 Zora 吗？（推荐）[Y/n]: " "y"
  is_yes "$ANSWER"
}

case "$MODE" in
  auto)
    if [ "$HUB_INSTALLED" = 1 ]; then
      MODE=all
    elif should_install_hub; then
      MODE=install-hub
    else
      info "已跳过 Hub 安装。以后要补装可运行：bash \"$SCRIPT_DIR/update.sh\" install-hub"
      MODE=updater
    fi
    ;;
  hub)
    if [ "$HUB_INSTALLED" = 0 ]; then
      if should_install_hub; then MODE=install-hub
      else info "未安装 Zora Hub。以后要安装可运行：bash \"$SCRIPT_DIR/update.sh\" install-hub"; exit 0; fi
    fi
    ;;
esac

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


wait_http_contains() {
  local url="$1" needle="$2" i=1
  while [ "$i" -le 90 ]; do
    if curl -fsS --max-time 3 "$url" 2>/dev/null | grep -Fq -- "$needle"; then return 0; fi
    printf '.' >&2
    sleep 2
    i=$((i + 1))
  done
  printf '\n' >&2
  return 1
}

set_env_value() {
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp)"
  KEY="$key" VAL="$value" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VAL"] } index($0, k "=") == 1 { if (!seen) { print k "=" v; seen=1 } next } { print } END { if (!seen) print k "=" v }' "$file" > "$tmp" || { rm -f "$tmp"; return 1; }
  mv "$tmp" "$file"
}

log_update() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$UPDATE_LOG"
}

save_state_with_hub() {
  local tmp
  tmp="$(mktemp)"
  printf 'ZORA_INSTALL_DIR=%q\n' "$ZORA_INSTALL_DIR" > "$tmp"
  printf 'ZORA_HUB_INSTALL_DIR=%q\n' "$ZORA_HUB_INSTALL_DIR" >> "$tmp"
  mv "$tmp" "$STATE_FILE"
  chmod 600 "$STATE_FILE" 2>/dev/null || true
  cp "$STATE_FILE" "$ZORA_HUB_INSTALL_DIR/.zora-install.env" 2>/dev/null || true
  if [ -f "$SCRIPT_DIR/update.sh" ]; then cp "$SCRIPT_DIR/update.sh" "$ZORA_HUB_INSTALL_DIR/update.sh" 2>/dev/null || true; chmod +x "$ZORA_HUB_INSTALL_DIR/update.sh" 2>/dev/null || true; fi
  if [ -f "$UPGRADE_FILE" ]; then cp "$UPGRADE_FILE" "$ZORA_HUB_INSTALL_DIR/UPGRADE.md" 2>/dev/null || true; fi
}

append_hub_install_guide() {
  local stamp
  stamp="$(date '+%Y-%m-%d %H:%M:%S')"
  {
    printf '\n==============================================================\n'
    printf 'Zora Hub 补装完成（%s）\n' "$stamp"
    printf '==============================================================\n'
    printf 'Zora Hub 管理后台：%s/login\n' "$HUB_URL"
    printf 'Zora Hub 管理员：%s / %s\n' "$HUB_ADMIN_USERNAME" "$HUB_ADMIN_PASSWORD"
    printf '统一访问 Key：%s\n' "$HUB_ACCESS_KEY"
    printf 'Zora Hub 部署目录：%s\n' "$HUB_INSTALL_DIR"
    printf '数据卷：zorahub_zorahub_appdata · SQLite：/app/data/zora-hub.sqlite\n'
    printf '聚合网关：已自动写入 Zora（地址、Key、模型组 v1、三个开关），并已重启 Zora Web。\n'
    printf '如果以后要更新：bash "%s/update.sh" 或 bash "%s/update.sh" hub\n' "$ZORA_INSTALL_DIR" "$ZORA_INSTALL_DIR"
    printf '更新说明：%s\n' "$UPGRADE_FILE"
    printf '更新记录：%s\n' "$UPDATE_LOG"
    printf '本次补装时间：%s\n' "$stamp"
  } >> "$GUIDE_FILE"
  chmod 600 "$GUIDE_FILE" 2>/dev/null || true
  cp "$GUIDE_FILE" "$HUB_INSTALL_DIR/ZORA-INSTALL-GUIDE.txt" 2>/dev/null || true
  chmod 600 "$HUB_INSTALL_DIR/ZORA-INSTALL-GUIDE.txt" 2>/dev/null || true
}

hub_chrom_image() {
  case "$(uname -m)" in
    aarch64|arm64) printf '%s' "pengnanke/zora-hub-chrom-arm:latest" ;;
    *) printf '%s' "pengnanke/zora-hub-chrom:latest" ;;
  esac
}

hub_browser_override() {
  cat <<'ZORA_HUB_BROWSER_OVERRIDE'
services:
  app:
    environment:
      ZORA_SEEDHUB_BROWSER_URL: http://browser:3100
  browser:
    image: ${ZORA_SEEDHUB_BROWSER_IMAGE:-pengnanke/zora-hub-chrom:latest}
    container_name: zorahub-browser
    restart: unless-stopped
    command: ["sh", "-c", "Xvfb :99 -screen 0 1365x900x24 -nolisten tcp -ac >/tmp/xvfb.log 2>&1 & export DISPLAY=:99; exec node dist/seedhub-browser-server.js"]
    environment:
      ZORA_SEEDHUB_BROWSER_PORT: "3100"
    networks: [zorahub_net]
ZORA_HUB_BROWSER_OVERRIDE
}

choose_hub_variant() {
  if [ "$CHROM_HUB" != 1 ]; then
    case "${ZORA_HUB_VARIANT:-}" in
      chromium|chrom|enhanced) CHROM_HUB=1 ;;
      ""|standard|标准|标准版) ;;
      *) fail "ZORA_HUB_VARIANT 只能是 standard 或 chromium。" ;;
    esac
  fi
  if [ "$CHROM_HUB" = 1 ] || [ "${ZORA_YES:-0}" = "1" ] || ! have_tty; then return 0; fi
  printf '\n请选择 Zora Hub 版本：\n' >&2
  printf '  1) 标准版：zora-hub 约 69MB 下载，安装较快。\n' >&2
  printf '  2) Chromium sidecar（增强）：额外约 430MB（合计约 500MB）；首次安装更久，支持 SeedHub 搜索。\n' >&2
  while :; do
    ask_text "选择 [1/2，默认 1]: " "1"
    case "$ANSWER" in
      1|standard|标准|标准版) CHROM_HUB=0; break ;;
      2|chrom|chromium|enhanced|增强|增强版) CHROM_HUB=1; break ;;
      *) warn "请输入 1 或 2。" ;;
    esac
  done
  if [ "$CHROM_HUB" = 1 ]; then info "已选择 Chromium sidecar（增强），以后也可以随时用 update.sh 更新。"; else info "已选择标准版；需要 SeedHub 时可用 bash update.sh hub-chrom 升级为 Chromium sidecar（增强）。"; fi
}

enable_hub_browser_sidecar() {
  local dir="$1" image normal_image override backup
  image="$(hub_chrom_image)"
  case "$(uname -m)" in
    aarch64|arm64) normal_image="pengnanke/zora-hub-arm:latest" ;;
    *) normal_image="pengnanke/zora-hub:latest" ;;
  esac
  override="$dir/docker-compose.override.yml"
  if [ -f "$override" ] && ! grep -q "ZORA_SEEDHUB_BROWSER_URL" "$override"; then
    backup="$override.before-chrom-$(date +%Y%m%d-%H%M%S).bak"
    cp "$override" "$backup" 2>/dev/null || true
    warn "已有自定义 docker-compose.override.yml，已备份到 $backup 后覆盖。"
  fi
  hub_browser_override > "$override" || fail "写入 SeedHub 浏览器 compose 覆盖文件失败。"
  set_env_value "$dir/.env" ZORA_HUB_IMAGE "$normal_image" || fail "写入 ZORA_HUB_IMAGE 失败。"
  set_env_value "$dir/.env" ZORA_SEEDHUB_BROWSER_IMAGE "$image" || fail "写入 ZORA_SEEDHUB_BROWSER_IMAGE 失败。"
  info "Zora SeedHub Chromium 浏览器助手：$image"
}
install_hub() {
  local default_dir hub_image browser_image hub_login_code hub_info envfile backup web_port current_port
  if [ "$HUB_INSTALLED" = 1 ]; then
    if [ "$CHROM_HUB" = 1 ]; then
      enable_hub_browser_sidecar "$ZORA_HUB_INSTALL_DIR"
      info "Zora Hub 已安装：$ZORA_HUB_INSTALL_DIR（启用 SeedHub Chromium 浏览器助手）。"
    else
      info "Zora Hub 已安装：$ZORA_HUB_INSTALL_DIR（改为执行 Hub 更新）。"
    fi
    update_hub
    return 0
  fi
  if [ "$CHROM_HUB" != 1 ]; then choose_hub_variant; fi
  info "开始补装 Zora Hub（装好后会自动接入 Zora 聚合网关）。"
  default_dir="$(dirname -- "$ZORA_INSTALL_DIR")/zora-hub"
  if [ -n "${ZORA_HUB_DIR:-}" ]; then
    HUB_INSTALL_DIR="$ZORA_HUB_DIR"
  else
    ask_text "Zora Hub 部署目录 [$default_dir]: " "$default_dir"
    HUB_INSTALL_DIR="$ANSWER"
  fi
  [ -n "$HUB_INSTALL_DIR" ] || fail "Zora Hub 部署目录不能为空。"
  case "$HUB_INSTALL_DIR" in /*) ;; *) HUB_INSTALL_DIR="$PWD/$HUB_INSTALL_DIR" ;; esac
  HUB_INSTALL_DIR="${HUB_INSTALL_DIR%/}"
  [ "$HUB_INSTALL_DIR" != "$ZORA_INSTALL_DIR" ] || fail "Zora Hub 目录不能和 Zora 部署目录相同。"
  if [ -e "$HUB_INSTALL_DIR/docker-compose.yml" ] || [ -e "$HUB_INSTALL_DIR/.env" ]; then
    fail "目录 $HUB_INSTALL_DIR 已有 docker-compose.yml 或 .env；不会覆盖。如果那是旧 Hub 安装，请设 ZORA_HUB_INSTALL_DIR 指过去后用 update.sh hub 更新。"
  fi
  mkdir -p "$HUB_INSTALL_DIR" || fail "无法创建 Zora Hub 目录：$HUB_INSTALL_DIR"
  [ -w "$HUB_INSTALL_DIR" ] || fail "Zora Hub 目录不可写：$HUB_INSTALL_DIR"

  prompt_port "Zora Hub" 26791 "${ZORA_HUB_PORT:-}"
  HUB_PORT="$ANSWER"
  current_port="$(env_value "$ZORA_INSTALL_DIR/.env" WEB_PORT)"
  if [ -z "$current_port" ]; then current_port=3000; fi
  [ "$HUB_PORT" != "$current_port" ] || fail "Zora Hub 端口不能和 Zora Web 端口相同（$current_port）。"

  if [ -n "${ZORA_HUB_ADMIN_USERNAME:-}" ]; then
    HUB_ADMIN_USERNAME="$ZORA_HUB_ADMIN_USERNAME"
  else
    ask_text "Zora Hub 管理员用户名 [admin]: " "admin"
    HUB_ADMIN_USERNAME="$ANSWER"
  fi
  is_safe_username "$HUB_ADMIN_USERNAME" || fail "Hub 管理员用户名只能包含字母、数字、_ . -"

  if [ -n "${ZORA_HUB_ADMIN_PASSWORD:-}" ]; then
    HUB_ADMIN_PASSWORD="$ZORA_HUB_ADMIN_PASSWORD"
  else
    while :; do
      ask_secret "设置 Zora Hub 管理员密码（至少 6 位；仅限字母数字和 @ . _ -；留空自动生成）: "
      if [ -z "$ANSWER" ]; then HUB_ADMIN_PASSWORD="$(generate_password)"; else HUB_ADMIN_PASSWORD="$ANSWER"; fi
      if is_safe_password "$HUB_ADMIN_PASSWORD"; then break; fi
      warn "密码不符合要求：至少 6 位，仅限字母、数字和 @ . _ -。请重新输入。"
      HUB_ADMIN_PASSWORD=""
    done
  fi
  is_safe_password "$HUB_ADMIN_PASSWORD" || fail "Hub 管理员密码不符合要求。"

  if [ -n "${ZORA_HUB_ACCESS_KEY:-}" ]; then HUB_ACCESS_KEY="$ZORA_HUB_ACCESS_KEY"; else HUB_ACCESS_KEY="zh_$(generate_password)"; fi
  HUB_URL="${ZORA_HUB_PUBLIC_URL:-http://$(detect_lan_ip):$HUB_PORT}"
  case "$(uname -m)" in
    aarch64|arm64) hub_image="pengnanke/zora-hub-arm:latest" ;;
    *) hub_image="pengnanke/zora-hub:latest" ;;
  esac

  cat > "$HUB_INSTALL_DIR/docker-compose.yml" <<'ZORA_HUB_COMPOSE_YAML'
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
ZORA_HUB_COMPOSE_YAML

  (umask 077; cat > "$HUB_INSTALL_DIR/.env" <<EOF
# 管理员（首次空库创建时生效）
HUB_ADMIN_USERNAME=$HUB_ADMIN_USERNAME
HUB_ADMIN_PASSWORD=$HUB_ADMIN_PASSWORD

# 宿主机端口，和 docker-compose.yml 的端口映射对应
HUB_PORT=$HUB_PORT

# 按本机架构选择的 Hub 镜像（ARM64 = pengnanke/zora-hub-arm:latest）
ZORA_HUB_IMAGE=$hub_image

# 可选：对外地址前缀
PUBLIC_BASE_URL=$HUB_URL

# 可选：留空自动生成并存到数据卷，已有数据后不要再改
CONFIG_ENCRYPTION_KEY=
# 已生成的统一访问 Key（Zora 会自动写入同一个值）
HUB_ACCESS_KEY=$HUB_ACCESS_KEY
# 可选：SQLite 文件默认 /app/data/zora-hub.sqlite
# HUB_DB_PATH=/app/data/zora-hub.sqlite
EOF
  ) || fail "写 Zora Hub .env 失败"
  chmod 600 "$HUB_INSTALL_DIR/.env" 2>/dev/null || true

  if [ "$CHROM_HUB" = 1 ]; then enable_hub_browser_sidecar "$HUB_INSTALL_DIR"; fi

  (cd "$HUB_INSTALL_DIR" && $DOCKER compose config -q) || fail "Zora Hub docker compose 配置校验失败。"
  if ! pull_image "$hub_image" ""; then fail "Zora Hub 镜像拉取失败。"; fi
  if [ "$CHROM_HUB" = 1 ]; then
    browser_image="$(env_value "$HUB_INSTALL_DIR/.env" ZORA_SEEDHUB_BROWSER_IMAGE)"
    if ! pull_image "$browser_image" ""; then fail "Zora SeedHub 浏览器助手镜像拉取失败。"; fi
  fi
  (cd "$HUB_INSTALL_DIR" && $DOCKER compose up -d --pull never) || fail "Zora Hub 启动失败。"
  if ! wait_http_contains "http://127.0.0.1:$HUB_PORT/health" '"service":"zora-hub"'; then
    (cd "$HUB_INSTALL_DIR" && $DOCKER compose logs --tail=150 app) || true
    fail "Zora Hub 健康检查超时，请检查日志。"
  fi
  hub_login_code="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HUB_PORT/login" || true)"
  [ "$hub_login_code" = "200" ] || fail "Zora Hub /login 返回 $hub_login_code（期望 200）。"
  (cd "$HUB_INSTALL_DIR" && $DOCKER compose exec -T app ls -l /app/data/zora-hub.sqlite >/dev/null) || fail "Zora Hub 数据库文件不存在。"
  hub_info="$(curl -fsS --max-time 10 -H "Authorization: Bearer $HUB_ACCESS_KEY" "http://127.0.0.1:$HUB_PORT/hub-info.json" || true)"
  [[ "$hub_info" == *'"protocol":"zora-hub-info"'* ]] || fail "Zora Hub hub-info 验证失败，请检查日志。"
  ok "Zora Hub 已安装并通过健康检查"

  envfile="$ZORA_INSTALL_DIR/.env"
  backup="$envfile.before-hub-$(date +%Y%m%d-%H%M%S).bak"
  cp "$envfile" "$backup" 2>/dev/null || true
  set_env_value "$envfile" ZORA_HUB_BASE_URL "$HUB_URL" || fail "写入 ZORA_HUB_BASE_URL 失败。"
  set_env_value "$envfile" ZORA_HUB_ACCESS_KEY "$HUB_ACCESS_KEY" || fail "写入 ZORA_HUB_ACCESS_KEY 失败。"
  set_env_value "$envfile" ZORA_HUB_MODEL_GROUP v1 || fail "写入 ZORA_HUB_MODEL_GROUP 失败。"
  set_env_value "$envfile" ZORA_HUB_USE_MODELS 1 || fail "写入 ZORA_HUB_USE_MODELS 失败。"
  set_env_value "$envfile" ZORA_HUB_USE_SOURCES 1 || fail "写入 ZORA_HUB_USE_SOURCES 失败。"
  set_env_value "$envfile" ZORA_HUB_USE_TMDB 1 || fail "写入 ZORA_HUB_USE_TMDB 失败。"
  set_env_value "$envfile" ZORA_HUB_ENABLED 1 || fail "写入 ZORA_HUB_ENABLED 失败。"
  chmod 600 "$envfile" 2>/dev/null || true
  ok "已自动把 Hub 地址、统一访问 Key 和三个开关写入 Zora 配置。"
  info "正在重启 Zora Web 让聚合网关配置生效 ..."
  (cd "$ZORA_INSTALL_DIR" && $DOCKER compose up -d --no-deps --force-recreate web) || fail "Zora Web 重启失败；配置已写入 $envfile，可稍后重试。"
  web_port="$(env_value "$envfile" WEB_PORT)"
  if [ -z "$web_port" ]; then web_port=3000; fi
  if wait_http_contains "http://127.0.0.1:$web_port/api/health" '"status":"ok"'; then
    ok "Zora Web 已加载聚合网关配置并通过健康检查"
  else
    fail "Zora Web 健康检查超时，请查看 $ZORA_INSTALL_DIR 的 docker compose logs web。"
  fi

  ZORA_HUB_INSTALL_DIR="$HUB_INSTALL_DIR"
  HUB_INSTALLED=1
  save_state_with_hub
  append_hub_install_guide
  log_update "已补装 Zora Hub：$HUB_INSTALL_DIR（$HUB_URL）；已自动接入 Zora 并重启 Web。"
  printf '\n%s================ Zora Hub 补装完成 ================%s\n' "$C_BOLD" "$C_RESET"
  printf 'Hub 管理后台：%s/login\n' "$HUB_URL"
  printf 'Hub 管理员：%s / %s\n' "$HUB_ADMIN_USERNAME" "$HUB_ADMIN_PASSWORD"
  printf '统一访问 Key：%s\n' "$HUB_ACCESS_KEY"
  printf 'Hub 部署目录：%s\n' "$HUB_INSTALL_DIR"
  printf 'Zora 已自动配置聚合网关并重启。完整信息同时写入：%s\n' "$GUIDE_FILE"
  ok "Zora Hub 补装并自动接入完成"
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
  log_update "updater 已更新：$image"
}

update_hub() {
  local dir="$ZORA_HUB_INSTALL_DIR" file image port i backup browser_image
  if [ -z "$dir" ] || [ ! -f "$dir/docker-compose.yml" ]; then fail "未找到 Zora Hub 安装（ZORA_HUB_INSTALL_DIR=$dir）。"; fi
  file="$dir/.env"
  image="$(env_value "$file" ZORA_HUB_IMAGE)"
  if [ -z "$image" ]; then
    case "$(uname -m)" in aarch64|arm64) image="pengnanke/zora-hub-arm:latest" ;; *) image="pengnanke/zora-hub:latest" ;; esac
  fi
  port="$(env_value "$file" HUB_PORT)"
  if [ -z "$port" ]; then port=26791; fi
  browser_image="$(env_value "$file" ZORA_SEEDHUB_BROWSER_IMAGE)"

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
  if [ -n "$browser_image" ]; then
    info "更新 SeedHub 浏览器助手：$browser_image"
    if ! pull_image "$browser_image" ""; then fail "SeedHub 浏览器助手镜像拉取失败。"; fi
    if ! (cd "$dir" && $DOCKER compose up -d --pull never app browser); then fail "Zora Hub / 浏览器助手重启失败。"; fi
  else
    if ! (cd "$dir" && $DOCKER compose up -d --pull never app); then fail "Zora Hub 重启失败。"; fi
  fi
  i=1
  while [ "$i" -le 60 ]; do
    if curl -fsS --max-time 3 "http://127.0.0.1:$port/health" 2>/dev/null | grep -q '"service":"zora-hub"'; then
      ok "Zora Hub 已更新并通过健康检查（端口 $port）。"
      log_update "Zora Hub 已更新：$image（$dir）"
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
    update_hub
    ;;
  updater) update_updater ;;
  hub) update_hub ;;
  install-hub) install_hub ;;
esac

printf '\n%s================ 更新完成 ================%s\n' "$C_BOLD" "$C_RESET"
printf '本次操作：%s\n' "$MODE"
printf '完整安装记录（含访问密码 / Hub Key）：%s\n' "$GUIDE_FILE"
printf '更新记录：%s\n' "$UPDATE_LOG"
printf '更新说明文档：%s\n' "$UPGRADE_FILE"
printf '查看安装记录：cat "%s"\n' "$GUIDE_FILE"
printf 'Zora Web 自身：在 Zora 页面「设置 → 安全/软件更新」点「检查更新」→「立即更新到 latest」。\n'
