#!/bin/bash
# =============================================================================
# log-shipper - 轻量级日志收集与转发工具
# =============================================================================

set -euo pipefail

# ------------------------------ 配置区 --------------------------------------
VERSION="1.0.0"
APP_NAME="log-shipper"
DEFAULT_CONFIG="/etc/log-shipper/config.conf"
DEFAULT_PIDFILE="/var/run/log-shipper.pid"
LOG_FILE="/var/log/log-shipper.log"

# 默认配置值
TAIL_LINES=0           # 初始追缴行数 (0=仅新日志)
CHECK_INTERVAL=1      # 轮询间隔(秒)
BUFFER_SIZE=100        # 批处理缓冲区大小
FLUSH_INTERVAL=5       # 强制刷新间隔(秒)
BACKEND_TYPE="stdout"  # 默认后端类型
# ---------------------------------------------------------------------------

# ------------------------------ 颜色定义 ------------------------------------
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color
# ---------------------------------------------------------------------------

# ------------------------------ 全局变量 -----------------------------------
declare -A FILE_POSITIONS   # 文件位移记录
declare -A FILE_MD5         # 文件MD5记录 (检测文件轮转)
BUFFER=()                   # 批处理缓冲区
LAST_FLUSH=0                # 上次刷新时间戳
declare -a WATCH_FILES=()   # 监控文件列表
CURRENT_BACKEND="stdout"
# ---------------------------------------------------------------------------

log_msg() {
    local level="$1"
    shift
    local msg="$*"
    local timestamp
    timestamp=$(date '+%Y-%m-%d %H:%M:%S')
    echo -e "[${timestamp}] [${level}] ${msg}" | tee -a "$LOG_FILE"
}

log_info()  { log_msg "INFO"  "$@"; }
log_warn()  { log_msg "WARN"  "$@"; }
log_error() { log_msg "ERROR" "$@"; }
log_debug() { [[ "${DEBUG:-0}" == "1" ]] && log_msg "DEBUG" "$@"; }

usage() {
    cat <<EOF
${APP_NAME} v${VERSION} - 轻量级日志收集与转发工具

用法: ${APP_NAME} [选项]

选项:
  -c, --config <文件>     配置文件路径 (默认: ${DEFAULT_CONFIG})
  -f, --files <文件>      日志文件列表 (支持通配符, 逗号分隔)
  -t, --tail              初始追缴全部历史日志 (默认仅新日志)
  -i, --interval <秒>     轮询间隔 (默认: ${CHECK_INTERVAL}s)
  -b, --backend <类型>    后端类型: stdout, file, syslog, webhook (默认: stdout)
  -o, --output <路径>     输出路径 (后端为file时必填)
  -u, --url <URL>         Webhook URL (后端为webhook时必填)
  -B, --buffer <数量>     批处理缓冲区大小 (默认: ${BUFFER_SIZE})
  -p, --pidfile <文件>    PID文件路径 (默认: ${DEFAULT_PIDFILE})
  -d, --daemon            后台运行模式
  -v, --version           显示版本信息
  -h, --help              显示帮助

示例:
  ${APP_NAME} -f /var/log/syslog -b stdout
  ${APP_NAME} -f "/var/log/*.log" -b file -o /tmp/aggregated.log
  ${APP_NAME} -f /var/log/app.log -b webhook -u "https://example.com/logs"
  ${APP_NAME} -c /etc/log-shipper/config.conf -d

EOF
}

parse_args() {
    # 解析命令行参数
    while [[ $# -gt 0 ]]; do
        case "$1" in
            -c|--config)      CONFIG_FILE="$2";  shift 2 ;;
            -f|--files)       LOG_FILES="$2";    shift 2 ;;
            -t|--tail)        TAIL_ALL=1;        shift   ;;
            -i|--interval)    CHECK_INTERVAL="$2"; shift 2 ;;
            -b|--backend)     CURRENT_BACKEND="$2"; shift 2 ;;
            -o|--output)      OUTPUT_FILE="$2";   shift 2 ;;
            -u|--url)         WEBHOOK_URL="$2";   shift 2 ;;
            -B|--buffer)      BUFFER_SIZE="$2";   shift 2 ;;
            -p|--pidfile)     PID_FILE="$2";      shift 2 ;;
            -d|--daemon)      DAEMON_MODE=1;      shift   ;;
            -v|--version)    echo "v${VERSION}"; exit 0  ;;
            -h|--help)        usage; exit 0       ;;
            -*)               log_error "未知选项: $1"; usage; exit 1 ;;
            *)                break ;;
        esac
    done
}

