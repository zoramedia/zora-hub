#!/usr/bin/env bash
# Zora 第二种安装方式：一行命令的远程镜像安装脚本（不需要源码、不本地构建）。
# 用法：bash -c "$(curl -sSLf https://pay.zoramedia.top/skills/zora-install/install.sh)"
# 也支持：curl -sSLf ... | bash（会用 /dev/tty 交互）
#
# 可用环境变量（适合自动化 / 无交互）：
#   ZORA_INSTALL_HUB=1|0             是否一起安装 Zora Hub（推荐 1）
#   ZORA_INSTALL_DIR=/opt/zora       Zora 目录（默认：/vol1 存在且可写时是 /vol1/zora，否则 $HOME/zora）
#   ZORA_WEB_PORT=3000               Zora Web 端口
#   ZORA_ACCESS_PASSWORD=...         Zora 访问密码（6 位以上，仅字母数字和 @ . _ -；留空自动生成）
#   ZORA_HUB_DIR=/opt/zora-hub       可选 Zora Hub 目录
#   ZORA_HUB_PORT=26791              可选 Zora Hub 端口
#   ZORA_HUB_ADMIN_USERNAME=admin    可选 Hub 管理员名
#   ZORA_HUB_ADMIN_PASSWORD=...      可选 Hub 管理员密码
#   ZORA_HUB_ACCESS_KEY=zh_...       可选 Hub 统一访问 Key（留空自动生成并写入双方配置）
#   ZORA_HUB_PUBLIC_URL=...          可选 Zora 连接 Hub 的基础地址（留空用 http://<局域网IP>:<HUB_PORT>）
#   ZORA_LAN_IP=...                  可选本机局域网 IP（自动探测失败时手填）
#   ZORA_MIRRORS="..."               可选，自定义镜像源（空格分隔，优先于内置列表）
#   ZORA_YES=1                       跳过询问 Hub 选择（按推荐一起装）
#   ZORA_HUB_VARIANT=standard|chromium 选 Hub 标准版或 Chromium sidecar（增强）；非交互默认 standard
#   ZORA_NO_DOCKER_INSTALL=1         不要提示自动安装 Docker
#   ZORA_USE_LOCAL_IMAGES=1          本机已有镜像时跳过拉取（仅限离线 / 测试）
#
# 本脚本只做新装；检测到已有 docker-compose.yml / .env 时会停止，不覆盖现有安装。

set -Eeuo pipefail
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

if [ -t 1 ]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'; C_CYAN=$'\033[36m'
else
  C_RESET=''; C_BOLD=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_CYAN=''
fi

info()    { printf '%s[Zora]%s %s\n' "$C_CYAN" "$C_RESET" "$*"; }
ok()      { printf '%s[ OK ]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()    { printf '%s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
fail()    { printf '%s[FAIL]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }
section() { printf '\n%s== %s ==%s\n' "$C_BOLD" "$*" "$C_RESET"; }
have()    { command -v "$1" >/dev/null 2>&1; }

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  cat <<'HELP'
Zora 一键安装脚本（远程镜像版）
用法：bash -c "$(curl -sSLf https://pay.zoramedia.top/skills/zora-install/install.sh)"
会自动检查 Linux（amd64 / arm64）+ Docker，问你是否一起安装 Zora Hub 聚合网关（推荐）。如选用 Hub，再选择：标准版（约 69MB），或 Chromium sidecar（增强，合计约 500MB，首次安装更久，支持 SeedHub 搜索）。选择一起安装时会先部署 Hub，再把地址、统一访问 Key 和开关自动写入 Zora（开箱即用 MVP）。
没选 Hub 也完全可以：以后运行安装目录里的 update.sh，它会检测未安装并提供补装 Hub 的选项。
安装结束会打印完整安装记录和更新说明的文件位置。
安装后也可以自行二次开发 Zora Hub（尤其片源适配）：https://github.com/zoramedia/zora-hub
无交互时可用 ZORA_INSTALL_HUB=1|0、ZORA_INSTALL_DIR、ZORA_WEB_PORT、ZORA_ACCESS_PASSWORD 等环境变量。
默认部署目录：/vol1 存在且可写时是 /vol1/zora，否则 $HOME/zora；也可用 ZORA_INSTALL_DIR 指定。
HELP
  exit 0
fi

UPDATE_SCRIPT_URL="${ZORA_UPDATE_SCRIPT_URL:-https://pay.zoramedia.top/skills/zora-install/update.sh}"
UPGRADE_DOC_URL="${ZORA_UPGRADE_DOC_URL:-https://pay.zoramedia.top/skills/zora-install/UPGRADE.md}"
TMP_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t zora-install.XXXXXX)"
cleanup_tmp() { [ -n "${TMP_DIR:-}" ] && rm -rf "$TMP_DIR"; }
trap cleanup_tmp EXIT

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

printf '\n%s Zora 一键安装脚本 %s（远程镜像版 · 不需要源码）\n' "$C_BOLD" "$C_RESET"
printf '   镜像按本机架构自动选择：Zora Web / Zora Hub 的 amd64、arm64 版本。\n'
printf '   更新助手：pengnanke/zora-media-updater:latest；数据库：postgres:16-alpine\n'

section "1/6 检查运行环境"
[ "$(uname -s)" = "Linux" ] || fail "此脚本只支持 Linux + Docker（NAS 也算）。"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64)
    WEB_IMAGE_REPO="pengnanke/zora-web"
    HUB_IMAGE_REPO="pengnanke/zora-hub"
    HUB_BROWSER_IMAGE_REPO="pengnanke/zora-hub-chrom"
    ok "系统：Linux / $ARCH（$WEB_IMAGE_REPO / $HUB_IMAGE_REPO）"
    ;;
  aarch64|arm64)
    WEB_IMAGE_REPO="pengnanke/zora-web-arm"
    HUB_IMAGE_REPO="pengnanke/zora-hub-arm"
    HUB_BROWSER_IMAGE_REPO="pengnanke/zora-hub-chrom-arm"
    ok "系统：Linux / $ARCH（$WEB_IMAGE_REPO / $HUB_IMAGE_REPO）"
    ;;
  *) fail "当前远程镜像只支持 linux/amd64 和 linux/arm64（arm64/v8）；你的架构是 $ARCH，暂不支持。" ;;
