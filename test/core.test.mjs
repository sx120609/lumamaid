import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LumaMaid } from '../src/app.mjs';
import { DEFAULTS } from '../src/config.mjs';
import { parseDuration, splitArgs } from '../src/message.mjs';
import { calc } from '../plugins/tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = 10000;
const OWNER = 20000;
const SUDO = 30000;
const STRANGER = 40000;
const GROUP = 5555;

class FakeBot extends EventEmitter {
    constructor() {
        super();
        this.calls = [];
        this.connected = true;
        this.nextId = 900;
        this.messages = new Map();
        this.handlers = {
            get_login_info: () => ({ user_id: SELF, nickname: 'bot' }),
            get_status: () => ({ online: true }),
            send_group_msg: () => ({ message_id: ++this.nextId }),
            send_private_msg: () => ({ message_id: ++this.nextId }),
            get_msg: ({ message_id }) => {
                if (!this.messages.has(message_id)) throw new Error('not found');
                return this.messages.get(message_id);
            },
            get_group_member_info: ({ user_id }) => ({ user_id, nickname: `n${user_id}`, card: '' }),
        };
    }
    async connect() {}
    async call(action, params = {}) {
        this.calls.push({ action, params });
        const h = this.handlers[action];
        return h ? h(params) : null;
    }
    close() {}
    of(action) {
        return this.calls.filter((c) => c.action === action);
    }
}

let seq = 100;
function groupMsg(userId, segments, extra = {}) {
    return {
        post_type: userId === SELF ? 'message_sent' : 'message',
        message_type: 'group',
        sub_type: 'normal',
        self_id: SELF,
        group_id: GROUP,
        user_id: userId,
        message_id: ++seq,
        time: Math.floor(Date.now() / 1000),
        message: typeof segments === 'string' ? [{ type: 'text', data: { text: segments } }] : segments,
        sender: { user_id: userId, nickname: `n${userId}`, role: 'member' },
        ...extra,
    };
}

async function makeApp(overrides = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lumamaid-'));
    const config = {
        ...DEFAULTS,
        owners: [OWNER],
        sudo: [SUDO],
        pluginDirs: [path.join(ROOT, 'plugins')],
        ...overrides,
    };
    const bot = new FakeBot();
    const quiet = { debug() {}, info() {}, warn() {}, error: (m) => console.error(m) };
    const app = new LumaMaid({ root, config, bot, log: quiet });
    await app.start();
    return { app, bot };
}

test('parse handles prefixes, full-width comma, reply and at segments', async () => {
    const { app } = await makeApp();
    assert.deepEqual(app.parse([{ type: 'text', data: { text: ',re 3' } }]), { prefix: ',', name: 're', rest: '3', args: ['3'] });
    assert.equal(app.parse([{ type: 'text', data: { text: '，BAN 10m' } }]).name, 'ban');
    assert.equal(app.parse([{ type: 'text', data: { text: 'hello ,re' } }]), null);
    assert.equal(app.parse([{ type: 'text', data: { text: ',' } }]), null);
    const p = app.parse([
        { type: 'reply', data: { id: '5' } },
        { type: 'at', data: { qq: '123456' } },
        { type: 'text', data: { text: ' ,ban 10m' } },
    ]);
    assert.equal(p.name, 'ban');
    assert.deepEqual(p.args, ['10m']);
    app.stop();
});

test('helpers: durations, args, calculator', () => {
    assert.equal(parseDuration('10m'), 600);
    assert.equal(parseDuration('1h30m'), 5400);
    assert.equal(parseDuration('2d'), 172800);
    assert.equal(parseDuration('5'), 300);
    assert.equal(parseDuration('10分钟'), 600);
    assert.equal(parseDuration('abc'), null);
    assert.deepEqual(splitArgs('a "b c" d'), ['a', 'b c', 'd']);
    assert.equal(calc('1+2*3'), 7);
    assert.equal(calc('2^10'), 1024);
    assert.equal(calc('-2^2'), -4);
    assert.equal(calc('(1+2)*3'), 9);
    assert.equal(calc('5!'), 120);
    assert.equal(calc('sqrt(16)+pi-pi'), 4);
    assert.throws(() => calc('1+'), /不完整/);
    assert.throws(() => calc('process.exit()'), /不认识/);
});

