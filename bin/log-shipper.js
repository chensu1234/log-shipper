#!/usr/bin/env node
/**
 * log-shipper - 命令行入口
 * 轻量级日志收集与转发工具
 *
 * 用法:
 *   log-shipper [选项]
 *
 * 选项:
 *   -c, --config <path>    配置文件路径 (默认: ./config/log-shipper.toml)
 *   -v, --verbose          启用详细输出
 *   -h, --help             显示帮助
 *   --version              显示版本
 */

'use strict';

const { LogShipper } = require('../src/index');

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (args.version) {
    console.log(require('../package.json').version);
    process.exit(0);
  }

  try {
    const shipper = new LogShipper({
      configPath: args.config || null,
      verbose: args.verbose || false,
    });

    await shipper.loadConfig();
    shipper.setupSources();
    shipper.registerSignalHandlers();
    shipper.start();
  } catch (err) {
    console.error(`\x1b[31m[ERROR]\x1b[0m ${err.message}`);
    process.exit(1);
  }
}

/**
 * 简单参数解析（不依赖外部库）
 */
function parseArgs(argv) {
  const result = {};
  let i = 0;

  while (i < argv.length) {
    const arg = argv[i];

    if (arg === '-c' || arg === '--config') {
      result.config = argv[++i];
    } else if (arg === '-v' || arg === '--verbose') {
      result.verbose = true;
    } else if (arg === '-h' || arg === '--help') {
      result.help = true;
    } else if (arg === '--version') {
      result.version = true;
    } else if (!arg.startsWith('-')) {
      // 位置参数（暂不处理）
    } else {
      console.warn(`\x1b[33m[WARN]\x1b[0m 未知选项: ${arg}`);
    }

    i++;
  }

  return result;
}

function printHelp() {
  const pkg = require('../package.json');
  console.log(`
${pkg.name} v${pkg.version}
${pkg.description}

用法: log-shipper [选项]

选项:
  -c, --config <path>   配置文件路径 (默认: ./config/log-shipper.toml)
  -v, --verbose          启用详细输出
  -h, --help             显示帮助
  --version              显示版本

示例:
  log-shipper -c /etc/log-shipper.toml
  log-shipper -v
  LOG_SHIPPER_CONFIG=/path/to/config.toml log-shipper
`);
}

main();
