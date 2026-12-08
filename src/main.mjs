#!/usr/bin/env node
// Entry point: node src/main.mjs [path/to/config.json]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LumaMaid } from './app.mjs';
import { loadConfig } from './config.mjs';
import { createLogger } from './logger.mjs';
import { OneBotClient } from './onebot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (typeof WebSocket !== 'function') {
    console.error('需要 Node.js 22 或更新版本（要用内置 WebSocket）');
    process.exit(1);
}

let config;
try {
    config = loadConfig(root, process.argv[2] ?? 'config.json');
} catch (error) {
    console.error(`配置错误: ${error.message}`);
    process.exit(1);
}

// A named instance (config "name") keeps its own data/<name>/ and logs/<name>.log, so several
// accounts can run side by side from one checkout.
const log = createLogger(path.join(root, 'logs'), config.logLevel ?? 'info', config.name || 'lumamaid');
const bot = new OneBotClient({ url: config.ws, accessToken: config.accessToken, logger: log });
const app = new LumaMaid({ root, config, bot, log });

const shutdown = () => {
    log.info('[core] 退出');
    app.stop();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (error) => log.error(`[core] 未处理的异常: ${error?.stack ?? error}`));

log.info(`[core] LumaMaid${config.name ? ` [${config.name}]` : ''} 启动，连接 ${config.ws}，前缀 ${config.prefixes.join(' ')}`);
await app.start();
