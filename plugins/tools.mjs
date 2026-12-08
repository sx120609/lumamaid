// Offline utilities: calc base64 morse bin hash url uuid ts time qr len.
import crypto from 'node:crypto';
import { definePlugin, seg } from '../src/api.mjs';

// --- calc: a small safe expression parser (no eval) ---------------------------------------------
const FUNCS = {
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round,
    sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
    ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp,
};
const CONSTS = { pi: Math.PI, e: Math.E, π: Math.PI };

export function calc(input) {
    const src = input.replace(/×/g, '*').replace(/÷/g, '/').replace(/（/g, '(').replace(/）/g, ')').replace(/\*\*/g, '^');
    const tokens = src.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|[a-zπ]+|[-+*/%^()!,]|\S/gi) ?? [];
    let i = 0;
    const peek = () => tokens[i];
    const take = (t) => {
        if (t && tokens[i] !== t) throw new Error(`应为 ${t}`);
        return tokens[i++];
    };
    const expr = () => {
        let v = term();
        while (peek() === '+' || peek() === '-') v = take() === '+' ? v + term() : v - term();
        return v;
    };
    const term = () => {
        let v = unary();
        while (['*', '/', '%'].includes(peek())) {
            const op = take();
            const r = unary();
            v = op === '*' ? v * r : op === '/' ? v / r : v % r;
        }
        return v;
    };
    const unary = () => (peek() === '-' ? (take(), -unary()) : peek() === '+' ? (take(), unary()) : power());
    const power = () => {
        const base = postfix();
        return peek() === '^' ? (take(), base ** unary()) : base;
    };
    const postfix = () => {
        let v = atom();
        while (peek() === '!') {
            take();
            if (!Number.isInteger(v) || v < 0 || v > 170) throw new Error('阶乘只支持 0~170 的整数');
            let f = 1;
            for (let k = 2; k <= v; k++) f *= k;
            v = f;
        }
        return v;
    };
    const atom = () => {
        const t = take();
        if (t === undefined) throw new Error('表达式不完整');
        if (t === '(') {
            const v = expr();
            take(')');
            return v;
        }
        if (/^\d/.test(t)) return Number(t);
        const name = t.toLowerCase();
        if (name in CONSTS) return CONSTS[name];
        if (name in FUNCS) {
            take('(');
            const v = expr();
            take(')');
            return FUNCS[name](v);
        }
        throw new Error(`不认识「${t}」`);
    };
    const value = expr();
    if (i < tokens.length) throw new Error(`多余的「${tokens[i]}」`);
    return value;
}

function fmt(n) {
    if (!Number.isFinite(n)) return String(n);
    return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)));
}

// --- morse ----------------------------------------------------------------------------------------
const MORSE = {
    a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---',
    k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-',
    u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---',
    3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-',
    ',': '--..--', '?': '..--..', '!': '-.-.--', '/': '-..-.', '@': '.--.-.', '-': '-....-', '=': '-...-',
};
const UNMORSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));

// Shared "-d" handling: returns [decode?, text]
function mode(ctx) {
    const decode = ['-d', 'd', 'decode', '解'].includes(ctx.args[0]);
    const text = decode ? ctx.rest.replace(/^\S+\s*/, '') : ctx.rest;
    if (!text) ctx.usage();
    return [decode, text];
}

const ZONES = {
    北京: 'Asia/Shanghai', 上海: 'Asia/Shanghai', 中国: 'Asia/Shanghai', 东京: 'Asia/Tokyo', 日本: 'Asia/Tokyo',
    首尔: 'Asia/Seoul', 新加坡: 'Asia/Singapore', 香港: 'Asia/Hong_Kong', 台北: 'Asia/Taipei', 伦敦: 'Europe/London',
    英国: 'Europe/London', 巴黎: 'Europe/Paris', 柏林: 'Europe/Berlin', 莫斯科: 'Europe/Moscow', 纽约: 'America/New_York',
    洛杉矶: 'America/Los_Angeles', 旧金山: 'America/Los_Angeles', 悉尼: 'Australia/Sydney', 迪拜: 'Asia/Dubai', utc: 'UTC',
};

