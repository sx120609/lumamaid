// Reminders and scheduled messages. Survive restarts (stored in data/remind.json).
//   ,remind 10m 喝水          10 分钟后 @你 提醒
//   ,remind 18:30 下班        今天（已过则明天）18:30
//   ,sendat 2h 生日快乐        2 小时后以本账号发出这句话（不 @）
import { definePlugin, formatDuration, parseDuration, seg } from '../src/api.mjs';

let timer = null;

function parseWhen(token) {
    const now = new Date();
    const m = token.match(/^(明天|后天)?(\d{1,2})[:：](\d{2})$/);
    if (m) {
        const d = new Date(now);
        d.setHours(Number(m[2]), Number(m[3]), 0, 0);
        if (m[1] === '明天') d.setDate(d.getDate() + 1);
        else if (m[1] === '后天') d.setDate(d.getDate() + 2);
        else if (d <= now) d.setDate(d.getDate() + 1);
        return d.getTime();
    }
    const s = parseDuration(token);
    return s && s > 0 ? now.getTime() + s * 1000 : null;
}

function schedule(kind) {
    return async (ctx) => {
        const [when, ...rest] = ctx.args;
        if (!when) ctx.usage();
        if (when === 'list' || when === 'ls') {
            const items = ctx.store.get('items', []).filter((i) => i.chat === ctx.chatKey);
            if (!items.length) return ctx.edit('本会话没有待发的提醒', { ttl: 20 });
            return ctx.edit(
                items.map((i) => `#${i.id} ${new Date(i.at).toLocaleString('zh-CN', { hour12: false })} ${i.kind === 'sendat' ? '[定时]' : ''}${i.text}`).join('\n'),
                { ttl: 60 },
            );
        }
        if (when === 'del' || when === 'rm') {
            const id = Number(String(rest[0] ?? '').replace('#', ''));
            const items = ctx.store.get('items', []);
            if (!items.some((i) => i.id === id)) ctx.usage(`没有 #${rest[0] ?? ''}`);
            ctx.store.set('items', items.filter((i) => i.id !== id));
            return ctx.edit(`已取消 #${id}`, { ttl: 15 });
        }
        const at = parseWhen(when);
        if (!at) ctx.usage(`看不懂时间「${when}」`);
        const text = rest.join(' ');
        if (!text) ctx.usage('要写提醒内容');
        const id = (ctx.store.get('seq', 0) ?? 0) + 1;
        ctx.store.set('seq', id);
        const item = {
            id,
            kind,
            at,
            text,
            chat: ctx.chatKey,
            group_id: ctx.groupId,
            user_id: ctx.isGroup ? null : ctx.peerId,
            owner: ctx.userId,
        };
        ctx.store.set('items', [...ctx.store.get('items', []), item]);
        return ctx.edit(`⏰ #${id} 将在 ${formatDuration(Math.round((at - Date.now()) / 1000))}后${kind === 'sendat' ? '发送' : '提醒'}`, { ttl: 15 });
    };
}

async function tick(app) {
    const store = app.storeFor('remind');
    const items = store.get('items', []);
    const due = items.filter((i) => i.at <= Date.now());
    if (!due.length) return;
    store.set('items', items.filter((i) => i.at > Date.now()));
    for (const i of due) {
        const late = Date.now() - i.at > 5 * 60_000 ? '（LumaMaid 离线期间错过，补发）' : '';
        const message =
            i.kind === 'sendat'
                ? [seg.text(i.text)]
                : [...(i.group_id ? [seg.at(i.owner), seg.text(' ')] : []), seg.text(`⏰ 提醒: ${i.text}${late}`)];
        try {
            app.markOutgoing(i.chat, message);
            if (i.group_id) await app.bot.call('send_group_msg', { group_id: i.group_id, message });
            else await app.bot.call('send_private_msg', { user_id: i.user_id, message });
        } catch (error) {
            app.log.error(`[remind] #${i.id} 发送失败: ${error.message}`);
        }
    }
}

export default definePlugin({
    name: 'remind',
    description: '提醒与定时消息',
    setup(app) {
        clearInterval(timer);
        timer = setInterval(() => tick(app).catch((e) => app.log.error(`[remind] ${e.message}`)), 10_000);
        timer.unref();
    },
    teardown() {
        clearInterval(timer);
    },
    commands: [
        {
            name: 'remind',
            aliases: ['提醒', 'timer'],
            usage: '<10m | 2h30m | 18:30 | 明天8:00> <内容>  |  list  |  del <编号>',
            description: '到时间 @你 提醒',
            run: schedule('remind'),
        },
        {
            name: 'sendat',
            aliases: ['定时'],
            usage: '<时长 | 时间> <内容>  |  list  |  del <编号>',
            description: '到时间以本账号发送一条消息',
            run: schedule('sendat'),
        },
    ],
});