esac
WEB_IMAGE="${WEB_IMAGE_REPO}:latest"
HUB_IMAGE="${HUB_IMAGE_REPO}:latest"
HUB_BROWSER_IMAGE="${HUB_BROWSER_IMAGE_REPO}:latest"

if ! have docker; then
  warn "未检测到 Docker。"
  if [ "${ZORA_NO_DOCKER_INSTALL:-0}" = "1" ]; then
    fail "请先安装 Docker Engine 和 Docker Compose v2 后重试。"
  fi
  ask_text "是否尝试使用 Docker 官方 get.docker.com 脚本安装 Docker？[y/N]: " "n"
  is_yes "$ANSWER" || fail "请先安装 Docker Engine 和 Docker Compose v2 后重试。"
  if [ "$(id -u)" -ne 0 ]; then
    have sudo || fail "需要 root 或 sudo 权限才能安装 Docker。"
    SUDO_INSTALL=(sudo)
  else
    SUDO_INSTALL=()
  fi
  info "正在通过 Docker 官方脚本安装（可能需要几分钟）..."
  if ! curl -fsSL https://get.docker.com | "${SUDO_INSTALL[@]}" sh; then
    fail "Docker 安装失败。请按官方文档手动安装 Docker Engine + Compose v2 后重试。"
  fi
  "${SUDO_INSTALL[@]}" systemctl enable --now docker >/dev/null 2>&1 || true
  hash -r
  have docker || fail "Docker 仍未安装成功，请手动安装后重试。"
fi

DOCKER=(docker)
if ! docker info >/dev/null 2>&1; then
  if [ "$(id -u)" -ne 0 ] && have sudo && sudo docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
  else
    fail "Docker daemon 不可用或当前用户没有权限。请确认 Docker 已启动，或用 root / sudo 运行。"
  fi
fi
"${DOCKER[@]}" compose version >/dev/null 2>&1 || fail "未检测到 Docker Compose v2（docker compose）。请先安装 Compose v2 插件。"
ok "Docker 和 Docker Compose v2 可用"
LAN_IP="$(detect_lan_ip)"
info "本机地址推测：$LAN_IP（如不对可用 ZORA_LAN_IP 覆盖）"

section "2/6 选择 Zora Hub"
INSTALL_HUB=""
case "${ZORA_INSTALL_HUB:-}" in
  1|y|Y|yes|YES|true|TRUE) INSTALL_HUB=1 ;;
  0|n|N|no|NO|false|FALSE) INSTALL_HUB=0 ;;
  "") ;;
  *) fail "ZORA_INSTALL_HUB 只能是 1 或 0。" ;;
esac
if [ -z "$INSTALL_HUB" ] && [ "${ZORA_YES:-0}" = "1" ]; then INSTALL_HUB=1; fi
if [ -z "$INSTALL_HUB" ]; then
  while :; do
    ask_text "是否一起安装 Zora Hub 聚合网关（推荐）？[Y/n]: " "y"
    case "$ANSWER" in
      y|Y|yes|YES|1|是) INSTALL_HUB=1; break ;;
      n|N|no|NO|0|否) INSTALL_HUB=0; break ;;
      *) warn "请输入 y 或 n。" ;;
    esac
  done
fi
if [ "$INSTALL_HUB" = "1" ]; then ok "会一起安装 Zora Hub 聚合网关（默认端口 26791）。"; else info "只安装 Zora，不安装 Zora Hub。"; fi

