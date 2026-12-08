// 点歌: searches NetEase Cloud Music and sends a QQ music card (signed by SnowLuma's music signer).
import { definePlugin, fetchJson, seg } from '../src/api.mjs';

async function search(keyword, limit) {
    const url = `https://music.163.com/api/search/get?s=${encodeURIComponent(keyword)}&type=1&limit=${limit}`;
    const r = await fetchJson(url, { headers: { referer: 'https://music.163.com/' } });
    return r.result?.songs ?? [];
}

const describe = (s) => `${s.name} - ${(s.artists ?? []).map((a) => a.name).join('/')}`;

export default definePlugin({
    name: 'music',
    description: '点歌（网易云音乐）',
    commands: [
        {
            name: 'music',
            aliases: ['点歌', 'song', 'nem'],
            usage: '<歌名 [歌手]>  |  -l <关键词> 列出 5 首  |  -n <序号> <关键词>',
            description: '搜网易云并发送音乐卡片',
            run: async (ctx) => {
                const args = [...ctx.args];
                let list = false;
                let index = 0;
                if (args[0] === '-l') {
                    list = true;
                    args.shift();
                } else if (args[0] === '-n') {
                    args.shift();
                    index = Math.max(0, (Number(args.shift()) || 1) - 1);
                }
                const keyword = args.join(' ');
                if (!keyword) ctx.usage();
                const songs = await search(keyword, list ? 5 : index + 1);
                if (!songs.length) ctx.usage(`没搜到「${keyword}」`);
                if (list) {
                    return ctx.edit(songs.map((s, i) => `${i + 1}. ${describe(s)}`).join('\n') + `\n用 ${ctx.prefix}music -n 序号 ${keyword} 点歌`, { ttl: 60 });
                }
                const song = songs[Math.min(index, songs.length - 1)];
                if (ctx.fromSelf && ctx.config.deleteCommand) await ctx.deleteCommand();
                try {
                    await ctx.send([{ type: 'music', data: { type: '163', id: String(song.id) } }]);
                } catch (error) {
                    ctx.log.warn(`[music] 音乐卡片发送失败，改发链接: ${error.message}`);
                    await ctx.send([seg.text(`🎵 ${describe(song)}\nhttps://music.163.com/song?id=${song.id}`)]);
                }
            },
        },
    ],
});