test('all plugins load without errors', async () => {
    const { app } = await makeApp();
    assert.deepEqual(app.plugins.errors.map((e) => `${e.file}: ${e.error.message}`), []);
    for (const name of ['help', 're', 'del', 'prune', 'dme', 'ban', 'unban', 'kick', 'sb', 'id', 'calc', 'keyword', 'remind', 'weather', 'apt', 'alias']) {
        assert.ok(app.plugins.find(name), `missing command ${name}`);
    }
    assert.equal(app.plugins.find('sh'), null, 'sh must not exist unless unsafe');
    // Two plugins claiming the same name/alias silently shadows one of them.
    const owner = new Map();
    const clashes = [];
    for (const plugin of app.plugins.plugins.values()) {
        for (const cmd of plugin.commands ?? []) {
            for (const key of [cmd.name, ...(cmd.aliases ?? [])].map((k) => k.toLowerCase())) {
                if (owner.has(key) && owner.get(key) !== plugin.name) clashes.push(`${key}: ${owner.get(key)} / ${plugin.name}`);
                owner.set(key, plugin.name);
            }
        }
    }
    assert.deepEqual(clashes, []);
    app.stop();
});

test('self command: recalls the command and sends output in its place', async () => {
    const { app, bot } = await makeApp();
    const ev = groupMsg(SELF, ',ping');
    await app.handle(ev);
    assert.equal(bot.of('get_status').length, 1);
    assert.deepEqual(bot.of('delete_msg')[0].params, { message_id: ev.message_id });
    const sent = bot.of('send_group_msg')[0].params;
    assert.equal(sent.group_id, GROUP);
    assert.match(sent.message[0].data.text, /^Pong! \d+ ms$/);
    app.stop();
});

test('strangers are ignored, sudo gets quoted replies, owner-only commands are guarded', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(STRANGER, ',ping'));
    assert.equal(bot.calls.filter((c) => c.action !== 'get_login_info').length, 0);

    const ev = groupMsg(SUDO, ',ping');
    await app.handle(ev);
    const sent = bot.of('send_group_msg')[0].params.message;
    assert.deepEqual(sent[0], { type: 'reply', data: { id: String(ev.message_id) } });
    assert.equal(bot.of('delete_msg').length, 0, 'never recalls a sudo user command');

    bot.calls = [];
    await app.handle(groupMsg(SUDO, ',reload'));
    assert.match(bot.of('send_group_msg')[0].params.message[1].data.text, /需要 owner 权限/);
    app.stop();
});

test(',ban via reply mutes the quoted sender for the given time', async () => {
    const { app, bot } = await makeApp();
    bot.messages.set(77, { message_id: 77, user_id: 123456, message: [{ type: 'text', data: { text: 'spam' } }] });
    await app.handle(groupMsg(OWNER, [{ type: 'reply', data: { id: '77' } }, { type: 'text', data: { text: ',ban 10m' } }]));
    assert.deepEqual(bot.of('set_group_ban')[0].params, { group_id: GROUP, user_id: 123456, duration: 600 });

    bot.calls = [];
    await app.handle(groupMsg(OWNER, [{ type: 'at', data: { qq: '654321' } }, { type: 'text', data: { text: ' ,ban' } }]));
    assert.deepEqual(bot.of('set_group_ban')[0].params, { group_id: GROUP, user_id: 654321, duration: 1800 });

    bot.calls = [];
    await app.handle(groupMsg(OWNER, ',unban 654321'));
    assert.deepEqual(bot.of('set_group_ban')[0].params, { group_id: GROUP, user_id: 654321, duration: 0 });
    app.stop();
});

