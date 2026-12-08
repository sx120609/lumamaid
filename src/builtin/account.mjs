// Account-level commands: profile, stats, like, poke.
export default {
    name: 'account',
    description: '资料、统计、点赞、戳一戳',
    commands: [
        {
            name: 'profile',
            aliases: ['whois', 'info'],
            usage: '[@/回复/QQ]',
            description: '查看 QQ 资料（默认是自己）',
            run: async (ctx) => {
                const uid = (await ctx.target()) ?? ctx.selfId;
                const info = await ctx.call('get_stranger_info', { user_id: uid });
                const lines = [`${info.nickname ?? ''} (${uid})`];
                if (info.remark) lines.push(`备注: ${info.remark}`);
                if (info.sex && info.sex !== 'unknown') lines.push(`性别: ${info.sex === 'male' ? '男' : '女'}`);
                if (info.age) lines.push(`年龄: ${info.age}`);
                if (info.level) lines.push(`等级: ${info.level}`);
                if (info.long_nick || info.longNick) lines.push(`签名: ${info.long_nick ?? info.longNick}`);
                if (ctx.isGroup) {
                    const m = await ctx
                        .call('get_group_member_info', { group_id: ctx.groupId, user_id: uid })
                        .catch(() => null);
                    if (m) {
                        if (m.card) lines.push(`群名片: ${m.card}`);
                        if (m.title) lines.push(`头衔: ${m.title}`);
                        lines.push(`群身份: ${{ owner: '群主', admin: '管理员', member: '成员' }[m.role] ?? m.role}`);
                        if (m.join_time) lines.push(`入群: ${new Date(m.join_time * 1000).toLocaleDateString('zh-CN')}`);
                        if (m.last_sent_time)
                            lines.push(`最后发言: ${new Date(m.last_sent_time * 1000).toLocaleString('zh-CN')}`);
                    }
                }
                await ctx.edit(
                    [{ type: 'image', data: { file: `https://q1.qlogo.cn/g?b=qq&nk=${uid}&s=640` } }, { type: 'text', data: { text: lines.join('\n') } }],
                    { ttl: 120 },
                );
            },
        },
        {
            name: 'stats',
            description: '好友数、群数统计',
            run: async (ctx) => {
                const [friends, groups] = await Promise.all([
                    ctx.call('get_friend_list').catch(() => []),
                    ctx.call('get_group_list').catch(() => []),
                ]);
                const owned = groups.filter((g) => g.owner_id === ctx.selfId || g.owner_uin === ctx.selfId).length;
                await ctx.edit(
                    [`好友: ${friends.length}`, `群: ${groups.length}${owned ? `（其中群主 ${owned}）` : ''}`].join('\n'),
                    { ttl: 60 },
                );
            },
        },
        {
            name: 'like',
            aliases: ['zan', '赞'],
            usage: '[@/回复/QQ] [次数=10]',
            description: '给资料卡点赞',
            run: async (ctx) => {
                const uid = (await ctx.target()) ?? ctx.userId;
                const times = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 10, 20));
                await ctx.call('send_like', { user_id: uid, times });
                await ctx.edit(`👍 已给 ${uid} 点赞 ${times} 次`, { ttl: 15 });
            },
        },
        {
            name: 'poke',
            aliases: ['戳'],
            usage: '[@/回复/QQ] [次数=1]',
            description: '戳一戳',
            run: async (ctx) => {
                const uid = (await ctx.target()) ?? ctx.userId;
                const n = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 1, 5));
                await ctx.deleteCommand();
                for (let i = 0; i < n; i++) {
                    if (i) await ctx.sleep(800);
                    await ctx.call('send_poke', ctx.isGroup ? { user_id: uid, group_id: ctx.groupId } : { user_id: uid });
                }
            },
        },
    ],
};
