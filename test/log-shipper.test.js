/**
 * log-shipper 测试套件
 */

'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');

// 导入要测试的模块
const { LogParser } = require('../src/lib/parser');
const { FilterEngine } = require('../src/lib/filter');
const { parseConfig } = require('../src/lib/config');

describe('LogParser', () => {
  let parser;

  beforeEach(() => {
    parser = new LogParser();
  });

  describe('parse() - JSON 格式', () => {
    it('应正确解析有效的 JSON 日志', () => {
      const line = '{"level":"error","message":"connection failed","code":500}';
      const result = parser.parse(line, 'json');
      assert.strictEqual(result.level, 'error');
      assert.strictEqual(result.message, 'connection failed');
      assert.strictEqual(result.code, 500);
    });

    it('遇到无效 JSON 时应回退到纯文本', () => {
      const line = 'this is not json';
      const result = parser.parse(line, 'json');
      assert.strictEqual(result._fallback, 'json');
      assert.strictEqual(result.raw, line);
    });
  });

  describe('parse() - 纯文本格式', () => {
    it('应检测时间戳和日志级别', () => {
      const line = '2026-03-24T12:00:00Z ERROR something went wrong';
      const result = parser.parse(line, 'plain');
      assert.strictEqual(result.level, 'ERROR');
      assert.ok(result.timestamp.includes('2026-03-24'));
    });

    it('空行应正常处理', () => {
      const result = parser.parse('', 'plain');
      assert.strictEqual(result._empty, true);
    });
  });

  describe('parse() - Nginx 格式', () => {
    it('应正确解析 Nginx 错误日志', () => {
      const line = '2026/03/24 12:00:00 [error] 1234#0: *1 connection refused';
      const result = parser.parse(line, 'nginx');
      assert.strictEqual(result.level, 'error');
      assert.strictEqual(result.pid, 1234);
      assert.ok(result.message.includes('connection refused'));
    });

    it('无法匹配格式时应回退', () => {
      const result = parser.parse('random text', 'nginx');
      assert.strictEqual(result._fallback, 'nginx');
    });
  });

  describe('parse() - Syslog 格式', () => {
    it('应解析 RFC3164 格式', () => {
      const line = 'Mar 24 12:00:00 myhost sshd[1234]: connection closed';
      const result = parser.parse(line, 'syslog');
      assert.strictEqual(result.hostname, 'myhost');
      assert.strictEqual(result.app, 'sshd');
      assert.strictEqual(result.pid, 1234);
    });
  });
});

describe('FilterEngine', () => {
  let filter;

  beforeEach(() => {
    filter = new FilterEngine();
  });

  it('无过滤器时应返回 true', () => {
    const log = { level: 'error', message: 'test' };
    assert.strictEqual(filter.evaluate(log, []), true);
    assert.strictEqual(filter.evaluate(log, null), true);
  });

  it('level == error 应只匹配 error 级别', () => {
    const pass = { level: 'error' };
    const fail = { level: 'info' };
    assert.strictEqual(filter.evaluate(pass, [{ expression: 'level == error' }]), true);
    assert.strictEqual(filter.evaluate(fail, [{ expression: 'level == error' }]), false);
  });

  it('level != info 应排除 info 级别', () => {
    const log = { level: 'debug' };
    assert.strictEqual(filter.evaluate(log, [{ expression: 'level != info' }]), true);
  });

  it('message =~ /pattern/i 支持正则匹配', () => {
    const pass = { message: 'connection timeout occurred' };
    const fail = { message: 'connection succeeded' };
    assert.strictEqual(filter.evaluate(pass, [{ expression: 'message =~ /timeout/i' }]), true);
    assert.strictEqual(filter.evaluate(fail, [{ expression: 'message =~ /timeout/i' }]), false);
  });

  it('支持 JSON 路径: $.field.nested', () => {
    const log = { user: { id: 42, name: 'alice' } };
    assert.strictEqual(filter.evaluate(log, [{ expression: '$.user.id >= 40' }]), true);
    assert.strictEqual(filter.evaluate(log, [{ expression: '$.user.name == alice' }]), true);
  });

  it('支持逻辑与 (&&)', () => {
    const log = { level: 'error', code: 500 };
    assert.strictEqual(filter.evaluate(log, [{ expression: 'level == error && code >= 500' }]), true);
    assert.strictEqual(filter.evaluate(log, [{ expression: 'level == error && code > 500' }]), false);
  });

  it('支持逻辑或 (||)', () => {
    const log = { level: 'warn' };
    assert.strictEqual(filter.evaluate(log, [{ expression: 'level == error || level == warn' }]), true);
  });

  it('支持数值比较', () => {
    const log = { status: 503 };
    assert.strictEqual(filter.evaluate(log, [{ expression: 'status >= 500' }]), true);
    assert.strictEqual(filter.evaluate(log, [{ expression: 'status < 500' }]), false);
  });
});

describe('parseConfig', () => {
  it('应正确解析 TOML 配置', () => {
    const toml = `
[global]
verbose = true

[[sources]]
path = "/var/log/app.log"
format = "json"

[[destinations]]
type = "stdout"
`;
    const config = parseConfig(toml);
    assert.strictEqual(config.global.verbose, true);
    assert.strictEqual(config.sources.length, 1);
    assert.strictEqual(config.destinations.length, 1);
  });

  it('简写 sources 应转换为完整格式', () => {
    const toml = `
sources = ["/var/log/a.log", "/var/log/b.log"]
[[destinations]]
type = "stdout"
`;
    const config = parseConfig(toml);
    assert.strictEqual(config.sources.length, 2);
    assert.strictEqual(config.sources[0].format, 'plain');
  });

  it('缺少 destinations 时应抛出错误', () => {
    const toml = `
[[sources]]
path = "/var/log/a.log"
`;
    assert.throws(() => parseConfig(toml), /未找到任何转发目标/);
  });
});
