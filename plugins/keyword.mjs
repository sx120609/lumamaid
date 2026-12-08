// Keyword auto-reply (PagerMaid "keyword" plugin). Rules are per chat, or global with -g.
//   ,keyword add 早 早上好呀 {at}        包含"早"就回复
//   ,keyword add -e 在吗 不在             完全相等才回复
//   ,keyword add -r ^(\d+)\+(\d+)$ 你自己算   正则
// Placeholders in the reply: {at} @发送者  {name} 发送者昵称  {qq} 发送者 QQ
import { definePlugin, seg } from '../src/api.mjs';

const COOLDOWN_MS = 3000;
const lastFired = new Map();

function parseFlags(args) {
    const flags = { global: false, mode: 'contains' };
    while (args[0]?.startsWith('-')) {
        const f = args.shift();
        if (f === '-g') flags.global = true;
        else if (f === '-e') flags.mode = 'exact';
        else if (f === '-r') flags.mode = 'regex';
        else throw new Error(`不认识的选项 ${f}`);
    }
    return flags;
}

function matches(rule, text) {
    if (rule.mode === 'exact') return text === rule.key;
    if (rule.mode === 'regex') {
        try {
            return new RegExp(rule.key, 'i').test(text);
        } catch {
            return false;
        }
    }
    return text.includes(rule.key);
}

function render(reply, ctx) {
    const name = ctx.event.sender?.card || ctx.event.sender?.nickname || String(ctx.userId);
    const parts = reply.split(/(\{at\})/);
    return parts.filter(Boolean).map((p) =>
        p === '{at}' ? seg.at(ctx.userId) : seg.text(p.replaceAll('{name}', name).replaceAll('{qq}', String(ctx.userId))),
    );
}

export default definePlugin({
    name: 'keyword',
    description: '关键词自动回复',
    commands: [
        {
            name: 'keyword',
            aliases: ['kw'],
            usage: 'add [-g] [-e|-r] <关键词> <回复> | del [-g] <关键词> | list [-g]',
            description: '管理关键词回复。-g 全局，-e 完全匹配，-r 正则。回复里可用 {at} {name} {qq}',
            run: (ctx) => {
                const args = [...ctx.args];
                const sub = args.shift();
                let flags;
                try {
                    flags = parseFlags(args);
                } catch (e) {
                    ctx.usage(e.message);
                }
                const scope = flags.global ? '*' : ctx.chatKey;
                const rules = ctx.store.get('rules', {});
                const list = rules[scope] ?? [];
                if (sub === 'list' || sub === 'ls' || !sub) {
                    if (!list.length) return ctx.edit(`${flags.global ? '全局' : '本会话'}没有关键词`, { ttl: 20 });
                    return ctx.edit(list.map((r, i) => `${i + 1}. [${r.mode}] ${r.key} → ${r.reply}`).join('\n'), { ttl: 90 });
                }
                if (sub === 'add') {
                    const [key, ...rest] = args;
                    const reply = rest.join(' ');
                    if (!key || !reply) ctx.usage();
                    if (flags.mode === 'regex') {
                        try {
                            new RegExp(key);
                        } catch (e) {
                            ctx.usage(`正则写错了: ${e.message}`);
                        }
                    }
                    rules[scope] = [...list.filter((r) => r.key !== key), { key, reply, mode: flags.mode }];
                    ctx.store.set('rules', rules);
                    return ctx.edit(`已添加: ${key} → ${reply}`, { ttl: 20 });
                }
                if (sub === 'del' || sub === 'rm') {
                    const key = args[0];
                    const idx = /^\d+$/.test(key ?? '') ? Number(key) - 1 : list.findIndex((r) => r.key === key);
                    if (idx < 0 || idx >= list.length) ctx.usage(`没有关键词 ${key ?? ''}`);
                    const [removed] = list.splice(idx, 1);
                    rules[scope] = list;
                    ctx.store.set('rules', rules);
                    return ctx.edit(`已删除: ${removed.key}`, { ttl: 20 });
                }
                ctx.usage();
            },
        },
    ],

    async onMessage(ctx) {
        if (ctx.fromSelf) return;
        const text = ctx.segments.filter((s) => s.type === 'text').map((s) => s.data.text).join('').trim();
        if (!text || ctx.config.prefixes.some((p) => text.startsWith(p))) return;
        const rules = ctx.store.get('rules', {});
        const rule = [...(rules[ctx.chatKey] ?? []), ...(rules['*'] ?? [])].find((r) => matches(r, text));
        if (!rule) return;
        const key = `${ctx.chatKey}:${rule.key}`;
        if (Date.now() - (lastFired.get(key) ?? 0) < COOLDOWN_MS) return;
        lastFired.set(key, Date.now());
        await ctx.send(render(rule.reply, ctx));
    },
});
