// Minimal OneBot v11 forward-WebSocket client (Universal role). Zero dependencies: uses the WebSocket
// built into Node 22+. Responses are matched by `echo`; packets without one are events.
import { EventEmitter } from 'node:events';

export class OneBotError extends Error {
    constructor(action, response) {
        const wording = response?.wording || response?.message || response?.msg || 'failed';
        super(`${action}: ${wording} (retcode ${response?.retcode})`);
        this.name = 'OneBotError';
        this.action = action;
        this.retcode = response?.retcode;
        this.wording = wording;
    }
}

export class OneBotClient extends EventEmitter {
    #ws = null;
    #pending = new Map();
    #seq = 0;
    #closed = false;
    #reconnectTimer = null;

    constructor({ url, accessToken = '', reconnectMs = 3000, timeoutMs = 30_000, logger = console }) {
        super();
        this.url = url;
        this.accessToken = accessToken;
        this.reconnectMs = reconnectMs;
        this.timeoutMs = timeoutMs;
        this.log = logger;
        this.connected = false;
    }

    /** Resolves on the first successful open; afterwards reconnects on its own. */
    connect() {
        this.#closed = false;
        return new Promise((resolve) => {
            this.once('open', resolve);
            this.#open();
        });
    }

    #open() {
        const target = new URL(this.url);
        if (this.accessToken) {
            target.searchParams.set('access_token', this.accessToken);
        }
        let ws;
        try {
            ws = new WebSocket(target);
        } catch (error) {
            this.log.error(`[onebot] 无法创建连接: ${error.message}`);
            this.#scheduleReconnect();
            return;
        }
        this.#ws = ws;
        ws.addEventListener('open', () => {
            this.connected = true;
            this.log.info(`[onebot] 已连接 ${this.url}`);
            this.emit('open');
        });
        ws.addEventListener('message', (msg) => this.#onPacket(msg.data));
        ws.addEventListener('close', (ev) => {
            const wasConnected = this.connected;
            this.connected = false;
            this.#rejectAll(new Error('connection closed'));
            if (wasConnected) {
                this.log.warn(`[onebot] 连接断开 (code ${ev.code})`);
                this.emit('close');
            }
            this.#scheduleReconnect();
        });
        ws.addEventListener('error', () => {
            if (!this.connected) {
                this.log.warn(`[onebot] 连接 ${this.url} 失败，${this.reconnectMs / 1000}s 后重试`);
            }
        });
    }

    #scheduleReconnect() {
        if (this.#closed || this.#reconnectTimer) {
            return;
        }
        this.#reconnectTimer = setTimeout(() => {
            this.#reconnectTimer = null;
            this.#open();
        }, this.reconnectMs);
    }

    #onPacket(raw) {
        let packet;
        try {
            packet = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
        } catch {
            this.log.warn('[onebot] 收到无法解析的数据包');
            return;
        }
        if (packet.echo !== undefined && this.#pending.has(packet.echo)) {
            const { resolve, reject, action, timer } = this.#pending.get(packet.echo);
            this.#pending.delete(packet.echo);
            clearTimeout(timer);
            if (packet.status === 'failed' || (packet.retcode !== undefined && packet.retcode !== 0)) {
                reject(new OneBotError(action, packet));
            } else {
                resolve(packet.data ?? null);
            }
            return;
        }
        if (packet.post_type) {
            this.emit('event', packet);
        }
    }

    #rejectAll(error) {
        for (const { reject, timer } of this.#pending.values()) {
            clearTimeout(timer);
            reject(error);
        }
        this.#pending.clear();
    }

    /** Calls a OneBot action and returns its `data`; throws OneBotError on failure. */
    call(action, params = {}, { timeoutMs = this.timeoutMs } = {}) {
        if (!this.connected || !this.#ws) {
            return Promise.reject(new Error(`${action}: 未连接到 SnowLuma`));
        }
        const echo = `lm-${Date.now().toString(36)}-${++this.#seq}`;
        return new Promise((resolve, reject) => {
            const timer =
                timeoutMs > 0
                    ? setTimeout(() => {
                          this.#pending.delete(echo);
                          reject(new Error(`${action}: 超时 (${timeoutMs}ms)`));
                      }, timeoutMs)
                    : null;
            this.#pending.set(echo, { resolve, reject, action, timer });
            this.#ws.send(JSON.stringify({ action, params, echo }));
        });
    }

    close() {
        this.#closed = true;
        clearTimeout(this.#reconnectTimer);
        this.#ws?.close();
    }
}
