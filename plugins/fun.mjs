// Fun text commands, in the spirit of PagerMaid's fun module: rng coin dice choose 8ball rev widen
// flip mock cowsay aaa owo.
import { definePlugin, pick } from '../src/api.mjs';

const FLIP = Object.fromEntries(
    [...'abcdefghijklmnopqrstuvwxyz0123456789.,!?\'"()[]{}<>_&'].map((c, i) => [
        c,
        [...'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz0ƖᄅƐㄣϛ9ㄥ86˙\'¡¿,„)(][}{><‾⅋'][i],
    ]),
);

const EIGHT_BALL = [
    '肯定是的', '毫无疑问', '你可以相信它', '是的', '大概率是', '看起来不错',
    '回复模糊，再试一次', '稍后再问', '现在最好别告诉你', '无法预测', '专心再问一遍',
    '别指望了', '我的回答是不', '我的消息来源说不', '前景不太好', '非常怀疑',
];

function cowsay(text, animal = 'cow') {
    const lines = text.match(/.{1,24}/gu) ?? [''];
    const width = Math.max(...lines.map((l) => [...l].length));
    const pad = (l) => l + ' '.repeat(width - [...l].length);
    const top = ` ${'_'.repeat(width + 2)}`;
    const body =
        lines.length === 1
            ? [`< ${pad(lines[0])} >`]
            : lines.map((l, i) => {
                  const [a, b] = i === 0 ? ['/', '\\'] : i === lines.length - 1 ? ['\\', '/'] : ['|', '|'];
                  return `${a} ${pad(l)} ${b}`;
              });
    const bottom = ` ${'-'.repeat(width + 2)}`;
    const art =
        animal === 'tux'
            ? ['   \\', '    \\', '        .--.', '       |o_o |', '       |:_/ |', '      //   \\ \\', '     (|     | )', "    /'\\_   _/`\\", '    \\___)=(___/']
            : ['        \\   ^__^', '         \\  (oo)\\_______', '            (__)\\       )\\/\\', '                ||----w |', '                ||     ||'];
    return [top, ...body, bottom, ...art].join('\n');
}

const text = (ctx, fallback = '') => ctx.rest || fallback;

async function sourceText(ctx) {
    if (ctx.rest) return ctx.rest;
    const quoted = await ctx.replied().catch(() => null);
    const t = (quoted?.message ?? []).filter((s) => s.type === 'text').map((s) => s.data.text).join('').trim();
    if (!t) ctx.usage('写上文字，或回复一条文字消息');
    return t;
}

export default definePlugin({
    name: 'fun',
    description: '随机数、骰子、抉择、文字变形',
    commands: [
        {
            name: 'rng',
            permission: 'everyone',
            aliases: ['random'],
            usage: '[最小] [最大]  (默认 1 100)',
            description: '随机整数',
            run: (ctx) => {
                let [a, b] = ctx.args.map(Number);
                if (!Number.isFinite(a)) [a, b] = [1, 100];
                else if (!Number.isFinite(b)) [a, b] = [1, a];
                if (a > b) [a, b] = [b, a];
                return ctx.edit(`🎲 ${Math.floor(Math.random() * (b - a + 1)) + a}  (${a}~${b})`);
            },
        },
        {
            name: 'coin',
            permission: 'everyone',
            aliases: ['硬币'],
            description: '抛硬币',
            run: (ctx) => ctx.edit(Math.random() < 0.5 ? '🪙 正面' : '🪙 反面'),
        },
        {
            name: 'dice',
            permission: 'everyone',
            aliases: ['roll'],
            usage: '[NdM，如 2d6，默认 1d6]',
            description: '掷骰子',
            run: (ctx) => {
                const m = (ctx.args[0] ?? '1d6').toLowerCase().match(/^(\d*)d(\d+)$/);
                if (!m) ctx.usage();
                const n = Math.min(Number(m[1] || 1), 50);
                const faces = Math.min(Number(m[2]), 10_000);
                if (n < 1 || faces < 2) ctx.usage();
                const rolls = Array.from({ length: n }, () => Math.floor(Math.random() * faces) + 1);
                const sum = rolls.reduce((x, y) => x + y, 0);
                return ctx.edit(`🎲 ${n}d${faces}: ${rolls.join(' + ')}${n > 1 ? ` = ${sum}` : ''}`);
            },
        },
        {
            name: 'choose',
            aliases: ['pick', '选'],
            usage: '<选项1> <选项2> ...  (也可用 还是 / | 分隔)',
            description: '帮你做选择',
            run: (ctx) => {
                const options = ctx.rest.split(/\s+|还是|\|/).map((s) => s.trim()).filter(Boolean);
                if (options.length < 2) ctx.usage('至少给两个选项');
                return ctx.edit(`🤔 选「${pick(options)}」`);
            },
        },
        {
            name: '8ball',
            permission: 'everyone',
            aliases: ['ask', '问'],
            usage: '<问题>',
            description: '魔法 8 号球',
            run: (ctx) => ctx.edit(`${ctx.rest ? `❓ ${ctx.rest}\n` : ''}🎱 ${pick(EIGHT_BALL)}`),
        },
        {
            name: 'rev',
            aliases: ['reverse'],
            usage: '<文字> 或回复',
            description: '倒序文字',
            run: async (ctx) => ctx.edit([...(await sourceText(ctx))].reverse().join('')),
        },
        {
            name: 'widen',
            usage: '<文字> 或回复',
            description: '转为全角字符',
            run: async (ctx) =>
                ctx.edit(
                    (await sourceText(ctx)).replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).replace(/ /g, '\u3000'),
                ),
        },
        {
            name: 'flip',
            usage: '<文字> 或回复',
            description: '上下颠倒文字（英文）',
            run: async (ctx) =>
                ctx.edit([...(await sourceText(ctx)).toLowerCase()].map((c) => FLIP[c] ?? c).reverse().join('')),
        },
        {
            name: 'mock',
            usage: '<文字> 或回复',
            description: 'aLtErNaTiNg CaSe',
            run: async (ctx) =>
                ctx.edit([...(await sourceText(ctx))].map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase())).join('')),
        },
        {
            name: 'cowsay',
            aliases: ['tuxsay'],
            usage: '<文字>',
            description: '让牛（或企鹅）说话',
            run: (ctx) => ctx.edit(cowsay(text(ctx, 'moo'), ctx.name === 'tuxsay' ? 'tux' : 'cow')),
        },
        {
            name: 'aaa',
            usage: '[长度]',
            description: '啊啊啊啊啊',
            run: (ctx) => ctx.edit('啊'.repeat(Math.max(1, Math.min(Number(ctx.args[0]) || 20, 200)))),
        },
        {
            name: 'owo',
            usage: '<文字> 或回复',
            description: 'OwO 化',
            run: async (ctx) => {
                const faces = ['(・`ω´・)', 'OwO', 'UwU', '>w<', '^w^', '(＊^ω^)'];
                const t = (await sourceText(ctx)).replace(/[rl]/g, 'w').replace(/[RL]/g, 'W').replace(/n([aeiou])/g, 'ny$1').replace(/[!！]+/g, ` ${pick(faces)} `);
                return ctx.edit(`${t} ${pick(faces)}`);
            },
        },
    ],
});
