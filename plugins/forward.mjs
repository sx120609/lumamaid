// Forwarding and self-destruct, after PagerMaid's shift / autodel plugins.
//   ,fwd 123456          把回复的消息转发到群 123456（p123456 = 私聊）
//   ,shift set 123456    把本会话之后的每条消息自动转发到群 123456
//   ,autodel 60          本会话里自己发的消息 60 秒后自动撤回
import { definePlugin } from '../src/api.mjs';

function parseTarget(s) {
    const m = String(s ?? '').match(/^([gp]?)(\d{5,12})$/i);
    if (!m) return null;
    return m[1].toLowerCase() === 'p' ? { kind: 'p', id: Number(m[2]) } : { kind: 'g', id: Number(m[2]) };
}

const label = (t) => (t.kind === 'g' ? `群 ${t.id}` : `私聊 ${t.id}`);

async function forwardTo(app, target, messageId, segments) {
    app.markOutgoing(`${target.kind}${target.id}`, segments ?? []);
    if (target.kind === 'g') {
        await app.bot.call('forward_group_single_msg', { message_id: messageId, group_id: target.id });
    } else {
        await app.bot.call('forward_friend_single_msg', { message_id: messageId, user_id: target.id });
    }
}

export default definePlugin({
    name: 'forward',
    description: '转发、自动转发、自动撤回',
    commands: [
        {
            name: 'fwd',
            aliases: ['forward', '转发'],
            usage: '<群号 | p+QQ号> (回复一条消息)',
            description: '把被回复的消息转发到别处',
            run: async (ctx) => {
                const target = parseTarget(ctx.args[0]);
                if (!target) ctx.usage('目标写群号，私聊写 p+QQ 号，例如 p10001');
                const msg = await ctx.replied();
                if (!msg) ctx.usage('请回复要转发的消息');
                await forwardTo(ctx.app, target, msg.message_id, msg.message);
                await ctx.edit(`已转发到${label(target)}`, { ttl: 10 });
            },
        },
        {
            name: 'shift',
            usage: 'set <群号 | p+QQ号> | off | list',
            description: '自动把本会话的新消息转发到别处',
            permission: 'owner',
            run: async (ctx) => {
                const rules = ctx.store.get('shift', {});
                const [sub, arg] = ctx.args;
                if (sub === 'set') {
                    const target = parseTarget(arg);
                    if (!target) ctx.usage();
                    if (`${target.kind}${target.id}` === ctx.chatKey) ctx.usage('不能转发给自己这个会话');
                    rules[ctx.chatKey] = target;
                    ctx.store.set('shift', rules);
                    return ctx.edit(`本会话的新消息将自动转发到${label(target)}`, { ttl: 15 });
                }
                if (sub === 'off') {
                    delete rules[ctx.chatKey];
                    ctx.store.set('shift', rules);
                    return ctx.edit('已关闭本会话的自动转发', { ttl: 15 });
                }
                const lines = Object.entries(rules).map(([from, t]) => `${from} → ${label(t)}`);
                return ctx.edit(lines.length ? lines.join('\n') : '没有自动转发规则', { ttl: 30 });
            },
        },
        {
            name: 'autodel',
            aliases: ['阅后即焚'],
            usage: '<秒数> | off',
            description: '本会话里自己（本账号）发的消息过 N 秒自动撤回（2 分钟内有效）',
            permission: 'owner',
            run: (ctx) => {
                const all = ctx.store.get('autodel', {});
                const arg = ctx.args[0];
                if (arg === 'off') {
                    delete all[ctx.chatKey];
                    ctx.store.set('autodel', all);
                    return ctx.edit('已关闭自动撤回', { ttl: 10 });
                }
                const sec = Number(arg);
                if (!Number.isInteger(sec) || sec < 1 || sec > 115) ctx.usage('秒数 1~115（QQ 只能撤回 2 分钟内的消息）');
                all[ctx.chatKey] = sec;
                ctx.store.set('autodel', all);
                return ctx.edit(`本会话自己发的消息将在 ${sec} 秒后自动撤回`, { ttl: 10 });
            },
        },
    ],

    async onMessage(ctx) {
        const text = ctx.segments.filter((s) => s.type === 'text').map((s) => s.data.text).join('').trim();
        const isCommand = ctx.config.prefixes.some((p) => text.startsWith(p));
        const target = ctx.store.get('shift', {})[ctx.chatKey];
        if (target && !isCommand) {
            await forwardTo(ctx.app, target, ctx.messageId, ctx.segments).catch((e) =>
                ctx.log.warn(`[shift] 转发失败: ${e.message}`),
            );
        }
        const sec = ctx.store.get('autodel', {})[ctx.chatKey];
        if (sec && ctx.fromSelf && !isCommand) {
            setTimeout(() => ctx.recall(ctx.messageId).catch(() => {}), sec * 1000).unref?.();
        }
    },
});
