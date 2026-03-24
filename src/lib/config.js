/**
 * config.js - 配置文件解析器
 * 支持 TOML 格式配置文件
 */

'use strict';

const TOML = require('toml');

/**
 * 解析 TOML 格式配置字符串
 * @param {string} content - TOML 文件内容
 * @returns {Object} 解析后的配置对象
 */
function parseConfig(content) {
  let data;
  try {
    data = TOML.parse(content);
  } catch (err) {
    throw new Error(`配置解析失败: ${err.message} (行 ${err.line})`);
  }

  return normalizeConfig(data);
}

/**
 * 规范化配置，填充默认值
 * @param {Object} data - 原始配置
 * @returns {Object} 规范化后的配置
 */
function normalizeConfig(data) {
  const config = {
    global: normalizeGlobal(data.global || {}),
    sources: normalizeSources(data.sources || []),
    destinations: normalizeDestinations(data.destinations || []),
  };

  // 验证关键配置
  if (config.sources.length === 0) {
    throw new Error('配置中未找到任何日志源 (sources)');
  }

  if (config.destinations.length === 0) {
    throw new Error('配置中未找到任何转发目标 (destinations)');
  }

  return config;
}

/**
 * 规范化全局配置
 */
function normalizeGlobal(global) {
  return {
    verbose: global.verbose === true,
    logFile: global.log_file || null,
    pidFile: global.pid_file || null,
    batchSize: global.batch_size || 100,
    batchTimeout: global.batch_timeout || 5000,
  };
}

/**
 * 规范化日志源列表
 * 支持两种写法：
 *   sources = ["/var/log/app.log"]
 *   [[sources]]
 *     path = "/var/log/app.log"
 *     format = "json"
 */
function normalizeSources(sources) {
  if (!Array.isArray(sources)) {
    throw new Error('sources 必须是数组');
  }

  // 简写形式：sources = ["/path/to/file"]
  if (sources.length > 0 && typeof sources[0] === 'string') {
    return sources.map(p => ({
      path: p,
      format: 'plain',
      filters: [],
      position_file: null,
      from_beginning: false,
    }));
  }

  // 完整形式：[[sources]] ... 配置对象
  return sources.map((s, i) => {
    if (!s.path) {
      throw new Error(`sources[${i}] 缺少 path 字段`);
    }
    return {
      path: s.path,
      format: s.format || 'plain',   // plain | json | nginx | syslog
      filters: normalizeFilters(s.filters),
      position_file: s.position_file || null,
      from_beginning: s.from_beginning || false,
    };
  });
}

/**
 * 规范化过滤器配置
 */
function normalizeFilters(filters) {
  if (!filters) return [];
  if (typeof filters === 'string') {
    // 单个简单过滤器: filters = "level == error"
    return [{ type: 'expression', expression: filters }];
  }
  if (Array.isArray(filters)) {
    return filters.map(f => {
      if (typeof f === 'string') {
        return { type: 'expression', expression: f };
      }
      return f;
    });
  }
  return [];
}

/**
 * 规范化转发目标列表
 * 支持：
 *   [[destinations]]
 *     type = "file"
 *     path = "/var/log/collected/app.json"
 *   [[destinations]]
 *     type = "stdout"
 */
function normalizeDestinations(destinations) {
  if (!Array.isArray(destinations)) {
    throw new Error('destinations 必须是数组');
  }

  return destinations.map((d, i) => {
    if (!d.type) {
      throw new Error(`destinations[${i}] 缺少 type 字段`);
    }

    const base = {
      type: d.type,          // file | stdout | http | elasticsearch | loki
      enabled: d.enabled !== false,
    };

    switch (d.type) {
      case 'file':
        return { ...base, path: d.path || '/var/log/log-shipper/output.json' };
      case 'stdout':
        return base;
      case 'http':
        return {
          ...base,
          url: d.url || '',
          method: d.method || 'POST',
          headers: d.headers || {},
          batch: d.batch !== false,
        };
      case 'elasticsearch':
        return {
          ...base,
          url: d.url || 'http://localhost:9200',
          index: d.index || 'logs',
          auth: d.auth || null,
          batch: d.batch !== false,
        };
      case 'loki':
        return {
          ...base,
          url: d.url || 'http://localhost:3100',
          tenant: d.tenant || null,
          labels: d.labels || {},
          batch: d.batch !== false,
        };
      default:
        throw new Error(`不支持的 destination type: ${d.type}`);
    }
  });
}

module.exports = { parseConfig };