test(',ban without a target prints usage instead of acting', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(OWNER, ',ban'));
    assert.equal(bot.of('set_group_ban').length, 0);
    assert.match(bot.of('send_group_msg')[0].params.message.at(-1).data.text, /用法: ,ban/);
    app.stop();
});

test(',re repeats a quoted command without re-running it (loop protection)', async () => {
    const { app, bot } = await makeApp();
    bot.messages.set(88, { message_id: 88, user_id: OWNER, message: [{ type: 'text', data: { text: ',ping' } }] });
    await app.handle(groupMsg(SELF, [{ type: 'reply', data: { id: '88' } }, { type: 'text', data: { text: ',re 2' } }]));
    const sends = bot.of('send_group_msg');
    assert.equal(sends.length, 2);
    assert.equal(sends[0].params.message[0].data.text, ',ping');

    // SnowLuma now echoes both sends back as message_sent; neither may trigger ,ping.
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',ping', { message_id: 901 }));
    await app.handle(groupMsg(SELF, ',ping', { message_id: 902 }));
    assert.equal(bot.of('get_status').length, 0);
    app.stop();
});

test('keyword: add a rule, then it answers other people', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',keyword add 早 早上好 {at}'));
    bot.calls = [];
    await app.handle(groupMsg(STRANGER, '大家早'));
    const msg = bot.of('send_group_msg')[0].params.message;
    assert.equal(msg[0].data.text, '早上好 ');
    assert.deepEqual(msg[1], { type: 'at', data: { qq: String(STRANGER) } });
    app.stop();
});

test('alias and sudo management persist in the core store', async () => {
    const { app } = await makeApp();
    await app.handle(groupMsg(SELF, ',alias set 复读啊 re'));
    assert.equal(app.plugins.find('复读啊').cmd.name, 're');
    await app.handle(groupMsg(SELF, ',alias hitokoto yy'));
    assert.equal(app.plugins.find('yy').cmd.name, 'hitokoto');
    await app.handle(groupMsg(SELF, ',sudo add 123123'));
    assert.ok(app.sudoers().has(123123));
    assert.equal(app.permissionOf(groupMsg(123123, 'x')), 'sudo');
    app.stop();
});

test('note saves text and sends it back; countdown and moyu answer', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',note save 地址 北京 海淀'));
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',note 地址'));
    assert.equal(bot.of('send_group_msg')[0].params.message[0].data.text, '北京 海淀');
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',moyu'));
    assert.match(bot.of('send_group_msg')[0].params.message[0].data.text, /摸鱼办[\s\S]*距离/);
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',countdown 2099-01-01 未来'));
    assert.match(bot.of('send_group_msg')[0].params.message[0].data.text, /距离未来还有 \d+ 天/);
    app.stop();
});

test('antirecall keeps a recalled message and ,recalled shows it', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',antirecall on'));
    const said = groupMsg(STRANGER, '我说了句不该说的');
    await app.handle(said);
    await app.handle({ post_type: 'notice', notice_type: 'group_recall', self_id: SELF, group_id: GROUP, user_id: STRANGER, operator_id: STRANGER, message_id: said.message_id });
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',recalled'));
    assert.match(bot.of('send_group_msg')[0].params.message[0].data.text, /我说了句不该说的/);
    app.stop();
});

test('welcome greets new members with placeholders filled', async () => {
    const { app, bot } = await makeApp();
    bot.handlers.get_stranger_info = () => ({ nickname: '小明' });
    bot.handlers.get_group_info = () => ({ group_name: '测试群' });
    await app.handle(groupMsg(SELF, ',welcome set 欢迎 {at} {name} 来到 {group}'));
    bot.calls = [];
    await app.handle({ post_type: 'notice', notice_type: 'group_increase', self_id: SELF, group_id: GROUP, user_id: 777777 });
    const msg = bot.of('send_group_msg')[0].params.message;
    assert.deepEqual(msg.map((s) => s.data.text ?? `@${s.data.qq}`), ['欢迎 ', '@777777', ' 小明 来到 测试群']);
    app.stop();
});

