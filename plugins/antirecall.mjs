// 防撤回: remembers recent messages in chosen chats, and when someone recalls one, keeps a copy
// that ,recalled can show. Optionally also forwards the recalled content to a chat you choose.
import { definePlugin, preview, seg } from '../src/api.mjs';

const recent = new Map(); // message_id -> { chat, user, name, time, segments }
const MAX_RECENT = 2000;
const MAX_KEEP = 30;

function remember(ctx) {
    recent.set(ctx.messageId, {
        chat: ctx.chatKey,
        user: ctx.userId,
        name: ctx.event.sender?.card || ctx.event.sender?.nickname || String(ctx.userId),
        time: ctx.event.time,
        segments: ctx.segments,
    });
    if (recent.size > MAX_RECENT) recent.delete(recent.keys().next().value);
}

function enabled(store, chatKey) {
    const set = store.get('chats', []);
    return set.includes('*') || set.includes(chatKey);
}

export default definePlugin({
    name: 'antirecall',
    description: '防撤回',
    commands: [
        {
            name: 'antirecall',
            aliases: ['防撤回'],
            usage: 'on [-g] | off [-g] | status | notify <群号|p+QQ号|off>',
            description: '记录本会话（-g 所有会话）被撤回的消息；notify 可把撤回内容实时转发到某处',
            permission: 'owner',
            run: (ctx) => {
                const chats = new Set(ctx.store.get('chats', []));
                const key = ctx.args.includes('-g') ? '*' : ctx.chatKey;
                const sub = ctx.args[0] ?? 'status';
                if (sub === 'on') chats.add(key);
                else if (sub === 'off') chats.delete(key);
                else if (sub === 'notify') {
                    const t = ctx.args[1];
                    if (t === 'off') ctx.store.delete('notify');
                    else {
                        const m = String(t ?? '').match(/^([gp]?)(\d{5,12})$/i);
                        if (!m) ctx.usage();
                        ctx.store.set('notify', { kind: m[1].toLowerCase() === 'p' ? 'p' : 'g', id: Number(m[2]) });
                    }
                    return ctx.edit(`撤回通知: ${t === 'off' ? '关' : t}`, { ttl: 15 });
                } else {
                    const n = ctx.store.get('notify');
                    return ctx.edit(
                        `防撤回: ${chats.has('*') ? '所有会话' : chats.has(ctx.chatKey) ? '本会话开' : '本会话关'}` +
                            (n ? `\n撤回通知 → ${n.kind === 'p' ? '私聊' : '群'} ${n.id}` : ''),
                        { ttl: 20 },
                    );
                }
                ctx.store.set('chats', [...chats]);
                return ctx.edit(`防撤回已${sub === 'on' ? '开启' : '关闭'}（${key === '*' ? '所有会话' : '本会话'}）`, { ttl: 15 });
            },
        },
        {
            name: 'recalled',
            aliases: ['撤回了啥'],
            usage: '[条数=5]',
            description: '查看本会话最近被撤回的消息',
            run: async (ctx) => {
                const n = Math.max(1, Math.min(Number(ctx.args[0]) || 5, MAX_KEEP));
                const list = (ctx.store.get('log', {})[ctx.chatKey] ?? []).slice(-n);
                if (!list.length) return ctx.edit('没有记录到撤回的消息（要先 ,antirecall on）', { ttl: 20 });
                const lines = list.map(
                    (r) => `[${new Date(r.time * 1000).toLocaleTimeString('zh-CN', { hour12: false })}] ${r.name}: ${preview(r.segments, 80)}`,
                );
                await ctx.edit(`🕵️ 最近撤回:\n${lines.join('\n')}`, { ttl: 120 });
            },
        },
    ],

    onMessage(ctx) {
        if (!ctx.fromSelf && enabled(ctx.store, ctx.chatKey)) remember(ctx);
    },

    async onEvent(event, app) {
        if (event.notice_type !== 'group_recall' && event.notice_type !== 'friend_recall') return;
        const store = app.storeFor('antirecall');
        const chat = event.notice_type === 'group_recall' ? `g${event.group_id}` : `p${event.user_id}`;
        if (!enabled(store, chat) || Number(event.user_id) === app.selfId) return;
        let rec = recent.get(event.message_id);
        if (!rec) {
            // Not seen live (e.g. before a restart): SnowLuma keeps a message store.
            const m = await app.bot.call('get_msg', { message_id: event.message_id }).catch(() => null);
            if (!m) return;
            rec = { chat, user: m.user_id, name: m.sender?.card || m.sender?.nickname || String(m.user_id), time: m.time, segments: m.message };
        }
        const log = store.get('log', {});
        log[chat] = [...(log[chat] ?? []), { ...rec, recalledAt: Date.now() }].slice(-MAX_KEEP);
        store.set('log', log);
        app.log.info(`[antirecall] ${chat} ${rec.name}(${rec.user}) 撤回: ${preview(rec.segments, 60)}`);

        const notify = store.get('notify');
        if (notify) {
            const where = event.notice_type === 'group_recall' ? `群 ${event.group_id}` : '私聊';
            const message = [
                seg.text(`🕵️ ${rec.name}(${rec.user}) 在${where}撤回了:\n`),
                ...rec.segments
                    .filter((s) => s.type !== 'reply')
                    .map((s) => (s.type === 'image' ? { type: 'image', data: { file: s.data.url || s.data.file } } : s)),
            ];
            app.markOutgoing(`${notify.kind}${notify.id}`, message);
            const action = notify.kind === 'g' ? 'send_group_msg' : 'send_private_msg';
            const params = notify.kind === 'g' ? { group_id: notify.id, message } : { user_id: notify.id, message };
            await app.bot.call(action, params).catch((e) => app.log.warn(`[antirecall] 通知失败: ${e.message}`));
        }
    },
});
