// 自动贴表情: 关注某人后，他在任何群（或指定的群）发言，都会自动给那条消息贴表情回应。
// 表情 ID 是 QQ 的表情编号，如 76=赞 66=爱心 63=玫瑰 179=doge；写 random 则每次随机。
import { definePlugin } from '../src/api.mjs';

const POOL = ['76', '66', '63', '124', '144', '179', '201', '318', '319', '320', '4', '14', '21', '49'];
const COOLDOWN_MS = 2000;
const last = new Map(); // `${group}:${user}` -> time

function parseOpts(args) {
    const emojis = [];
    const groups = [];
    let chance = 100;
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-g') {
            while (/^\d+$/.test(args[i + 1] ?? '')) groups.push(Number(args[++i]));
        } else if (a === '-here') {
            groups.push('here');
        } else if (a === '-p' && /^\d+$/.test(args[i + 1] ?? '')) {
            chance = Math.max(1, Math.min(100, Number(args[++i])));
        } else if (a === 'random' || a === '随机') {
            emojis.push('random');
        } else if (/^\d+$/.test(a)) {
            emojis.push(a);
        }
    }
    return { emojis: emojis.length ? emojis.slice(0, 5) : ['76'], groups, chance };
}

function describe(uid, r) {
    const where = r.groups?.length ? `群 ${r.groups.join(',')}` : '所有群';
    return `${r.name ? `${r.name} ` : ''}(${uid}) → ${r.emojis.join(' ')} · ${where}${r.chance < 100 ? ` · ${r.chance}%` : ''}`;
}

export default definePlugin({
    name: 'autoreact',
    description: '跨群自动给指定的人贴表情',
    commands: [
        {
            name: 'autoreact',
            aliases: ['tt', '贴贴', '自动贴', '点表情'],
            usage: [
                'add <@某人|回复|QQ> [表情ID... | random] [-g 群号...] [-here] [-p 概率%]',
                'del <QQ|序号>  |  list  |  pause  |  resume  |  ids',
            ].join('\n'),
            description: '关注某人：他在所有群（或指定群）发的每条消息都自动贴表情',
            run: async (ctx) => {
                const rules = { ...ctx.store.get('rules', {}) };
                const sub = ctx.args[0];
                if (sub === 'add' || sub === 'set') {
                    let uid = null;
                    if (ctx.mentions.length || ctx.repliedId != null) uid = await ctx.target();
                    if (!uid && /^\d{5,12}$/.test(ctx.args[1] ?? '')) uid = Number(ctx.args.splice(1, 1)[0]);
                    if (!uid) ctx.usage('要指定一个人：@他、回复他的消息，或写 QQ 号');
                    const opts = parseOpts(ctx.args.slice(1));
                    opts.groups = opts.groups.map((g) => (g === 'here' ? ctx.groupId : g)).filter(Boolean);
                    let name = '';
                    if (ctx.isGroup) {
                        const m = await ctx.call('get_group_member_info', { group_id: ctx.groupId, user_id: uid }).catch(() => null);
                        name = m?.card || m?.nickname || '';
                    }
                    rules[uid] = { ...opts, name };
                    ctx.store.set('rules', rules);
                    return ctx.edit(`✨ 已关注 ${describe(uid, rules[uid])}`, { ttl: 20 });
                }
                if (sub === 'del' || sub === 'rm' || sub === 'off') {
                    const keys = Object.keys(rules);
                    let key = ctx.args[1];
                    if (!key && (ctx.mentions.length || ctx.repliedId != null)) key = String(await ctx.target());
                    if (key && !rules[key] && /^\d{1,3}$/.test(key)) key = keys[Number(key) - 1];
                    if (!key || !rules[key]) ctx.usage('序号或 QQ 见 ,autoreact list');
                    const r = rules[key];
                    delete rules[key];
                    ctx.store.set('rules', rules);
                    return ctx.edit(`已取消: ${describe(key, r)}`, { ttl: 15 });
                }
                if (sub === 'pause' || sub === 'resume') {
                    ctx.store.set('paused', sub === 'pause');
                    return ctx.edit(sub === 'pause' ? '⏸ 自动贴表情已暂停' : '▶ 自动贴表情已恢复', { ttl: 10 });
                }
                if (sub === 'ids') {
                    return ctx.edit(
                        '常用表情 ID: 76 赞 · 66 爱心 · 63 玫瑰 · 124 OK · 144 喝彩 · 179 doge · 201 点赞 · 318 崇拜 · 319 比心 · 320 庆祝 · 4 得意 · 14 微笑 · 21 可爱 · 49 拥抱\nEmoji 也可用 Unicode 码点，如 128077=👍 10084=❤ 128514=😂',
                        { ttl: 60 },
                    );
                }
                const entries = Object.entries(rules);
                if (!entries.length) return ctx.edit('还没有关注任何人，用 ,autoreact add @某人 [表情ID]', { ttl: 20 });
                const lines = entries.map(([uid, r], i) => `${i + 1}. ${describe(uid, r)}`);
                const paused = ctx.store.get('paused') ? '（已暂停）' : '';
                return ctx.edit(`✨ 自动贴表情${paused}\n${lines.join('\n')}`, { ttl: 60 });
            },
        },
    ],

    async onMessage(ctx) {
        if (!ctx.isGroup || ctx.store.get('paused')) return;
        const rule = ctx.store.get('rules', {})[ctx.userId];
        if (!rule) return;
        if (rule.groups?.length && !rule.groups.includes(ctx.groupId)) return;
        if (Math.random() * 100 >= (rule.chance ?? 100)) return;
        const key = `${ctx.groupId}:${ctx.userId}`;
        if (Date.now() - (last.get(key) ?? 0) < COOLDOWN_MS) return;
        last.set(key, Date.now());
        for (const e of rule.emojis) {
            const id = e === 'random' ? POOL[Math.floor(Math.random() * POOL.length)] : e;
            await ctx.call('set_msg_emoji_like', { message_id: ctx.messageId, emoji_id: id, set: true }).catch((error) =>
                ctx.log.debug?.(`[autoreact] 贴表情失败: ${error.message}`),
            );
        }
    },
});
