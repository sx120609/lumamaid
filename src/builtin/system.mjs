// help / ping / status / reload / plugin management / sudo list.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatDuration } from '../message.mjs';

const P = (ctx) => ctx.config.prefixes[0];
const RANK = { everyone: 0, sudo: 1, owner: 2 };
const canUse = (ctx, cmd) => RANK[ctx.level] >= RANK[ctx.app.permissionFor(cmd)];

/** Distinct commands currently open to everyone. */
function publicCommands(app) {
    const seen = new Set();
    for (const { cmd, plugin } of app.plugins.commands.values()) {
        if (app.plugins.isEnabled(plugin.name) && app.permissionFor(cmd) === 'everyone') seen.add(cmd.name);
    }
    return [...seen];
}

function helpAll(ctx) {
    const { plugins } = ctx.app;
    const lines = [`LumaMaid · 前缀 ${ctx.config.prefixes.join(' ')}`];
    for (const plugin of plugins.plugins.values()) {
        if (!plugins.isEnabled(plugin.name) || plugin.commands.length === 0) continue;
        const names = plugin.commands
            .filter((c) => !c.hidden && canUse(ctx, c))
            .map((c) => c.name)
            .join(' ');
        if (names) lines.push(`【${plugin.name}】${names}`);
    }
    lines.push(`${P(ctx)}help <命令> 查看用法`);
    return lines.join('\n');
}

function helpOne(ctx, name) {
    const found = ctx.app.plugins.find(name);
    if (!found || !canUse(ctx, found.cmd)) return `没有命令 ${name}`;
    const { cmd, plugin } = found;
    const lines = [`${P(ctx)}${cmd.name} ${cmd.usage}`.trim()];
    if (cmd.description) lines.push(cmd.description);
    if (cmd.aliases.length) lines.push(`别名: ${cmd.aliases.join(' ')}`);
    lines.push(`插件: ${plugin.name} · 权限: ${ctx.app.permissionFor(cmd)}${cmd.scope !== 'any' ? ` · 仅${cmd.scope === 'group' ? '群聊' : '私聊'}` : ''}`);
    return lines.join('\n');
}

async function editList(ctx, key, add) {
    const store = ctx.app.coreStore;
    const sub = (ctx.args[0] ?? 'list').toLowerCase();
    if (sub === 'list' || sub === 'ls') {
        const fromConfig = new Set(ctx.config[key]);
        const all = key === 'sudo' ? ctx.app.sudoers() : ctx.app.owners();
        if (all.size === 0) return ctx.edit(`${key} 列表为空`);
        return ctx.edit(
            `${key} 列表:\n` + [...all].map((id) => `${id}${fromConfig.has(id) ? ' (config.json)' : ''}`).join('\n'),
        );
    }
    if (!['add', 'rm', 'del', 'remove'].includes(sub)) ctx.usage();
    ctx.args.shift();
    const target = await ctx.target();
    if (!target) ctx.usage('要指定用户: @他、回复他的消息或写 QQ 号');
    const list = new Set(store.get(key, []).map(Number));
    if (sub === 'add') {
        list.add(target);
    } else {
        if (ctx.config[key].includes(target)) {
            return ctx.edit(`${target} 写在 config.json 里，请在那里删除`);
        }
        list.delete(target);
    }
    store.set(key, [...list]);
    return ctx.edit(`${sub === 'add' ? '已添加' : '已移除'} ${key}: ${target}`);
}

