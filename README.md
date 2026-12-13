# LumaMaid

仿 [PagerMaid](https://github.com/TeamPGM/PagerMaid-Pyro) 的 QQ 命令机器人（userbot），通过 [SnowLuma](https://github.com/SnowLuma/SnowLuma) 的 OneBot v11 接口运行。

在 QQ 里用自己的号发 `,re`、`,ban`、`,dme`、`,afk` 这类命令即可执行；`plugins/` 下的每个 `.mjs` 文件就是一个插件，改完发 `,reload` 立即生效。

- **零依赖**：只用 Node.js 22+ 自带的 WebSocket / fetch，不需要 `npm install`
- **PagerMaid 式输出**：自己发的命令会被撤回并替换成结果（QQ 不能编辑消息，所以是"撤回 + 重发"）
- **自动读取 token**：指向 SnowLuma 的 `config` 目录即可，不用复制密钥
- **多账号**：一个配置文件一个进程，数据与日志按实例隔离
- **29 个插件、250 多个命令名（含别名）**，见下文

> [!WARNING]
> 这是第三方自动化工具，与腾讯 / QQ、SnowLuma、PagerMaid 均无关联。把它挂在个人 QQ 上存在被风控或封号的风险，请自行评估。SnowLuma 不包含在本仓库中，其使用受它自己的许可证约束。

## 快速开始

1. 安装并运行 SnowLuma，让目标 QQ 账号上线。
2. 在 SnowLuma 的 `config/onebot_<QQ号>.json` 里添加一个 WebSocket 服务端，并开启 `reportSelfMessage`（否则自己发的命令收不到）：

   ```json
   {
       "name": "lumamaid",
       "accessToken": "随便生成一个长随机串",
       "messageFormat": "array",
       "reportSelfMessage": true,
       "host": "127.0.0.1",
       "port": 3001,
       "path": "/",
       "role": "Universal"
   }
   ```

3. 复制 `config.example.json` 为 `config.json`，改 `ws` 端口和 `snowlumaConfigDir`（SnowLuma 的 config 目录，可用相对路径）。
4. 启动：

   ```powershell
   .\start.cmd            # Windows，崩溃或 ,restart 后自动拉起
   node src/main.mjs      # 任意平台
   ```

5. 用这个号在任意聊天里发 `,help`。

`start.cmd` 会依次尝试环境变量 `LUMAMAID_NODE`、`..\SnowLuma\node.exe`（SnowLuma 自带的 Node）和 PATH 里的 `node`。

不想要黑框：`wscript start-hidden.vbs [配置文件]` 在后台无窗口运行（日志照常写 `logs/`），用 `stop.cmd [配置文件]` 停止。开机自启就在「启动」文件夹（`shell:startup`）放一个指向 `wscript.exe "<目录>\start-hidden.vbs" config.json` 的快捷方式。

## 权限

| 级别 | 是谁 | 能做什么 |
| --- | --- | --- |
| owner | 本账号自己发的消息（`selfIsOwner`）+ `owners` 列表 | 全部命令 |
| sudo | `sudo` 列表 | 标为 sudo 的命令（大多数） |
| everyone | 其他人 | 只在用 `,public on` 开放的会话里，只能用公开命令：查询和小游戏（`help` `calc` `kfc` `moyu` `music` `weather` `jrrp` `1a2b` `vote` `roulette`…），同一人同一命令 3 秒一次 |

在 QQ 里用 `,sudo add @某人`、`,owner add QQ号` 管理名单（存在 `data/_core.json`）。sudo 用户的命令会以引用回复的方式输出，不会撤回他们的消息。

会原样复述别人输入的命令（`rev` `flip` `cowsay` `tr` `tts`…）默认不公开，免得别人借你的号说话。用 `,public cmd` 看公开了哪些，`,public cmd add/del 命令` 增减（owner 级命令永远不公开）。插件里写 `permission: 'everyone'` 让命令默认公开，`cooldown: 0` 取消冷却。

## 命令

前缀默认是 `,` 和全角 `，`。`,help` 列出全部，`,help 命令` 看用法。需要指定对象的命令都支持 **@他 / 回复他的消息 / 直接写 QQ 号**。

### 内置

| 模块 | 命令 |
| --- | --- |
| system | `help` `ping` `status` `reload` `apt`（list/show/enable/disable/remove）`alias` `public` `restart` `sendlog` `sudo` `owner` |
| message | `re [次数]` 复读 · `del` · `prune` · `selfprune`/`dme [N]` · `yourprune @人 [N]` · `id` · `ghost` 自动已读 · `deny @人` 自动撤回某人消息 |
| admin | `ban @人 [10m/2h/1d]` · `unban` · `kick [block]` · `sb`（撤回近期消息+踢出+拉黑）· `muteall` · `banlist` · `title` · `card` · `admin` · `essence`（回复设精华，对应 pin；`essence list` / `del 序号` / `random`） |
| account | `profile` · `stats` · `like` · `poke` |
| dev | `sh`（PowerShell / sh）· `eval`（JS）——需要 `"unsafe": true`，且仅 owner |

### 插件（`plugins/`）

| 插件 | 命令 |
| --- | --- |
| afk | `afk [原因]`：离开时自动回复私聊和 @，自己一说话就结束 |
| antirecall | `antirecall on [-g]` 防撤回 · `recalled` 查看最近被撤回的消息 · `antirecall notify 目标` 实时转发 |
| autoreact | `tt add @人 [表情…]`：关注某人，他在任何群发言都自动贴表情。表情直接从 QQ 表情面板点、打 👍、或写 `赞` `doge` `比心` `random`，不用记 ID · `-g 群号` 只在某些群 · `-p 50` 概率 · `tt list/del/pause` · `tt ids` 看可用名字 |
| autorepeat | `autorepeat on 3`：3 个人发同样的话就跟着复读 |
| bili | `bili BV号/链接` 视频信息 · `bili auto on` 自动解析别人发的 B 站链接 / b23 短链 / 分享卡片 |
| daily | `hot [weibo/zhihu/bili/douyin/toutiao/baidu]` · `history` · `epic` · `rate` · `kfc` · `joke` · `answer`（优先直连各平台公开接口，失败再用 [60s API](https://github.com/vikiboss/60s)） |
| forward | `fwd 群号` 转发被回复的消息 · `shift set 目标` 自动转发本会话 · `autodel 60` 自己的消息定时撤回 |
| fun | `rng` `coin` `dice 2d6` `choose` `8ball` `rev` `widen` `flip` `mock` `cowsay` `tuxsay` `aaa` `owo` |
| games | `roulette` 俄罗斯轮盘 · `jyan` 禁言抽奖（需要管理员权限才真的禁言） |
| group-fun | `lottery` 抽奖 · `1a2b` 猜数字 · `rank` 发言排行 · `jrrp` 今日人品 · `atadmins` · `who` |
| groupmgr | `todo`（回复设群待办）· `todo list/done/cancel [序号]` · `notice 内容 [-pin -new -confirm -popup]` 发群公告 · `notice list/del` · `sign [all / auto on]` 群打卡 · `gname` 群名 · `gremark` 群备注 · `ginfo` 群信息 · `honor` 龙王/群荣誉 · `react 👍 吃瓜` 给被回复的消息贴表情 |
| keyword | `keyword add [-g] [-e\|-r] 关键词 回复`，回复里可用 `{at}` `{name}` `{qq}` |
| moyu | `moyu` 摸鱼日历 · `countdown` 倒数日 |
| music | `music 歌名` 发网易云音乐卡片 · `music -l 关键词` |
| nettools | `dns` · `tcping` · `http`（从运行机器发起） |
| note | `note save 名字 内容`（或回复一条消息）· `note 名字` |
| poll | `poll 问题 \| 选项1 \| 选项2` · `vote 序号` · `poll end` |
| quote | `quote add`（回复）· `quote` 随机语录 · `quote search` |
| remind | `remind 10m 喝水` · `remind 18:30 下班` · `sendat 明天8:00 早安` |
| rss | `rss sub 链接` · `rss list` · `rss unsub 序号`（每 10 分钟推送新文章） |
| tools | `calc` `base64` `morse` `bin` `hash` `url` `uuid` `ts` `time` `qr` `len` |
| web | `hitokoto` `weather` `ip` `tr` `ocr`（QQ 自带）`tts`（QQ 群 AI 语音）`news` `bing` `httpcat` `github` `npm` `pypi` |
| welcome | `welcome set 欢迎 {at} 来到 {group}` · `welcome bye ...` |
| zuan | `zuan [@人]` 祖安语录（文明嘴臭，不带脏字）· `kua [@人]` 彩虹屁 · `zuan add 语录` 自定义 |

不想要的插件：`,apt disable 名字`，或写进配置的 `disabledPlugins`。

## 写插件

复制 `plugins/_example.mjs` 为 `plugins/xxx.mjs`（`_` 开头的文件不会加载），然后发 `,reload`。

```js
import { definePlugin, seg } from '../src/api.mjs';

export default definePlugin({
    name: 'hello',
    commands: [
        {
            name: 'hello',
            usage: '[名字]',
            permission: 'sudo', // owner | sudo | everyone
            async run(ctx) {
                await ctx.edit(`你好，${ctx.rest || '世界'}！`);
            },
        },
    ],
    async onMessage(ctx) {}, // 可选：每条消息
    async onEvent(event, app) {}, // 可选：通知事件（入群、撤回、戳一戳…）
    setup(app) {}, // 可选：启用 / 重载时
    teardown(app) {},
});
```

`ctx` 常用成员：

- 消息：`args` `rest` `isGroup` `groupId` `userId` `selfId` `fromSelf` `level` `mentions` `segments`
- 查询：`await ctx.replied()` 被回复的消息 · `await ctx.target()` @/回复/QQ 号指向的人
- 输出：`ctx.edit(msg, { ttl })` PagerMaid 式输出（`ttl` 秒后自动撤回）· `ctx.reply()` · `ctx.send()` · `ctx.recall(id)`
- 其他：`ctx.call(action, params)` 调任意 OneBot 动作 · `ctx.store.get/set` 持久化到 `data/<插件名>.json` · `ctx.usage('说明')` 显示用法

`src/api.mjs` 还导出了 `fetchJson` `fetchText` `parseDuration` `formatDuration` `preview` `pick` 等工具。同名命令时用户插件覆盖内置命令；目录插件写成 `plugins/名字/index.mjs`。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `name` | 空 | 实例名；设置后使用 `data/<name>/` 和 `logs/<name>.log`，便于多开 |
| `ws` | `ws://127.0.0.1:3001/` | SnowLuma OneBot WebSocket 地址 |
| `accessToken` | 空 | 留空则从 `snowlumaConfigDir` 中按端口自动读取；也可用环境变量 `LUMAMAID_TOKEN` |
| `snowlumaConfigDir` | 空 | SnowLuma 的 `config` 目录 |
| `prefixes` | `[",", "，"]` | 命令前缀 |
| `owners` / `sudo` | `[]` | QQ 号列表 |
| `selfIsOwner` | `true` | 本账号发出的命令按 owner 处理 |
| `deleteCommand` | `true` | 本账号发的命令执行后撤回 |
| `pluginDirs` | `["plugins"]` | 插件目录 |
| `disabledPlugins` | `[]` | 不加载的插件名 |
| `unsafe` | `false` | 开启 `sh` / `eval`（在运行机器上执行任意代码） |
| `reMax` | `10` | `,re` 的最大次数 |
| `logLevel` | `info` | `debug` / `info` / `warn` / `error` |

### 多账号

每个账号一个配置、一个进程，例如 `config.alt.json` 写 `"name": "alt"` 和另一个端口，然后：

```powershell
.\start.cmd config.alt.json
```

`config.json` 与 `config.*.json`（除示例外）已在 `.gitignore` 中，不会被提交。

## 说明

- 群管命令需要账号是群管理员；`title`、`admin` 需要群主。
- 自己发出的结果会被 SnowLuma 以 `message_sent` 回报，LumaMaid 会识别并忽略，所以 `,re` 复读一条命令不会再次执行它。
- `github` 匿名调用每小时 60 次，可设置环境变量 `GITHUB_TOKEN`。`tr` 的非英译中走 Google 翻译。
- 摸鱼日历的农历节日表目前到 2028 年。

## 测试

```powershell
node --test
```

测试用一个假的 OneBot 连接驱动整个机器人，不需要 QQ 或 SnowLuma。

## 许可

[MIT](LICENSE)
