// Daily feeds from the 60s API (https://60s.viki.moe): hot lists, today in history, Epic free
// games, exchange rates, KFC Thursday, jokes, book of answers. Responses are cached for 5 minutes
// because the service rate-limits aggressively.
import { definePlugin, fetchJson, pick } from '../src/api.mjs';

const BASE = 'https://60s.viki.moe/v2/';
const TTL = 5 * 60_000;
const cache = new Map();

async function get(path) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < TTL) return hit.data;
    const body = await fetchJson(BASE + path, { timeoutMs: 15_000 });
    if (body.code !== undefined && body.code !== 200) throw new Error(body.message ?? `60s 接口返回 ${body.code}`);
    cache.set(path, { at: Date.now(), data: body.data });
    return body.data;
}

const BOARDS = {
    weibo: ['weibo', '微博热搜'],
    微博: ['weibo', '微博热搜'],
    zhihu: ['zhihu', '知乎热榜'],
    知乎: ['zhihu', '知乎热榜'],
    bili: ['bili', 'B 站热搜'],
    b站: ['bili', 'B 站热搜'],
    douyin: ['douyin', '抖音热搜'],
    抖音: ['douyin', '抖音热搜'],
    toutiao: ['toutiao', '头条热搜'],
    头条: ['toutiao', '头条热搜'],
    baidu: ['baidu/hot', '百度热搜'],
    百度: ['baidu/hot', '百度热搜'],
};

function hotValue(item) {
    const v = item.hot_value ?? item.hot ?? item.score;
    if (!v) return '';
    const n = Number(v);
    return Number.isFinite(n) && n >= 10_000 ? ` ${(n / 10_000).toFixed(0)}万` : ` ${v}`;
}

export default definePlugin({
    name: 'daily',
    description: '热榜、历史上的今天、Epic 喜加一、汇率、疯狂星期四、段子（60s.viki.moe）',
    commands: [
        {
            name: 'hot',
            permission: 'everyone',
            aliases: ['热搜', '热榜'],
            usage: '[weibo|zhihu|bili|douyin|toutiao|baidu] [条数=10]',
            description: '各平台热榜，默认微博',
            run: async (ctx) => {
                const key = (ctx.args.find((a) => !/^\d+$/.test(a)) ?? 'weibo').toLowerCase();
                const board = BOARDS[key];
                if (!board) ctx.usage(`不认识「${key}」`);
                const n = Math.max(1, Math.min(Number(ctx.args.find((a) => /^\d+$/.test(a))) || 10, 30));
                const list = await get(board[0]);
                const items = (Array.isArray(list) ? list : list?.list ?? []).slice(0, n);
                if (!items.length) ctx.usage('榜单是空的');
                const lines = items.map((it, i) => `${i + 1}. ${it.title ?? it.name ?? it.word}${hotValue(it)}`);
                await ctx.edit(`🔥 ${board[1]}\n${lines.join('\n')}`, { ttl: 300 });
            },
        },
        {
            name: 'history',
            permission: 'everyone',
            aliases: ['历史上的今天', 'today'],
            description: '历史上的今天',
            run: async (ctx) => {
                const d = await get('today-in-history');
                const lines = (d.items ?? []).slice(0, 10).map((it) => `${it.year} ${it.title}`);
                await ctx.edit(`📅 历史上的今天（${d.month}月${d.day}日）\n${lines.join('\n')}`, { ttl: 300 });
            },
        },
        {
            name: 'epic',
            permission: 'everyone',
            aliases: ['喜加一'],
            description: 'Epic 本周免费游戏',
            run: async (ctx) => {
                const games = await get('epic');
                const list = Array.isArray(games) ? games : [games];
                const lines = list.map((g) => {
                    const when = g.free_start && g.free_end ? `  ${g.free_start} ~ ${g.free_end}` : '';
                    const now = g.is_free_now === false ? '（即将免费）' : '';
                    return `🎮 ${g.title}${now}  原价 ${g.original_price_desc ?? g.original_price ?? '?'}${when}${g.link ? `\n${g.link}` : ''}`;
                });
                await ctx.edit(lines.join('\n') || '这周没有免费游戏', { ttl: 300 });
            },
        },
        {
            name: 'rate',
            permission: 'everyone',
            aliases: ['汇率'],
            usage: '[基准币种=CNY] [目标币种...]',
            description: '汇率',
            run: async (ctx) => {
                const base = (ctx.args[0] ?? 'CNY').toUpperCase();
                const want = ctx.args.slice(1).map((c) => c.toUpperCase());
                const d = await get(`exchange-rate?currency=${encodeURIComponent(base)}`);
                const rates = d.rates ?? [];
                const pickList = want.length ? want : ['USD', 'EUR', 'JPY', 'HKD', 'GBP', 'KRW'];
                const lines = pickList.map((c) => {
                    const r = rates.find((x) => (x.currency ?? x.code) === c);
                    return r ? `1 ${base} = ${r.rate} ${c}` : `${c}: 没有数据`;
                });
                await ctx.edit(`💱 ${d.updated ?? ''}\n${lines.join('\n')}`.trim(), { ttl: 300 });
            },
        },
        {
            name: 'kfc',
            permission: 'everyone',
            aliases: ['v50', '疯狂星期四'],
            description: '疯狂星期四文案',
            run: async (ctx) => {
                cache.delete('kfc');
                const d = await get('kfc');
                await ctx.edit(d.kfc ?? d);
            },
        },
        {
            name: 'joke',
            permission: 'everyone',
            aliases: ['段子', 'duanzi'],
            description: '随机段子 / 冷笑话',
            run: async (ctx) => {
                const path = pick(['duanzi', 'dad-joke']);
                cache.delete(path);
                const d = await get(path);
                await ctx.edit(d.duanzi ?? d.content ?? JSON.stringify(d));
            },
        },
        {
            name: 'answer',
            permission: 'everyone',
            aliases: ['答案之书'],
            usage: '[问题]',
            description: '答案之书',
            run: async (ctx) => {
                cache.delete('answer');
                const d = await get('answer');
                await ctx.edit(`${ctx.rest ? `❓ ${ctx.rest}\n` : ''}📖 ${d.answer}`);
            },
        },
    ],
});
