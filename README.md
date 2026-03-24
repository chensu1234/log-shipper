# log-shipper 🛟

> 轻量级日志收集与转发工具 — 监听文件、解析格式、过滤内容、发送到任意目的地

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-blue.svg)](https://nodejs.org/)
[![Build](https://img.shields.io/badge/Build-passing-brightgreen.svg)]()

## ✨ 特性

- 🪶 **轻量级**: 纯 Node.js，无外部依赖（仅 2 个运行时依赖）
- 📁 **多格式解析**: 自动识别 JSON、Nginx、Syslog、Apache、ISO 时间戳日志
- 🔍 **强大过滤**: DSL 表达式过滤，支持 JSON 路径、数值/字符串比较、正则匹配
- 🚀 **多目的地**: stdout、文件、HTTP Webhook、Elasticsearch、Grafana Loki
- 📦 **批处理**: 高效批量发送，降低目标端压力
- 🔄 **日志轮转**: 自动检测文件轮转（truncate / rename），支持断点续传
- ⚙️ **TOML 配置**: 简洁清晰的配置文件格式
- 🛡️ **健壮**: 优雅停机、信号处理、错误隔离

---

## 🏃 快速开始

### 安装

```bash
# 克隆项目
git clone https://github.com/chensu1234/log-shipper.git
cd log-shipper

# 安装依赖
npm install

# 添加全局命令（可选）
npm link
```

### 启动

```bash
# 使用默认配置 (./config/log-shipper.toml)
npm start

# 指定配置文件
./bin/log-shipper.js -c /etc/log-shipper.toml

# 启用详细输出
./bin/log-shipper.js -v

# 使用环境变量指定配置
LOG_SHIPPER_CONFIG=/path/to/config.toml ./bin/log-shipper.js
```

### 测试

```bash
npm test
```

---

## ⚙️ 配置说明

编辑 `config/log-shipper.toml`:

```toml
# ============ 全局设置 ============
[global]
verbose = false
batch_size = 100          # 每批最大日志条数
batch_timeout = 5000      # 批次超时(ms)

# ============ 日志源 ============
# 简写方式（纯文本格式）
sources = ["/var/log/syslog"]

# 详细配置方式
[[sources]]
path = "/var/log/app/error.json"
format = "json"            # plain | json | syslog | nginx | apache | iso
from_beginning = false     # 是否从文件开头监听
position_file = "./log/.app-error.pos"  # 断点续传记录

# 过滤器（可多个，支持 && || !）
filters = [
  "level == error",
  "level == warn",
]

# ============ 转发目标 ============
# stdout（调试）
[[destinations]]
type = "stdout"

# 本地文件（JSONL）
[[destinations]]
type = "file"
path = "./log/collected/app.jsonl"

# HTTP Webhook
[[destinations]]
type = "http"
url = "https://your-webhook.com/logs"
headers = { Authorization = "Bearer token" }
batch = true

# Elasticsearch
[[destinations]]
type = "elasticsearch"
url = "http://localhost:9200"
index = "myapp-logs"
batch = true

# Grafana Loki
[[destinations]]
type = "loki"
url = "http://localhost:3100"
labels = { env = "prod", app = "myapp" }
batch = true
```

### 过滤器 DSL 语法

| 运算符 | 含义 | 示例 |
|--------|------|------|
| `==` | 等于 | `level == error` |
| `!=` | 不等于 | `level != info` |
| `>` `<` `>=` `<=` | 数值比较 | `$.status >= 500` |
| `=~ /regex/` | 正则匹配 | `message =~ /timeout/i` |
| `!~` | 正则不匹配 | `message !~ /success/` |
| `&&` | 逻辑与 | `level == error && $.code >= 500` |
| `\|\|` | 逻辑或 | `level == error \|\| level == fatal` |
| `!` | 逻辑非 | `!level == info` |
| `$.path` | JSON 路径 | `$.user.id > 100` |

---

## 📋 命令行选项

| 选项 | 说明 | 默认值 |
|------|------|--------|
| `-c, --config <path>` | 配置文件路径 | `./config/log-shipper.toml` |
| `-v, --verbose` | 启用详细输出 | `false` |
| `-h, --help` | 显示帮助 | - |
| `--version` | 显示版本 | - |

### 环境变量

| 变量 | 说明 |
|------|------|
| `LOG_SHIPPER_CONFIG` | 配置文件路径（优先级高于 `-c`） |
| `LOG_SHIPPER_LOG` | log-shipper 自身日志文件路径 |

---

## 📁 项目结构

```
log-shipper/
├── bin/
│   └── log-shipper.js          # CLI 入口
├── config/
│   └── log-shipper.toml        # 配置文件示例
├── src/
│   ├── index.js                # 主程序（协调各模块）
│   ├── lib/
│   │   ├── config.js           # TOML 配置解析
│   │   ├── tailer.js           # 文件监听 + 轮转检测
│   │   ├── parser.js           # 多格式日志解析
│   │   ├── filter.js          # DSL 过滤引擎
│   │   └── shipper.js          # 多目标转发器
│   └── utils/
│       └── logger.js           # 内部日志工具
├── test/
│   └── log-shipper.test.js     # 单元测试
├── log/                        # 日志目录（自动创建）
│   └── .gitkeep
├── README.md
├── LICENSE
└── package.json
```

---

## 🏗️ 支持的日志格式

| 格式 | 自动识别 | 提取字段 |
|------|----------|----------|
| **JSON** | ✅ | level, message, timestamp 及所有 JSON 字段 |
| **Nginx 错误日志** | ✅ | timestamp, level, pid, message |
| **Syslog** | ✅ | priority, facility, severity, hostname, app, pid, message |
| **Apache 错误日志** | ✅ | timestamp, level, pid, message |
| **ISO 时间戳日志** | ✅ | timestamp, level, logger, message |
| **纯文本** | ✅（兜底） | timestamp, level, message |

---

## 🛡️ 工作原理

```
日志文件 ──▶ Tailer ──▶ Parser ──▶ Filter ──▶ Shipper ──▶ 目的地
              (监听)      (解析格式)  (DSL过滤)  (批量转发)
```

1. **Tailer** 实时监听文件变化（使用 `fs.watch` + polling 双保险），检测日志轮转并自动重新打开
2. **Parser** 根据配置的格式将原始行解析为结构化对象
3. **Filter** 执行 DSL 表达式过滤，决定是否放行该条日志
4. **Shipper** 将日志发送到所有启用的目标（stdout / file / http / ES / Loki），支持批处理

---

## 📝 CHANGELOG

### v1.0.0 (2026-03-24)

- ✨ 初始版本发布
- 📁 支持 6 种日志格式解析
- 🔍 DSL 过滤引擎（支持 JSON 路径、数值/字符串比较、正则）
- 🚀 支持 stdout / file / http / Elasticsearch / Loki 5 种目的地
- 📦 批处理发送（降低目标端压力）
- 🔄 日志轮转自动检测 + 断点续传

---

## 🤝 扩展

- [ ] 支持 Kafka 目标
- [ ] 支持 MySQL / PostgreSQL 目标
- [ ] 支持 TLS 加密传输
- [ ] Web 管理界面
- [ ] Prometheus 指标导出

---

## 📄 许可证

MIT License - 详见 [LICENSE](LICENSE) 文件

## 👤 作者

Chen Su
