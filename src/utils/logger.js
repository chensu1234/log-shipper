/**
 * logger.js - 内部日志工具
 * 为 log-shipper 提供统一的日志输出（同时输出到 stderr 和可选文件）
 */

'use strict';

const fs = require('fs');
const path = require('path');

const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
};

const LEVEL_COLORS = {
  INFO: COLORS.green,
  WARN: COLORS.yellow,
  ERROR: COLORS.red,
  DEBUG: COLORS.dim,
};

/**
 * 创建内部 logger 实例
 * @param {boolean} verbose 是否启用 DEBUG 级别输出
 * @returns {Object} logger 对象
 */
function createLogger(verbose = false) {
  const logFile = process.env.LOG_SHIPPER_LOG || null;
  let fd = null;

  // 提前打开文件描述符（如果指定了日志文件）
  if (logFile) {
    const dir = path.dirname(logFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fd = fs.openSync(logFile, 'a');
  }

  function format(level, ...args) {
    const ts = new Date().toISOString();
    const pid = process.pid;
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    return `[${ts}] [${level}] [pid:${pid}] ${msg}`;
  }

  function write(level, ...args) {
    const text = format(level, ...args);
    const color = LEVEL_COLORS[level] || '';
    const plain = text;

    // stderr 输出（带颜色）
    if (verbose || level !== 'DEBUG') {
      if (process.stderr.isTTY && color) {
        process.stderr.write(`${color}${text}${COLORS.reset}\n`);
      } else {
        process.stderr.write(`${text}\n`);
      }
    }

    // 写入日志文件
    if (fd !== null) {
      fs.writeSync(fd, `${plain}\n`);
    }
  }

  return {
    debug: (...args) => write('DEBUG', ...args),
    info: (...args) => write('INFO', ...args),
    warn: (...args) => write('WARN', ...args),
    error: (...args) => write('ERROR', ...args),
  };
}

module.exports = { createLogger };
