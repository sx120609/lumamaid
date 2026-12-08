// Core: receives OneBot events, decides who may run what, parses ",cmd args" and dispatches.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Context, UsageError } from './context.mjs';
import { plainText, splitArgs, toSegments } from './message.mjs';
import { PluginManager } from './plugins.mjs';
import { JsonStore } from './store.mjs';

export const RANK = { everyone: 0, sudo: 1, owner: 2 };
const ECHO_WINDOW_MS = 15_000;
// Group members using public commands: each person may run the same command once per this many
// seconds, so nobody can make the account spam a chat. A command can set its own `cooldown`
// (seconds, 0 = none), e.g. games where people answer quickly.
const PUBLIC_COOLDOWN_S = 3;

export class LumaMaid {
    constructor({ root, config, bot, log = console }) {
        this.root = root;
        this.config = config;
        this.bot = bot;
        this.log = log;
        this.dataDir = config.name ? path.resolve(root, 'data', config.name) : path.resolve(root, 'data');
        this.coreStore = new JsonStore(this.dataDir, '_core');
        this.stores = new Map();
        const builtinDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'builtin');
        this.plugins = new PluginManager(this, builtinDir);
        this.selfId = 0;
        this.nickname = '';
        this.startedAt = Date.now();
        this.recentIds = new Map(); // message_id -> expiry, for outputs we sent
        this.recentTexts = []; // { key, text, expires }
        this.stats = { commands: 0, errors: 0 };
        this.publicLast = new Map(); // `${chat}:${user}` -> last public command time
    }

    storeFor(name) {
        if (!this.stores.has(name)) {
            this.stores.set(name, new JsonStore(this.dataDir, name));
        }
        return this.stores.get(name);
    }

    async start() {
        this.bot.on('event', (event) => {
            this.handle(event).catch((error) => this.log.error(`[core] 处理事件出错: ${error.stack}`));
        });
        await this.bot.connect();
        await this.#refreshLogin();
        this.bot.on('open', () => this.#refreshLogin()); // after reconnects
        await this.plugins.loadAll();
    }

    async #refreshLogin() {
        try {
            const info = await this.bot.call('get_login_info');
            this.selfId = Number(info.user_id);
            this.nickname = info.nickname;
            this.log.info(`[core] 当前账号 ${this.nickname} (${this.selfId})`);
        } catch (error) {
            this.log.warn(`[core] get_login_info 失败: ${error.message}`);
        }
    }

    owners() {
        return new Set([...this.config.owners, ...this.coreStore.get('owners', [])].map(Number));
    }

    sudoers() {
        return new Set([...this.config.sudo, ...this.coreStore.get('sudo', [])].map(Number));
    }

    /**
     * Effective permission of a command: the owner can open more commands to everyone
     * (,public cmd add) or close default-public ones (,public cmd del).
     */
    permissionFor(cmd) {
        if (cmd.permission === 'owner') return 'owner';
        if (this.coreStore.get('publicCommands', []).includes(cmd.name)) return 'everyone';
        if (this.coreStore.get('closedCommands', []).includes(cmd.name)) return 'sudo';
        return cmd.permission;
    }

    isPublic(chatKey) {
        const list = this.coreStore.get('publicChats', []);
        return list.includes('*') || list.includes(chatKey);
    }

    permissionOf(event) {
        const uid = Number(event.user_id);
        const fromSelf = event.post_type === 'message_sent' || (this.selfId && uid === this.selfId);
        if ((fromSelf && this.config.selfIsOwner) || this.owners().has(uid)) {
            return 'owner';
        }
        if (fromSelf || this.sudoers().has(uid)) {
            return 'sudo';
        }
        return 'everyone';
    }

    /** Returns { prefix, name, rest, args } when the message is a command, else null. */
    parse(segments) {
        const text = plainText(segments).replace(/^\s+/, '');
        const prefixes = [...this.config.prefixes].sort((a, b) => b.length - a.length);
        const prefix = prefixes.find((p) => text.startsWith(p));
        if (prefix === undefined) {
            return null;
        }
        const body = text.slice(prefix.length);
        const m = body.match(/^([^\s]+)([\s\S]*)$/);
        if (!m) {
            return null;
        }
        const rest = m[2].trim();
        return { prefix, name: m[1].toLowerCase(), rest, args: splitArgs(rest) };
    }

    // --- loop protection: our own outputs come back as message_sent events ---------------------

    markOutgoing(chatKey, segments, messageId = null) {
        const now = Date.now();
        if (messageId != null) {
            this.recentIds.set(Number(messageId), now + ECHO_WINDOW_MS);
            return;
        }
        const text = plainText(toSegments(segments)).trim();
        if (text) {
            this.recentTexts.push({ key: chatKey, text, expires: now + ECHO_WINDOW_MS });
        }
    }

    isOwnEcho(event, chatKey) {
        const now = Date.now();
        for (const [id, exp] of this.recentIds) {
            if (exp < now) this.recentIds.delete(id);
        }
        this.recentTexts = this.recentTexts.filter((t) => t.expires >= now);
        if (this.recentIds.has(Number(event.message_id))) {
            return true;
        }
        const text = plainText(event.message ?? []).trim();
        const i = this.recentTexts.findIndex((t) => t.key === chatKey && t.text === text);
        if (i >= 0) {
            this.recentTexts.splice(i, 1);
            return true;
        }
        return false;
    }

    // --- dispatch -------------------------------------------------------------------------------

    async handle(event) {
        const isMessage = event.post_type === 'message' || event.post_type === 'message_sent';
        if (!isMessage) {
            await this.#emitEvent(event);
            return;
        }
        if (!Array.isArray(event.message)) {
            return; // only the "array" messageFormat is supported
        }
        const probe = new Context(this, event);
        if (probe.fromSelf && this.isOwnEcho(event, probe.chatKey)) {
            return;
        }
        await this.#emitMessage(probe);

        const parsed = this.parse(event.message);
        if (!parsed) {
            return;
        }
        const found = this.plugins.find(parsed.name);
        if (!found) {
            return; // not ours; another bot may own this prefix
        }
        const { cmd, plugin } = found;
        const level = this.permissionOf(event);
        const ctx = new Context(this, event, { ...parsed, command: cmd, plugin, level });

        const required = this.permissionFor(cmd);
        if (RANK[level] < RANK[required]) {
            if (level !== 'everyone') {
                await ctx.reply(`⛔ ${parsed.name} 需要 ${required} 权限`).catch(() => {});
            }
            return;
        }
        // On a personal account, "everyone" commands only answer strangers in chats the owner
        // opened with ,public on — otherwise any group member could make the account talk.
        if (level === 'everyone') {
            if (!this.isPublic(ctx.chatKey)) return;
            const key = `${ctx.chatKey}:${ctx.userId}:${cmd.name}`;
            const now = Date.now();
            if (now - (this.publicLast.get(key) ?? 0) < (cmd.cooldown ?? PUBLIC_COOLDOWN_S) * 1000) return;
            this.publicLast.set(key, now);
            if (this.publicLast.size > 5000) this.publicLast.clear();
        }
        const where = ctx.isGroup ? `群 ${ctx.groupId}` : `私聊 ${ctx.peerId}`;
        this.log.info(`[cmd] ${ctx.userId}(${level}) @ ${where}: ${parsed.prefix}${parsed.name} ${parsed.rest}`);
        this.stats.commands++;
        try {
            if (cmd.scope === 'group' && !ctx.isGroup) throw new UsageError('这个命令只能在群里用');
            if (cmd.scope === 'private' && ctx.isGroup) throw new UsageError('这个命令只能在私聊里用');
            await cmd.run(ctx);
        } catch (error) {
            await this.#reportError(ctx, error);
        }
    }

    async #reportError(ctx, error) {
        const { name, prefix, command } = ctx;
        let text;
        if (error instanceof UsageError) {
            text = [error.message, command.usage && `用法: ${prefix}${name} ${command.usage}`]
                .filter(Boolean)
                .join('\n');
        } else {
            this.stats.errors++;
            this.log.error(`[cmd] ${name} 出错: ${error.stack ?? error.message}`);
            text = `❌ ${name} 出错: ${error.message}`;
        }
        try {
            await ctx.edit(text, { ttl: error instanceof UsageError ? 30 : 0 });
        } catch (sendError) {
            this.log.error(`[cmd] 连错误信息都发不出去: ${sendError.message}`);
        }
    }

    async #emitMessage(probe) {
        for (const plugin of this.plugins.listeners()) {
            if (!plugin.onMessage) continue;
            try {
                // Each plugin gets its own context so ctx.store is that plugin's store.
                const ctx = new Context(this, probe.event, { plugin, level: this.permissionOf(probe.event) });
                await plugin.onMessage(ctx);
            } catch (error) {
                this.log.error(`[plugins] ${plugin.name}.onMessage 出错: ${error.stack}`);
            }
        }
    }

    async #emitEvent(event) {
        for (const plugin of this.plugins.listeners()) {
            if (!plugin.onEvent) continue;
            try {
                await plugin.onEvent(event, this);
            } catch (error) {
                this.log.error(`[plugins] ${plugin.name}.onEvent 出错: ${error.stack}`);
            }
        }
    }

    stop() {
        for (const plugin of this.plugins.plugins.values()) {
            if (this.plugins.isEnabled(plugin.name)) {
                try {
                    plugin.teardown?.(this);
                } catch {
                    /* shutting down anyway */
                }
            }
        }
        this.coreStore.flush();
        for (const s of this.stores.values()) s.flush();
        this.bot.close();
    }
}
