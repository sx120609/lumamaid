// Daily feeds: hot lists, today in history, Epic free games, exchange rates, KFC Thursday, jokes,
// book of answers. Each command tries the platform's own public API first and falls back to the
// 60s API (https://60s.viki.moe), which rate-limits shared IPs hard. kfc / joke / answer also
// have a small built-in list so they always answer. Results are cached for 5 minutes.
import { definePlugin, fetchJson, pick } from '../src/api.mjs';

const BASE = 'https://60s.viki.moe/v2/';
const TTL = 5 * 60_000;
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };
const cache = new Map();

async function from60s(path) {
    const body = await fetchJson(BASE + path, { timeoutMs: 12_000 });
    if (body.code !== undefined && body.code !== 200) throw new Error(body.message ?? `60s 接口返回 ${body.code}`);
    return body.data;
}

const direct = (url, timeoutMs = 10_000) => fetchJson(url, { timeoutMs, headers: BROWSER });

/** Tries each source in order; caches the first success. `fresh` skips the cache. */
async function firstOk(key, sources, { fresh = false } = {}) {
    const hit = cache.get(key);
    if (!fresh && hit && Date.now() - hit.at < TTL) return hit.data;
    const errors = [];
    for (const source of sources) {
        try {
            const data = await source();
            if (data == null || (Array.isArray(data) && !data.length)) throw new Error('返回为空');
            cache.set(key, { at: Date.now(), data });
            return data;
        } catch (error) {
            errors.push(error.message);
        }
    }
    throw new Error(errors.join('；'));
}

const wan = (n) => (Number(n) >= 10_000 ? `${Math.round(Number(n) / 10_000)}万` : n ? String(n) : '');
const list60s = (path) => async () => {
    const d = await from60s(path);
    return (Array.isArray(d) ? d : d?.list ?? []).map((it) => ({
        title: it.title ?? it.name ?? it.word,
        hot: wan(it.hot_value ?? it.hot ?? it.score),
    }));
};

// Each board: [display name, ...sources returning [{ title, hot }]].
const BOARDS = {
    weibo: ['微博热搜', list60s('weibo')], // weibo.com itself now needs a login cookie
    zhihu: [
        '知乎热榜',
        async () =>
            (await direct('https://api.zhihu.com/topstory/hot-list?limit=50')).data.map((it) => ({
                title: it.target?.title,
                hot: (it.detail_text ?? '').replace(/\s*热度$/, ''),
            })),
        list60s('zhihu'),
    ],
    bili: [
        'B 站热门',
        async () =>
            (await direct('https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1')).data.list.map((v) => ({
                title: v.title,
                hot: `${wan(v.stat?.view)}播放`,
            })),
        list60s('bili'),
    ],
    douyin: [
        '抖音热搜',
        async () =>
            (await direct('https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/')).word_list.map((w) => ({
                title: w.word,
                hot: wan(w.hot_value),
            })),
        list60s('douyin'),
    ],
    toutiao: [
        '头条热榜',
        async () =>
            (await direct('https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc')).data.map((it) => ({
                title: it.Title,
                hot: wan(it.HotValue),
            })),
        list60s('toutiao'),
    ],
    baidu: [
        '百度热搜',
        async () => {
            const card = (await direct('https://top.baidu.com/api/board?platform=wise&tab=realtime')).data.cards[0];
            const items = card.content?.[0]?.content ?? card.content ?? [];
            return items.filter((it) => !it.isTop).map((it) => ({ title: it.word ?? it.query, hot: wan(it.hotScore) }));
        },
        list60s('baidu/hot'),
    ],
};
const BOARD_ALIASES = { 微博: 'weibo', 知乎: 'zhihu', b站: 'bili', bilibili: 'bili', 抖音: 'douyin', 头条: 'toutiao', 百度: 'baidu' };