test('fwd forwards the quoted message to the given group', async () => {
    const { app, bot } = await makeApp();
    bot.messages.set(66, { message_id: 66, user_id: STRANGER, message: [{ type: 'text', data: { text: 'hi' } }] });
    await app.handle(groupMsg(SELF, [{ type: 'reply', data: { id: '66' } }, { type: 'text', data: { text: ',fwd 123456' } }]));
    assert.deepEqual(bot.of('forward_group_single_msg')[0].params, { message_id: 66, group_id: 123456 });
    app.stop();
});

test('everyone-commands only answer strangers in chats opened with ,public on', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(STRANGER, ',jrrp'));
    assert.equal(bot.of('send_group_msg').length, 0);
    await app.handle(groupMsg(SELF, ',public on'));
    bot.calls = [];
    await app.handle(groupMsg(STRANGER, ',jrrp'));
    assert.match(bot.of('send_group_msg')[0].params.message[1].data.text, /今日人品/);
    app.stop();
});

test('poll: start, vote, change vote, end', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',public on'));
    await app.handle(groupMsg(SELF, ',poll 吃啥 | 火锅 | 烧烤'));
    await app.handle(groupMsg(STRANGER, ',vote 1'));
    await app.handle(groupMsg(STRANGER, ',vote 2'));
    await app.handle(groupMsg(SUDO, ',vote 2'));
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',poll end'));
    const text = bot.of('send_group_msg')[0].params.message[0].data.text;
    assert.match(text, /火锅 .* 0 票/);
    assert.match(text, /烧烤 .* 2 票/);
    app.stop();
});

test('afk answers private messages once, and ends when you speak', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',afk 睡觉'));
    const dm = (uid, text) => ({ ...groupMsg(uid, text), message_type: 'private', sub_type: 'friend', group_id: undefined });
    bot.calls = [];
    await app.handle(dm(STRANGER, '在吗'));
    await app.handle(dm(STRANGER, '在吗??'));
    const sent = bot.of('send_private_msg');
    assert.equal(sent.length, 1, 'cooldown: only one auto-reply');
    assert.match(sent[0].params.message[0].data.text, /我现在不在：睡觉/);
    bot.calls = [];
    await app.handle(groupMsg(SELF, '我回来了'));
    assert.match(bot.of('send_group_msg')[0].params.message[0].data.text, /欢迎回来/);
    app.stop();
});

test('rss parser reads RSS and Atom; bili finds video ids', async () => {
    const { parseFeed } = await import('../plugins/rss.mjs');
    const rss = parseFeed('<rss><channel><title>Blog &amp; Co</title><item><title><![CDATA[Hello]]></title><link>https://a/1</link><guid>g1</guid></item></channel></rss>');
    assert.deepEqual(rss, { title: 'Blog & Co', items: [{ id: 'g1', title: 'Hello', link: 'https://a/1' }] });
    const atom = parseFeed('<feed xmlns="x"><title>A</title><entry><title>T</title><link href="https://b/2"/><id>e2</id></entry></feed>');
    assert.deepEqual(atom.items, [{ id: 'e2', title: 'T', link: 'https://b/2' }]);
    const { findVideoId } = await import('../plugins/bili.mjs');
    assert.deepEqual(await findVideoId('看这个 https://www.bilibili.com/video/BV1GJ411x7h7?p=1'), { bvid: 'BV1GJ411x7h7' });
    assert.deepEqual(await findVideoId('av170001'), { aid: '170001' });
    assert.equal(await findVideoId('nothing here'), null);
});

