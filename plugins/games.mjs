// Group games that use mute as the stake. Players opt in by playing; the account must be a group
// admin for the mute to land (otherwise the result is just announced).
//   ,roulette   俄罗斯轮盘：六发一弹，中弹禁言 1~5 分钟
//   ,jyan       禁言抽奖：给自己抽一个随机禁言时长
import { definePlugin, formatDuration, seg } from '../src/api.mjs';

const guns = new Map(); // groupId -> { bullet, shot }

async function mute(ctx, userId, seconds) {
    try {
        await ctx.call('set_group_ban', { group_id: ctx.groupId, user_id: userId, duration: seconds });
        return true;
    } catch {
        return false; // not admin, or the target is an admin
    }
}

export default definePlugin({
    name: 'games',
    description: '俄罗斯轮盘、禁言抽奖',
    commands: [
        {
            name: 'roulette',
            aliases: ['轮盘', 'rr'],
            description: '俄罗斯轮盘：六个弹仓一颗子弹，中弹者禁言',
            permission: 'everyone',
            scope: 'group',
            run: async (ctx) => {
                let gun = guns.get(ctx.groupId);
                if (!gun) {
                    gun = { bullet: Math.floor(Math.random() * 6), shot: 0 };
                    guns.set(ctx.groupId, gun);
                }
                const hit = gun.shot === gun.bullet;
                gun.shot++;
                if (!hit) {
                    return ctx.reply(`咔哒……空枪（第 ${gun.shot} 发，还剩 ${6 - gun.shot} 个弹仓）`);
                }
                guns.delete(ctx.groupId);
                const seconds = 60 * (1 + Math.floor(Math.random() * 5));
                const muted = await mute(ctx, ctx.userId, seconds);
                return ctx.send([
                    seg.reply(ctx.messageId),
                    seg.text(`💥 砰！第 ${gun.shot} 发中弹${muted ? `，禁言 ${formatDuration(seconds)}` : '（没有管理权限，饶你一命）'}。已重新装弹。`),
                ]);
            },
        },
        {
            name: 'jyan',
            aliases: ['禁言抽奖', 'muteme'],
            description: '给自己抽一个 1~10 分钟的随机禁言（小概率免死金牌）',
            permission: 'everyone',
            scope: 'group',
            run: async (ctx) => {
                if (ctx.userId === ctx.selfId) return ctx.reply('不能禁言自己这个号');
                if (Math.random() < 0.1) return ctx.reply('🍀 抽到免死金牌，这次放过你');
                const seconds = 60 * (1 + Math.floor(Math.random() * 10));
                const muted = await mute(ctx, ctx.userId, seconds);
                return ctx.reply(muted ? `🎰 恭喜抽中禁言 ${formatDuration(seconds)}` : `🎰 抽中 ${formatDuration(seconds)}，可惜我没有管理权限`);
            },
        },
    ],
});