export default {
    name: 'system',
    description: '核心命令',
    commands: [
        {
            name: 'help',
            aliases: ['h', '帮助'],
            usage: '[命令]',
            description: '列出命令或查看某个命令的用法（群友只看得到对他公开的命令）',
            permission: 'everyone',
            run: (ctx) => ctx.edit(ctx.args[0] ? helpOne(ctx, ctx.args[0]) : helpAll(ctx), { ttl: 120 }),
        },
        {
            name: 'ping',
            permission: 'everyone',
            description: '测一次到 SnowLuma 的往返延迟',
            run: async (ctx) => {
                const t = performance.now();
                await ctx.call('get_status');
                ctx.edit(`Pong! ${Math.round(performance.now() - t)} ms`, { ttl: 30 });
            },
        },
        {
            name: 'status',
            aliases: ['sysinfo'],
            description: '运行状态',
            run: async (ctx) => {
                const [version, status] = await Promise.all([
                    ctx.call('get_version_info').catch(() => null),
                    ctx.call('get_status').catch(() => null),
                ]);
                const mem = process.memoryUsage().rss / 1024 / 1024;
                const { plugins, stats } = ctx.app;
                ctx.edit(
                    [
                        `LumaMaid 运行中`,
                        `账号: ${ctx.app.nickname} (${ctx.app.selfId})`,
                        `SnowLuma: ${version ? `${version.app_name ?? ''} ${version.app_version ?? ''}`.trim() : '未知'}${status?.online === false ? ' · 离线' : ''}`,
                        `运行: ${formatDuration(Math.floor((Date.now() - ctx.app.startedAt) / 1000))}`,
                        `Node ${process.version} · 内存 ${mem.toFixed(1)} MB · ${os.hostname()}`,
                        `插件 ${plugins.plugins.size} · 已执行命令 ${stats.commands} · 出错 ${stats.errors}`,
                    ].join('\n'),
                    { ttl: 60 },
                );
            },
        },
        {
            name: 'reload',
            description: '重新加载全部插件（改了脚本后用）',
            permission: 'owner',
            run: async (ctx) => {
                await ctx.app.plugins.reload();
                const errs = ctx.app.plugins.errors;
                ctx.edit(
                    errs.length
                        ? `重载完成，但有 ${errs.length} 个插件出错:\n` +
                              errs.map((e) => `${e.file.split(/[\\/]/).pop()}: ${e.error.message}`).join('\n')
                        : `重载完成，${ctx.app.plugins.plugins.size} 个插件`,
                    { ttl: 30 },
                );
            },
        },
        {
            name: 'apt',
            aliases: ['plugins', 'plugin', 'pl'],
            usage: '[list | show <插件> | enable <插件> | disable <插件> | remove <插件>]',
            description: '插件管理。新插件直接放进 plugins/ 目录后 ,reload',
            permission: 'owner',
            run: async (ctx) => {
                const pm = ctx.app.plugins;
                const [sub = 'list', name] = ctx.args;
                if (sub === 'list' || sub === 'ls' || sub === 'status') {
                    const lines = [...pm.plugins.values()].map(
                        (p) =>
                            `${pm.isEnabled(p.name) ? '✅' : '⛔'} ${p.name}${p.builtin ? ' (内置)' : ''}${p.description ? ` - ${p.description}` : ''}`,
                    );
                    for (const e of pm.errors) lines.push(`❌ ${e.file.split(/[\\/]/).pop()}: ${e.error.message}`);
                    return ctx.edit(lines.join('\n'), { ttl: 90 });
                }
                if (!name) ctx.usage();
                const plugin = pm.plugins.get(name);
                if (!plugin) ctx.usage(`没有叫 ${name} 的插件`);
                if (sub === 'show' || sub === 'info') {
                    return ctx.edit(
                        [
                            `${plugin.name}${plugin.builtin ? ' (内置)' : ''} ${pm.isEnabled(name) ? '已启用' : '已禁用'}`,
                            plugin.description,
                            `命令: ${plugin.commands.map((c) => c.name).join(' ') || '无'}`,
                            `文件: ${path.relative(ctx.app.root, plugin.file)}`,
                        ]
                            .filter(Boolean)
                            .join('\n'),
                        { ttl: 60 },
                    );
                }
                if (sub === 'remove' || sub === 'rm' || sub === 'uninstall') {
                    if (plugin.builtin) ctx.usage('内置插件不能删除，可以 disable');
                    await pm.setEnabled(name, false);
                    const trash = path.join(ctx.app.root, 'plugins', '.removed');
                    fs.mkdirSync(trash, { recursive: true });
                    const isDirPlugin = path.basename(plugin.file) === 'index.mjs';
                    const src = isDirPlugin ? path.dirname(plugin.file) : plugin.file;
                    fs.renameSync(src, path.join(trash, `${Date.now()}-${path.basename(src)}`));
                    await pm.reload();
                    const list = new Set(ctx.app.coreStore.get('disabledPlugins', []));
                    list.delete(name);
                    ctx.app.coreStore.set('disabledPlugins', [...list]);
                    return ctx.edit(`${name} 已移到 plugins/.removed`, { ttl: 30 });
                }
                if (!['enable', 'disable', 'on', 'off'].includes(sub)) ctx.usage();
                const on = sub === 'enable' || sub === 'on';
                await pm.setEnabled(name, on);
                return ctx.edit(`${name} 已${on ? '启用' : '禁用'}`, { ttl: 30 });
            },
        },
        {
            name: 'alias',
            usage: '[list | set <原命令> <新名字> | del <新名字>]',
            description: '给命令起别名，例如 ,alias re 复读（两个名字顺序随意，set 可省略）',
            permission: 'owner',
            run: (ctx) => {
                const aliases = { ...ctx.app.coreStore.get('aliases', {}) };
                let [sub = 'list', from, to] = ctx.args.map((a) => a.toLowerCase());
                // Shorthand ",alias a b" = ",alias set a b".
                if (!['list', 'ls', 'set', 'add', 'del', 'rm'].includes(sub) && from) {
                    [sub, from, to] = ['set', sub, from];
                }
                // Accept both orders (PagerMaid writes the source command first): whichever of the
                // two names is an existing command is the target, the other becomes the alias.
                if ((sub === 'set' || sub === 'add') && from && to && ctx.app.plugins.find(from) && !ctx.app.plugins.find(to)) {
                    [from, to] = [to, from];
                }
                if (sub === 'list' || sub === 'ls') {
                    const lines = Object.entries(aliases).map(([k, v]) => `${k} → ${v}`);
                    return ctx.edit(lines.length ? lines.join('\n') : '还没有别名', { ttl: 60 });
                }
                if (sub === 'set' || sub === 'add') {
                    if (!from || !to) ctx.usage();
                    const target = ctx.app.plugins.find(to);
                    if (!target) ctx.usage(`没有命令 ${to}`);
                    aliases[from] = target.cmd.name;
                    ctx.app.coreStore.set('aliases', aliases);
                    return ctx.edit(`别名 ${from} → ${target.cmd.name}`, { ttl: 30 });
                }
                if (sub === 'del' || sub === 'rm') {
                    if (!from || !(from in aliases)) ctx.usage(`没有别名 ${from ?? ''}`);
                    delete aliases[from];
                    ctx.app.coreStore.set('aliases', aliases);
                    return ctx.edit(`已删除别名 ${from}`, { ttl: 30 });
                }
                ctx.usage();
            },
        },
        {
            name: 'restart',
            description: '重启 LumaMaid（需要用 start.cmd 启动才会自动拉起）',
            permission: 'owner',
            run: async (ctx) => {
                await ctx.edit('重启中…', { ttl: 10 });
                ctx.app.log.info('[core] 收到 restart');
                setTimeout(() => {
                    ctx.app.stop();
                    process.exit(75);
                }, 500);
            },
        },
        {
            name: 'sendlog',
            aliases: ['log'],
            usage: '[行数]',
            description: '发出最近的运行日志',
            permission: 'owner',
            run: (ctx) => {
                const n = Math.min(Number(ctx.args[0]) || 20, 80);
                const file = ctx.app.log.file ?? path.join(ctx.app.root, 'logs', 'lumamaid.log');
                if (!fs.existsSync(file)) return ctx.edit('还没有日志文件');
                const lines = fs.readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).slice(-n);
                return ctx.edit(lines.join('\n'), { ttl: 120 });
            },
        },
        {
            name: 'public',
            usage: '[on | off | status | list] [-g]  |  cmd [add|del <命令>...]',
            description:
                '允许本会话（-g 所有会话）的群友用公开命令（同一人同一命令 3 秒一次）。cmd add/del 增减哪些命令对群友公开',
            permission: 'owner',
            run: (ctx) => {
                const store = ctx.app.coreStore;
                if (ctx.args[0] === 'cmd') {
                    const op = ctx.args[1];
                    if (op === 'add' || op === 'del' || op === 'rm') {
                        const open = new Set(store.get('publicCommands', []));
                        const closed = new Set(store.get('closedCommands', []));
                        const done = [];
                        for (const name of ctx.args.slice(2)) {
                            const found = ctx.app.plugins.find(name);
                            if (!found) continue;
                            const { cmd } = found;
                            if (cmd.permission === 'owner') continue; // never public
                            if (op === 'add') {
                                closed.delete(cmd.name);
                                if (cmd.permission !== 'everyone') open.add(cmd.name);
                            } else {
                                open.delete(cmd.name);
                                if (cmd.permission === 'everyone') closed.add(cmd.name);
                            }
                            done.push(cmd.name);
                        }
                        if (!done.length) ctx.usage('写要公开/收回的命令名，owner 级命令不能公开');
                        store.set('publicCommands', [...open]);
                        store.set('closedCommands', [...closed]);
                        return ctx.edit(`已${op === 'add' ? '公开' : '收回'}: ${done.join(' ')}`, { ttl: 20 });
                    }
                    return ctx.edit(`对群友公开的命令:\n${publicCommands(ctx.app).join(' ')}`, { ttl: 60 });
                }
                const list = new Set(store.get('publicChats', []));
                const key = ctx.args.includes('-g') ? '*' : ctx.chatKey;
                const sub = ctx.args.find((a) => a !== '-g') ?? 'status';
                if (sub === 'on') list.add(key);
                else if (sub === 'off') list.delete(key);
                else if (sub === 'list') return ctx.edit(list.size ? [...list].join('\n') : '没有公开的会话', { ttl: 30 });
                else return ctx.edit(`本会话公开命令: ${ctx.app.isPublic(ctx.chatKey) ? '开' : '关'}`, { ttl: 15 });
                store.set('publicChats', [...list]);
                const names = publicCommands(ctx.app);
                return ctx.edit(
                    `${key === '*' ? '所有会话' : '本会话'}公开命令已${sub === 'on' ? '开启' : '关闭'}${sub === 'on' ? `: ${names.join(' ')}` : ''}`,
                    { ttl: 20 },
                );
            },
        },
        {
            name: 'sudo',
            usage: '[list | add <@/回复/QQ> | rm <@/回复/QQ>]',
            description: '管理可以使用命令的人（sudo 权限）',
            permission: 'owner',
            run: (ctx) => editList(ctx, 'sudo'),
        },
        {
            name: 'owner',
            usage: '[list | add <@/回复/QQ> | rm <@/回复/QQ>]',
            description: '管理拥有全部权限的人（owner 权限）',
            permission: 'owner',
            run: (ctx) => editList(ctx, 'owners'),
        },
    ],
};
