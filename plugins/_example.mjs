// 用户脚本模板。文件名以 _ 开头的不会被加载：复制一份去掉下划线（如 hello.mjs），然后发 ,reload。
import { definePlugin, fetchJson, seg } from '../src/api.mjs';

export default definePlugin({
    name: 'hello',
    description: '示例插件',

    // 可选：插件启用/重载时调用；适合开定时器。teardown 里要清掉。
    setup(app) {},
    teardown(app) {},

    commands: [
        {
            name: 'hello', // ,hello
            aliases: ['hi'], // ,hi 也行
            usage: '[名字]', // ,help hello 时显示
            description: '打个招呼',
            permission: 'sudo', // owner | sudo | everyone（默认 sudo）
            scope: 'any', // any | group | private
            async run(ctx) {
                // ctx.args   参数数组        ctx.rest  命令后的原文
                // ctx.isGroup / ctx.groupId / ctx.userId / ctx.selfId / ctx.messageId
                // ctx.fromSelf  是否本账号发的   ctx.level  owner/sudo/everyone
                // await ctx.replied()  被回复的消息   await ctx.target()  @/回复/QQ 号指向的人
                // ctx.store.get/set   持久化到 data/hello.json
                // ctx.call(action, params)  调任意 OneBot 动作
                // ctx.edit(msg, { ttl })  PagerMaid 式输出；ctx.reply / ctx.send 普通发送
                // ctx.usage('说明')  抛出用法错误
                const name = ctx.rest || '世界';
                await ctx.edit([seg.text(`你好，${name}！`), seg.face(14)]);
            },
        },
    ],

    // 可选：每条消息（包括别人的）都会经过这里
    async onMessage(ctx) {},

    // 可选：非消息事件（入群、戳一戳、撤回通知等）
    async onEvent(event, app) {},
});
