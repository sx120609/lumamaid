// AFK (PagerMaid afk): while away, auto-answer private messages and @mentions; any message you
// send yourself ends it.
import { definePlugin, formatDuration, seg } from '../src/api.mjs';

const COOLDOWN_MS = 5 * 60_000;
const lastReplied = new Map(); // `${chat}:${user}` -> time

function away(since) {
    return formatDuration(Math.max(1, Math.round((Date.now() - since) / 60_000)) * 60);
}

export default definePlugin({
    name: 'afk',
    description: '离开自动回复',
    commands: [
        {
            name: 'afk',
            aliases: ['离开'],
            usage: '[原因]',
            description: '进入 AFK：私聊和 @ 你的人会收到自动回复；你自己再发任何消息就自动结束',
            permission: 'owner',
            run: async (ctx) => {
                ctx.store.set('state', { since: Date.now(), reason: ctx.rest });
                lastReplied.clear();
                await ctx.edit(`💤 已进入 AFK${ctx.rest ? `：${ctx.rest}` : ''}`, { ttl: 10 });
            },
        },
    ],

    async onMessage(ctx) {
        const state = ctx.store.get('state');
        if (!state) return;
        const text = ctx.segments.filter((s) => s.type === 'text').map((s) => s.data.text).join('').trim();
        if (ctx.fromSelf) {
            if (ctx.config.prefixes.some((p) => text.startsWith(p))) return; // commands don't end AFK
            ctx.store.delete('state');
            await ctx.send(`👋 欢迎回来，离开了 ${away(state.since)}`).then(
                (id) => id && setTimeout(() => ctx.recall(id).catch(() => {}), 10_000).unref?.(),
            );
            return;
        }
        const mentioned = ctx.mentions.includes(ctx.selfId);
        if (ctx.isGroup && !mentioned) return;
        const key = `${ctx.chatKey}:${ctx.userId}`;
        if (Date.now() - (lastReplied.get(key) ?? 0) < COOLDOWN_MS) return;
        lastReplied.set(key, Date.now());
        const msg = `🤖 我现在不在${state.reason ? `：${state.reason}` : ''}（已离开 ${away(state.since)}），回来后会看到你的消息。`;
        await ctx.send(ctx.isGroup ? [seg.reply(ctx.messageId), seg.text(msg)] : msg);
    },
});
