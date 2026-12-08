// Network commands: hitokoto weather ip tr ocr tts news bing httpcat github npm pypi.
// Each one names the service it calls in its description.
import { definePlugin, fetchJson, seg } from '../src/api.mjs';

const CJK = /\p{Script=Han}/u;

async function quotedOrRest(ctx) {
    if (ctx.rest) return ctx.rest;
    const q = await ctx.replied().catch(() => null);
    const t = (q?.message ?? []).filter((s) => s.type === 'text').map((s) => s.data.text).join('').trim();
    if (!t) ctx.usage('写上文字，或回复一条文字消息');
    return t;
}

async function googleTranslate(text, to) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${to}&dt=t&q=${encodeURIComponent(text)}`;
    const data = await fetchJson(url, { timeoutMs: 10_000 });
    return data[0].map((p) => p[0]).join('');
}

// The 60s API rate-limits many IPs, but its bot also commits each day's
// news to a public GitHub repo around 08:00 Beijing time. Read that first
// (today, then yesterday before it lands), and the API only as a last resort.
const NEWS_REPO = 'vikiboss/60s-static-host';
let newsCache = null;

function beijingDate(offsetDays = 0) {
    return new Date(Date.now() + 8 * 3600_000 - offsetDays * 86400_000).toISOString().slice(0, 10);
}

async function news60s() {
    // Today's issue doesn't change; yesterday's (stand-in before 08:00) is rechecked every 10 minutes.
    if (newsCache && (newsCache.data.date === beijingDate() || Date.now() - newsCache.at < 10 * 60_000)) {
        return newsCache.data;
    }
    const urls = [];
    for (const day of [beijingDate(), beijingDate(1)]) {
        urls.push(`https://cdn.jsdelivr.net/gh/${NEWS_REPO}@main/static/60s/${day}.json`);
        urls.push(`https://raw.githubusercontent.com/${NEWS_REPO}/main/static/60s/${day}.json`);
    }
    for (const url of urls) {
        try {
            const data = await fetchJson(url, { timeoutMs: 8_000 });
            if (Array.isArray(data?.news) && data.news.length) {
                newsCache = { at: Date.now(), data };
                return data;
            }
        } catch {
            // try the next mirror / day
        }
    }
    try {
        const { data } = await fetchJson('https://60s.viki.moe/v2/60s');
        newsCache = { at: Date.now(), data };
        return data;
    } catch (e) {
        if (newsCache) return newsCache.data;
        throw e;
    }
}

