// 入群欢迎 / 退群提示, per group.  Placeholders: {at} {name} {qq} {group}
import { definePlugin, seg } from '../src/api.mjs';

function render(template, { userId, name, groupName }) {
    return template
        .split(/(\{at\})/)
        .filter(Boolean)
        .map((p) =>
            p === '{at}'
                ? seg.at(userId)
                : seg.text(p.replaceAll('{name}', name).replaceAll('{qq}', String(userId)).replaceAll('{group}', groupName)),
        );
}

export default definePlugin({
    name: 'welcome',
    description: '入群欢迎、退群提示',
    commands: [
        {
            name: 'welcome',
            aliases: ['欢迎'],
            usage: 'set <文本> | bye <文本> | off | show   （可用 {at} {name} {qq} {group}）',
            description: '设置本群的入群欢迎语和退群提示',
            permission: 'owner',
            scope: 'group',
            run: (ctx) => {
                const all = ctx.store.get('groups', {});
                const cfg = all[ctx.groupId] ?? {};
                const [sub] = ctx.args;
                const text = ctx.rest.replace(/^\S+\s*/, '');
                if (sub === 'set' || sub === 'bye') {
                    if (!text) ctx.usage();
                    cfg[sub === 'set' ? 'join' : 'leave'] = text;
                } else if (sub === 'off') {
                    delete all[ctx.groupId];
                    ctx.store.set('groups', all);
                    return ctx.edit('本群欢迎语已关闭', { ttl: 15 });
                } else {
                    return ctx.edit(`入群: ${cfg.join ?? '（未设置）'}\n退群: ${cfg.leave ?? '（未设置）'}`, { ttl: 30 });
                }
                all[ctx.groupId] = cfg;
                ctx.store.set('groups', all);
                return ctx.edit(`已设置${sub === 'set' ? '入群欢迎' : '退群提示'}: ${text}`, { ttl: 15 });
            },
        },
    ],

    async onEvent(event, app) {
        if (event.notice_type !== 'group_increase' && event.notice_type !== 'group_decrease') return;
        if (Number(event.user_id) === app.selfId) return;
        const cfg = app.storeFor('welcome').get('groups', {})[event.group_id];
        const template = event.notice_type === 'group_increase' ? cfg?.join : cfg?.leave;
        if (!template) return;
        let name = String(event.user_id);
        let groupName = String(event.group_id);
        try {
            const info = await app.bot.call('get_stranger_info', { user_id: event.user_id });
            name = info?.nickname || name;
            const g = await app.bot.call('get_group_info', { group_id: event.group_id });
            groupName = g?.group_name || groupName;
        } catch {
            /* names are cosmetic */
        }
        const message = render(template, { userId: event.user_id, name, groupName });
        app.markOutgoing(`g${event.group_id}`, message);
        await app.bot.call('send_group_msg', { group_id: event.group_id, message });
    },
});
