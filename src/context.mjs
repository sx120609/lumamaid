// The object a command handler receives. Wraps one message event plus the parsed command.
import { seg, toSegments } from './message.mjs';

export class UsageError extends Error {
    constructor(message = '') {
        super(message);
        this.name = 'UsageError';
    }
}

const QQ_RE = /^[1-9]\d{4,11}$/;

export class Context {
    #repliedCache;

    constructor(app, event, parsed = {}) {
        this.app = app;
        this.bot = app.bot;
        this.config = app.config;
        this.log = app.log;
        this.event = event;
        this.prefix = parsed.prefix ?? '';
        this.command = parsed.command ?? null; // the registered command object
        this.name = parsed.name ?? ''; // the name or alias that was typed
        this.args = parsed.args ?? [];
        this.rest = parsed.rest ?? '';
        this.level = parsed.level ?? 'everyone';
        this.plugin = parsed.plugin ?? null;

        const segments = Array.isArray(event.message) ? event.message : [];
        this.segments = segments;
        this.selfId = Number(event.self_id);
        this.messageId = event.message_id;
        this.userId = Number(event.user_id);
        this.fromSelf = event.post_type === 'message_sent' || this.userId === this.selfId;
        this.isGroup = event.message_type === 'group';
        this.groupId = this.isGroup ? Number(event.group_id) : null;
        // For a private chat, the other side: target_id on a self-sent echo, otherwise the sender.
        this.peerId = this.isGroup ? null : Number(event.target_id || event.user_id);
        this.mentions = segments
            .filter((s) => s.type === 'at' && QQ_RE.test(String(s.data?.qq)))
            .map((s) => Number(s.data.qq));
        const reply = segments.find((s) => s.type === 'reply');
        this.repliedId = reply ? Number(reply.data.id) : null;
    }

    get store() {
        return this.plugin ? this.app.storeFor(this.plugin.name) : this.app.coreStore;
    }

    get chatKey() {
        return this.isGroup ? `g${this.groupId}` : `p${this.peerId}`;
    }

    call(action, params) {
        return this.bot.call(action, params);
    }

    /** Sends a message to the chat the command came from. Returns the new message_id. */
    async send(message) {
        const segments = toSegments(message);
        if (segments.length === 0) {
            return null;
        }
        this.app.markOutgoing(this.chatKey, segments);
        let result;
        if (this.isGroup) {
            result = await this.call('send_group_msg', { group_id: this.groupId, message: segments });
        } else {
            const params = { user_id: this.peerId, message: segments };
            if (this.event.sub_type === 'group' && this.event.sender?.group_id) {
                params.group_id = this.event.sender.group_id;
            }
            result = await this.call('send_private_msg', params);
        }
        const id = result?.message_id ?? null;
        this.app.markOutgoing(this.chatKey, segments, id);
        return id;
    }

    /** Sends a message quoting the command message. */
    reply(message) {
        return this.send([seg.reply(this.messageId), ...toSegments(message)]);
    }

    /**
     * PagerMaid-style output. QQ cannot edit messages, so when the command came from the account
     * itself the command is recalled and the output sent in its place; a sudo user's command is
     * quoted instead. `ttl` (seconds) recalls the output again after that long.
     */
    async edit(message, { ttl = 0 } = {}) {
        let id;
        if (this.fromSelf && this.config.deleteCommand) {
            await this.deleteCommand();
            id = await this.send(message);
        } else {
            id = await this.reply(message);
        }
        if (ttl > 0 && id != null) {
            setTimeout(() => this.recall(id).catch(() => {}), ttl * 1000).unref?.();
        }
        return id;
    }

    /** Recalls the command message itself (only possible for own messages or as group admin). */
    async deleteCommand() {
        try {
            await this.recall(this.messageId);
            return true;
        } catch (error) {
            this.log.debug?.(`撤回命令失败: ${error.message}`);
            return false;
        }
    }

    recall(messageId) {
        return this.call('delete_msg', { message_id: Number(messageId) });
    }

    /** The message this command quotes (get_msg result), or null. */
    async replied() {
        if (this.repliedId == null) {
            return null;
        }
        this.#repliedCache ??= this.call('get_msg', { message_id: this.repliedId });
        return this.#repliedCache;
    }

    /**
     * Who the command is aimed at: an @mention, the sender of the quoted message, or a QQ number
     * in the arguments (that argument is removed from ctx.args). Returns a number or null.
     */
    async target() {
        const mention = this.mentions.find((id) => id !== this.selfId) ?? this.mentions[0];
        if (mention) {
            return mention;
        }
        const quoted = await this.replied().catch(() => null);
        if (quoted?.user_id) {
            return Number(quoted.user_id);
        }
        const idx = this.args.findIndex((a) => QQ_RE.test(a));
        if (idx >= 0) {
            const [qq] = this.args.splice(idx, 1);
            return Number(qq);
        }
        return null;
    }

    requireGroup() {
        if (!this.isGroup) {
            throw new UsageError('这个命令只能在群里用');
        }
    }

    usage(message) {
        throw new UsageError(message);
    }

    sleep(ms) {
        return new Promise((r) => setTimeout(r, ms));
    }
}
