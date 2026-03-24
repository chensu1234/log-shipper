/**
 * shipper.js - 日志转发器
 * 支持 file / stdout / http / elasticsearch / loki 等多种目标
 */

'use strict';

const fs = require('fs');
const https = require('https');
const http = require('http');
const { pipeline } = require('stream/promises');
const { createLogger } = require('../utils/logger');

/**
 * Shipper - 日志转发核心模块
 * 负责将解析并过滤后的日志发送到各个目标端
 */
class Shipper {
  constructor() {
    this.logger = createLogger(false);

    // 批处理队列（用于 http/elasticsearch/loki 等需要批量发送的目标）
    this.batches = new Map();   // destKey -> { dest, queue: [] }
    this.batchTimer = null;
    this.batchSize = 100;
    this.batchTimeout = 5000;
  }

  /**
   * 发送单条日志到所有启用的目标
   * @param {Object} logObj 已解析的日志对象
   * @param {Array} destinations 目标配置数组
   */
  send(logObj, destinations) {
    for (const dest of destinations) {
      if (!dest.enabled) continue;

      try {
        switch (dest.type) {
          case 'file':
            this._sendToFile(logObj, dest);
            break;
          case 'stdout':
            this._sendToStdout(logObj, dest);
            break;
          case 'http':
            this._sendToHttp(logObj, dest);
            break;
          case 'elasticsearch':
            this._sendToElasticsearch(logObj, dest);
            break;
          case 'loki':
            this._sendToLoki(logObj, dest);
            break;
          default:
            this.logger.warn(`未知目标类型: ${dest.type}`);
        }
      } catch (err) {
        this.logger.error(`[${dest.type}] 发送失败: ${err.message}`);
      }
    }
  }

  /**
   * 追加到本地文件（JSONL 格式）
   */
  _sendToFile(logObj, dest) {
    const line = JSON.stringify(logObj) + '\n';
    const dir = require('path').dirname(dest.path);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(dest.path, line, 'utf-8');
  }

  /**
   * 输出到 stdout（格式化）
   */
  _sendToStdout(logObj, dest) {
    // 优先输出 message/msg 字段，否则整个 JSON
    let output;
    if (logObj.message) {
      const meta = logObj._meta || {};
      output = `[${meta.hostname || 'local'}] ${logObj.timestamp || new Date().toISOString()} ${logObj.level || 'INFO'} ${logObj.message}`;
    } else {
      output = JSON.stringify(logObj);
    }
    console.log(output);
  }

  /**
   * 发送到 HTTP Webhook
   * dest.batch: 是否启用批处理
   */
  _sendToHttp(logObj, dest) {
    if (dest.batch) {
      this._enqueue(dest, logObj);
    } else {
      const body = JSON.stringify(logObj);
      this._httpRequest(dest.url, dest.method || 'POST', dest.headers, body);
    }
  }

  /**
   * 发送到 Elasticsearch
   * 使用 Bulk API 进行批量索引
   */
  _sendToElasticsearch(logObj, dest) {
    const entry = {
      index: {
        _index: dest.index + '-' + new Date().toISOString().slice(0, 10),  // daily index
      },
    };

    // Elasticsearch bulk API 要求 index metadata 和 document 分开
    const metaLine = JSON.stringify(entry);
    const docLine = JSON.stringify(logObj);

    this._enqueue(dest, { metaLine, docLine });
  }

  /**
   * 发送到 Grafana Loki
   * 使用 Loki 的 /loki/api/v1/push 接口
   */
  _sendToLoki(logObj, dest) {
    const labels = dest.labels || {};
    // 如果 logObj 有某些字段，也加到 labels 里
    if (logObj.level) labels.level = logObj.level;
    if (logObj.app) labels.app = logObj.app;

    const logLine = JSON.stringify(logObj.message || logObj.raw || JSON.stringify(logObj));
    const timestampNs = Date.now() * 1_000_000;  // nanoseconds

    const stream = {
      stream: labels,
      values: [[String(timestampNs), logLine]],
    };

    this._enqueue(dest, stream);
  }

  // ---- 批处理逻辑 ----

  /**
   * 将日志加入目标对应的批处理队列
   */
  _enqueue(dest, logObj) {
    const key = dest.type + ':' + (dest.url || dest.path);
    if (!this.batches.has(key)) {
      this.batches.set(key, { dest, queue: [] });
    }

    this.batches.get(key).queue.push(logObj);

    // 达到批量大小时立即发送
    if (this.batches.get(key).queue.length >= this.batchSize) {
      this._flushBatch(key);
    }

    // 启动/重置超时定时器
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => this._flushAll(), this.batchTimeout);
    }
  }

  /**
   * 刷新指定批处理队列
   */
  async _flushBatch(key) {
    const batch = this.batches.get(key);
    if (!batch || batch.queue.length === 0) return;

    const queue = batch.queue.splice(0);  // 取出并清空
    this.batches.delete(key);

    try {
      await this._sendBatch(batch.dest, queue);
    } catch (err) {
      this.logger.error(`[${batch.dest.type}] 批量发送失败: ${err.message}`);
    }
  }

  /**
   * 根据目标类型发送批量数据
   */
  async _sendBatch(dest, queue) {
    switch (dest.type) {
      case 'http': {
        const body = JSON.stringify(queue);
        await this._httpRequest(dest.url, dest.method || 'POST', dest.headers, body);
        break;
      }
      case 'elasticsearch': {
        // ES bulk: 每个条目两行（action meta + document）
        const lines = queue.flatMap(entry => [entry.metaLine, entry.docLine]).join('\n') + '\n';
        const url = `${dest.url}/_bulk`;
        await this._httpRequest(url, 'POST', { 'Content-Type': 'application/x-ndjson' }, lines);
        break;
      }
      case 'loki': {
        const payload = {
          streams: queue,
        };
        const url = `${dest.url}/loki/api/v1/push`;
        const headers = { 'Content-Type': 'application/json' };
        if (dest.tenant) headers['X-Scope-OrgID'] = dest.tenant;
        await this._httpRequest(url, 'POST', headers, JSON.stringify(payload));
        break;
      }
    }
  }

  /**
   * 刷新所有批处理队列
   */
  async _flushAll() {
    clearTimeout(this.batchTimer);
    this.batchTimer = null;

    const keys = [...this.batches.keys()];
    await Promise.all(keys.map(key => this._flushBatch(key)));
  }

  /**
   * 执行 HTTP 请求（Promise 封装，支持 http/https）
   */
  _httpRequest(url, method = 'POST', headers = {}, body = '') {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const mod = isHttps ? https : http;

      const options = {
        hostname: urlObj.hostname,
        port: urlObj.port || (isHttps ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...headers,
        },
        timeout: 10000,
      };

      const req = mod.request(options, (res) => {
        if (res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode}`));
        } else {
          resolve(res.statusCode);
        }
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('请求超时'));
      });

      req.write(body);
      req.end();
    });
  }
}

module.exports = { Shipper };
