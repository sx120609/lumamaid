// OneBot message-segment helpers shared by the core and by plugins.

export const seg = {
    text: (text) => ({ type: 'text', data: { text: String(text) } }),
    at: (qq) => ({ type: 'at', data: { qq: String(qq) } }),
    reply: (id) => ({ type: 'reply', data: { id: String(id) } }),
    face: (id) => ({ type: 'face', data: { id: String(id) } }),
    image: (file) => ({ type: 'image', data: { file: String(file) } }),
    record: (file) => ({ type: 'record', data: { file: String(file) } }),
    poke: (qq) => ({ type: 'poke', data: { qq: String(qq) } }),
};

/** Accepts a string, one segment or a segment array and returns a segment array. */
export function toSegments(message) {
    if (message == null) {
        return [];
    }
    if (typeof message === 'string' || typeof message === 'number') {
        return [seg.text(message)];
    }
    if (Array.isArray(message)) {
        return message.flatMap((m) => (typeof m === 'string' ? [seg.text(m)] : [m]));
    }
    return [message];
}

/** Joins the text segments only (at, reply, image ... are dropped). */
export function plainText(segments) {
    return toSegments(segments)
        .filter((s) => s.type === 'text')
        .map((s) => s.data?.text ?? '')
        .join('');
}

/** Short readable preview of a message, e.g. for ,id output. */
export function preview(segments, max = 40) {
    const out = toSegments(segments)
        .map((s) => {
            switch (s.type) {
                case 'text':
                    return s.data.text;
                case 'at':
                    return `@${s.data.qq}`;
                case 'reply':
                    return '';
                case 'face':
                    return '[表情]';
                case 'image':
                    return '[图片]';
                default:
                    return `[${s.type}]`;
            }
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
    return out.length > max ? `${out.slice(0, max)}…` : out;
}

const UNIT = { s: 1, m: 60, h: 3600, d: 86400 };
const UNIT_ZH = { 秒: 's', 分: 'm', 分钟: 'm', 时: 'h', 小时: 'h', 天: 'd' };

/**
 * Parses durations such as "30s", "10m", "1h30m", "2d", "10分钟", "1小时".
 * A bare number means minutes. Returns seconds, or null if the text is not a duration.
 */
export function parseDuration(text) {
    if (text == null) {
        return null;
    }
    let value = String(text).trim().toLowerCase();
    for (const [zh, en] of Object.entries(UNIT_ZH).sort((a, b) => b[0].length - a[0].length)) {
        value = value.replaceAll(zh, en);
    }
    if (/^\d+$/.test(value)) {
        return Number(value) * 60;
    }
    if (!/^(\d+[smhd])+$/.test(value)) {
        return null;
    }
    let total = 0;
    for (const [, n, u] of value.matchAll(/(\d+)([smhd])/g)) {
        total += Number(n) * UNIT[u];
    }
    return total;
}

export function formatDuration(seconds) {
    if (seconds <= 0) {
        return '0 秒';
    }
    const parts = [];
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (d) parts.push(`${d} 天`);
    if (h) parts.push(`${h} 小时`);
    if (m) parts.push(`${m} 分钟`);
    if (s) parts.push(`${s} 秒`);
    return parts.join(' ');
}

/**
 * Splits "a b 'c d' \"e f\"" into ["a","b","c d","e f"]. Quotes are optional;
 * full-width spaces count as separators.
 */
export function splitArgs(text) {
    const out = [];
    const re = /"([^"]*)"|'([^']*)'|“([^”]*)”|(\S+)/g;
    for (const m of String(text).replace(/　/g, ' ').matchAll(re)) {
        out.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
    }
    return out;
}