test('zuan @s the target where {name} goes, and custom lines are added', async () => {
    const { render } = await import('../plugins/zuan.mjs');
    assert.deepEqual(render('{name}，你好菜，{name}', { uid: 5, name: '小明' }, 'x'), [
        { type: 'at', data: { qq: '5' } },
        { type: 'text', data: { text: '，你好菜，小明' } },
    ]);
    assert.deepEqual(render('劝{name}少说话', null, '某些人'), [{ type: 'text', data: { text: '劝某些人少说话' } }]);
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, ',zuan add 测试语录'));
    bot.calls = [];
    await app.handle(groupMsg(SELF, [{ type: 'at', data: { qq: '654321' } }, { type: 'text', data: { text: ' ,zuan' } }]));
    const msg = bot.of('send_group_msg')[0].params.message;
    assert.ok(msg.some((s) => s.type === 'at' && s.data.qq === '654321'));
    app.stop();
});

test('groupmgr: todo, notice, essence list/del, react', async () => {
    const { app, bot } = await makeApp();
    bot.messages.set(77, { message_id: 77, sender: { user_id: STRANGER }, message: [{ type: 'text', data: { text: '周五交作业' } }] });
    const quote = (text) => [{ type: 'reply', data: { id: '77' } }, { type: 'text', data: { text } }];

    await app.handle(groupMsg(SELF, quote(',todo')));
    assert.deepEqual(bot.of('set_group_todo')[0].params, { group_id: GROUP, message_id: 77 });

    bot.handlers.get_group_todo_list = () => [
        { message_id: 1, text: '旧的', create_time: 100 },
        { message_id: 2, text: '新的', create_time: 200 },
    ];
    await app.handle(groupMsg(SELF, ',todo done'));
    assert.equal(bot.of('complete_group_todo')[0].params.message_id, 2, 'defaults to the newest todo');
    await app.handle(groupMsg(SELF, ',待办 cancel 2'));
    assert.equal(bot.of('cancel_group_todo')[0].params.message_id, 1);

    await app.handle(groupMsg(SELF, ',notice 明天开会\n带电脑 -pin -new'));
    const n = bot.of('_send_group_notice')[0].params;
    assert.equal(n.content, '明天开会\n带电脑');
    assert.equal(n.pinned, 1);
    assert.equal(n.send_to_new_members, true);

    bot.handlers.get_essence_msg_list = () => [
        { message_id: 11, sender_nick: 'a', operator_nick: 'x', operator_time: 100, sender_time: 90, content: [{ type: 'text', data: { text: 'old' } }] },
        { message_id: 12, sender_nick: 'b', operator_nick: 'x', operator_time: 200, sender_time: 190, content: [{ type: 'text', data: { text: 'new' } }] },
    ];
    bot.calls = [];
    await app.handle(groupMsg(SELF, ',essence list'));
    assert.match(bot.of('send_group_msg')[0].params.message[0].data.text, /1\. b: new/);
    await app.handle(groupMsg(SELF, ',精华 del 2'));
    assert.equal(bot.of('delete_essence_msg')[0].params.message_id, 11);

    await app.handle(groupMsg(SELF, quote(',react 76 66')));
    assert.deepEqual(bot.of('set_msg_emoji_like').map((c) => c.params.emoji_id), ['76', '66']);
    app.stop();
});

test('autoreact: follow someone, react to them in every group, then unfollow', async () => {
    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, `,autoreact add ${STRANGER} 66 128077`));
    assert.deepEqual(app.storeFor('autoreact').get('rules')[STRANGER].emojis, ['66', '128077']);

    bot.calls = [];
    const hello = groupMsg(STRANGER, 'hello', { group_id: 7777 });
    await app.handle(hello);
    const likes = bot.of('set_msg_emoji_like');
    assert.deepEqual(likes.map((c) => c.params.emoji_id), ['66', '128077']);
    assert.equal(likes[0].params.message_id, hello.message_id);

    bot.calls = [];
    await app.handle(groupMsg(SUDO, 'not followed'));
    assert.equal(bot.of('set_msg_emoji_like').length, 0);

    await app.handle(groupMsg(SELF, ',贴贴 del 1'));
    await app.handle(groupMsg(STRANGER, 'again', { group_id: 8888 }));
    assert.equal(bot.of('set_msg_emoji_like').length, 0);
    app.stop();
});

