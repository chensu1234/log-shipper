/**
 * log-shipper - 核心入口
 * 负责初始化配置、启动文件监听、协调各模块工作
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parseConfig } = require('./lib/config');
const { LogTailer } = require('./lib/tailer');
const { LogParser } = require('./lib/parser');
const { FilterEngine } = require('./lib/filter');
const { Shipper } = require('./lib/shipper');
const { createLogger } = require('./utils/logger');

class LogShipper {
  /**
   * @param {Object} options 配置选项
   * @param {string} [options.configPath] 配置文件路径
   * @param {boolean} [options.verbose] 启用详细输出
   */
  constructor(options = {}) {
    this.options = options;
    this.tailers = new Map();      // filePath -> LogTailer 实例
    this.parser = new LogParser();
    this.filter = new FilterEngine();
    this.shipper = new Shipper();
    this.logger = createLogger(options.verbose);
    this.running = false;
  }

  /**
   * 加载并验证配置
   */
  async loadConfig() {
    const configPath = this.options.configPath
      || process.env.LOG_SHIPPER_CONFIG
      || path.join(process.cwd(), 'config', 'log-shipper.toml');

    if (!fs.existsSync(configPath)) {
      throw new Error(`配置文件不存在: ${configPath}`);
    }

    const content = fs.readFileSync(configPath, 'utf-8');
    this.config = parseConfig(content);

    this.logger.info(`已加载配置: ${configPath}`);
    this.logger.info(`监听 ${this.config.sources.length} 个日志源`);

    return this.config;
  }

  /**
   * 初始化日志源（文件监听）
   */
  setupSources() {
    if (!this.config || !this.config.sources) {
      throw new Error('配置未加载');
    }

    for (const source of this.config.sources) {
      const tailer = new LogTailer(source.path, {
        positionFile: source.position_file || null,
        fromBeginning: source.from_beginning || false,
      });

      // 每次读到新行，依次经过: 解析 -> 过滤 -> 转发
      tailer.on('line', (line, lineNum) => {
        this._processLine(source, line, lineNum);
      });

      tailer.on('error', (err) => {
        this.logger.error(`[${source.path}] 监听错误: ${err.message}`);
      });

      this.tailers.set(source.path, tailer);
    }
  }

  /**
   * 处理单行日志：解析 -> 过滤 -> 转发
   * @param {Object} source 日志源配置
   * @param {string} line 原始日志行
   * @param {number} lineNum 行号
   */
  _processLine(source, line, lineNum) {
    // 1. 解析
    const parsed = this.parser.parse(line, source.format);

    // 2. 附加元数据
    const enriched = {
      ...parsed,
      _meta: {
        source: source.path,
        line: lineNum,
        hostname: require('os').hostname(),
        timestamp: new Date().toISOString(),
        format: source.format,
      },
    };

    // 3. 过滤
    const passes = this.filter.evaluate(enriched, source.filters);
    if (!passes) return;

    // 4. 转发
    this.shipper.send(enriched, this.config.destinations);
  }

  /**
   * 启动所有监听
   */
  start() {
    if (this.running) {
      this.logger.warn('log-shipper 已在运行中');
      return;
    }

    for (const [path, tailer] of this.tailers) {
      tailer.start();
      this.logger.info(`监听文件: ${path}`);
    }

    this.running = true;
    this.logger.info('========== log-shipper 已启动 ==========');
  }

  /**
   * 优雅停止所有监听
   */
  async stop() {
    if (!this.running) return;

    this.logger.info('正在停止 log-shipper...');

    for (const [path, tailer] of this.tailers) {
      tailer.stop();
    }

    this.tailers.clear();
    await this.shipper.flush();

    this.running = false;
    this.logger.info('log-shipper 已停止');
  }

  /**
   * 注册信号处理器（Ctrl+C / kill）
   */
  registerSignalHandlers() {
    const shutdown = async () => {
      await this.stop();
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }
}

module.exports = { LogShipper };
