// 笔记 / 快捷短语 (PagerMaid note): save text or a quoted message under a name, send it back later.
//   ,note save 地址 北京市海淀区…     ,note save 表情包   (回复一张图)
//   ,note 地址                         发出保存的内容
import { definePlugin, preview } from '../src/api.mjs';

const KEEP = new Set(['text', 'face', 'image', 'mface', 'at', 'record']);

function storable(segments) {
    return segments
        .filter((s) => KEEP.has(s.type))
        .map((s) => (s.type === 'image' || s.type === 'record' ? { type: s.type, data: { file: s.data.url || s.data.file } } : s));
}

export default definePlugin({
    name: 'note',
    description: '笔记 / 快捷短语',
    commands: [
        {
            name: 'note',
            aliases: ['n', '笔记'],
            usage: 'save <名字> [内容 或 回复一条消息] | <名字> | list | del <名字>',
            description: '保存一段内容，之后用 ,note 名字 发出来',
            run: async (ctx) => {
                const notes = ctx.store.get('notes', {});
                const [sub, name] = ctx.args;
                if (!sub || sub === 'list' || sub === 'ls') {
                    const names = Object.keys(notes);
                    return ctx.edit(
                        names.length ? names.map((n) => `· ${n}: ${preview(notes[n], 20)}`).join('\n') : '还没有笔记',
                        { ttl: 60 },
                    );
                }
                if (sub === 'save' || sub === 'add') {
                    if (!name) ctx.usage();
                    const content = ctx.rest.replace(/^\S+\s+\S+\s*/, '');
                    let segments;
                    if (content) segments = [{ type: 'text', data: { text: content } }];
                    else {
                        const q = await ctx.replied();
                        if (!q) ctx.usage('写上内容，或回复一条消息');
                        segments = storable(q.message ?? []);
                    }
                    if (!segments.length) ctx.usage('这条消息里没有能保存的内容');
                    notes[name] = segments;
                    ctx.store.set('notes', notes);
                    return ctx.edit(`已保存笔记「${name}」`, { ttl: 10 });
                }
                if (sub === 'del' || sub === 'rm') {
                    if (!notes[name]) ctx.usage(`没有笔记「${name ?? ''}」`);
                    delete notes[name];
                    ctx.store.set('notes', notes);
                    return ctx.edit(`已删除笔记「${name}」`, { ttl: 10 });
                }
                const note = notes[sub];
                if (!note) ctx.usage(`没有笔记「${sub}」`);
                return ctx.edit(note);
            },
        },
    ],
});