test('public chats: members get safe commands with a cooldown; owner can open/close more', async () => {
    const { app, bot } = await makeApp();
    const say = async (text) => {
        bot.calls = [];
        await app.handle(groupMsg(STRANGER, text));
        return bot.of('send_group_msg')[0]?.params.message;
    };
    assert.equal(await say(',calc 2*3'), undefined, 'closed chat stays silent');
    await app.handle(groupMsg(SELF, ',public on'));
    const out = await say(',calc 2*3');
    assert.ok(out.some((s) => s.type === 'text' && s.data.text.includes('= 6')));
    assert.equal(await say(',calc 1+1'), undefined, 'same command again within 3 s is ignored');
    assert.equal(await say(',rev hello'), undefined, 'text-echo commands are not public');

    const help = (await say(',help')).map((s) => s.data.text ?? '').join('');
    assert.match(help, /calc/);
    assert.doesNotMatch(help, /\bban\b|\bre\b|\brev\b/);

    await app.handle(groupMsg(SELF, ',public cmd add rev'));
    assert.ok(await say(',rev abc'));
    await app.handle(groupMsg(SELF, ',public cmd del calc rev'));
    app.publicLast.clear();
    assert.equal(await say(',calc 1+1'), undefined);
    assert.equal(await say(',rev abc'), undefined);
    await app.handle(groupMsg(SELF, ',public cmd add sh restart'));
    assert.equal(app.permissionFor(app.plugins.find('restart').cmd), 'owner', 'owner commands never open');
    app.stop();
});

test('emoji: faces from the QQ panel, emoji characters and names all become reaction ids', async () => {
    const { parseEmojis, emojiLabel } = await import('../src/emoji.mjs');
    assert.deepEqual(parseEmojis([{ type: 'face', data: { id: '179' } }], ['👍❤️', '赞', 'DOGE', '66', 'random', 'xyz']), [
        '179', '128077', '10084', '76', '179', '66', 'random',
    ]);
    assert.equal(emojiLabel('128077'), '👍');
    assert.equal(emojiLabel('76'), '[赞]');

    const { app, bot } = await makeApp();
    await app.handle(groupMsg(SELF, [
        { type: 'text', data: { text: `,tt add ${STRANGER} ` } },
        { type: 'face', data: { id: '271' } },
        { type: 'text', data: { text: ' 🔥' } },
    ]));
    assert.deepEqual(app.storeFor('autoreact').get('rules')[STRANGER].emojis, ['271', '128293']);
    bot.messages.set(77, { message_id: 77, sender: { user_id: STRANGER }, message: [] });
    bot.calls = [];
    await app.handle(groupMsg(SELF, [{ type: 'reply', data: { id: '77' } }, { type: 'text', data: { text: ',react 吃瓜 😂' } }]));
    assert.deepEqual(bot.of('set_msg_emoji_like').map((c) => c.params.emoji_id), ['271', '128514']);
    app.stop();
});

test('fun and tools commands produce output', async () => {
    const { app, bot } = await makeApp();
    for (const cmd of [',calc 1+1', ',flip hello', ',dice 2d6', ',base64 hi', ',morse sos', ',bin 0xff', ',cowsay hi', ',help', ',help ban']) {
        bot.calls = [];
        await app.handle(groupMsg(SELF, cmd));
        const out = bot.of('send_group_msg')[0]?.params.message;
        assert.ok(out?.length, `${cmd} produced no output`);
        if (cmd === ',calc 1+1') assert.equal(out[0].data.text, '1+1 = 2');
        if (cmd === ',flip hello') assert.equal(out[0].data.text, 'ollǝɥ');
        if (cmd === ',base64 hi') assert.equal(out[0].data.text, 'aGk=');
        if (cmd === ',morse sos') assert.equal(out[0].data.text, '... --- ...');
    }
    app.stop();
});
