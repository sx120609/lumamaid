// B 站视频解析: ,bili BV号/av号/链接, or ,bili auto on to answer links others post in this chat
// (including b23.tv short links and QQ mini-app share cards).
import { definePlugin, fetchJson, seg } from '../src/api.mjs';

const recent = new Map(); // `${chat}:${bvid}` -> time

function num(n) {
    return n >= 10_000 ? `${(n / 10_000).toFixed(1)}万` : String(n);
}

function duration(s) {
    const m = Math.floor(s / 60);
    return `${Math.floor(m / 60) ? `${Math.floor(m / 60)}:` : ''}${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

async function expandShort(url) {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    return res.headers.get('location') ?? '';
}

/** Finds a BV/av id in free text (following b23.tv short links). */
export async function findVideoId(text) {
    const bv = text.match(/BV[0-9A-Za-z]{10}/);
    if (bv) return { bvid: bv[0] };
    const av = text.match(/(?:^|[^a-z])av(\d{1,12})/i);
    if (av) return { aid: av[1] };
    const short = text.match(/https?:\/\/(?:b23\.tv|bili2233\.cn)\/[0-9A-Za-z]+/);
    if (short) {
        const target = await expandShort(short[0]).catch(() => '');
        return target ? findVideoId(target) : null;
    }
    return null;
}

async function info(id) {
    const q = id.bvid ? `bvid=${id.bvid}` : `aid=${id.aid}`;
    const r = await fetchJson(`https://api.bilibili.com/x/web-interface/view?${q}`, { headers: { referer: 'https://www.bilibili.com/' } });
    if (r.code !== 0) throw new Error(r.message || `B 站返回 ${r.code}`);
    return r.data;
}

function card(v) {
    const s = v.stat ?? {};
    return [
        seg.image(v.pic),
        seg.text(
            [
                `📺 ${v.title}`,
                `UP: ${v.owner?.name}  时长 ${duration(v.duration)}`,
                `▶ ${num(s.view)}  👍 ${num(s.like)}  🪙 ${num(s.coin)}  ⭐ ${num(s.favorite)}  💬 ${num(s.reply)}`,
                v.desc && v.desc !== '-' ? v.desc.slice(0, 80) + (v.desc.length > 80 ? '…' : '') : null,
                `https://www.bilibili.com/video/${v.bvid}`,
            ]
                .filter(Boolean)
                .join('\n'),
        ),
    ];
}

function messageText(segments) {
    return segments
        .map((s) => (s.type === 'text' ? s.data.text : s.type === 'json' ? String(s.data.data ?? '') : ''))
        .join(' ')
        .replace(/\\\//g, '/');
}

export default definePlugin({
    name: 'bili',
    description: 'B 站视频解析',
    commands: [
        {
            name: 'bili',
            aliases: ['bv', 'b站'],
            usage: '<BV号 | av号 | 链接>  |  auto on/off',
            description: '查看 B 站视频信息；auto on 后自动解析本会话里别人发的 B 站链接',
            run: async (ctx) => {
                if (ctx.args[0] === 'auto') {
                    const chats = new Set(ctx.store.get('auto', []));
                    const on = ctx.args[1] !== 'off';
                    if (on) chats.add(ctx.chatKey);
                    else chats.delete(ctx.chatKey);
                    ctx.store.set('auto', [...chats]);
                    return ctx.edit(`B 站链接自动解析已${on ? '开启' : '关闭'}`, { ttl: 15 });
                }
                let text = ctx.rest;
                if (!text) {
                    const q = await ctx.replied().catch(() => null);
                    text = q ? messageText(q.message ?? []) : '';
                }
                const id = await findVideoId(text);
                if (!id) ctx.usage('没找到 BV 号、av 号或 B 站链接');
                await ctx.edit(card(await info(id)));
            },
        },
    ],

    async onMessage(ctx) {
        if (ctx.fromSelf || !ctx.store.get('auto', []).includes(ctx.chatKey)) return;
        const text = messageText(ctx.segments);
        if (!/BV[0-9A-Za-z]{10}|b23\.tv|bili2233\.cn|bilibili\.com\/video/i.test(text)) return;
        if (ctx.config.prefixes.some((p) => text.trim().startsWith(p))) return;
        const id = await findVideoId(text);
        if (!id) return;
        const key = `${ctx.chatKey}:${id.bvid ?? id.aid}`;
        if (Date.now() - (recent.get(key) ?? 0) < 60_000) return;
        recent.set(key, Date.now());
        try {
            await ctx.send(card(await info(id)));
        } catch (error) {
            ctx.log.warn(`[bili] 解析失败: ${error.message}`);
        }
    },
});
