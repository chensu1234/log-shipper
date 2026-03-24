/**
 * parser.js - 日志解析器
 * 支持多种日志格式：纯文本、JSON、Nginx、Syslog
 */

'use strict';

/**
 * LogParser - 将原始日志行解析为结构化对象
 */
class LogParser {
  constructor() {
    // Syslog 标准格式正则: <priority>timestamp hostname app[pid]: message
    this.syslogRegex = /^(?:<(\d+)>)?(\w{3}\s+\d+\s+\d+:\d+:\d+)\s+(\S+)\s+(\S+?)(?:\[(\d+)\])?:\s*(.*)$/;

    // Nginx 错误日志格式: 2026/03/24 12:00:00 [error] 1234#0: *1 message
    this.nginxRegex = /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\[(\w+)\]\s+(\d+)#\d+:\s*(?:\*\d+\s+)?(.*)$/;

    // Apache 错误日志格式: [Day Mon DD HH:MM:SS YYYY] [level] [pid tid] [client IP] message
    this.apacheRegex = /^\[([\w\s:]+)\]\s+\[([\w]+)\]\s+(?:\[pid (\d+)\]\s+)?(?:\[tid \d+\]\s+)?\[client\s+[^\]]+\]\s*(.*)$/;

    // ISO 时间戳开头（如 Java Spring Boot 日志）
    this.isoLogRegex = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z?)\s+\[?(\w+)\]?\s*(?:\[([^\]]+)\])?\s*(.*)$/;
  }

  /**
   * 解析单行日志
   * @param {string} line 原始日志行
   * @param {string} [format] 期望的格式 ('json'|'syslog'|'nginx'|'apache'|'iso'|'plain')
   * @returns {Object} 解析结果，至少包含 { raw: string }
   */
  parse(line, format = 'plain') {
    if (!line || typeof line !== 'string') {
      return { raw: String(line || ''), _empty: true };
    }

    const trimmed = line.trim();
    if (!trimmed) {
      return { raw: line, _empty: true };
    }

    switch (format) {
      case 'json':
        return this._parseJSON(trimmed);
      case 'syslog':
        return this._parseSyslog(trimmed);
      case 'nginx':
        return this._parseNginx(trimmed);
      case 'apache':
        return this._parseApache(trimmed);
      case 'iso':
        return this._parseIsoLog(trimmed);
      default:
        return this._parsePlain(trimmed);
    }
  }

  /**
   * 尝试 JSON 解析，失败则回退为纯文本
   */
  _parseJSON(line) {
    try {
      return JSON.parse(line);
    } catch (_) {
      // 不是合法 JSON，降级为纯文本
      return { raw: line, _fallback: 'json' };
    }
  }

  /**
   * Syslog 格式解析
   * 原始格式: <priority>timestamp hostname app[pid]: message
   * RFC3164 格式: timestamp hostname app[pid]: message
   */
  _parseSyslog(line) {
    const m = line.match(this.syslogRegex);
    if (!m) {
      // 可能是非标准格式，返回纯文本
      return { raw: line, _fallback: 'syslog' };
    }

    const [, priority, timestamp, hostname, app, pid, message] = m;
    const priNum = priority ? parseInt(priority, 10) : null;

    // 从 priority 提取 facility 和 severity
    let facility, severity;
    if (priNum !== null) {
      facility = Math.floor(priNum / 8);
      severity = priNum % 8;
    }

    return {
      priority: priNum,
      facility,
      severity,
      timestamp: timestamp || null,
      hostname: hostname || null,
      app: app || null,
      pid: pid ? parseInt(pid, 10) : null,
      message: message || line,
      raw: line,
    };
  }

  /**
   * Nginx 错误日志解析
   */
  _parseNginx(line) {
    const m = line.match(this.nginxRegex);
    if (!m) {
      return { raw: line, _fallback: 'nginx' };
    }

    const [full, timestamp, level, pid, message] = m;

    return {
      timestamp,
      level,
      pid: pid ? parseInt(pid, 10) : null,
      message,
      raw: line,
    };
  }

  /**
   * Apache 错误日志解析
   */
  _parseApache(line) {
    const m = line.match(this.apacheRegex);
    if (!m) {
      return { raw: line, _fallback: 'apache' };
    }

    const [full, timestamp, level, pid, message] = m;

    return {
      timestamp,
      level: level ? level.toLowerCase() : null,
      pid: pid ? parseInt(pid, 10) : null,
      message,
      raw: line,
    };
  }

  /**
   * ISO 时间戳格式日志解析（Spring Boot 等常用格式）
   * 2026-03-24 12:00:00.000 [INFO ] c.example.App - Started App in 2.5 seconds
   * 2026-03-24T12:00:00.000Z [INFO ] c.example.App - Started App in 2.5 seconds
   */
  _parseIsoLog(line) {
    const m = line.match(this.isoLogRegex);
    if (!m) {
      return { raw: line, _fallback: 'iso' };
    }

    const [full, timestamp, level, logger, message] = m;

    return {
      timestamp,
      level: level ? level.toLowerCase() : null,
      logger: logger || null,
      message,
      raw: line,
    };
  }

  /**
   * 纯文本格式：提取可识别的时间戳和日志级别
   */
  _parsePlain(line) {
    // 匹配常见级别
    const levelMatch = line.match(/\b(DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|TRACE|NOTICE)\b/i);
    const level = levelMatch ? levelMatch[1].toUpperCase() : null;

    // 匹配时间戳（多种格式）
    let timestamp = null;
    const tsMatch = line.match(/(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:?\d{2})?)/);
    if (tsMatch) timestamp = tsMatch[1];

    return {
      timestamp,
      level,
      message: line,
      raw: line,
    };
  }
}

module.exports = { LogParser };
