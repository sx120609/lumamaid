// Everything a user plugin may import:  import { definePlugin, seg, fetchJson } from '../src/api.mjs';
export { seg, toSegments, plainText, preview, parseDuration, formatDuration, splitArgs } from './message.mjs';
export { UsageError } from './context.mjs';
export { parseEmojis, emojiLabel, FACE_NAMES } from './emoji.mjs';

/** Identity helper so editors can see the plugin shape; plugins may also export a plain object. */
export function definePlugin(plugin) {
    return plugin;
}

const UA = 'Mozilla/5.0 (LumaMaid userbot)';

/** fetch() with a timeout and a readable error. Returns the Response. */
export async function fetchOk(url, { timeoutMs = 15_000, headers = {}, ...init } = {}) {
    let res;
    try {
        res = await fetch(url, {
            ...init,
            headers: { 'user-agent': UA, ...headers },
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        const why = error.name === 'TimeoutError' ? '超时' : error.cause?.code ?? error.message;
        throw new Error(`请求 ${new URL(url).host} 失败: ${why}`);
    }
    if (res.status === 429) {
        throw new Error(`${new URL(url).host} 请求太频繁（429），过一会儿再试`);
    }
    if (!res.ok) {
        let detail = '';
        try {
            const body = await res.text();
            detail = (JSON.parse(body).message ?? '').slice(0, 120);
        } catch {
            /* not JSON */
        }
        throw new Error(`${new URL(url).host} 返回 HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return res;
}

export async function fetchJson(url, options) {
    return (await fetchOk(url, options)).json();
}

export async function fetchText(url, options) {
    return (await fetchOk(url, options)).text();
}

export function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
}
