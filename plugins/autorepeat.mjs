// 复读机: when N different people send the same message in a group, join in once.
import { definePlugin } from '../src/api.mjs';

const state = new Map(); // groupId -> { sig, users:Set, done }

function signature(segments) {
    return segments
        .filter((s) => s.type !== 'reply')
        .map((s) => (s.type === 'text' ? s.data.text.trim() : s.type === 'image' ? `img:${s.data.file}` : `${s.type}:${JSON.stringify(s.data)}`))
        .join('|');
}

export default definePlugin({
    name: 'autorepeat',
    description: '自动复读机',
    commands: [
        {
            name: 'autorepeat',
            aliases: ['ar', '复读机'],
            usage: '[on [人数=3] | off | status]',
            description: '本群有 N 个人发同样的消息时跟着复读一次',
            scope: 'group',
            run: (ctx) => {
                const groups = ctx.store.get('groups', {});
                const sub = ctx.args[0] ?? 'status';
                if (sub === 'on') {
                    const n = Math.max(2, Math.min(Number(ctx.args[1]) || 3, 10));
                    groups[ctx.groupId] = n;
                    ctx.store.set('groups', groups);
                    return ctx.edit(`复读机已开启，${n} 人相同即复读`, { ttl: 15 });
                }
                if (sub === 'off') {
                    delete groups[ctx.groupId];
                    ctx.store.set('groups', groups);
                    return ctx.edit('复读机已关闭', { ttl: 15 });
                }
                return ctx.edit(groups[ctx.groupId] ? `复读机: 开（${groups[ctx.groupId]} 人）` : '复读机: 关', { ttl: 15 });
            },
        },
    ],

    async onMessage(ctx) {
        if (!ctx.isGroup) return;
        const need = ctx.store.get('groups', {})[ctx.groupId];
        if (!need) return;
        const sig = signature(ctx.segments);
        if (!sig || ctx.config.prefixes.some((p) => sig.startsWith(p))) return;
        let s = state.get(ctx.groupId);
        if (!s || s.sig !== sig) {
            s = { sig, users: new Set(), done: false };
            state.set(ctx.groupId, s);
        }
        if (ctx.fromSelf) {
            s.done = true; // we (or the owner) already said it
            return;
        }
        s.users.add(ctx.userId);
        if (!s.done && s.users.size >= need) {
            s.done = true;
            const segments = ctx.segments
                .filter((x) => x.type !== 'reply')
                .map((x) => (x.type === 'image' ? { type: 'image', data: { file: x.data.url || x.data.file } } : x));
            await ctx.send(segments);
        }
    },
});
