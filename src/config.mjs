// Loads config.json and, when no access token is given, reads it from SnowLuma's own
// config/onebot_<uin>.json (the WebSocket server whose port matches `ws`).
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULTS = {
    ws: 'ws://127.0.0.1:3001/',
    accessToken: '',
    snowlumaConfigDir: '',
    prefixes: [',', '，'],
    owners: [],
    sudo: [],
    selfIsOwner: true,
    deleteCommand: true,
    pluginDirs: ['plugins'],
    disabledPlugins: [],
    unsafe: false,
    reMax: 10,
};

export function loadConfig(root, file = 'config.json') {
    const full = path.resolve(root, file);
    let user = {};
    if (fs.existsSync(full)) {
        try {
            // Strip a UTF-8 BOM: Windows Notepad adds one and JSON.parse rejects it.
            user = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^﻿/, ''));
        } catch (error) {
            throw new Error(`config.json 不是合法 JSON: ${error.message}`);
        }
    }
    const config = { ...DEFAULTS, ...user };
    config.owners = (config.owners ?? []).map(Number).filter(Boolean);
    config.sudo = (config.sudo ?? []).map(Number).filter(Boolean);
    if (!Array.isArray(config.prefixes) || config.prefixes.length === 0) {
        throw new Error('config.prefixes 至少要有一个前缀');
    }
    if (!config.accessToken && config.snowlumaConfigDir) {
        config.accessToken = tokenFromSnowLuma(path.resolve(root, config.snowlumaConfigDir), config.ws);
    }
    if (process.env.LUMAMAID_TOKEN) {
        config.accessToken = process.env.LUMAMAID_TOKEN;
    }
    return config;
}

export function tokenFromSnowLuma(dir, wsUrl) {
    const port = Number(new URL(wsUrl).port || 80);
    let files;
    try {
        files = fs.readdirSync(dir).filter((f) => /^onebot(_\d+)?\.json$/.test(f));
    } catch (error) {
        throw new Error(`读不到 SnowLuma 配置目录 ${dir}: ${error.message}`);
    }
    for (const f of files) {
        const cfg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^﻿/, ''));
        const servers = cfg?.networks?.wsServers ?? [];
        const hit = servers.find((s) => Number(s.port) === port);
        if (hit) {
            if (!hit.reportSelfMessage) {
                console.warn(
                    `[config] ${f} 中端口 ${port} 的 reportSelfMessage 为 false，自己账号发出的命令不会生效`,
                );
            }
            return hit.accessToken ?? '';
        }
    }
    throw new Error(`SnowLuma 配置 ${dir} 里没有端口为 ${port} 的 WebSocket 服务`);
}