load_config() {
    # 从配置文件加载设置
    local config_file="${1:-}"
    [[ -z "$config_file" || ! -f "$config_file" ]] && return 0

    log_debug "加载配置文件: $config_file"
    while IFS= read -r line || [[ -n "$line" ]]; do
        # 跳过注释和空行
        [[ "$line" =~ ^[[:space:]]*# ]] && continue
        [[ -z "${line// }" ]] && continue

        # 解析 key=value 格式
        if [[ "$line" =~ ^([A-Z_]+)=(.*)$ ]]; then
            local key="${BASH_REMATCH[1]}"
            local value="${BASH_REMATCH[2]}"
            value="${value#"${value%%[![:space:]]*}"}"   # 去首空白
            value="${value%"${value##*[![:space:]]}"}"  # 去尾空白

            case "$key" in
                LOG_FILES)       LOG_FILES="$value"       ;;
                TAIL_ALL)        [[ "$value" == "1" ]] && TAIL_ALL=1 ;;
                CHECK_INTERVAL)  CHECK_INTERVAL="$value"  ;;
                BUFFER_SIZE)     BUFFER_SIZE="$value"     ;;
                FLUSH_INTERVAL)  FLUSH_INTERVAL="$value"   ;;
                BACKEND_TYPE)    CURRENT_BACKEND="$value" ;;
                OUTPUT_FILE)     OUTPUT_FILE="$value"     ;;
                WEBHOOK_URL)     WEBHOOK_URL="$value"    ;;
            esac
        fi
    done < "$config_file"
}

load_file_list() {
    # 解析文件列表 (支持通配符)
    local files_spec="$1"
    [[ -z "$files_spec" ]] && return

    local IFS_old="$IFS"
    IFS=','
    for spec in $files_spec; do
        spec=$(trim "$spec")
        if [[ "$spec" == *\** ]]; then
            # 使用通配符展开
            while IFS= read -r f; do
                [[ -f "$f" ]] && WATCH_FILES+=("$f")
            done < <(ls -1 "$spec" 2>/dev/null || true)
        else
            [[ -f "$spec" ]] && WATCH_FILES+=("$spec")
        fi
    done
    IFS="$IFS_old"
}

trim() {
    local var="$*"
    echo -n "${var#"${var%%[![:space:]]*}"}"
    echo -n "${var%"${var##*[![:space:]]}"}"
}

check_file_rotation() {
    # 检测文件是否被轮转 (通过MD5)
    local file="$1"
    local new_md5
    new_md5=$(md5sum "$file" 2>/dev/null | cut -d' ' -f1) || return 1

    local old_md5="${FILE_MD5[$file]:-}"
    if [[ -n "$old_md5" && "$old_md5" != "$new_md5" ]]; then
        log_warn "检测到日志轮转: $file"
        FILE_POSITIONS["$file"]=0  # 重置位置
    fi
    FILE_MD5["$file"]="$new_md5"
}

read_new_lines() {
    # 读取文件新增内容
    local file="$1"
    local start_pos="${FILE_POSITIONS[$file]:-0}"

    # 文件不存在或被删除
    [[ ! -f "$file" ]] && return

    # 检测文件轮转
    check_file_rotation "$file"

    local file_size
    file_size=$(stat -f%z "$file" 2>/dev/null || stat -c%s "$file" 2>/dev/null || echo 0)

    # 文件被截断 (清空)
    if (( start_pos > file_size )); then
        log_warn "文件被截断, 重置位置: $file"
        start_pos=0
    fi

    # 无新内容
    (( start_pos >= file_size )) && return

    # 读取新增内容
    local new_content
    new_content=$(dd if="$file" bs=1 skip="$start_pos" count=$((file_size - start_pos)) 2>/dev/null || true)
    FILE_POSITIONS["$file"]="$file_size"

    [[ -n "$new_content" ]] && echo "$new_content"
}

flush_buffer() {
    # 刷新缓冲区到后端
    (( ${#BUFFER[@]} == 0 )) && return

    local lines=("${BUFFER[@]}")
    BUFFER=()
    LAST_FLUSH=$(date +%s)

    case "$CURRENT_BACKEND" in
        stdout)
            printf '%s\n' "${lines[@]}" | sed "s/^/[$(date '+%H:%M:%S')] /"
            ;;
        file)
            if [[ -n "$OUTPUT_FILE" ]]; then
                printf '%s\n' "${lines[@]}" >> "$OUTPUT_FILE"
            fi
            ;;
        syslog)
            send_to_syslog "${lines[@]}"
            ;;
        webhook)
            send_to_webhook "${lines[@]}"
            ;;
    esac
}

send_to_syslog() {
    # 发送日志到syslog
    local msg="$*"
    logger -t "${APP_NAME}[$$]" -p user.info -- "$msg" 2>/dev/null || \
    logger -t "${APP_NAME}[$$]" -p daemon.info "$msg" 2>/dev/null || \
    log_warn "无法连接到syslog"
}

