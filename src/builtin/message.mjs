// Message commands, modelled on PagerMaid's message/prune modules: re, del, prune, selfprune,
// yourprune, id, ghost, deny.
import { preview } from '../message.mjs';

const RESENDABLE = new Set(['text', 'at', 'face', 'image', 'mface', 'record', 'dice', 'rps', 'poke']);

function forResend(segment) {
    if (segment.type === 'image' || segment.type === 'record') {
        const { url, file, summary, sub_type } = segment.data ?? {};
        const data = { file: url || file };
        if (summary) data.summary = summary;
        if (sub_type !== undefined) data.sub_type = sub_type;
        return { type: segment.type, data };
    }
    return segment;
}

/** Recent history of the current chat, oldest first. */
async function history(ctx, count) {
    const params = { count, reverse_order: false };
    const result = ctx.isGroup
        ? await ctx.call('get_group_msg_history', { ...params, group_id: ctx.groupId })
        : await ctx.call('get_friend_msg_history', { ...params, user_id: ctx.peerId });
    const list = [...(result?.messages ?? [])];
    // Order by time, keeping the server's order for equal timestamps.
    return list.map((m, i) => ({ m, i })).sort((a, b) => a.m.time - b.m.time || a.i - b.i).map((x) => x.m);
}

/** Recalls the given messages one by one; returns { ok, failed, lastError }. */
async function recallAll(ctx, messages) {
    let ok = 0;
    let failed = 0;
    let lastError = null;
    for (const m of messages) {
        try {
            await ctx.recall(m.message_id);
            ok++;
        } catch (error) {
            failed++;
            lastError = error;
        }
        await ctx.sleep(150);
    }
    return { ok, failed, lastError };
}

function summary(what, { ok, failed, lastError }) {
    return `${what}: 撤回 ${ok} 条${failed ? `，失败 ${failed} 条 (${lastError?.message})` : ''}`;
}

function chatSet(ctx, key) {
    return new Set(ctx.store.get(key, []));
}