const strip = (html) => String(html ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();

async function historyToday() {
    const now = new Date();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const key = m + String(now.getDate()).padStart(2, '0');
    return firstOk(`history:${key}`, [
        async () => {
            const data = await direct(`https://baike.baidu.com/cms/home/eventsOnHistory/${m}.json`);
            return (data[m]?.[key] ?? []).map((e) => `${e.year} ${strip(e.title)}`);
        },
        async () => ((await from60s('today-in-history')).items ?? []).map((it) => `${it.year} ${it.title}`),
    ]);
}

async function epicGames() {
    return firstOk('epic', [
        async () => {
            const games = await from60s('epic');
            return (Array.isArray(games) ? games : [games]).map((g) => ({
                title: g.title,
                upcoming: g.is_free_now === false,
                price: g.original_price_desc ?? g.original_price,
                when: g.free_start && g.free_end ? `${g.free_start} ~ ${g.free_end}` : '',
                link: g.link,
            }));
        },
        async () => {
            const body = await direct('https://store-site-backend-static-ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN', 8000);
            const out = [];
            for (const e of body.data?.Catalog?.searchStore?.elements ?? []) {
                const now = e.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0];
                const next = e.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0];
                const offer = now ?? next;
                if (!offer || offer.discountSetting?.discountPercentage !== 0) continue;
                const slug = e.catalogNs?.mappings?.[0]?.pageSlug ?? e.productSlug;
                const day = (s) => new Date(s).toLocaleDateString('zh-CN');
                out.push({
                    title: e.title,
                    upcoming: !now,
                    price: e.price?.totalPrice?.fmtPrice?.originalPrice,
                    when: `${day(offer.startDate)} ~ ${day(offer.endDate)}`,
                    link: slug ? `https://store.epicgames.com/zh-CN/p/${slug}` : '',
                });
            }
            return out;
        },
    ]);
}

// Built-in fallbacks, used only when every online source fails.
const KFC = [
    '今天是疯狂星期四，我不想听道理，我只想听你说一句「V 我 50，请你吃」。',
    '朋友们，我其实是一位隐世的武林高手，修炼需要一桶原味鸡续命。今天疯狂星期四，谁来助我一臂之力？',
    '据说在星期四转发这条消息的人，下周都会有好运。当然，最灵的是直接 V 我 50。',
    '我不是在乞讨，我是在给你一个和我共进疯狂星期四的机会。',
    '你以为我在等你回消息？不，我在等星期四的你请我吃炸鸡。',
    '人生的意义是什么？是在星期四，有人愿意为你点一份全家桶。',
];
const JOKES = [
    '程序员最讨厌的两件事：1. 写文档；2. 别人不写文档。',
    '我问电脑为什么这么慢，它说：「我也在等你更新。」',
    '老板说要给我们涨工资，大家都很激动，后来发现他说的是「涨知识」。',
    '我的减肥计划很成功，已经成功减掉了运动的念头。',
    '为什么数学书总是很忧郁？因为它有太多问题。',
    '闹钟响了五次，我终于醒了——是被自己的愧疚感叫醒的。',
    '我和床的关系很好，每天早上它都舍不得我走。',
    '冰箱里的灯为什么总是亮着？因为它知道你半夜会来。',
];
const ANSWERS = [
    '是的', '不', '再等等', '现在就去做', '别想太多', '答案就在你心里', '换个角度看看', '会的，但需要时间',
    '不值得', '值得一试', '问问你最信任的人', '顺其自然', '保持耐心', '机会就在眼前', '先别急着决定',
    '你已经知道答案了', '放手吧', '坚持下去', '最好不要', '毫无疑问', '这不重要', '会有惊喜', '相信直觉', '再问一次',
];

