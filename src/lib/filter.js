/**
 * filter.js - 日志过滤引擎
 * 支持表达式过滤，支持 JSON 路径和常见比较运算符
 */

'use strict';

/**
 * FilterEngine - 日志过滤与路由
 *
 * 支持的过滤器类型：
 *   - expression: DSL 表达式，如 "level == error"、"message =~ /timeout/i"
 *   - jsonpath: JSON 路径匹配，如 "$.status >= 500"
 *
 * DSL 语法：
 *   字段引用: level, message, timestamp, $.field.nested
 *   比较: ==, !=, >, <, >=, <=
 *   正则: =~ (匹配), !~ (不匹配)
 *   逻辑: &&, ||, !
 *   字符串: "" 或 ''
 */
class FilterEngine {
  constructor() {
    // 预编译的正则
    this._reToken = /(\$.*?)([[\s]+)|([\w$.]+)\s*(==|!=|>=|<=|>|<|=~ "!~)\s*("[^"]*"|'[^']*'|\/.*?\/|\S+)/g;
  }

  /**
   * 判断一条日志是否通过过滤
   * @param {Object} logObj 解析后的日志对象
   * @param {Array} filters 过滤器配置数组
   * @returns {boolean} 是否通过
   */
  evaluate(logObj, filters = []) {
    if (!filters || filters.length === 0) return true;

    for (const filter of filters) {
      if (filter.type === 'expression' || !filter.type) {
        const result = this._evalExpression(logObj, filter.expression);
        if (!result) return false;
      }
    }

    return true;
  }

  /**
   * 深度获取对象中嵌套字段
   * 支持 $.field.nested 和普通字段名
   * @param {Object} obj
   * @param {string} path
   * @returns {*}
   */
  _getField(obj, path) {
    // JSON path 格式
    if (path.startsWith('$.')) {
      const parts = path.slice(2).split('.');
      let val = obj;
      for (const p of parts) {
        if (val == null) return undefined;
        val = val[p];
      }
      return val;
    }

    // 普通字段
    return obj[path];
  }

  /**
   * 计算表达式（递归下降解析，简单但有效）
   * @param {Object} obj 当前日志对象
   * @param {string} expr 表达式字符串
   * @returns {boolean}
   */
  _evalExpression(obj, expr) {
    const e = expr.trim();

    // 逻辑或
    if (e.includes('||')) {
      const parts = e.split('||').map(p => p.trim());
      return parts.some(p => this._evalExpression(obj, p));
    }

    // 逻辑与
    if (e.includes('&&')) {
      const parts = e.split('&&').map(p => p.trim());
      return parts.every(p => this._evalExpression(obj, p));
    }

    // 逻辑非
    if (e.startsWith('!')) {
      return !this._evalExpression(obj, e.slice(1).trim());
    }

    // 正则匹配: field =~ /pattern/flags 或 field !~ /pattern/flags
    const regexMatch = e.match(/^(.+?)\s*(=~|!~)\s*(\/.+?\/[gimsuy]*)$/);
    if (regexMatch) {
      const [, fieldPath, op, pattern] = regexMatch;
      const value = this._getField(obj, fieldPath.trim());
      let re;
      try {
        // Extract regex body: /pattern/flags → pattern (strip both slashes)
        const lastSlash = pattern.lastIndexOf('/');
        const regexBody = pattern.slice(1, lastSlash);
        const regexFlags = pattern.slice(lastSlash + 1);
        re = new RegExp(regexBody, regexFlags);
      } catch (_) {
        return false;
      }
      const matched = String(value ?? '').match(re) !== null;
      return op === '=~' ? matched : !matched;
    }

    // 比较运算: field op value
    const cmpMatch = e.match(/^(.+?)\s*(==|!=|<=|>=|<|>)\s*("[^"]*"|'[^']*'|\S+)$/);
    if (cmpMatch) {
      const [, fieldPath, op, rawValue] = cmpMatch;
      const fieldVal = this._getField(obj, fieldPath.trim());
      const compareVal = this._unquote(rawValue);

      // 类型转换
      const fieldNum = Number(fieldVal);
      const compareNum = Number(compareVal);

      if (!isNaN(fieldNum) && !isNaN(compareNum)) {
        // 数值比较
        switch (op) {
          case '==': return fieldNum === compareNum;
          case '!=': return fieldNum !== compareNum;
          case '>':  return fieldNum > compareNum;
          case '<':  return fieldNum < compareNum;
          case '>=': return fieldNum >= compareNum;
          case '<=': return fieldNum <= compareNum;
        }
      }

      // 字符串比较
      const fs = String(fieldVal ?? '');
      const cs = String(compareVal);
      switch (op) {
        case '==': return fs === cs;
        case '!=': return fs !== cs;
        case '>':  return fs > cs;
        case '<':  return fs < cs;
        case '>=': return fs >= cs;
        case '<=': return fs <= cs;
      }
    }

    // 纯字段存在性检查: "field" 形式（值为 truthy）
    const field = this._getField(obj, e);
    return Boolean(field);
  }

  /**
   * 去掉字符串首尾引号
   */
  _unquote(val) {
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      return val.slice(1, -1);
    }
    return val;
  }
}

module.exports = { FilterEngine };