export default {
    name: 'message',
    description: '复读、撤回、清理、ID 等消息命令',
    commands: [
        {
            name: 're',
            aliases: ['复读'],
            usage: '[次数]  (回复一条消息)',
            description: '复读被回复的消息',
            run: async (ctx) => {
                const msg = await ctx.replied();
                if (!msg) ctx.usage('请回复一条消息再用');
                const n = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 1, ctx.config.reMax));
                if (ctx.fromSelf && ctx.config.deleteCommand) await ctx.deleteCommand();
                const segments = (msg.message ?? []).filter((s) => s.type !== 'reply').map(forResend);
                const resend = segments.length > 0 && segments.every((s) => RESENDABLE.has(s.type));
                for (let i = 0; i < n; i++) {
                    if (i) await ctx.sleep(400);
                    if (resend) {
                        try {
                            await ctx.send(segments);
                            continue;
                        } catch (error) {
                            ctx.log.warn(`[re] 直接发送失败，改用转发: ${error.message}`);
                        }
                    }
                    ctx.app.markOutgoing(ctx.chatKey, msg.message);
                    if (ctx.isGroup) {
                        await ctx.call('forward_group_single_msg', { message_id: msg.message_id, group_id: ctx.groupId });
                    } else {
                        await ctx.call('forward_friend_single_msg', { message_id: msg.message_id, user_id: ctx.peerId });
                    }
                }
            },
        },
        {
            name: 'del',
            usage: '(回复一条消息)',
            description: '撤回被回复的消息和这条命令',
            run: async (ctx) => {
                if (ctx.repliedId == null) ctx.usage('请回复要撤回的消息');
                await ctx.recall(ctx.repliedId);
                await ctx.deleteCommand();
            },
        },
        {
            name: 'prune',
            usage: '(回复一条消息)',
            description: '撤回从被回复的消息到这条命令之间的所有消息（群里需要管理员）',
            run: async (ctx) => {
                if (ctx.repliedId == null) ctx.usage('请回复起始的那条消息');
                const list = await history(ctx, 300);
                const from = list.findIndex((m) => m.message_id === ctx.repliedId);
                if (from < 0) ctx.usage('最近 300 条里找不到被回复的消息');
                let to = list.findIndex((m) => m.message_id === ctx.messageId);
                if (to < 0) to = list.length - 1;
                const targets = list.slice(from, to + 1).filter((m) => m.message_id !== ctx.messageId);
                const result = await recallAll(ctx, targets);
                await ctx.edit(summary('prune', result), { ttl: 8 });
            },
        },
        {
            name: 'selfprune',
            aliases: ['dme', 'sp'],
            usage: '[条数]',
            description: '撤回自己（本账号）最近的 N 条消息，默认 1',
            run: async (ctx) => {
                const n = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 1, 100));
                const list = await history(ctx, Math.min(n * 5 + 20, 500));
                const mine = list
                    .filter((m) => Number(m.user_id) === ctx.selfId && m.message_id !== ctx.messageId)
                    .slice(-n);
                await ctx.deleteCommand();
                const result = await recallAll(ctx, mine);
                if (result.failed) await ctx.send(summary('selfprune', result)).catch(() => {});
            },
        },
        {
            name: 'yourprune',
            aliases: ['yp'],
            usage: '<@/回复/QQ> [条数]',
            description: '撤回某人最近的 N 条消息（需要管理员）',
            scope: 'group',
            run: async (ctx) => {
                const target = await ctx.target();
                if (!target) ctx.usage('要指定用户');
                const n = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 1, 100));
                const list = await history(ctx, Math.min(n * 10 + 50, 500));
                const theirs = list.filter((m) => Number(m.user_id) === target).slice(-n);
                const result = await recallAll(ctx, theirs);
                await ctx.edit(summary(`yourprune ${target}`, result), { ttl: 8 });
            },
        },
        {
            name: 'id',
            aliases: ['chatid', 'userid'],
            description: '显示会话、用户和消息的 ID（可回复一条消息）',
            permission: 'sudo',
            run: async (ctx) => {
                const e = ctx.event;
                const lines = [];
                if (ctx.isGroup) lines.push(`群: ${e.group_name ?? ''} (${ctx.groupId})`.replace(' ()', ''));
                else lines.push(`私聊对象: ${ctx.peerId}`);
                lines.push(`发送者: ${e.sender?.card || e.sender?.nickname || ''} ${ctx.userId} [${ctx.level}]`);
                lines.push(`本账号: ${ctx.selfId}`);
                lines.push(`消息 ID: ${ctx.messageId}`);
                const quoted = await ctx.replied().catch(() => null);
                if (quoted) {
                    lines.push('— 被回复的消息 —');
                    lines.push(`ID: ${quoted.message_id}  seq: ${quoted.message_seq ?? '?'}`);
                    lines.push(`发送者: ${quoted.sender?.card || quoted.sender?.nickname || ''} ${quoted.user_id}`);
                    lines.push(`时间: ${new Date(quoted.time * 1000).toLocaleString('zh-CN')}`);
                    lines.push(`内容: ${preview(quoted.message, 60)}`);
                }
                await ctx.edit(lines.join('\n'), { ttl: 60 });
            },
        },
        {
            name: 'ghost',
            usage: '[on | off | status]',
            description: '在当前会话自动把收到的消息标为已读',
            permission: 'owner',
            run: (ctx) => {
                const set = chatSet(ctx, 'ghost');
                const sub = ctx.args[0] ?? 'status';
                if (sub === 'on' || sub === 'true') set.add(ctx.chatKey);
                else if (sub === 'off' || sub === 'false') set.delete(ctx.chatKey);
                else return ctx.edit(`ghost: ${set.has(ctx.chatKey) ? '开' : '关'}`, { ttl: 15 });
                ctx.store.set('ghost', [...set]);
                return ctx.edit(`ghost 已${set.has(ctx.chatKey) ? '开启' : '关闭'}`, { ttl: 15 });
            },
        },
        {
            name: 'deny',
            usage: '<@/回复/QQ> [off] | list',
            description: '自动撤回某人在本群的所有新消息（需要管理员）',
            permission: 'owner',
            scope: 'group',
            run: async (ctx) => {
                const all = ctx.store.get('deny', {});
                const list = new Set(all[ctx.groupId] ?? []);
                if (ctx.args[0] === 'list') {
                    return ctx.edit(list.size ? `本群 deny: ${[...list].join(', ')}` : '本群没有 deny', { ttl: 30 });
                }
                const target = await ctx.target();
                if (!target) ctx.usage('要指定用户');
                const off = ctx.args.includes('off') || ctx.args.includes('false');
                if (off) list.delete(target);
                else list.add(target);
                all[ctx.groupId] = [...list];
                ctx.store.set('deny', all);
                return ctx.edit(`${target} ${off ? '已解除 deny' : '的新消息将被自动撤回'}`, { ttl: 15 });
            },
        },
    ],

    async onMessage(ctx) {
        if (ctx.fromSelf) return;
        if (ctx.isGroup) {
            const denied = ctx.store.get('deny', {})[ctx.groupId];
            if (denied?.includes(ctx.userId)) {
                await ctx.recall(ctx.messageId).catch((e) => ctx.log.warn(`[deny] 撤回失败: ${e.message}`));
                return;
            }
        }
        if (ctx.store.get('ghost', []).includes(ctx.chatKey)) {
            await (ctx.isGroup
                ? ctx.call('mark_group_msg_as_read', { message_id: ctx.messageId, group_id: ctx.groupId })
                : ctx.call('mark_private_msg_as_read', { message_id: ctx.messageId, user_id: ctx.peerId })
            ).catch(() => {});
        }
    },
};