export default definePlugin({
    name: 'daily',
    description: '热榜、历史上的今天、Epic 喜加一、汇率、疯狂星期四、段子',
    commands: [
        {
            name: 'hot',
            permission: 'everyone',
            aliases: ['热搜', '热榜'],
            usage: '[weibo|zhihu|bili|douyin|toutiao|baidu] [条数=10]',
            description: '各平台热榜，默认微博（拿不到时换成百度）',
            run: async (ctx) => {
                const word = (ctx.args.find((a) => !/^\d+$/.test(a)) ?? 'weibo').toLowerCase();
                let key = BOARD_ALIASES[word] ?? word;
                if (!BOARDS[key]) ctx.usage(`不认识「${word}」`);
                const n = Math.max(1, Math.min(Number(ctx.args.find((a) => /^\d+$/.test(a))) || 10, 30));
                let note = '';
                let items;
                try {
                    items = await firstOk(`hot:${key}`, BOARDS[key].slice(1));
                } catch (error) {
                    if (key !== 'weibo') throw error;
                    note = '（微博热搜暂时拿不到，先看百度的）';
                    key = 'baidu';
                    items = await firstOk('hot:baidu', BOARDS.baidu.slice(1));
                }
                const lines = items
                    .filter((it) => it.title)
                    .slice(0, n)
                    .map((it, i) => `${i + 1}. ${it.title}${it.hot ? ` ${it.hot}` : ''}`);
                await ctx.edit(`🔥 ${BOARDS[key][0]}${note}\n${lines.join('\n')}`, { ttl: 300 });
            },
        },
        {
            name: 'history',
            permission: 'everyone',
            aliases: ['历史上的今天', 'today'],
            description: '历史上的今天',
            run: async (ctx) => {
                const items = await historyToday();
                const now = new Date();
                await ctx.edit(`📅 历史上的今天（${now.getMonth() + 1}月${now.getDate()}日）\n${items.slice(0, 10).join('\n')}`, { ttl: 300 });
            },
        },
        {
            name: 'epic',
            permission: 'everyone',
            aliases: ['喜加一'],
            description: 'Epic 本周免费游戏',
            run: async (ctx) => {
                const games = await epicGames();
                const lines = games.map(
                    (g) => `🎮 ${g.title}${g.upcoming ? '（即将免费）' : ''}  原价 ${g.price ?? '?'}${g.when ? `  ${g.when}` : ''}${g.link ? `\n${g.link}` : ''}`,
                );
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
                if (!/^[A-Z]{3}$/.test(base)) ctx.usage('币种写三个字母，如 USD');
                const want = ctx.args.slice(1).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c));
                const d = await firstOk(`rate:${base}`, [
                    async () => {
                        const r = await direct(`https://open.er-api.com/v6/latest/${base}`);
                        if (r.result !== 'success') throw new Error(`不支持 ${base}`);
                        return { rates: r.rates, updated: new Date(r.time_last_update_unix * 1000).toLocaleDateString('zh-CN') };
                    },
                    async () => {
                        const r = await from60s(`exchange-rate?currency=${base}`);
                        return { rates: Object.fromEntries((r.rates ?? []).map((x) => [x.currency ?? x.code, x.rate])), updated: r.updated };
                    },
                ]);
                const lines = (want.length ? want : ['USD', 'EUR', 'JPY', 'HKD', 'GBP', 'KRW']).map((c) =>
                    d.rates[c] != null ? `1 ${base} = ${Number(d.rates[c]).toPrecision(6).replace(/\.?0+$/, '')} ${c}` : `${c}: 没有数据`,
                );
                await ctx.edit(`💱 ${d.updated ?? ''}\n${lines.join('\n')}`.trim(), { ttl: 300 });
            },
        },
        {
            name: 'kfc',
            permission: 'everyone',
            aliases: ['v50', '疯狂星期四'],
            description: '疯狂星期四文案',
            run: async (ctx) => {
                const text = await firstOk('kfc', [async () => (await from60s('kfc')).kfc], { fresh: true }).catch(() => pick(KFC));
                await ctx.edit(text);
            },
        },
        {
            name: 'joke',
            permission: 'everyone',
            aliases: ['段子', 'duanzi'],
            description: '随机段子 / 冷笑话',
            run: async (ctx) => {
                const path = pick(['duanzi', 'dad-joke']);
                const text = await firstOk(path, [async () => {
                    const d = await from60s(path);
                    return d.duanzi ?? d.content;
                }], { fresh: true }).catch(() => pick(JOKES));
                await ctx.edit(text);
            },
        },
        {
            name: 'answer',
            permission: 'everyone',
            aliases: ['答案之书'],
            usage: '[问题]',
            description: '答案之书',
            run: async (ctx) => {
                const text = await firstOk('answer', [async () => (await from60s('answer')).answer], { fresh: true }).catch(() => pick(ANSWERS));
                // Only repeat the question for our own commands: others' commands are already quoted,
                // and echoing their text would let them put words in the account's mouth.
                await ctx.edit(`${ctx.rest && ctx.fromSelf ? `❓ ${ctx.rest}\n` : ''}📖 ${text}`);
            },
        },
    ],
});
