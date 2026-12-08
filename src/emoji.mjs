// Emoji for message reactions (set_msg_emoji_like). QQ faces use their short id (1–3 digits);
// unicode emoji use the decimal code point (SnowLuma tells them apart by length).
// Users never need to know ids: they can pick a face from the QQ emoji panel, type an emoji
// like 👍, or a name like 赞 / doge.

export const FACE_NAMES = {
    得意: '4', 流泪: '5', 呲牙: '13', 微笑: '14', 可爱: '21', 拥抱: '49', 蛋糕: '53', 咖啡: '60',
    玫瑰: '63', 爱心: '66', 太阳: '74', 赞: '76', 胜利: '79', 鼓掌: '99', ok: '124', 喝彩: '144',
    doge: '179', 狗头: '179', 笑哭: '182', 点赞: '201', 捂脸: '264', 吃瓜: '271', 汪汪: '277',
    摸鱼: '285', 喵喵: '307', 崇拜: '318', 比心: '319', 庆祝: '320',
};

const PICTO = /\p{Extended_Pictographic}/u;

/** Reaction id for one emoji character (its first code point, ignoring variation selectors). */
export function unicodeId(char) {
    return String(char.codePointAt(0));
}

/**
 * Collects reaction ids from a command: QQ face segments, emoji characters, names, and raw ids.
 * `args` are the text words to look at (already stripped of things like QQ numbers or flags).
 */
export function parseEmojis(segments, args) {
    const ids = [];
    for (const s of segments ?? []) {
        if (s.type === 'face' && s.data?.id != null) ids.push(String(s.data.id));
    }
    for (const word of args) {
        const name = FACE_NAMES[word.toLowerCase()];
        if (name) ids.push(name);
        else if (/^\d{1,6}$/.test(word)) ids.push(word);
        else if (word === 'random' || word === '随机') ids.push('random');
        else for (const ch of word) if (PICTO.test(ch)) ids.push(unicodeId(ch));
    }
    return ids;
}

/** Human label for an id, for lists. */
export function emojiLabel(id) {
    if (id === 'random') return '随机';
    if (id.length > 3) return String.fromCodePoint(Number(id));
    const name = Object.keys(FACE_NAMES).find((k) => FACE_NAMES[k] === id);
    return name ? `[${name}]` : `[表情${id}]`;
}

export const EMOJI_HELP = [
    '不用记 ID，三种写法都行：',
    '① 直接从 QQ 表情面板点一个表情放进命令里',
    '② 打 emoji：👍 ❤ 😂 🔥 🎉',
    `③ 写名字：${Object.keys(FACE_NAMES).filter((k) => k !== '狗头').join(' ')}`,
    '写 random 则每次随机',
].join('\n');
