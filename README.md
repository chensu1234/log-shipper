# log-shipper 🚢

> 轻量级日志收集与转发工具

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Shell](https://img.shields.io/badge/Shell-Bash-green.svg)](https://www.gnu.org/software/bash/)
[![Version](https://img.shields.io/badge/Version-1.0.0-blue.svg)](https://github.com/chensu1234/log-shipper)

一个简单实用的日志收集与转发工具，支持多文件监控、批量处理、多后端输出。

## ✨ 特性

- 📂 **多文件监控** — 支持通配符，可同时监控多个日志文件
- 🔄 **自动检测轮转** — 通过 MD5 检测日志文件轮转并自动重置
- 📦 **批量处理** — 高效的缓冲区批处理机制，减少 I/O
- 🚀 **多后端输出** — 支持 stdout、file、syslog、webhook
- ⚡ **轻量高效** — 纯 Bash 实现，无额外依赖
- 🛡️ **信号清理** — 优雅退出，自动刷新缓冲区
- ⚙️ **配置灵活** — 支持配置文件和命令行参数
- 📝 **详细日志** — 完整的运行日志记录

## 🏃 快速开始

### 安装

```bash
# 克隆项目
git clone https://github.com/chensu1234/log-shipper.git
cd log-shipper

# 添加执行权限
chmod +x bin/log-shipper.sh
```

### 使用

```bash
# 监控单个日志文件 (输出到 stdout)
./bin/log-shipper.sh -f /var/log/syslog

# 监控多个日志文件
./bin/log-shipper.sh -f "/var/log/*.log"

# 初始追缴全部历史日志
./bin/log-shipper.sh -f /var/log/syslog --tail

# 输出到文件
./bin/log-shipper.sh -f /var/log/app.log -b file -o /tmp/aggregated.log

# 发送到 Webhook
./bin/log-shipper.sh -f /var/log/app.log -b webhook -u "https://your-webhook.com/logs"

# 使用配置文件
./bin/log-shipper.sh -c config/config.conf

# 后台运行
./bin/log-shipper.sh -f /var/log/app.log -d
```

## ⚙️ 配置

编辑 `config/config.conf` 文件：

```bash
# 日志文件 (支持通配符, 逗号分隔)
LOG_FILES=/var/log/syslog

# 初始追缴模式 (1=全部历史, 0=仅新日志)
TAIL_ALL=0

# 轮询间隔(秒)
CHECK_INTERVAL=1

# 批处理缓冲区大小
BUFFER_SIZE=100

# 强制刷新间隔(秒)
FLUSH_INTERVAL=5

# 输出后端: stdout, file, syslog, webhook
BACKEND_TYPE=stdout

# file 后端输出路径
OUTPUT_FILE=/var/log/log-shipper/aggregated.log

# webhook URL
WEBHOOK_URL=https://your-webhook-endpoint.com/logs
```

## 📋 命令行选项

| 选项 | 说明 | 默认值 |
|------|------|--------|
| -c, --config | 配置文件路径 | /etc/log-shipper/config.conf |
| -f, --files | 日志文件列表 | - |
| -t, --tail | 初始追缴全部历史日志 | 仅新日志 |
| -i, --interval | 轮询间隔(秒) | 1 |
| -b, --backend | 后端类型 | stdout |
| -o, --output | 输出路径 (file后端) | - |
| -u, --url | Webhook URL (webhook后端) | - |
| -B, --buffer | 缓冲区大小 | 100 |
| -p, --pidfile | PID文件路径 | /var/run/log-shipper.pid |
| -d, --daemon | 后台运行模式 | - |
| -v, --version | 显示版本信息 | - |
| -h, --help | 显示帮助 | - |

### 后端类型

| 后端 | 说明 | 必需参数 |
|------|------|----------|
| stdout | 输出到标准输出 | - |
| file | 保存到指定文件 | -o, --output |
| syslog | 发送到系统日志 | - |
| webhook | POST 到远程 API | -u, --url |

## 📁 项目结构

```
log-shipper/
├── bin/
│   └── log-shipper.sh      # 主脚本
├── config/
│   └── config.conf         # 配置文件
├── log/                     # 日志目录
│   └── .gitkeep
├── src/                     # 源代码目录 (预留)
├── README.md
├── LICENSE
└── CHANGELOG.md
```

## 🛠️ 工作原理

1. **文件监控** — 定期轮询目标日志文件，检测新增内容
2. **位移追踪** — 记录每个文件的读取位置，支持增量读取
3. **轮转检测** — 通过 MD5 哈希检测日志文件是否被轮转
4. **批量处理** — 将日志行存入缓冲区，达到阈值后统一发送
5. **多后端输出** — 支持多种输出方式，灵活适配不同场景

### 流程图

```
日志文件 ──▶ 增量读取 ──▶ 缓冲区 ──▶ 多后端输出
              ▲            │
              └────────────┘
            (批量 / 定时刷新)
```

## 📝 日志

运行日志默认保存在 `/var/log/log-shipper.log`，包含：
- 启动/关闭信息
- 文件监控状态
- 错误和警告
- Webhook 发送状态

## 🔔 Webhook 格式

发送到 Webhook 的 JSON 格式：

```json
{
  "timestamp": "2026-04-14T04:26:00+08:00",
  "lines": [
    "[syslog] Apr 14 04:26:00 kernel: USB device initialized",
    "[syslog] Apr 14 04:26:01 sshd: Connection from 192.168.1.1"
  ]
}
```

## 📄 许可证

MIT License - 详见 [LICENSE](LICENSE) 文件

## 👤 作者

Chen Su

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！
