// Network diagnostics run from this computer: dns, tcping, http.
import dns from 'node:dns/promises';
import net from 'node:net';
import { definePlugin } from '../src/api.mjs';

const HOST_RE = /^[a-z0-9.-]+$|^[0-9a-f:]+$/i;

function tcpTime(host, port, timeoutMs = 5000) {
    return new Promise((resolve) => {
        const start = performance.now();
        const socket = net.connect({ host, port });
        const done = (ms) => {
            socket.destroy();
            resolve(ms);
        };
        socket.setTimeout(timeoutMs, () => done(null));
        socket.once('connect', () => done(performance.now() - start));
        socket.once('error', () => done(null));
    });
}

export default definePlugin({
    name: 'nettools',
    description: 'DNS 查询、TCP ping、网站检测（从本机发起）',
    commands: [
        {
            name: 'dns',
            aliases: ['dig', 'nslookup'],
            usage: '<域名> [A|AAAA|MX|TXT|CNAME|NS]',
            description: 'DNS 查询',
            run: async (ctx) => {
                const [host, type = 'A'] = ctx.args;
                if (!host || !HOST_RE.test(host)) ctx.usage();
                const t = type.toUpperCase();
                if (!['A', 'AAAA', 'MX', 'TXT', 'CNAME', 'NS'].includes(t)) ctx.usage('类型只支持 A AAAA MX TXT CNAME NS');
                let records;
                try {
                    records = await dns.resolve(host, t);
                } catch (error) {
                    ctx.usage(`查询失败: ${error.code ?? error.message}`);
                }
                const lines = records.map((r) => (t === 'MX' ? `${r.priority} ${r.exchange}` : t === 'TXT' ? r.join('') : r));
                await ctx.edit(`${host} ${t}\n${lines.join('\n') || '（无记录）'}`, { ttl: 60 });
            },
        },
        {
            name: 'tcping',
            aliases: ['tping'],
            usage: '<主机> [端口=443]',
            description: '测 TCP 连接耗时（3 次）',
            run: async (ctx) => {
                const [host, portArg = '443'] = ctx.args;
                const port = Number(portArg);
                if (!host || !HOST_RE.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) ctx.usage();
                const times = [];
                for (let i = 0; i < 3; i++) times.push(await tcpTime(host, port));
                const ok = times.filter((x) => x != null);
                const lines = times.map((x, i) => `#${i + 1} ${x == null ? '超时/失败' : `${x.toFixed(1)} ms`}`);
                if (ok.length) lines.push(`平均 ${(ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1)} ms`);
                await ctx.edit(`tcping ${host}:${port}\n${lines.join('\n')}`, { ttl: 60 });
            },
        },
        {
            name: 'http',
            aliases: ['curl', 'site'],
            usage: '<网址>',
            description: '检测网站：状态码、耗时、服务器、最终地址',
            run: async (ctx) => {
                let url = ctx.args[0];
                if (!url) ctx.usage();
                if (!/^https?:\/\//.test(url)) url = `https://${url}`;
                const start = performance.now();
                let res;
                try {
                    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'Mozilla/5.0 (LumaMaid)' } });
                } catch (error) {
                    ctx.usage(`访问失败: ${error.cause?.code ?? error.name}`);
                }
                const ms = performance.now() - start;
                await res.body?.cancel();
                const lines = [
                    `${res.status} ${res.statusText}  ${ms.toFixed(0)} ms`,
                    res.url !== url ? `跳转到: ${res.url}` : null,
                    res.headers.get('server') ? `Server: ${res.headers.get('server')}` : null,
                    res.headers.get('content-type') ? `类型: ${res.headers.get('content-type')}` : null,
                ].filter(Boolean);
                await ctx.edit(lines.join('\n'), { ttl: 60 });
            },
        },
    ],
});
