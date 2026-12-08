// RSS / Atom subscriptions pushed into a chat. Checked every 10 minutes.
//   ,rss sub https://example.com/feed.xml    ,rss list    ,rss unsub 1    ,rss check
import { definePlugin, fetchText } from '../src/api.mjs';

const INTERVAL_MS = 10 * 60_000;
const MAX_PUSH = 3;
let timer = null;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s = '') {
    return s
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
            e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m,
        )
        .trim();
}

function tag(xml, name) {
    const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
    return m ? decode(m[1]) : '';
}

/** Minimal RSS 2.0 / Atom parser: { title, items: [{ id, title, link }] } newest first. */
export function parseFeed(xml) {
    const atom = /<feed[\s>]/i.test(xml);
    const blocks = xml.match(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) ?? [];
    const firstItem = xml.search(atom ? /<entry[\s>]/i : /<item[\s>]/i);
    const head = firstItem > 0 ? xml.slice(0, firstItem) : xml;
    const items = blocks.map((b) => {
        const link = atom ? (b.match(/<link[^>]*?href="([^"]+)"[^>]*?(?:rel="alternate")?/i)?.[1] ?? '') : tag(b, 'link');
        const title = tag(b, 'title');
        const id = tag(b, atom ? 'id' : 'guid') || link || title;
        return { id, title, link: decode(link) };
    });
    return { title: tag(head, 'title') || '未命名订阅', items };
}

async function check(app, { force = false } = {}) {
    const store = app.storeFor('rss');
    const subs = store.get('subs', []);
    let pushed = 0;
    for (const sub of subs) {
        try {
            const feed = parseFeed(await fetchText(sub.url, { timeoutMs: 20_000 }));
            const seen = new Set(sub.seen);
            const fresh = feed.items.filter((it) => !seen.has(it.id));
            sub.title = feed.title;
            sub.seen = [...feed.items.map((it) => it.id), ...sub.seen].slice(0, 200);
            sub.error = null;
            for (const it of fresh.slice(0, force ? 1 : MAX_PUSH).reverse()) {
                const message = [{ type: 'text', data: { text: `📰 ${feed.title}\n${it.title}${it.link ? `\n${it.link}` : ''}` } }];
                const [kind, id] = [sub.chat[0], Number(sub.chat.slice(1))];
                app.markOutgoing(sub.chat, message);
                await app.bot.call(kind === 'g' ? 'send_group_msg' : 'send_private_msg', kind === 'g' ? { group_id: id, message } : { user_id: id, message });
                pushed++;
            }
        } catch (error) {
            sub.error = error.message;
            app.log.warn(`[rss] ${sub.url}: ${error.message}`);
        }
    }
    store.set('subs', subs);
    return pushed;
}

export default definePlugin({
    name: 'rss',
    description: 'RSS 订阅推送',
    setup(app) {
        clearInterval(timer);
        timer = setInterval(() => check(app).catch((e) => app.log.error(`[rss] ${e.message}`)), INTERVAL_MS);
        timer.unref();
    },
    teardown() {
        clearInterval(timer);
    },
    commands: [
        {
            name: 'rss',
            usage: 'sub <链接> | unsub <序号> | list | check',
            description: '订阅 RSS/Atom，新文章推送到当前会话（每 10 分钟检查）',
            permission: 'owner',
            run: async (ctx) => {
                const subs = ctx.store.get('subs', []);
                const [sub, arg] = ctx.args;
                const mine = subs.filter((s) => s.chat === ctx.chatKey);
                if (sub === 'sub' || sub === 'add') {
                    if (!/^https?:\/\//.test(arg ?? '')) ctx.usage('要写 http(s) 链接');
                    if (mine.some((s) => s.url === arg)) ctx.usage('本会话已经订阅过了');
                    const feed = parseFeed(await fetchText(arg, { timeoutMs: 20_000 }));
                    if (!feed.items.length) ctx.usage('这个链接里没找到文章，可能不是 RSS/Atom');
                    subs.push({ url: arg, chat: ctx.chatKey, title: feed.title, seen: feed.items.map((i) => i.id) });
                    ctx.store.set('subs', subs);
                    const latest = feed.items[0];
                    return ctx.edit(`✅ 已订阅「${feed.title}」\n最新: ${latest.title}\n${latest.link}`);
                }
                if (sub === 'unsub' || sub === 'del' || sub === 'rm') {
                    const target = mine[Number(arg) - 1];
                    if (!target) ctx.usage('序号见 ,rss list');
                    ctx.store.set('subs', subs.filter((s) => s !== target));
                    return ctx.edit(`已退订「${target.title}」`, { ttl: 15 });
                }
                if (sub === 'check') {
                    const n = await check(ctx.app);
                    return ctx.edit(`检查完毕，推送了 ${n} 条新文章`, { ttl: 15 });
                }
                if (!mine.length) return ctx.edit('本会话没有订阅', { ttl: 20 });
                return ctx.edit(mine.map((s, i) => `${i + 1}. ${s.title}${s.error ? ' ⚠️' : ''}\n   ${s.url}`).join('\n'), { ttl: 60 });
            },
        },
    ],
});
