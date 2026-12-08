// 群语录: save memorable messages per group, pull a random one later.
//   ,quote add (回复一条消息)   ,quote   ,quote 3   ,quote list   ,quote del 3   ,quote search 关键词
import { definePlugin, pick, preview, seg } from '../src/api.mjs';

const KEEP = new Set(['text', 'face', 'image', 'mface']);

function show(q, index) {
    const date = new Date(q.time * 1000).toLocaleDateString('zh-CN');
    return [
        ...q.segments,
        seg.text(`\n—— ${q.name}，${date}  #${index + 1}`),
    ];
}

export default definePlugin({
    name: 'quote',
    description: '群语录',
    commands: [
        {
            name: 'quote',
            aliases: ['q', '语录'],
            usage: 'add (回复一条消息) | [序号] | list | del <序号> | search <关键词>',
            description: '收藏群友名言，随机或按序号发出',
            run: async (ctx) => {
                const all = ctx.store.get('quotes', {});
                const list = all[ctx.chatKey] ?? [];
                const [sub, arg] = ctx.args;
                if (sub === 'add' || sub === 'save') {
                    const m = await ctx.replied();
                    if (!m) ctx.usage('请回复要收藏的消息');
                    const segments = (m.message ?? [])
                        .filter((s) => KEEP.has(s.type))
                        .map((s) => (s.type === 'image' ? { type: 'image', data: { file: s.data.url || s.data.file } } : s));
                    if (!segments.length) ctx.usage('这条消息里没有能收藏的内容');
                    list.push({ segments, user: m.user_id, name: m.sender?.card || m.sender?.nickname || String(m.user_id), time: m.time });
                    all[ctx.chatKey] = list;
                    ctx.store.set('quotes', all);
                    return ctx.edit(`📝 已收藏为语录 #${list.length}`, { ttl: 10 });
                }
                if (!list.length) ctx.usage('本会话还没有语录，回复一条消息发 ,quote add');
                if (sub === 'list') {
                    return ctx.edit(list.map((q, i) => `#${i + 1} ${q.name}: ${preview(q.segments, 24)}`).slice(-30).join('\n'), { ttl: 60 });
                }
                if (sub === 'del' || sub === 'rm') {
                    const i = Number(arg) - 1;
                    if (!list[i]) ctx.usage('序号不对');
                    list.splice(i, 1);
                    all[ctx.chatKey] = list;
                    ctx.store.set('quotes', all);
                    return ctx.edit(`已删除语录 #${i + 1}`, { ttl: 10 });
                }
                if (sub === 'search') {
                    const kw = ctx.rest.replace(/^\S+\s*/, '');
                    const hits = list.map((q, i) => [q, i]).filter(([q]) => preview(q.segments, 500).includes(kw) || q.name.includes(kw));
                    if (!hits.length) ctx.usage(`没有包含「${kw}」的语录`);
                    const [q, i] = pick(hits);
                    return ctx.edit(show(q, i));
                }
                const i = /^\d+$/.test(sub ?? '') ? Number(sub) - 1 : Math.floor(Math.random() * list.length);
                if (!list[i]) ctx.usage(`只有 ${list.length} 条语录`);
                return ctx.edit(show(list[i], i));
            },
        },
    ],
});