send_to_webhook() {
    # 发送日志到Webhook
    local payload
    local timestamp
    timestamp=$(date -Iseconds)

    # 构建JSON payload
    local json_lines=""
    for line in "$@"; do
        [[ -n "$json_lines" ]] && json_lines+=,
        json_lines+=$(printf '"%s"' "$(printf '%s' "$line" | sed 's/\\/\\\\/g; s/"/\\"/g')")
    done

    payload="{\"timestamp\":\"$timestamp\",\"lines\":[$json_lines]}"

    local http_code
    http_code=$(curl -s -o /dev/null -w "%{http_code}" \
        -X POST \
        -H "Content-Type: application/json" \
        -d "$payload" \
        --max-time 10 \
        "$WEBHOOK_URL" 2>/dev/null) || http_code=0

    if (( http_code >= 200 && http_code < 300 )); then
        log_debug "Webhook发送成功 (HTTP $http_code)"
    else
        log_warn "Webhook发送失败 (HTTP $http_code)"
    fi
}

process_lines() {
    # 处理单行日志
    local source_file="$1"
    shift
    local line="$*"

    [[ -z "$line" ]] && return

    # 构建带来源标记的日志行
    local tagged_line="[$(basename "$source_file")] $line"

    # 添加到缓冲区
    BUFFER+=("$tagged_line")

    # 检查是否需要刷新
    local now
    now=$(date +%s)

    if (( ${#BUFFER[@]} >= BUFFER_SIZE )) || \
       (( now - LAST_FLUSH >= FLUSH_INTERVAL )); then
        flush_buffer
    fi
}

daemonize() {
    # 后台运行
    local pidfile="${PID_FILE:-${DEFAULT_PIDFILE}}"

    # 检查是否已在运行
    if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
        log_error "进程已在运行 (PID: $(cat "$pidfile"))"
        exit 1
    fi

    log_info "启动守护进程..."
    nohup "$0" \
        --config "${CONFIG_FILE:-}" \
        --files "${LOG_FILES:-}" \
        --interval "$CHECK_INTERVAL" \
        --backend "$CURRENT_BACKEND" \
        --output "${OUTPUT_FILE:-}" \
        --url "${WEBHOOK_URL:-}" \
        --buffer "$BUFFER_SIZE" \
        >> "$LOG_FILE" 2>&1 &

    echo $! > "$pidfile"
    log_info "守护进程已启动 (PID: $(cat "$pidfile"))"
    exit 0
}

shutdown_handler() {
    # 清理函数
    log_info "接收到终止信号, 正在关闭..."
    flush_buffer
    [[ -f "${PID_FILE:-}" ]] && rm -f "${PID_FILE:-}"
    exit 0
}

main() {
    # 主循环
    parse_args "$@"

    # 确保需要root权限的操作有足够权限
    if [[ "$EUID" -ne 0 ]]; then
        log_warn "建议使用root权限运行以获得完整功能"
    fi

    # 加载配置
    load_config "${CONFIG_FILE:-}"

    # 解析文件列表
    if [[ -n "${LOG_FILES:-}" ]]; then
        load_file_list "$LOG_FILES"
    fi

    [[ ${#WATCH_FILES[@]} -eq 0 ]] && {
        log_error "未指定监控文件, 使用 -f 选项指定"
        usage
        exit 1
    }

    # 后台模式
    [[ "${DAEMON_MODE:-0}" == "1" ]] && daemonize

    # 信号处理
    trap shutdown_handler SIGINT SIGTERM

    log_info "=========================================="
    log_info "${APP_NAME} v${VERSION} 启动"
    log_info "监控文件: ${WATCH_FILES[*]}"
    log_info "后端类型: ${CURRENT_BACKEND}"
    log_info "轮询间隔: ${CHECK_INTERVAL}s"
    log_info "缓冲区大小: ${BUFFER_SIZE}"
    log_info "=========================================="

    # 初始化文件位置
    for file in "${WATCH_FILES[@]}"; do
        if [[ -f "$file" ]]; then
            if [[ "${TAIL_ALL:-0}" == "1" ]]; then
                FILE_POSITIONS["$file"]=0
            else
                FILE_POSITIONS["$file"]=$(stat -f%z "$file" 2>/dev/null || stat -c%s "$file" 2>/dev/null || echo 0)
            fi
            FILE_MD5["$file"]=$(md5sum "$file" 2>/dev/null | cut -d' ' -f1 || echo "")
            log_info "开始监控: $file"
        else
            log_warn "文件不存在: $file"
        fi
    done

    # 主监控循环
    log_info "开始日志监控..."
    while true; do
        for file in "${WATCH_FILES[@]}"; do
            [[ ! -f "$file" ]] && continue

            while IFS= read -r line; do
                process_lines "$file" "$line"
            done < <(read_new_lines "$file")
        done

        sleep "$CHECK_INTERVAL"
    done
}

# ------------------------------ 入口点 --------------------------------------
main "$@"
