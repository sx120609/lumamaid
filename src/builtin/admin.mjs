// Group management: ban / unban / kick / sb / muteall / title / card / admin / banlist / essence.
// Every action here needs the account to be a group admin (title needs group owner).
import { formatDuration, parseDuration, preview } from '../message.mjs';

const MAX_BAN = 30 * 86400 - 1;

function hint(error) {
    const text = error.message ?? String(error);
    return /permission|权限|retcode 1[0-9]{2}\b/i.test(text) ? `${text}（本账号可能不是管理员）` : text;
}

async function act(ctx, label, fn) {
    try {
        await fn();
    } catch (error) {
        throw new Error(`${label}失败: ${hint(error)}`);
    }
}

async function memberName(ctx, userId) {
    try {
        const info = await ctx.call('get_group_member_info', { group_id: ctx.groupId, user_id: userId });
        return info.card || info.nickname || String(userId);
    } catch {
        return String(userId);
    }
}

async function needTarget(ctx) {
    const target = await ctx.target();
    if (!target) ctx.usage('要指定对象: @他、回复他的消息或写 QQ 号');
    if (target === ctx.selfId) ctx.usage('不能对自己用');
    return target;
}

export default {
    name: 'admin',
    description: '群管理',
    commands: [
        {
            name: 'ban',
            aliases: ['mute', '禁言'],
            usage: '<@/回复/QQ> [时长，如 10m 2h 1d，纯数字=分钟，默认 30m]',
            description: '禁言群成员',
            scope: 'group',
            run: async (ctx) => {
                const target = await needTarget(ctx);
                const raw = ctx.args.find((a) => parseDuration(a) != null);
                const seconds = raw ? parseDuration(raw) : 1800;
                if (seconds <= 0) ctx.usage('时长要大于 0，解除请用 unban');
                const duration = Math.min(seconds, MAX_BAN);
                await act(ctx, '禁言', () =>
                    ctx.call('set_group_ban', { group_id: ctx.groupId, user_id: target, duration }),
                );
                await ctx.edit(`🔇 ${await memberName(ctx, target)} 已被禁言 ${formatDuration(duration)}`);
            },
        },
        {
            name: 'unban',
            aliases: ['unmute', '解禁'],
            usage: '<@/回复/QQ>',
            description: '解除禁言',
            scope: 'group',
            run: async (ctx) => {
                const target = await needTarget(ctx);
                await act(ctx, '解禁', () =>
                    ctx.call('set_group_ban', { group_id: ctx.groupId, user_id: target, duration: 0 }),
                );
                await ctx.edit(`🔊 ${await memberName(ctx, target)} 已解除禁言`);
            },
        },
        {
            name: 'kick',
            aliases: ['踢'],
            usage: '<@/回复/QQ> [block]',
            description: '踢出群成员，加 block 则拒绝其再次加群',
            scope: 'group',
            run: async (ctx) => {
                const target = await needTarget(ctx);
                const name = await memberName(ctx, target);
                const block = ctx.args.includes('block');
                await act(ctx, '踢人', () =>
                    ctx.call('set_group_kick', { group_id: ctx.groupId, user_id: target, reject_add_request: block }),
                );
                await ctx.edit(`👢 已踢出 ${name} (${target})${block ? '，并拒绝再次加群' : ''}`);
            },
        },
        {
            name: 'sb',
            aliases: ['superban'],
            usage: '<@/回复/QQ> [条数=50]',
            description: '超级封禁: 撤回其最近消息 + 踢出 + 拒绝再加群',
            permission: 'owner',
            scope: 'group',
            run: async (ctx) => {
                const target = await needTarget(ctx);
                const name = await memberName(ctx, target);
                const n = Math.max(0, Math.min(Number.parseInt(ctx.args[0], 10) || 50, 200));
                let recalled = 0;
                if (n > 0) {
                    const res = await ctx.call('get_group_msg_history', { group_id: ctx.groupId, count: 300 });
                    const theirs = (res?.messages ?? []).filter((m) => Number(m.user_id) === target).slice(-n);
                    for (const m of theirs) {
                        try {
                            await ctx.recall(m.message_id);
                            recalled++;
                        } catch {
                            /* old or already recalled */
                        }
                        await ctx.sleep(150);
                    }
                }
                await act(ctx, '踢人', () =>
                    ctx.call('set_group_kick', { group_id: ctx.groupId, user_id: target, reject_add_request: true }),
                );
                await ctx.edit(`🚫 ${name} (${target}) 已被 sb：撤回 ${recalled} 条消息，踢出并拒绝再加群`);
            },
        },
        {
            name: 'muteall',
            aliases: ['wholeban', '全员禁言'],
            usage: '[on | off]',
            description: '全员禁言开关',
            scope: 'group',
            run: async (ctx) => {
                const enable = !['off', 'false', '0', '关'].includes(ctx.args[0]);
                await act(ctx, '全员禁言', () => ctx.call('set_group_whole_ban', { group_id: ctx.groupId, enable }));
                await ctx.edit(enable ? '🔇 已开启全员禁言' : '🔊 已关闭全员禁言');
            },
        },
        {
            name: 'banlist',
            description: '列出本群被禁言的成员',
            scope: 'group',
            run: async (ctx) => {
                const list = (await ctx.call('get_group_shut_list', { group_id: ctx.groupId })) ?? [];
                if (!list.length) return ctx.edit('本群没有人被禁言', { ttl: 30 });
                const now = Date.now() / 1000;
                const lines = list.map((m) => {
                    const uid = m.user_id;
                    const until = Number(m.shut_up_time ?? 0);
                    const left = until > now ? formatDuration(Math.round(until - now)) : '?';
                    return `${m.nickname || uid} (${uid}) 剩 ${left}`;
                });
                return ctx.edit(`被禁言 ${list.length} 人:\n${lines.join('\n')}`, { ttl: 60 });
            },
        },
        {
            name: 'title',
            aliases: ['头衔'],
            usage: '<@/回复/QQ> [头衔，留空=清除]',
            description: '设置专属头衔（需要群主）',
            scope: 'group',
            run: async (ctx) => {
                const target = (await ctx.target()) ?? ctx.userId;
                const title = ctx.args.join(' ');
                await act(ctx, '设置头衔', () =>
                    ctx.call('set_group_special_title', { group_id: ctx.groupId, user_id: target, special_title: title }),
                );
                await ctx.edit(title ? `🏷️ ${target} 的头衔已设为「${title}」` : `🏷️ 已清除 ${target} 的头衔`, { ttl: 30 });
            },
        },
        {
            name: 'card',
            aliases: ['名片'],
            usage: '<@/回复/QQ> [群名片，留空=清除]',
            description: '修改群名片',
            scope: 'group',
            run: async (ctx) => {
                const target = (await ctx.target()) ?? ctx.selfId;
                const card = ctx.args.join(' ');
                await act(ctx, '修改名片', () =>
                    ctx.call('set_group_card', { group_id: ctx.groupId, user_id: target, card }),
                );
                await ctx.edit(card ? `📝 ${target} 的群名片已改为「${card}」` : `📝 已清除 ${target} 的群名片`, { ttl: 30 });
            },
        },
        {
            name: 'admin',
            usage: '<@/回复/QQ> [off]',
            description: '设置/取消管理员（需要群主）',
            permission: 'owner',
            scope: 'group',
            run: async (ctx) => {
                const target = await needTarget(ctx);
                const enable = !ctx.args.includes('off');
                await act(ctx, '设置管理员', () =>
                    ctx.call('set_group_admin', { group_id: ctx.groupId, user_id: target, enable }),
                );
                await ctx.edit(`${enable ? '⭐ 已设为管理员' : '已取消管理员'}: ${await memberName(ctx, target)}`);
            },
        },
        {
            name: 'essence',
            aliases: ['pin', '精华', 'jh'],
            usage: '(回复一条消息) [off]  |  list [条数]  |  del <序号>  |  random',
            description: '设为/取消精华（对应 PagerMaid 的 pin）；list 看精华列表，random 随机翻一条',
            scope: 'group',
            run: async (ctx) => {
                const sub = ctx.args[0];
                if (['list', 'ls', 'del', 'rm', 'random', 'rand'].includes(sub)) {
                    const list = (await ctx.call('get_essence_msg_list', { group_id: ctx.groupId })) ?? [];
                    if (!list.length) return ctx.edit('本群还没有精华消息', { ttl: 20 });
                    // Newest first, so "序号" matches what ,essence list shows.
                    list.sort((a, b) => b.operator_time - a.operator_time);
                    if (sub === 'list' || sub === 'ls') {
                        const n = Math.max(1, Math.min(Number(ctx.args[1]) || 10, 30));
                        const lines = list.slice(0, n).map(
                            (e, i) =>
                                `${i + 1}. ${e.sender_nick}: ${preview(e.content, 30)}  (${new Date(e.operator_time * 1000).toLocaleDateString('zh-CN')} ${e.operator_nick} 设)`,
                        );
                        return ctx.edit(`📌 本群精华 ${list.length} 条\n${lines.join('\n')}`, { ttl: 120 });
                    }
                    if (sub === 'random' || sub === 'rand') {
                        const e = list[Math.floor(Math.random() * list.length)];
                        const body = (e.content ?? []).filter((s) => s.type !== 'reply');
                        return ctx.edit([
                            ...body.map((s) => (s.type === 'image' ? { type: 'image', data: { file: s.data.url || s.data.file } } : s)),
                            { type: 'text', data: { text: `\n—— ${e.sender_nick}，${new Date(e.sender_time * 1000).toLocaleDateString('zh-CN')}` } },
                        ]);
                    }
                    const e = list[Number(ctx.args[1]) - 1];
                    if (!e) ctx.usage('序号见 ,essence list');
                    await act(ctx, '移除精华', () => ctx.call('delete_essence_msg', { message_id: e.message_id }));
                    return ctx.edit(`已移除精华: ${preview(e.content, 30)}`, { ttl: 20 });
                }
                const msg = await ctx.replied();
                if (!msg) ctx.usage('请回复一条消息');
                const off = ctx.args.includes('off');
                await act(ctx, off ? '取消精华' : '设精华', () =>
                    ctx.call(off ? 'delete_essence_msg' : 'set_essence_msg', { message_id: msg.message_id }),
                );
                await ctx.edit(`${off ? '已取消精华' : '📌 已设为精华'}: ${preview(msg.message, 30)}`, { ttl: 20 });
            },
        },
    ],
};