INSTALL_HUB_CHROM=0
if [ "$INSTALL_HUB" = "1" ]; then
  HUB_VARIANT="${ZORA_HUB_VARIANT:-}"
  if [ -z "$HUB_VARIANT" ] && [ "${ZORA_YES:-0}" != "1" ]; then
    printf '\n请选择 Zora Hub 版本（SeedHub 搜索需要 Chromium sidecar）：\n' >&2
    printf '  1) 标准版：zora-hub 约 69MB 下载，安装较快。\n' >&2
    printf '  2) Chromium sidecar（增强）：zora-hub + Chromium 浏览器助手，合计约 500MB 下载（额外约 430MB）；首次安装更久。\n' >&2
    while :; do
      ask_text "选择 [1/2，默认 1]: " "1"
      case "$ANSWER" in
        1|standard|标准|标准版) HUB_VARIANT=standard; break ;;
        2|chrom|chromium|enhanced|增强|增强版) HUB_VARIANT=chromium; break ;;
        *) warn "请输入 1 或 2。" ;;
      esac
    done
  fi
  case "$HUB_VARIANT" in
    ""|standard|标准|标准版) INSTALL_HUB_CHROM=0 ;;
    chrom|chromium|enhanced|增强|增强版) INSTALL_HUB_CHROM=1 ;;
    *) fail "ZORA_HUB_VARIANT 只能是 standard 或 chromium。" ;;
  esac
  if [ "$INSTALL_HUB_CHROM" = "1" ]; then
    ok "已选择 Chromium sidecar（增强）：合计约 500MB，首次安装更久，支持 SeedHub 搜索。"
  else
    ok "已选择标准版（约 69MB）；需要 SeedHub 可用 update.sh hub-chrom 升级为 Chromium sidecar（增强）。"
  fi
fi

zora_project_exists() {
  local containers="" volumes=""
  containers="$("${DOCKER[@]}" ps -a --filter 'label=com.docker.compose.project=zora' --format '{{.Names}}' 2>/dev/null || true)"
  if [ -n "$containers" ]; then return 0; fi
  volumes="$("${DOCKER[@]}" volume ls --format '{{.Name}}' 2>/dev/null || true)"
  printf '%s\n' "$volumes" | grep -E '^zora_(pgdata|zora-data|updater-state)$' >/dev/null
}
zorahub_project_exists() {
  local containers="" volumes=""
  containers="$("${DOCKER[@]}" ps -a --filter 'label=com.docker.compose.project=zorahub' --format '{{.Names}}' 2>/dev/null || true)"
  if [ -n "$containers" ]; then return 0; fi
  volumes="$("${DOCKER[@]}" volume ls --format '{{.Name}}' 2>/dev/null || true)"
  printf '%s\n' "$volumes" | grep -E '^zorahub_zorahub_appdata$' >/dev/null
}

if zora_project_exists; then
  fail "检测到已有 Zora Docker 项目（compose 项目名 zora）或数据卷。本脚本只做全新安装，不会覆盖已有实例；升级请按 skills/zora-install/SKILL.md 操作，或先手动处理旧的 zora 项目。"
fi
if [ "$INSTALL_HUB" = "1" ] && zorahub_project_exists; then
  fail "检测到已有 Zora Hub Docker 项目（compose 项目名 zorahub）或数据卷。本脚本只做全新安装，不会覆盖已有 Hub；升级请按 skills/zora-hub-install/SKILL.md 操作。"
fi


section "3/6 填写安装参数（直接回车使用默认值）"
if [ -n "${ZORA_INSTALL_DIR:-}" ]; then
  INSTALL_DIR="$ZORA_INSTALL_DIR"
else
  # On fnOS/NAS the large data volume is /vol1; use it as the default instead of
  # /root/zora (which is just $HOME/zora when running as root). Keep $HOME for
  # ordinary Linux machines where /vol1 does not exist or is not writable.
  DEFAULT_INSTALL_DIR="$HOME/zora"
  if [ -d /vol1 ] && [ -w /vol1 ]; then DEFAULT_INSTALL_DIR="/vol1/zora"; fi
  ask_text "Zora 部署目录 [$DEFAULT_INSTALL_DIR]: " "$DEFAULT_INSTALL_DIR"
  INSTALL_DIR="$ANSWER"
