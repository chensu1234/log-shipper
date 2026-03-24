/**
 * tailer.js - 文件监听模块
 * 实时追踪文件变化，支持日志轮转检测
 */

'use strict';

const fs = require('fs');
const events = require('events');
const readline = require('readline');
const path = require('path');
const { createLogger } = require('../utils/logger');

/**
 * LogTailer - 追踪单个日志文件
 * 支持：
 *   - 实时跟踪文件增长（tail -f 行为）
 *   - 进度记录（position_file），重启后从上次位置继续
 *   - 日志轮转检测（文件被截断或重建）
 *   - 从文件开头或末尾开始
 */
class LogTailer extends events.EventEmitter {
  /**
   * @param {string} filePath 要监听的文件路径
   * @param {Object} options 选项
   * @param {string|null} [options.positionFile] 进度记录文件路径
   * @param {boolean} [options.fromBeginning] 是否从文件开头开始
   */
  constructor(filePath, options = {}) {
    super();

    this.filePath = filePath;
    this.positionFile = options.positionFile || null;
    this.fromBeginning = options.fromBeginning || false;

    this.logger = createLogger(false);
    this.lineCount = 0;         // 累计行号（全局递增）
    this.watchFd = null;        // 当前打开的文件描述符
    this.lastInode = null;      // 用于检测日志轮转
    this.lastSize = 0;          // 上次文件大小
    this.stream = null;         // 当前 readline stream
    this.running = false;
    this.pendingLine = '';      // 未完成的行（跨 buffer）
  }

  /**
   * 保存当前读取位置到 position_file
   */
  _savePosition() {
    if (!this.positionFile) return;
    try {
      const dir = path.dirname(this.positionFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.positionFile, String(this.lastSize), 'utf-8');
    } catch (err) {
      this.logger.warn(`无法保存位置: ${err.message}`);
    }
  }

  /**
   * 从 position_file 加载上次位置
   * @returns {number} 文件起始偏移量
   */
  _loadPosition() {
    if (!this.positionFile || this.fromBeginning) return 0;
    try {
      if (fs.existsSync(this.positionFile)) {
        const pos = parseInt(fs.readFileSync(this.positionFile, 'utf-8').trim(), 10);
        if (!isNaN(pos) && pos > 0) {
          this.logger.info(`[${this.filePath}] 从进度恢复: ${pos} bytes`);
          return pos;
        }
      }
    } catch (err) {
      this.logger.warn(`无法加载位置: ${err.message}`);
    }
    return 0;
  }

  /**
   * 检测文件是否发生了日志轮转（inode 变化或文件被截断）
   * @param {Object} stat 当前文件 stat
   * @returns {boolean}
   */
  _isRotated(stat) {
    if (!this.lastInode) return false;
    if (stat.ino !== this.lastInode) return true;
    if (stat.size < this.lastSize) return true;   // 文件被截断
    return false;
  }

  /**
   * 开始监听文件变化
   */
  start() {
    if (this.running) return;
    if (!fs.existsSync(this.filePath)) {
      // 文件不存在时，先创建空文件或等待
      this.logger.warn(`[${this.filePath}] 文件不存在，将等待创建...`);
      this._waitForFile();
      return;
    }

    this.running = true;
    this._openFile();
  }

  /**
   * 等待文件被创建
   */
  _waitForFile() {
    const dir = path.dirname(this.filePath);
    let debounceTimer = null;

    const watcher = fs.watch(dir, (eventType, filename) => {
      if (eventType !== 'rename') return;
      if (path.join(dir, filename) !== this.filePath) return;

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (fs.existsSync(this.filePath)) {
          watcher.close();
          this.logger.info(`[${this.filePath}] 文件已创建，开始监听`);
          this.running = true;
          this._openFile();
        }
      }, 500);
    });
  }

  /**
   * 打开文件并开始读取
   */
  _openFile() {
    const stat = fs.statSync(this.filePath);
    const startOffset = this._loadPosition();

    this.lastInode = stat.ino;
    this.lastSize = stat.size;

    // 以追加模式打开（不独占，允许日志轮转时外部rename）
    this.watchFd = fs.openSync(this.filePath, 'r');

    // 创建 readline 接口
    const rl = readline.createInterface({
      input: fs.createReadStream(this.filePath, {
        fd: this.watchFd,
        start: startOffset,
        encoding: 'utf-8',
        autoClose: false,
      }),
      crlfDelay: Infinity,
    });

    this.stream = rl;

    rl.on('line', (line) => {
      this.lineCount++;
      this.lastSize += Buffer.byteLength(line, 'utf-8') + 1; // +1 for \n
      this.emit('line', line, this.lineCount);
    });

    rl.on('close', () => {
      this.logger.info(`[${this.filePath}] readline stream 关闭`);
    });

    rl.on('error', (err) => {
      this.emit('error', err);
    });

    // 文件被外部修改（polling 方式补充 watch 的不足）
    this._startPolling();
  }

  /**
   * 使用 polling 检测文件变化（补充 fs.watch 的局限性）
   * 对于日志轮转和大文件追加更可靠
   */
  _startPolling() {
    this._pollingTimer = setInterval(() => {
      try {
        if (!fs.existsSync(this.filePath)) return;
        const stat = fs.statSync(this.filePath);

        // 检测日志轮转
        if (this._isRotated(stat)) {
          this.logger.info(`[${this.filePath}] 检测到日志轮转，重新打开文件`);
          this._reopen();
          return;
        }

        // 检测到新内容写入
        if (stat.size > this.lastSize) {
          this._readNewContent(stat.size);
        }
      } catch (err) {
        // 忽略轮转期间的临时错误
      }
    }, 1000);
  }

  /**
   * 读取新增内容（用于 polling 触发）
   */
  _readNewContent(newSize) {
    const stream = fs.createReadStream(this.filePath, {
      fd: this.watchFd,
      start: this.lastSize,
      encoding: 'utf-8',
      autoClose: false,
    });

    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    rl.on('line', (line) => {
      this.lineCount++;
      this.lastSize += Buffer.byteLength(line, 'utf-8') + 1;
      this.emit('line', line, this.lineCount);
    });

    rl.on('close', () => {
      this._savePosition();
    });
  }

  /**
   * 检测到轮转后重新打开文件
   */
  _reopen() {
    if (this.stream) {
      this.stream.removeAllListeners();
      this.stream.close();
    }
    if (this.watchFd !== null) {
      try { fs.closeSync(this.watchFd); } catch (_) {}
    }
    clearInterval(this._pollingTimer);

    this.lastSize = 0;
    this._openFile();
  }

  /**
   * 停止监听
   */
  stop() {
    this.running = false;

    if (this._pollingTimer) {
      clearInterval(this._pollingTimer);
    }

    if (this.stream) {
      this.stream.removeAllListeners();
      this.stream.close();
    }

    if (this.watchFd !== null) {
      try { fs.closeSync(this.watchFd); } catch (_) {}
    }

    this._savePosition();
  }
}

module.exports = { LogTailer };
