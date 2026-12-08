// 祖安人: sharp, sarcastic roasts for friendly banter (no slurs, no sexual content, no insulting
// anyone's family), plus the opposite: 彩虹屁. Add your own lines with ,zuan add.
//   ,zuan            随机一句
//   ,zuan @某人       怼他（也可以回复他的消息）
//   ,kua @某人        夸他
import { definePlugin, pick, seg } from '../src/api.mjs';

const ROASTS = [
    '{name}，你的发言让我对人类的下限有了新的认识。',
    '{name}，你这脑回路是用曲别针掰出来的吧，绕了半天还是直的。',
    '建议{name}把脑子捐给科学，毕竟全新未使用的不多见。',
    '{name}说话之前能不能先加载一下，别老是 404。',
    '{name}，你的存在完美解释了为什么说明书上要写"请勿食用"。',
    '和{name}讲道理，就像给鱼讲自行车怎么骑。',
    '{name}，你是我见过最努力证明"无知者无畏"的人。',
    '我不是针对谁，我是说在座的{name}，你是真的菜。',
    '{name}这操作，对面看了都想给你点个赞，夸你人好。',
    '{name}，你的智商要是能充值，我第一个给你打钱。',
    '{name}，你打字这么快，是脑子跟不上手吗？',
    '{name}，WiFi 信号都比你有存在感。',
    '{name}的观点像天气预报，听听就行，千万别当真。',
    '{name}，你这水平要是去当反面教材，教科书都得加印。',
    '{name}，我本来想骂你，想了想还是算了，毕竟你已经很努力地在丢人了。',
    '{name}，你就像 IE 浏览器：反应慢，还总觉得自己没问题。',
    '{name}的发言自带降智光环，路过的都得掉十点智力。',
    '{name}，你这个逻辑，诺贝尔都得托梦来问你是怎么想出来的。',
    '劝{name}多喝热水，少说话，对身体好，对大家也好。',
    '{name}，你的段位和你的自信成反比，这也算一种天赋。',
    '{name}，你不是一无是处，至少你让大家明白了什么叫一无是处。',
    '{name}，下次发言之前先在脑子里跑一遍单元测试。',
    '{name}的人生就像没保存的文档，突然就没了，还没人在意。',
    '{name}，我建议你去申请个吉尼斯：最长时间不靠谱纪录保持者。',
    '{name}这波啊，这波是肉蛋冲击，把自己冲没了。',
    '跟{name}吵架赢了也不光彩，输了更丢人，所以我选择笑。',
    '{name}，你的脸皮厚度，可以拿去做防弹衣了。',
    '{name}，一天天的戏比电视剧都多，也没见你领片酬。',
    '{name}，你要是能把嘴上的功夫用在正事上，早就财富自由了。',
    '{name}，别人是滥竽充数，你是连竽都没有。',
    '{name}，你的发言我反复看了三遍，确认了，确实没有内容。',
    '{name}这种人，属于看说明书都能看出歧义的那种。',
    '{name}，你可真是个人才，人才市场都不收的那种。',
    '{name}，我手机的自动纠错都比你会说话。',
    '{name}，你的努力我都看在眼里，可惜结果不在。',
    '{name}，说你菜吧，你还不服；说你不菜吧，我又不能撒谎。',
];

const PRAISES = [
    '{name}一说话，群里的平均智商都上来了。',
    '{name}是我见过最会聊天的人，没有之一。',
    '有{name}在的群，连空气都是甜的。',
    '{name}的审美，建议直接申请非物质文化遗产。',
    '{name}这么优秀，让别人怎么活？',
    '{name}，你是人间理想，是群聊的光。',
    '{name}随手一句话，都够我抄进座右铭。',
    '{name}不仅长得好看，说话还好听，我愿称之为六边形战士。',
    '{name}你知道吗，你笑起来连 WiFi 都满格了。',
    '{name}的技术，大佬看了都要喊一声师傅。',
    '{name}的存在，就是对"靠谱"二字最好的解释。',
    '认识{name}，是我今年做过最正确的事。',
];

async function targetName(ctx) {
    const uid = await ctx.target();
    if (!uid) return null;
    if (ctx.isGroup) {
        const m = await ctx.call('get_group_member_info', { group_id: ctx.groupId, user_id: uid }).catch(() => null);
        if (m) return { uid, name: m.card || m.nickname || String(uid) };
    }
    return { uid, name: String(uid) };
}

/** Fills a template: the first {name} becomes an @ of the target, later ones their name. */
export function render(template, target, fallbackName) {
    if (!target) return [seg.text(template.replaceAll('{name}', fallbackName))];
    const [before, ...rest] = template.split('{name}');
    const after = rest.join(target.name);
    return [...(before ? [seg.text(before)] : []), seg.at(target.uid), ...(after ? [seg.text(after)] : [])];
}

async function say(ctx, pool, fallbackName) {
    const target = await targetName(ctx);
    return ctx.edit(render(pick(pool), target, fallbackName));
}

export default definePlugin({
    name: 'zuan',
    description: '祖安人：文明嘴臭 / 彩虹屁',
    commands: [
        {
            name: 'zuan',
            aliases: ['祖安', 'roast', 'diss', '骂'],
            usage: '[@/回复/QQ]  |  add <语录，用 {name} 代表对方>  |  list  |  del <序号>',
            description: '随机来一句祖安语录，指定对象就冲他去',
            run: async (ctx) => {
                const custom = ctx.store.get('custom', []);
                const sub = ctx.args[0];
                if (sub === 'add') {
                    const text = ctx.rest.replace(/^\S+\s*/, '');
                    if (!text) ctx.usage();
                    custom.push(text.includes('{name}') ? text : `{name}，${text}`);
                    ctx.store.set('custom', custom);
                    return ctx.edit(`已加入自定义语录 #${custom.length}`, { ttl: 10 });
                }
                if (sub === 'list') {
                    return ctx.edit(custom.length ? custom.map((t, i) => `${i + 1}. ${t}`).join('\n') : '还没有自定义语录', { ttl: 60 });
                }
                if (sub === 'del') {
                    const i = Number(ctx.args[1]) - 1;
                    if (!custom[i]) ctx.usage('序号见 ,zuan list');
                    custom.splice(i, 1);
                    ctx.store.set('custom', custom);
                    return ctx.edit(`已删除 #${i + 1}`, { ttl: 10 });
                }
                return say(ctx, [...ROASTS, ...custom], '某些人');
            },
        },
        {
            name: 'kua',
            aliases: ['夸', 'praise', '彩虹屁'],
            usage: '[@/回复/QQ]',
            description: '彩虹屁，夸人',
            run: (ctx) => say(ctx, PRAISES, '你'),
        },
    ],
});