fi
[ -n "$INSTALL_DIR" ] || fail "部署目录不能为空。"
case "$INSTALL_DIR" in /*) ;; *) INSTALL_DIR="$PWD/$INSTALL_DIR" ;; esac
INSTALL_DIR="${INSTALL_DIR%/}"
[ -n "$INSTALL_DIR" ] || fail "部署目录不能是根目录。"

if [ -e "$INSTALL_DIR/docker-compose.yml" ] || [ -e "$INSTALL_DIR/.env" ]; then
  fail "目录 $INSTALL_DIR 已有 docker-compose.yml 或 .env（可能存在旧安装）。本脚本只做新装，不会覆盖；请换目录，升级请按 skills/zora-install/SKILL.md 操作。"
fi
mkdir -p "$INSTALL_DIR" || fail "无法创建部署目录：$INSTALL_DIR（请检查权限）"
[ -w "$INSTALL_DIR" ] || fail "部署目录不可写：$INSTALL_DIR"

prompt_port "Zora Web" 3000 "${ZORA_WEB_PORT:-}"
WEB_PORT="$ANSWER"

if [ -n "${ZORA_ACCESS_PASSWORD:-}" ]; then
  is_safe_password "$ZORA_ACCESS_PASSWORD" || fail "ZORA_ACCESS_PASSWORD 至少 6 位，只能包含字母、数字和 @ . _ -"
else
  while :; do
    ask_secret "设置 Zora 访问密码（至少 6 位；仅限字母数字和 @ . _ -；留空自动生成）: "
    if [ -z "$ANSWER" ]; then
      ZORA_ACCESS_PASSWORD="$(generate_password)"
      [ -n "$ZORA_ACCESS_PASSWORD" ] || fail "无法生成随机密码，请手动输入。"
    else
      ZORA_ACCESS_PASSWORD="$ANSWER"
    fi
    if is_safe_password "$ZORA_ACCESS_PASSWORD"; then break; fi
    warn "密码不符合要求：至少 6 位，仅限字母、数字和 @ . _ -。请重新输入。"
    ZORA_ACCESS_PASSWORD=""
  done
fi

if [ "$INSTALL_HUB" = "1" ]; then
  if [ -n "${ZORA_HUB_DIR:-}" ]; then
    HUB_INSTALL_DIR="$ZORA_HUB_DIR"
  else
    HUB_DEFAULT_DIR="$(dirname "$INSTALL_DIR")/zora-hub"
    ask_text "Zora Hub 部署目录 [$HUB_DEFAULT_DIR]: " "$HUB_DEFAULT_DIR"
    HUB_INSTALL_DIR="$ANSWER"
  fi
  [ -n "$HUB_INSTALL_DIR" ] || fail "Zora Hub 部署目录不能为空。"
  case "$HUB_INSTALL_DIR" in /*) ;; *) HUB_INSTALL_DIR="$PWD/$HUB_INSTALL_DIR" ;; esac
  HUB_INSTALL_DIR="${HUB_INSTALL_DIR%/}"
  [ "$HUB_INSTALL_DIR" != "$INSTALL_DIR" ] || fail "Zora Hub 目录不能和 Zora 部署目录相同。"
  if [ -e "$HUB_INSTALL_DIR/docker-compose.yml" ] || [ -e "$HUB_INSTALL_DIR/.env" ]; then
    fail "目录 $HUB_INSTALL_DIR 已有 docker-compose.yml 或 .env（可能是旧安装）。本脚本不会覆盖；请换目录或按 skills/zora-hub-install/SKILL.md 升级。"
  fi
  mkdir -p "$HUB_INSTALL_DIR" || fail "无法创建 Zora Hub 目录：$HUB_INSTALL_DIR"
  [ -w "$HUB_INSTALL_DIR" ] || fail "Zora Hub 目录不可写：$HUB_INSTALL_DIR"

  prompt_port "Zora Hub" 26791 "${ZORA_HUB_PORT:-}"
  HUB_PORT="$ANSWER"
  [ "$HUB_PORT" != "$WEB_PORT" ] || fail "Zora Hub 端口不能和 Zora Web 端口相同。"

  if [ -n "${ZORA_HUB_ADMIN_USERNAME:-}" ]; then
    HUB_ADMIN_USERNAME="$ZORA_HUB_ADMIN_USERNAME"
  else
    ask_text "Zora Hub 管理员用户名 [admin]: " "admin"
    HUB_ADMIN_USERNAME="$ANSWER"
  fi
  is_safe_username "$HUB_ADMIN_USERNAME" || fail "Hub 管理员用户名只能包含字母、数字、_ . -"

  if [ -n "${ZORA_HUB_ADMIN_PASSWORD:-}" ]; then
    HUB_ADMIN_PASSWORD="$ZORA_HUB_ADMIN_PASSWORD"
    is_safe_password "$HUB_ADMIN_PASSWORD" || fail "ZORA_HUB_ADMIN_PASSWORD 至少 6 位，只能包含字母、数字和 @ . _ -"
  else
    while :; do
      ask_secret "设置 Zora Hub 管理员密码（至少 6 位；仅限字母数字和 @ . _ -；留空自动生成）: "
      if [ -z "$ANSWER" ]; then HUB_ADMIN_PASSWORD="$(generate_password)"; else HUB_ADMIN_PASSWORD="$ANSWER"; fi
      if is_safe_password "$HUB_ADMIN_PASSWORD"; then break; fi
      warn "密码不符合要求：至少 6 位，仅限字母、数字和 @ . _ -。请重新输入。"
      HUB_ADMIN_PASSWORD=""
    done
  fi
  if [ -n "${ZORA_HUB_ACCESS_KEY:-}" ]; then HUB_ACCESS_KEY="$ZORA_HUB_ACCESS_KEY"; else HUB_ACCESS_KEY="zh_$(generate_password)"; fi
  HUB_URL="${ZORA_HUB_PUBLIC_URL:-http://$LAN_IP:$HUB_PORT}"
  ok "Zora Hub：$HUB_INSTALL_DIR（端口 $HUB_PORT，管理员 $HUB_ADMIN_USERNAME）"
  info "Hub 地址：$HUB_URL（稍后会自动写入 Zora 聚合网关配置）"
fi

export WEB_PORT
if [ "$INSTALL_HUB" = "1" ]; then export HUB_PORT HUB_ADMIN_USERNAME HUB_ADMIN_PASSWORD HUB_ACCESS_KEY HUB_URL; fi
unset COMPOSE_PROJECT_NAME

section "4/6 写入 Zora 配置"

info "正在写入 $INSTALL_DIR/docker-compose.yml ..."
cat > "$INSTALL_DIR/docker-compose.yml" <<'ZORA_COMPOSE_YAML'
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
ZORA_COMPOSE_YAML
(umask 077; cat > "$INSTALL_DIR/.env" <<EOF
# Zora 远程镜像。更新助手会改写 ZORA_WEB_IMAGE；保持等号两边不要加引号。
ZORA_WEB_IMAGE=$WEB_IMAGE
ZORA_WEB_IMAGE_REPO=$WEB_IMAGE_REPO
ZORA_UPDATER_IMAGE=pengnanke/zora-media-updater:latest

# 宿主机 Web 端口（不要与 Zora Hub 的 HUB_PORT 相同）
WEB_PORT=$WEB_PORT

# 访问密码由首次设密 API 写入数据库，不要写进 .env。
EOF
) || fail "写 .env 失败"
chmod 600 "$INSTALL_DIR/.env" 2>/dev/null || true

if [ "$INSTALL_HUB" = "1" ]; then
  cat >> "$INSTALL_DIR/.env" <<EOF

# 由安装脚本自动接入同一次安装的 Zora Hub（已有 .env 的旧安装不会被改）
ZORA_HUB_BASE_URL=$HUB_URL
ZORA_HUB_ACCESS_KEY=$HUB_ACCESS_KEY
ZORA_HUB_MODEL_GROUP=v1
ZORA_HUB_USE_MODELS=1
ZORA_HUB_USE_SOURCES=1
ZORA_HUB_USE_TMDB=1
EOF
fi

cd "$INSTALL_DIR"
"${DOCKER[@]}" compose config -q || fail "docker compose 配置校验失败，请检查 docker-compose.yml / .env。"
ok "Zora 的 docker-compose.yml 和 .env 已写入"

MIRRORS="${ZORA_MIRRORS:-} docker.1panel.dev docker.1ms.run docker.1panel.live dockerproxy.net docker.m.daocloud.io dockerproxy.cool docker.gmssh.com hub.zstack.dpdns.org docker.xuanyuan.me free.hubfast.cn dockerproxy.com docker.lefu.men docker.rimuru.cc docker.sparkcr.cn docker.mrxn.net hub.rat.dev docker.awsl9527.cn"
PULL_LOG="$TMP_DIR/docker-pull.log"
pull_image() {
  local image="$1" mirror_path="${2:-}" src mirror try ok=0
  if [ "${ZORA_USE_LOCAL_IMAGES:-0}" = "1" ] && "${DOCKER[@]}" image inspect "$image" >/dev/null 2>&1; then
    info "使用本机已有镜像：$image"
    return 0
  fi
  [ -n "$mirror_path" ] || mirror_path="$image"
  for mirror in "" $MIRRORS; do
    if [ -z "$mirror" ]; then src="$image"; else src="$mirror/$mirror_path"; fi
    for try in 1 2 3; do
      info "拉取 $src（$try/3）"
      ok=0
      if have timeout; then
        timeout 120 "${DOCKER[@]}" pull "$src" >"$PULL_LOG" 2>&1 && ok=1 || ok=0
      else
        "${DOCKER[@]}" pull "$src" >"$PULL_LOG" 2>&1 && ok=1 || ok=0
      fi
      if [ "$ok" = 1 ]; then
        if [ "$src" != "$image" ]; then "${DOCKER[@]}" tag "$src" "$image" || return 1; fi
        "${DOCKER[@]}" image inspect "$image" >/dev/null 2>&1 || return 1
        ok "拉取成功：$image"
        return 0
      fi
      warn "拉取失败：$(tail -n 1 "$PULL_LOG" 2>/dev/null || true)"
      sleep 2
    done
  done
  return 1
}

wait_http() {
  local url="$1" needle="$2" body i
  for ((i=1; i<=90; i++)); do
    body="$(curl -fsS --max-time 4 "$url" 2>/dev/null || true)"
    if [ -n "$body" ] && [[ "$body" == *"$needle"* ]]; then return 0; fi
    printf '.' >&2
    sleep 2
  done
  printf '\n' >&2
  return 1
}

# 先装 Hub：拿到可访问地址与统一 Key 后再启动 Zora，让 Zora 首次启动即读到自动配置。
if [ "$INSTALL_HUB" = "1" ]; then
  section "5/6 先安装 Zora Hub 聚合网关"
  info "正在写入 $HUB_INSTALL_DIR/docker-compose.yml ..."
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
ZORA_HUB_IMAGE=$HUB_IMAGE

# 可选：对外地址前缀；可留空，或填 http://<host>:<端口>
PUBLIC_BASE_URL=$HUB_URL

# 可选：留空自动生成并存到数据卷，已有数据后不要再改
CONFIG_ENCRYPTION_KEY=
# 可选：留空自动生成 zh_…，登录后台「设置」页查看
HUB_ACCESS_KEY=$HUB_ACCESS_KEY
# 可选：SQLite 文件默认 /app/data/zora-hub.sqlite（在 zorahub_appdata 卷）
# HUB_DB_PATH=/app/data/zora-hub.sqlite
EOF
  ) || fail "写 Zora Hub .env 失败"
  if [ "$INSTALL_HUB_CHROM" = "1" ]; then
    cat > "$HUB_INSTALL_DIR/docker-compose.override.yml" <<'ZORA_HUB_BROWSER_OVERRIDE'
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
    cat >> "$HUB_INSTALL_DIR/.env" <<EOF

# Chromium sidecar（增强）：SeedHub 搜索所需的浏览器助手镜像
ZORA_SEEDHUB_BROWSER_IMAGE=$HUB_BROWSER_IMAGE
EOF
  fi

  cd "$HUB_INSTALL_DIR"
  "${DOCKER[@]}" compose config -q || fail "Zora Hub docker compose 配置校验失败。"
  if ! pull_image "$HUB_IMAGE"; then fail "Zora Hub 镜像拉取失败。"; fi
  if [ "$INSTALL_HUB_CHROM" = "1" ]; then
    if ! pull_image "$HUB_BROWSER_IMAGE"; then fail "Zora Hub Chromium sidecar（增强）镜像拉取失败；可检查网络后重试。"; fi
    ok "Zora Hub Chromium sidecar（增强）镜像已准备好"
  fi
  "${DOCKER[@]}" compose up -d --pull never || fail "Zora Hub 启动失败。"
  if ! wait_http "http://127.0.0.1:$HUB_PORT/health" '"service":"zora-hub"'; then
    "${DOCKER[@]}" compose logs --tail=150 app || true
    fail "Zora Hub 健康检查超时，请检查日志。"
  fi
  echo
  HUB_LOGIN_CODE="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$HUB_PORT/login" || true)"
  [ "$HUB_LOGIN_CODE" = "200" ] || fail "Zora Hub /login 返回 $HUB_LOGIN_CODE（期望 200）。"
  "${DOCKER[@]}" compose exec -T app ls -l /app/data/zora-hub.sqlite >/dev/null || fail "Zora Hub 数据库文件不存在。"
  HUB_INFO="$(curl -fsS --max-time 10 -H "Authorization: Bearer $HUB_ACCESS_KEY" "http://127.0.0.1:$HUB_PORT/hub-info.json" || true)"
  [[ "$HUB_INFO" == *'"protocol":"zora-hub-info"'* ]] || fail "Zora Hub hub-info 验证失败，请检查日志。"
  ok "Zora Hub 能力接口验证通过（统一访问 Key 已生成）"
  if [ "$INSTALL_HUB_CHROM" = "1" ]; then
    BROWSER_OK=0
    for attempt in $(seq 1 60); do
      if "${DOCKER[@]}" compose exec -T browser node -e "fetch('http://127.0.0.1:3100/health').then(r=>r.text()).then(t=>process.exit(t.includes('zora-seedhub-browser')?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then BROWSER_OK=1; break; fi
      sleep 1
    done
    [ "$BROWSER_OK" = "1" ] || fail "Zora Hub Chromium sidecar（增强）启动失败，请查看 docker compose logs browser。"
    ok "Zora Hub Chromium sidecar（增强）健康检查通过（SeedHub 浏览器助手已就绪）"
  fi
  "${DOCKER[@]}" compose ps
  ok "Zora Hub 安装并验证通过"
fi

cd "$INSTALL_DIR"
section "6/6 拉取并启动 Zora 远程镜像"

if ! pull_image "$WEB_IMAGE"; then fail "Zora Web 镜像拉取失败。可设置可用镜像源（ZORA_MIRRORS）或代理后重试。"; fi
if ! pull_image pengnanke/zora-media-updater:latest; then fail "Zora 更新助手镜像拉取失败。可设置可用镜像源（ZORA_MIRRORS）或代理后重试。"; fi
if ! pull_image postgres:16-alpine library/postgres:16-alpine; then fail "Postgres 镜像拉取失败。可设置可用镜像源（ZORA_MIRRORS）或代理后重试。"; fi
ok "Zora 所需的 3 个远程镜像已准备好"

info "启动 Zora 服务 ..."
"${DOCKER[@]}" compose up -d --pull never || fail "docker compose up 失败，请看上面的报错。"

if ! wait_http "http://127.0.0.1:$WEB_PORT/api/health" '"status":"ok"'; then
  "${DOCKER[@]}" compose logs --tail=150 web || true
  fail "Zora 健康检查超时，请检查日志。"
fi
echo
ok "Zora 健康检查通过"

LOGIN_CODE="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$WEB_PORT/login" || true)"
[ "$LOGIN_CODE" = "200" ] || fail "Zora /login 返回 $LOGIN_CODE（期望 200）。"
"${DOCKER[@]}" compose exec -T postgres pg_isready -U zora -d zora >/dev/null || fail "Postgres 健康检查失败。"

BOOTSTRAP="$(curl -fsS --max-time 10 "http://127.0.0.1:$WEB_PORT/api/auth/bootstrap" || true)"
[[ "$BOOTSTRAP" == *'"singleUser":true'* ]] || fail "Zora bootstrap 返回异常：$BOOTSTRAP"
if [[ "$BOOTSTRAP" == *'"passwordSet":false'* ]]; then
  SET_RESULT="$(printf '{"password":"%s"}' "$ZORA_ACCESS_PASSWORD" | curl -fsS --max-time 15 -X POST "http://127.0.0.1:$WEB_PORT/api/auth/password" \
    -H "Origin: http://127.0.0.1:$WEB_PORT" -H 'Sec-Fetch-Site: same-origin' -H 'Content-Type: application/json' --data-binary @- || true)"
  [[ "$SET_RESULT" == *'"passwordSet":true'* ]] || fail "设置 Zora 访问密码失败：$SET_RESULT"
  ok "Zora 访问密码已设置"
else
  warn "检测到已有访问密码，本次未改动密码。"
fi

# 写入 current-web-digest，让全新安装的软件更新页可以比较并一键更新。
WEB_DIGEST="$("${DOCKER[@]}" image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$WEB_IMAGE" | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p' | sed -n '1p' || true)"
if [ -n "$WEB_DIGEST" ] && printf '%s\n' "$WEB_DIGEST" | "${DOCKER[@]}" compose exec -T updater sh -c 'cat > /state/current-web-digest'; then
  ok "更新助手状态已初始化"
else
  warn "未能写入更新助手 digest；不影响 Zora 运行，一键更新检查可能显示未知。"
fi
"${DOCKER[@]}" compose ps -a
ok "Zora 安装并验证通过"
if [ "$INSTALL_HUB" != "1" ]; then info "未安装 Zora Hub：以后运行 bash $INSTALL_DIR/update.sh 可以补装并自动接入 Zora。"; fi



section "安装完成"

REPORT_FILE="$INSTALL_DIR/ZORA-INSTALL-GUIDE.txt"
{
cat <<EOF
==============================================================
Zora 安装完成
==============================================================
完整安装记录：$REPORT_FILE
（含访问密码 / Hub Key，请妥善保管；以后随时 cat 查看）

Zora 地址：http://$LAN_IP:$WEB_PORT/    （本机：http://127.0.0.1:$WEB_PORT/）
Zora 访问密码：$ZORA_ACCESS_PASSWORD
Zora 部署目录：$INSTALL_DIR
数据卷：zora_pgdata · zora_zora-data · zora_updater-state
查看日志：cd "$INSTALL_DIR" && docker compose logs -f web
EOF

if [ "$INSTALL_HUB" = "1" ]; then
cat <<EOF

Zora Hub 管理后台：$HUB_URL/login
Zora Hub 管理员：$HUB_ADMIN_USERNAME / $HUB_ADMIN_PASSWORD
Zora Hub 部署目录：$HUB_INSTALL_DIR
数据卷：zorahub_zorahub_appdata · SQLite：/app/data/zora-hub.sqlite
统一访问 Key：$HUB_ACCESS_KEY
（安装时已自动写入 Zora「设置 → 聚合网关」，无需手动复制）
EOF
if [ "$INSTALL_HUB_CHROM" = "1" ]; then
  printf 'Zora Hub 版本：Chromium sidecar（增强）\n浏览器助手容器：zorahub-browser\n'
else
  printf 'Zora Hub 版本：标准版（需要 SeedHub 时运行 bash %s/update.sh hub-chrom 升级为 Chromium sidecar 增强）\n' "$INSTALL_DIR"
fi
fi

if [ "$INSTALL_HUB" = "1" ]; then
cat <<EOF

聚合网关已自动配置好（Zora →「设置 → 聚合网关」）：
- Hub 地址：$HUB_URL
- 统一访问 Key：$HUB_ACCESS_KEY
- 模型组路径：v1
- 开关：「模型优先走 Hub」「片源同时使用 Hub 和本机」「TMDB 优先走 Hub」全部打开

开箱即用 MVP：
- 默认片源已启用：TPB (Apibay)、纸鸢磁力；Hub 与本机片源会一起使用。
- TMDB：Hub 默认 TMDB 可用；Hub 没配置 TMDB 时自动用 Zora 自己的。
- 模型：Hub 还没有可用模型时自动用 Zora 自己的；到 Hub「模型池」添加模型并加入 v1 后自动优先走 Hub。
- 可选：在 Zora「设置 → 播放」的「自定义入库 Webhook」勾选「使用聚合网关 webhook」，再到 Hub「外部库 Webhooks」添加目标。
EOF
else
cat <<EOF

本次未安装 Zora Hub——Zora 仍可独立使用。
以后想补装：直接运行 bash "$INSTALL_DIR/update.sh"，脚本会检测到未安装 Hub 并提供「现在安装 Zora Hub」选项。
装好后会写回本文件并自动接入 Zora（地址、统一访问 Key、模型组 v1 和三个开关都自动写入），不需要手填。
（也可以先进 Zora →「设置 → 聚合网关」查看；或者安装独立 Hub 后填：Hub 根地址、统一访问 Key、模型组 v1。）
EOF
fi

cat <<EOF

更新（Zora 不用脚本）：
  - Zora Web：Zora →「设置 → 软件更新」→「检查更新」→「立即更新到 latest」。
  - Updater / Hub：bash "$INSTALL_DIR/update.sh"（不带参数同时更新 updater 与已安装的 Hub；没装 Hub 时会提供安装选项）。
    也支持：bash "$INSTALL_DIR/update.sh" updater  或  bash "$INSTALL_DIR/update.sh" hub
  - 完整更新说明：$INSTALL_DIR/UPGRADE.md（在线版：$UPGRADE_DOC_URL）

后续常用：
  cd "$INSTALL_DIR" && docker compose logs -f web
  cd "$INSTALL_DIR" && docker compose ps -a
  （不要执行 docker compose down -v，它会删数据卷。）
==============================================================
安装信息已保存：$REPORT_FILE
（这个文件含访问密码，请妥善保管，不要公开分享。）
EOF
} > "$REPORT_FILE"
chmod 600 "$REPORT_FILE" 2>/dev/null || true

UPDATE_STATE_FILE="$INSTALL_DIR/.zora-install.env"
{
  printf 'ZORA_INSTALL_DIR=%q\n' "$INSTALL_DIR"
  if [ "$INSTALL_HUB" = "1" ]; then printf 'ZORA_HUB_INSTALL_DIR=%q\n' "$HUB_INSTALL_DIR"; fi
} > "$UPDATE_STATE_FILE"
chmod 600 "$UPDATE_STATE_FILE" 2>/dev/null || true

write_update_script() {
  local target="$1" self="${BASH_SOURCE[0]:-}" src=""
  if [ -n "$self" ] && [ -f "$(dirname -- "$self")/update.sh" ]; then
    src="$(dirname -- "$self")/update.sh"
  fi
  if [ -n "$src" ] && [ "$src" != "$target" ] && cp "$src" "$target"; then
    chmod +x "$target" 2>/dev/null || true
    return 0
  fi
  if have curl && curl -fsSL --max-time 40 "$UPDATE_SCRIPT_URL" -o "$target"; then
    chmod +x "$target" 2>/dev/null || true
    return 0
  fi
  rm -f "$target" 2>/dev/null || true
  return 1
}

write_upgrade_doc() {
  local target="$1" self="${BASH_SOURCE[0]:-}" src=""
  if [ -n "$self" ] && [ -f "$(dirname -- "$self")/UPGRADE.md" ]; then src="$(dirname -- "$self")/UPGRADE.md"; fi
  if [ -n "$src" ] && [ "$src" != "$target" ] && cp "$src" "$target"; then return 0; fi
  if have curl && curl -fsSL --max-time 40 "$UPGRADE_DOC_URL" -o "$target"; then return 0; fi
  rm -f "$target" 2>/dev/null || true
  return 1
}

if write_update_script "$INSTALL_DIR/update.sh"; then
  ok "更新脚本已保存：$INSTALL_DIR/update.sh"
  if [ "$INSTALL_HUB" = "1" ]; then cp "$INSTALL_DIR/update.sh" "$HUB_INSTALL_DIR/update.sh" 2>/dev/null || true; fi
  if [ "$INSTALL_HUB" = "1" ]; then cp "$UPDATE_STATE_FILE" "$HUB_INSTALL_DIR/.zora-install.env" 2>/dev/null || true; fi
else
  warn "update.sh 下载失败；稍后可重新执行安装脚本，或从 $UPDATE_SCRIPT_URL 下载到 $INSTALL_DIR/update.sh。"
fi
if write_upgrade_doc "$INSTALL_DIR/UPGRADE.md"; then
  ok "更新说明已保存：$INSTALL_DIR/UPGRADE.md"
else
  warn "更新说明下载失败；可稍后从 $UPGRADE_DOC_URL 下载到 $INSTALL_DIR/UPGRADE.md。"
fi


printf '\n%s✅ Zora 已安装成功%s\n' "$C_GREEN" "$C_RESET"
cat "$REPORT_FILE"
printf '\n%s完整安装记录：%s%s\n' "$C_BOLD" "$REPORT_FILE" "$C_RESET"
printf '%s查看命令：cat "%s"%s\n' "$C_BOLD" "$REPORT_FILE" "$C_RESET"
