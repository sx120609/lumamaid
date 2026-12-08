// 群事务: 群待办、群公告、群打卡（可每日自动）、群名/群备注、群信息、群荣誉、表情回应。
// 待办和公告需要本账号是管理员或群主。
import { definePlugin, preview } from '../src/api.mjs';
import { FACE_NAMES, parseEmojis } from '../src/emoji.mjs';

const EMOJI_POOL = [...new Set(Object.values(FACE_NAMES))];

let signTimer = null;

function hint(error) {
    const t = error.message ?? String(error);
    return /ADMIN|permission|权限|retcode 1\d\d\b/i.test(t) ? `${t}（可能需要管理员权限）` : t;
}

async function act(label, fn) {
    try {
        return await fn();
    } catch (error) {
        throw new Error(`${label}失败: ${hint(error)}`);
    }
}

function today() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

async function signAll(app) {
    const groups = (await app.bot.call('get_group_list')) ?? [];
    let ok = 0;
    const failed = [];
    for (const g of groups) {
        try {
            await app.bot.call('set_group_sign', { group_id: g.group_id });
            ok++;
        } catch {
            failed.push(g.group_name || g.group_id);
        }
        await new Promise((r) => setTimeout(r, 1500)); // be gentle with QQ
    }
    return { ok, failed, total: groups.length };
}

/** Todo items, newest first. */
async function todos(ctx) {
    const list = (await ctx.call('get_group_todo_list', { group_id: ctx.groupId })) ?? [];
    return list.sort((a, b) => (b.update_time || b.create_time) - (a.update_time || a.create_time));
}

function todoText(t) {
    return (t.text || (t.message ? preview(t.message, 40) : '') || `消息 ${t.message_id}`).replace(/\s+/g, ' ');
}

/** Picks a todo by the quoted message, a 1-based index, or the newest one. */
async function pickTodo(ctx) {
    if (ctx.repliedId != null) return { message_id: ctx.repliedId, text: '被回复的消息' };
    const list = await todos(ctx);
    const i = Number(ctx.args[1]);
    if (Number.isInteger(i) && i >= 1) {
        if (!list[i - 1]) ctx.usage('序号见 ,todo list');
        return list[i - 1];
    }
    if (!list.length) ctx.usage('本群没有待办');
    return list[0];
}