export default definePlugin({
    name: 'web',
    description: '一言、天气、IP、翻译、OCR、AI 语音、新闻等联网命令',
    commands: [
        {
            name: 'hitokoto',
            permission: 'everyone',
            aliases: ['yiyan', '一言'],
            description: '随机一言（v1.hitokoto.cn）',
            run: async (ctx) => {
                const d = await fetchJson('https://v1.hitokoto.cn/?encode=json');
                const from = [d.from_who, d.from && `《${d.from}》`].filter(Boolean).join(' ');
                await ctx.edit(`${d.hitokoto}${from ? `\n—— ${from}` : ''}`);
            },
        },
        {
            name: 'weather',
            permission: 'everyone',
            aliases: ['天气', 'tq'],
            usage: '<城市>',
            description: '天气（wttr.in）',
            run: async (ctx) => {
                if (!ctx.rest) ctx.usage();
                const d = await fetchJson(`https://wttr.in/${encodeURIComponent(ctx.rest)}?format=j1&lang=zh`, { timeoutMs: 20_000 });
                const c = d.current_condition?.[0];
                if (!c) ctx.usage('没查到这个地方');
                const area = d.nearest_area?.[0];
                const place = [area?.areaName?.[0]?.value, area?.region?.[0]?.value, area?.country?.[0]?.value].filter(Boolean).join(', ');
                const desc = c.lang_zh?.[0]?.value ?? c.weatherDesc?.[0]?.value ?? '';
                const lines = [
                    `📍 ${place || ctx.rest}`,
                    `${desc} ${c.temp_C}°C（体感 ${c.FeelsLikeC}°C）`,
                    `湿度 ${c.humidity}% · 风 ${c.winddir16Point} ${c.windspeedKmph} km/h · 能见度 ${c.visibility} km`,
                ];
                for (const day of (d.weather ?? []).slice(0, 3)) {
                    const noon = day.hourly?.[4];
                    lines.push(`${day.date.slice(5)}  ${day.mintempC}~${day.maxtempC}°C  ${noon?.lang_zh?.[0]?.value ?? ''}`);
                }
                await ctx.edit(lines.join('\n'));
            },
        },
        {
            name: 'ip',
            aliases: ['whoisip'],
            usage: '<IP 或域名>',
            description: 'IP 归属地（ip-api.com）',
            run: async (ctx) => {
                if (!ctx.args[0]) ctx.usage();
                const d = await fetchJson(`http://ip-api.com/json/${encodeURIComponent(ctx.args[0])}?lang=zh-CN`);
                if (d.status !== 'success') ctx.usage(`查询失败: ${d.message ?? '未知'}`);
                await ctx.edit(
                    [`${d.query}`, `${d.country} ${d.regionName} ${d.city}`.trim(), `ISP: ${d.isp}`, d.org && `组织: ${d.org}`, d.as && `AS: ${d.as}`]
                        .filter(Boolean)
                        .join('\n'),
                );
            },
        },
        {
            name: 'tr',
            aliases: ['translate', 'fy', '翻译'],
            usage: '[目标语言如 en/ja] <文字> 或回复',
            description: '翻译。英译中优先用 QQ 自带翻译，其它走 Google（国内可能连不上）',
            run: async (ctx) => {
                let to = null;
                if (/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(ctx.args[0] ?? '') && ctx.args.length > 1) {
                    to = ctx.args[0];
                    ctx.rest = ctx.rest.replace(/^\S+\s*/, '');
                }
                const text = await quotedOrRest(ctx);
                to ??= CJK.test(text) ? 'en' : 'zh-CN';
                if (to.startsWith('zh') && !CJK.test(text)) {
                    try {
                        const r = await ctx.call('translate_en2zh', { words: [text] });
                        if (r?.words?.[0]) return ctx.edit(r.words[0]);
                    } catch (error) {
                        ctx.log.warn(`[tr] QQ 翻译失败，改用 Google: ${error.message}`);
                    }
                }
                await ctx.edit(await googleTranslate(text, to));
            },
        },
        {
            name: 'ocr',
            usage: '(回复一张图片)',
            description: '图片文字识别（QQ 自带 OCR）',
            run: async (ctx) => {
                const q = await ctx.replied();
                const img = [...(q?.message ?? []), ...ctx.segments].find((s) => s.type === 'image');
                if (!img) ctx.usage('请回复一张图片');
                const r = await ctx.call('ocr_image', { image: img.data.url || img.data.file });
                const text = (r?.texts ?? []).map((t) => t.text).join('\n');
                await ctx.edit(text || '没识别出文字');
            },
        },
        {
            name: 'tts',
            aliases: ['说'],
            usage: '[角色名] <文字>  |  tts list',
            description: 'QQ 群 AI 语音（角色可用 ,tts list 查看）',
            scope: 'group',
            run: async (ctx) => {
                if (!ctx.rest) ctx.usage();
                const groups = await ctx.call('get_ai_characters', { group_id: ctx.groupId, chat_type: 1 });
                const chars = (groups ?? []).flatMap((g) => g.characters);
                if (ctx.args[0] === 'list') {
                    return ctx.edit(
                        (groups ?? []).map((g) => `【${g.type}】${g.characters.map((c) => c.character_name).join(' ')}`).join('\n') || '没有可用角色',
                        { ttl: 90 },
                    );
                }
                if (!chars.length) ctx.usage('本群没有可用的 AI 语音角色');
                const byName = chars.find((c) => c.character_name === ctx.args[0]);
                const preferred = ctx.store.get('character');
                const character = byName ?? chars.find((c) => c.character_id === preferred) ?? chars[0];
                const text = byName ? ctx.rest.replace(/^\S+\s*/, '') : ctx.rest;
                if (!text) ctx.usage();
                if (byName) ctx.store.set('character', byName.character_id);
                await ctx.deleteCommand();
                await ctx.call('send_group_ai_record', { group_id: ctx.groupId, character: character.character_id, text, chat_type: 1 });
            },
        },
        {
            name: 'news',
            permission: 'everyone',
            aliases: ['60s', '新闻'],
            description: '每天 60 秒读懂世界（60s 的 GitHub 静态存档，60s.viki.moe 兜底）',
            run: async (ctx) => {
                const data = await news60s();
                const stale = data.date && data.date !== beijingDate() ? '（今天的还没出，一般早上 8 点左右更新）' : '';
                const lines = [`📰 ${data.date ?? ''} 60 秒新闻${stale}`, ...(data.news ?? []).map((n, i) => `${i + 1}. ${n}`)];
                if (data.tip) lines.push(`\n💬 ${data.tip}`);
                await ctx.edit(lines.join('\n'));
            },
        },
        {
            name: 'bing',
            permission: 'everyone',
            aliases: ['bingwall'],
            description: '今日必应壁纸（cn.bing.com）',
            run: async (ctx) => {
                const d = await fetchJson('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN');
                const img = d.images?.[0];
                if (!img) ctx.usage('没拿到壁纸');
                await ctx.edit([seg.image(`https://cn.bing.com${img.url}`), seg.text(img.copyright ?? '')]);
            },
        },
        {
            name: 'httpcat',
            permission: 'everyone',
            usage: '<HTTP 状态码>',
            description: 'HTTP 状态码猫图（http.cat）',
            run: (ctx) => {
                const code = ctx.args[0] ?? '404';
                if (!/^[1-5]\d\d$/.test(code)) ctx.usage();
                return ctx.edit([seg.image(`https://http.cat/${code}.jpg`)]);
            },
        },
        {
            name: 'github',
            permission: 'everyone',
            aliases: ['gh'],
            usage: '<用户> 或 <用户/仓库>',
            description: 'GitHub 仓库/用户信息（api.github.com）',
            run: async (ctx) => {
                const q = ctx.args[0];
                if (!q || !/^[\w.-]+(\/[\w.-]+)?$/.test(q)) ctx.usage();
                // Anonymous calls are limited to 60/hour per IP; set GITHUB_TOKEN to raise that.
                const headers = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
                if (q.includes('/')) {
                    const r = await fetchJson(`https://api.github.com/repos/${q}`, { headers });
                    return ctx.edit(
                        [`${r.full_name}`, r.description, `⭐ ${r.stargazers_count} · 🍴 ${r.forks_count} · ${r.language ?? ''}`, `更新: ${r.pushed_at?.slice(0, 10)}`, r.html_url]
                            .filter(Boolean)
                            .join('\n'),
                    );
                }
                const u = await fetchJson(`https://api.github.com/users/${q}`, { headers });
                return ctx.edit([`${u.name ?? u.login} (@${u.login})`, u.bio, `仓库 ${u.public_repos} · 关注者 ${u.followers}`, u.html_url].filter(Boolean).join('\n'));
            },
        },
        {
            name: 'npm',
            permission: 'everyone',
            usage: '<包名>',
            description: 'npm 包信息（registry.npmjs.org）',
            run: async (ctx) => {
                if (!ctx.args[0]) ctx.usage();
                const p = await fetchJson(`https://registry.npmjs.org/${ctx.args[0].replace('/', '%2F')}/latest`);
                await ctx.edit([`${p.name}@${p.version}`, p.description, p.license && `许可: ${p.license}`, `https://www.npmjs.com/package/${p.name}`].filter(Boolean).join('\n'));
            },
        },
        {
            name: 'pypi',
            permission: 'everyone',
            usage: '<包名>',
            description: 'PyPI 包信息（pypi.org）',
            run: async (ctx) => {
                if (!ctx.args[0]) ctx.usage();
                const { info } = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(ctx.args[0])}/json`);
                await ctx.edit([`${info.name} ${info.version}`, info.summary, info.requires_python && `Python ${info.requires_python}`, info.package_url].filter(Boolean).join('\n'));
            },
        },
    ],
});