export default definePlugin({
    name: 'tools',
    description: '计算器、编码转换、哈希、时间、二维码',
    commands: [
        {
            name: 'calc',
            permission: 'everyone',
            aliases: ['算', '='],
            usage: '<表达式>，支持 + - * / % ^ ! ( ) sqrt sin log ln pi e',
            description: '计算器',
            run: (ctx) => {
                if (!ctx.rest) ctx.usage();
                let result;
                try {
                    result = fmt(calc(ctx.rest));
                } catch (error) {
                    ctx.usage(`算不了: ${error.message}`);
                }
                return ctx.edit(`${ctx.rest} = ${result}`);
            },
        },
        {
            name: 'base64',
            aliases: ['b64'],
            usage: '[-d] <文字>',
            description: 'Base64 编码 / 解码',
            run: (ctx) => {
                const [d, t] = mode(ctx);
                return ctx.edit(d ? Buffer.from(t, 'base64').toString('utf8') : Buffer.from(t, 'utf8').toString('base64'));
            },
        },
        {
            name: 'morse',
            usage: '[-d] <文字>',
            description: '摩尔斯电码',
            run: (ctx) => {
                const [d, t] = mode(ctx);
                const out = d
                    ? t.split(/\s*\/\s*/).map((w) => w.split(/\s+/).map((c) => UNMORSE[c] ?? '?').join('')).join(' ')
                    : t.toLowerCase().split(/\s+/).map((w) => [...w].map((c) => MORSE[c] ?? '?').join(' ')).join(' / ');
                return ctx.edit(out);
            },
        },
        {
            name: 'bin',
            permission: 'everyone',
            aliases: ['radix', 'hex'],
            usage: '<数字>，可带 0x / 0b / 0o 前缀',
            description: '进制转换',
            run: (ctx) => {
                const raw = (ctx.args[0] ?? '').toLowerCase();
                if (!/^(0x[0-9a-f]+|0b[01]+|0o[0-7]+|\d+)$/.test(raw)) ctx.usage();
                const n = BigInt(raw);
                return ctx.edit(`十进制 ${n}\n二进制 0b${n.toString(2)}\n八进制 0o${n.toString(8)}\n十六进制 0x${n.toString(16)}`);
            },
        },
        {
            name: 'hash',
            permission: 'everyone',
            usage: '[md5|sha1|sha256|sha512] <文字>',
            description: '计算哈希',
            run: (ctx) => {
                const algos = ['md5', 'sha1', 'sha256', 'sha512'];
                const algo = algos.includes(ctx.args[0]?.toLowerCase()) ? ctx.args[0].toLowerCase() : null;
                const t = algo ? ctx.rest.replace(/^\S+\s*/, '') : ctx.rest;
                if (!t) ctx.usage();
                const list = algo ? [algo] : ['md5', 'sha1', 'sha256'];
                return ctx.edit(list.map((a) => `${a}: ${crypto.createHash(a).update(t).digest('hex')}`).join('\n'));
            },
        },
        {
            name: 'url',
            usage: '[-d] <文字>',
            description: 'URL 编码 / 解码',
            run: (ctx) => {
                const [d, t] = mode(ctx);
                return ctx.edit(d ? decodeURIComponent(t) : encodeURIComponent(t));
            },
        },
        {
            name: 'uuid',
            permission: 'everyone',
            description: '生成 UUID v4',
            run: (ctx) => ctx.edit(crypto.randomUUID()),
        },
        {
            name: 'ts',
            permission: 'everyone',
            aliases: ['timestamp'],
            usage: '[时间戳 | 日期]',
            description: '时间戳与日期互转（默认显示现在）',
            run: (ctx) => {
                const arg = ctx.rest;
                let date;
                if (!arg) date = new Date();
                else if (/^\d{9,13}$/.test(arg)) date = new Date(arg.length > 10 ? Number(arg) : Number(arg) * 1000);
                else date = new Date(arg);
                if (Number.isNaN(date.getTime())) ctx.usage('看不懂这个时间');
                return ctx.edit(
                    `${date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}\n秒: ${Math.floor(date / 1000)}\n毫秒: ${date.getTime()}`,
                );
            },
        },
        {
            name: 'time',
            permission: 'everyone',
            usage: '[城市/时区，如 东京 或 America/New_York]',
            description: '世界时间',
            run: (ctx) => {
                const q = ctx.rest;
                const zones = q ? [ZONES[q.toLowerCase()] ?? ZONES[q] ?? q] : ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York', 'America/Los_Angeles'];
                const lines = zones.map((tz) => {
                    try {
                        const t = new Date().toLocaleString('zh-CN', { timeZone: tz, hour12: false, weekday: 'short', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                        return `${tz}: ${t}`;
                    } catch {
                        ctx.usage(`不认识时区 ${tz}`);
                    }
                });
                return ctx.edit(lines.join('\n'));
            },
        },
        {
            name: 'qr',
            aliases: ['genqr'],
            usage: '<文字或链接>',
            description: '生成二维码（图片由 api.qrserver.com 生成）',
            run: (ctx) => {
                if (!ctx.rest) ctx.usage();
                const url = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=10&data=${encodeURIComponent(ctx.rest)}`;
                return ctx.edit([seg.image(url)]);
            },
        },
        {
            name: 'len',
            permission: 'everyone',
            aliases: ['count'],
            usage: '<文字> 或回复',
            description: '统计字数',
            run: async (ctx) => {
                let t = ctx.rest;
                if (!t) {
                    const q = await ctx.replied().catch(() => null);
                    t = (q?.message ?? []).filter((s) => s.type === 'text').map((s) => s.data.text).join('');
                }
                if (!t) ctx.usage();
                const chars = [...t];
                const cjk = chars.filter((c) => /\p{Script=Han}/u.test(c)).length;
                return ctx.edit(`字符 ${chars.length} · 汉字 ${cjk} · 字节(UTF-8) ${Buffer.byteLength(t)}`);
            },
        },
    ],
});
