// 投票: ,poll 今晚吃啥 | 火锅 | 烧烤 | 麻辣烫   then anyone votes with ,vote 2
// (strangers can vote only where ,public on is set).
import { definePlugin } from '../src/api.mjs';

function render(poll, final = false) {
    const total = Object.keys(poll.votes).length;
    const counts = poll.options.map((_, i) => Object.values(poll.votes).filter((v) => v === i).length);
    const max = Math.max(...counts, 1);
    const lines = poll.options.map((opt, i) => {
        const n = counts[i];
        const bar = '█'.repeat(Math.round((n / max) * 8)).padEnd(8, '░');
        return `${i + 1}. ${opt}  ${bar} ${n} 票`;
    });
    const head = final ? `📊 投票结束：${poll.question}` : `📊 ${poll.question}`;
    const tail = final ? `共 ${total} 人投票` : `共 ${total} 人投票 · 发 ,vote 序号 投票`;
    return [head, ...lines, tail].join('\n');
}

export default definePlugin({
    name: 'poll',
    description: '群投票',
    commands: [
        {
            name: 'poll',
            aliases: ['投票'],
            usage: '<问题> | <选项1> | <选项2> ...   |  show  |  end',
            description: '发起投票（每个会话同时一个）',
            run: async (ctx) => {
                const polls = ctx.store.get('polls', {});
                const current = polls[ctx.chatKey];
                const sub = ctx.args[0];
                if (sub === 'show') {
                    if (!current) ctx.usage('现在没有投票');
                    return ctx.send(render(current));
                }
                if (sub === 'end') {
                    if (!current) ctx.usage('现在没有投票');
                    delete polls[ctx.chatKey];
                    ctx.store.set('polls', polls);
                    return ctx.edit(render(current, true));
                }
                const parts = ctx.rest.split(/[|｜]/).map((s) => s.trim()).filter(Boolean);
                if (parts.length < 3) ctx.usage('至少一个问题和两个选项，用 | 分隔');
                if (parts.length > 11) ctx.usage('最多 10 个选项');
                const poll = { question: parts[0], options: parts.slice(1), votes: {}, by: ctx.userId, at: Date.now() };
                polls[ctx.chatKey] = poll;
                ctx.store.set('polls', polls);
                return ctx.edit(render(poll));
            },
        },
        {
            name: 'vote',
            cooldown: 0, // people change their vote right away
            aliases: ['投'],
            usage: '<序号>',
            description: '给当前投票投票（可改票）',
            permission: 'everyone',
            run: async (ctx) => {
                const polls = ctx.store.get('polls', {});
                const poll = polls[ctx.chatKey];
                if (!poll) return ctx.reply('现在没有进行中的投票');
                const n = Number(ctx.args[0]);
                if (!Number.isInteger(n) || n < 1 || n > poll.options.length) {
                    return ctx.reply(`请发 ,vote 1~${poll.options.length}`);
                }
                const changed = poll.votes[ctx.userId] !== undefined;
                poll.votes[ctx.userId] = n - 1;
                ctx.store.set('polls', polls);
                return ctx.reply(`${changed ? '已改投' : '已投'}「${poll.options[n - 1]}」`);
            },
        },
    ],
});
