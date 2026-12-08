// Group games and statistics: lottery, 1a2b number game, rank (who talks most).
import { definePlugin, pick, seg } from '../src/api.mjs';

const games = new Map(); // chatKey -> { answer, tries }

function today() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

function newAnswer() {
    const digits = [...'0123456789'];
    let out = '';
    while (out.length < 4) {
        const d = digits.splice(Math.floor(Math.random() * digits.length), 1)[0];
        out += d;
    }
    return out;
}

export default definePlugin({
    name: 'group-fun',
    description: '抽奖、1A2B 猜数字、发言排行',
    commands: [
        {
            name: 'lottery',
            aliases: ['抽奖'],
            usage: '[人数=1] [奖品]',
            description: '从群成员里随机抽人',
            scope: 'group',
            run: async (ctx) => {
                const n = Math.max(1, Math.min(Number.parseInt(ctx.args[0], 10) || 1, 20));
                const prize = (/^\d+$/.test(ctx.args[0] ?? '') ? ctx.args.slice(1) : ctx.args).join(' ');
                const members = (await ctx.call('get_group_member_list', { group_id: ctx.groupId }))
                    .filter((m) => m.user_id !== ctx.selfId && !m.is_robot);
                if (!members.length) ctx.usage('拿不到群成员');
                const winners = [];
                const pool = [...members];
                while (winners.length < n && pool.length) {
                    winners.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
                }
                const msg = [seg.text(`🎉 ${prize ? `「${prize}」` : ''}抽奖结果（${members.length} 人参与）:\n`)];
                for (const w of winners) msg.push(seg.at(w.user_id), seg.text('\n'));
                await ctx.edit(msg);
            },
        },
        {
            name: '1a2b',
            cooldown: 0, // guesses come quickly
            aliases: ['guess'],
            usage: '[四位数 | stop]',
            description: '1A2B 猜数字：A=数字和位置都对，B=数字对位置错',
            permission: 'everyone',
            run: async (ctx) => {
                const arg = ctx.args[0];
                const game = games.get(ctx.chatKey);
                if (!arg) {
                    if (game) return ctx.reply(`已经在玩了，已猜 ${game.tries} 次。发 ${ctx.prefix}1a2b 1234 来猜`);
                    games.set(ctx.chatKey, { answer: newAnswer(), tries: 0 });
                    return ctx.reply(`🎮 我想好了一个各位不重复的四位数，发 ${ctx.prefix}1a2b 1234 来猜！`);
                }
                if (arg === 'stop') {
                    if (!game) return ctx.reply('现在没有在玩');
                    games.delete(ctx.chatKey);
                    return ctx.reply(`结束了，答案是 ${game.answer}`);
                }
                if (!game) return ctx.reply(`先发 ${ctx.prefix}1a2b 开一局`);
                if (!/^\d{4}$/.test(arg) || new Set(arg).size !== 4) return ctx.reply('要猜各位不重复的四位数');
                game.tries++;
                const a = [...arg].filter((c, i) => c === game.answer[i]).length;
                const b = [...arg].filter((c) => game.answer.includes(c)).length - a;
                if (a === 4) {
                    games.delete(ctx.chatKey);
                    return ctx.reply(`🎉 猜对了！答案 ${game.answer}，共 ${game.tries} 次`);
                }
                return ctx.reply(`${arg}: ${a}A${b}B（第 ${game.tries} 次）`);
            },
        },
        {
            name: 'rank',
            permission: 'everyone',
            aliases: ['topcloud', '排行'],
            usage: '[today | all]',
            description: '本群发言排行（从插件启用后开始统计）',
            scope: 'group',
            run: async (ctx) => {
                const all = ctx.args[0] === 'all';
                const stats = ctx.store.get(String(ctx.groupId), {});
                const counts = all ? stats.total ?? {} : stats.day === today() ? stats.today ?? {} : {};
                const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
                if (!top.length) return ctx.edit('还没有统计数据', { ttl: 20 });
                const names = stats.names ?? {};
                const sum = Object.values(counts).reduce((x, y) => x + y, 0);
                const medal = ['🥇', '🥈', '🥉'];
                const lines = top.map(([uid, n], i) => `${medal[i] ?? `${i + 1}.`} ${names[uid] ?? uid}  ${n} 条`);
                return ctx.edit(`📊 ${all ? '累计' : '今日'}发言排行（共 ${sum} 条）\n${lines.join('\n')}`, { ttl: 120 });
            },
        },
        {
            name: 'atadmins',
            aliases: ['admins', '叫管理'],
            usage: '[附言]',
            description: '@ 本群所有管理员和群主',
            scope: 'group',
            run: async (ctx) => {
                const members = await ctx.call('get_group_member_list', { group_id: ctx.groupId });
                const admins = members.filter((m) => (m.role === 'owner' || m.role === 'admin') && m.user_id !== ctx.selfId);
                if (!admins.length) ctx.usage('本群没有其他管理员');
                const msg = admins.flatMap((m) => [seg.at(m.user_id), seg.text(' ')]);
                if (ctx.rest) msg.push(seg.text(ctx.rest));
                await ctx.edit(msg);
            },
        },
        {
            name: 'who',
            aliases: ['谁'],
            usage: '<问题>',
            description: '随机挑一个群友回答「谁是……」',
            scope: 'group',
            run: async (ctx) => {
                const members = (await ctx.call('get_group_member_list', { group_id: ctx.groupId })).filter((m) => m.user_id !== ctx.selfId);
                const m = pick(members);
                await ctx.edit([seg.text(`${ctx.rest ? `谁${ctx.rest.replace(/^是?/, '是')}？` : ''}我觉得是 `), seg.at(m.user_id)]);
            },
        },
        {
            name: 'jrrp',
            aliases: ['人品'],
            description: '今日人品',
            permission: 'everyone',
            run: (ctx) => {
                const seed = [...`${today()}${ctx.userId}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
                const v = seed % 101;
                const word = v >= 90 ? '大吉' : v >= 70 ? '吉' : v >= 40 ? '平' : v >= 15 ? '凶' : '大凶';
                return ctx.reply(`今日人品: ${v}（${word}）${v === 100 ? ' 🎉' : ''}${pick(['', '', ' 宜摸鱼', ' 忌加班'])}`);
            },
        },
    ],

    onMessage(ctx) {
        if (!ctx.isGroup) return;
        const key = String(ctx.groupId);
        const stats = ctx.store.get(key, {});
        if (stats.day !== today()) {
            stats.day = today();
            stats.today = {};
        }
        stats.today ??= {};
        stats.total ??= {};
        stats.names ??= {};
        stats.today[ctx.userId] = (stats.today[ctx.userId] ?? 0) + 1;
        stats.total[ctx.userId] = (stats.total[ctx.userId] ?? 0) + 1;
        stats.names[ctx.userId] = ctx.event.sender?.card || ctx.event.sender?.nickname || stats.names[ctx.userId];
        ctx.store.set(key, stats);
    },
});