export default definePlugin({
    name: 'groupmgr',
    description: '群待办、群公告、打卡、群名、群信息、表情回应',

    setup(app) {
        clearInterval(signTimer);
        // Daily auto sign-in: checked every 5 minutes, runs once per day after 00:05.
        signTimer = setInterval(async () => {
            const store = app.storeFor('groupmgr');
            if (!store.get('autoSign') || store.get('lastAutoSign') === today()) return;
            const now = new Date();
            if (now.getHours() === 0 && now.getMinutes() < 5) return;
            store.set('lastAutoSign', today());
            const r = await signAll(app).catch((e) => ({ error: e.message }));
            app.log.info(`[groupmgr] 自动打卡: ${r.error ?? `${r.ok}/${r.total}`}`);
        }, 5 * 60_000);
        signTimer.unref();
    },
    teardown() {
        clearInterval(signTimer);
    },

    commands: [
        {
            name: 'todo',
            aliases: ['待办', 'db'],
            usage: '(回复一条消息) 设为待办  |  list  |  done [序号]  |  cancel [序号]',
            description: '群待办：回复一条消息设为待办；done/cancel 可回复那条消息、写序号，默认最新一条',
            scope: 'group',
            run: async (ctx) => {
                const sub = ctx.args[0];
                if (sub === 'list' || sub === 'ls') {
                    const list = await todos(ctx);
                    if (!list.length) return ctx.edit('本群没有待办', { ttl: 20 });
                    const lines = list.map(
                        (t, i) => `${i + 1}. ${todoText(t)}  (${new Date((t.update_time || t.create_time) * 1000).toLocaleString('zh-CN', { hour12: false })})`,
                    );
                    return ctx.edit(`📋 群待办\n${lines.join('\n')}`, { ttl: 90 });
                }
                if (sub === 'done' || sub === 'finish' || sub === '完成') {
                    const t = await pickTodo(ctx);
                    await act('完成待办', () => ctx.call('complete_group_todo', { group_id: ctx.groupId, message_id: t.message_id }));
                    return ctx.edit(`✅ 已完成待办: ${todoText(t)}`, { ttl: 20 });
                }
                if (sub === 'cancel' || sub === 'del' || sub === '取消') {
                    const t = await pickTodo(ctx);
                    await act('取消待办', () => ctx.call('cancel_group_todo', { group_id: ctx.groupId, message_id: t.message_id }));
                    return ctx.edit(`已取消待办: ${todoText(t)}`, { ttl: 20 });
                }
                const msg = await ctx.replied();
                if (!msg) ctx.usage('回复一条消息设为待办，或用 list / done / cancel');
                await act('设置待办', () => ctx.call('set_group_todo', { group_id: ctx.groupId, message_id: msg.message_id }));
                return ctx.edit(`📋 已设为群待办: ${preview(msg.message, 30)}`, { ttl: 20 });
            },
        },
        {
            name: 'notice',
            aliases: ['公告', 'gg'],
            usage: '<内容> [-pin 置顶] [-new 新成员公告] [-confirm 需确认] [-popup 弹窗]  |  list  |  del <序号>',
            description: '群公告：发布（可回复一张图作为配图）、查看、删除',
            scope: 'group',
            run: async (ctx) => {
                const sub = ctx.args[0];
                if (sub === 'list' || sub === 'ls' || sub === 'del' || sub === 'rm') {
                    const list = ((await act('读取公告', () => ctx.call('_get_group_notice', { group_id: ctx.groupId }))) ?? []).sort(
                        (a, b) => b.publish_time - a.publish_time,
                    );
                    if (!list.length) return ctx.edit('本群没有公告', { ttl: 20 });
                    if (sub === 'list' || sub === 'ls') {
                        const lines = list.slice(0, 10).map((n, i) => {
                            const flags = [n.pinned ? '置顶' : '', n.send_to_new_members ? '新成员' : ''].filter(Boolean).join('/');
                            const text = (n.message?.text ?? '').replace(/\s+/g, ' ');
                            return `${i + 1}. ${text.slice(0, 40)}${text.length > 40 ? '…' : ''}${flags ? ` [${flags}]` : ''}  ${new Date(n.publish_time * 1000).toLocaleDateString('zh-CN')} · ${n.read_num} 人已读`;
                        });
                        return ctx.edit(`📢 群公告\n${lines.join('\n')}`, { ttl: 120 });
                    }
                    const n = list[Number(ctx.args[1]) - 1];
                    if (!n) ctx.usage('序号见 ,notice list');
                    await act('删除公告', () => ctx.call('_del_group_notice', { group_id: ctx.groupId, notice_id: n.notice_id }));
                    return ctx.edit(`已删除公告: ${(n.message?.text ?? '').slice(0, 30)}`, { ttl: 20 });
                }
                const flags = new Set(ctx.args.filter((a) => /^-(pin|new|confirm|popup)$/.test(a)));
                // Keep the author's line breaks; only strip the flag words.
                const content = ctx.rest.replace(/(^|\s)-(pin|new|confirm|popup)(?=\s|$)/g, '$1').trim();
                if (!content) ctx.usage();
                const params = {
                    group_id: ctx.groupId,
                    content,
                    pinned: flags.has('-pin') ? 1 : 0,
                    send_to_new_members: flags.has('-new'),
                    confirm_required: flags.has('-confirm') ? 1 : 0,
                    tip_window_type: flags.has('-popup') ? 0 : 1,
                };
                const quoted = await ctx.replied().catch(() => null);
                const img = (quoted?.message ?? []).find((s) => s.type === 'image');
                if (img) params.image = img.data.url || img.data.file;
                await act('发布公告', () => ctx.call('_send_group_notice', params));
                return ctx.edit(`📢 已发布群公告${params.pinned ? '（置顶）' : ''}${img ? '（带图）' : ''}`, { ttl: 20 });
            },
        },
        {
            name: 'sign',
            aliases: ['打卡', 'qd'],
            usage: '[all | auto on/off]',
            description: '群打卡：本群 / 所有群 / 每天自动给所有群打卡',
            run: async (ctx) => {
                const sub = ctx.args[0];
                if (sub === 'auto') {
                    const on = ctx.args[1] !== 'off';
                    ctx.store.set('autoSign', on);
                    return ctx.edit(`每日自动打卡已${on ? '开启（每天 0:05 后给所有群打卡）' : '关闭'}`, { ttl: 20 });
                }
                if (sub === 'all') {
                    await ctx.edit('正在给所有群打卡…', { ttl: 10 });
                    const r = await signAll(ctx.app);
                    return ctx.send(`✅ 打卡完成 ${r.ok}/${r.total}${r.failed.length ? `\n失败: ${r.failed.slice(0, 10).join('、')}` : ''}`);
                }
                if (!ctx.isGroup) ctx.usage('私聊里请用 ,sign all');
                await act('打卡', () => ctx.call('set_group_sign', { group_id: ctx.groupId }));
                return ctx.edit('✅ 已打卡', { ttl: 10 });
            },
        },
        {
            name: 'gname',
            aliases: ['群名'],
            usage: '<新群名>',
            description: '修改群名（需要管理员）',
            scope: 'group',
            run: async (ctx) => {
                if (!ctx.rest) ctx.usage();
                await act('改群名', () => ctx.call('set_group_name', { group_id: ctx.groupId, group_name: ctx.rest }));
                return ctx.edit(`群名已改为「${ctx.rest}」`, { ttl: 20 });
            },
        },
        {
            name: 'gremark',
            aliases: ['群备注'],
            usage: '<备注，留空清除>',
            description: '设置群备注（只有自己看得到）',
            scope: 'group',
            run: async (ctx) => {
                await act('设置群备注', () => ctx.call('set_group_remark', { group_id: ctx.groupId, remark: ctx.rest }));
                return ctx.edit(ctx.rest ? `群备注已设为「${ctx.rest}」` : '已清除群备注', { ttl: 15 });
            },
        },
        {
            name: 'ginfo',
            aliases: ['群信息'],
            description: '群信息：人数、管理、@全体剩余次数等',
            scope: 'group',
            run: async (ctx) => {
                const [info, members, atAll] = await Promise.all([
                    ctx.call('get_group_info', { group_id: ctx.groupId }).catch(() => null),
                    ctx.call('get_group_member_list', { group_id: ctx.groupId }).catch(() => []),
                    ctx.call('get_group_at_all_remain', { group_id: ctx.groupId }).catch(() => null),
                ]);
                const owner = members.find((m) => m.role === 'owner');
                const admins = members.filter((m) => m.role === 'admin');
                const me = members.find((m) => m.user_id === ctx.selfId);
                const week = Date.now() / 1000 - 7 * 86400;
                const active = members.filter((m) => m.last_sent_time > week).length;
                const lines = [
                    `${info?.group_name ?? ''} (${ctx.groupId})`,
                    `成员 ${info?.member_count ?? members.length}${info?.max_member_count ? ` / ${info.max_member_count}` : ''} · 近 7 天发言 ${active} 人`,
                    owner ? `群主: ${owner.card || owner.nickname} (${owner.user_id})` : null,
                    `管理员 ${admins.length} 人${admins.length ? `: ${admins.slice(0, 8).map((m) => m.card || m.nickname).join('、')}` : ''}`,
                    me ? `我的身份: ${{ owner: '群主', admin: '管理员', member: '成员' }[me.role] ?? me.role}` : null,
                    atAll ? `@全体: ${atAll.can_at_all ? `可用，本群今天还剩 ${atAll.remain_at_all_count_for_group} 次，我还剩 ${atAll.remain_at_all_count_for_uin} 次` : '不可用'}` : null,
                ].filter(Boolean);
                return ctx.edit(lines.join('\n'), { ttl: 90 });
            },
        },
        {
            name: 'honor',
            permission: 'everyone',
            aliases: ['龙王', '群荣誉'],
            description: '群荣誉：龙王、群聊之火等',
            scope: 'group',
            run: async (ctx) => {
                const h = await act('读取群荣誉', () => ctx.call('get_group_honor_info', { group_id: ctx.groupId, type: 'all' }));
                const lines = [];
                if (h.current_talkative?.nickname) lines.push(`🐉 当前龙王: ${h.current_talkative.nickname}`);
                const sections = [
                    ['talkative_list', '历史龙王'],
                    ['performer_list', '群聊之火'],
                    ['legend_list', '群聊炽焰'],
                    ['strong_newbie_list', '冒尖小春笋'],
                    ['emotion_list', '快乐源泉'],
                ];
                for (const [key, label] of sections) {
                    const list = h[key] ?? [];
                    if (list.length) lines.push(`${label}: ${list.slice(0, 5).map((m) => m.nickname).join('、')}`);
                }
                return ctx.edit(lines.length ? lines.join('\n') : '本群暂无荣誉数据', { ttl: 90 });
            },
        },
        {
            name: 'react',
            aliases: ['回应', '贴'],
            usage: '[表情...] [off]  (回复一条消息；表情可从表情面板点、打 👍、写 赞/doge，默认点赞)',
            description: '给消息贴表情回应，可一次贴多个，如 ,react 👍 ❤ 吃瓜',
            run: async (ctx) => {
                if (ctx.repliedId == null) ctx.usage('请回复一条消息');
                const off = ctx.args.includes('off');
                const ids = parseEmojis(ctx.segments, ctx.args).map((id) =>
                    id === 'random' ? EMOJI_POOL[Math.floor(Math.random() * EMOJI_POOL.length)] : id,
                );
                if (!ids.length) ids.push('76');
                for (const id of ids.slice(0, 10)) {
                    await act('表情回应', () => ctx.call('set_msg_emoji_like', { message_id: ctx.repliedId, emoji_id: id, set: !off }));
                    await ctx.sleep(300);
                }
                await ctx.deleteCommand();
            },
        },
    ],
});

