// 摸鱼日历 and countdowns, computed locally (no network).
import { definePlugin } from '../src/api.mjs';

// Lunar-calendar holidays need a table; fixed-date ones are generated.
const LUNAR = {
    2026: { 春节: '2026-02-17', 清明: '2026-04-05', 端午: '2026-06-19', 中秋: '2026-09-25' },
    2027: { 春节: '2027-02-06', 清明: '2027-04-05', 端午: '2027-06-09', 中秋: '2027-09-15' },
    2028: { 春节: '2028-01-26', 清明: '2028-04-04', 端午: '2028-05-28', 中秋: '2028-10-03' },
};

function cnToday() {
    const s = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    return new Date(`${s}T00:00:00+08:00`);
}

function daysBetween(a, b) {
    return Math.round((b - a) / 86_400_000);
}

function holidays(year) {
    const fixed = { 元旦: `${year}-01-01`, 劳动节: `${year}-05-01`, 国庆: `${year}-10-01` };
    return Object.entries({ ...fixed, ...(LUNAR[year] ?? {}) }).map(([name, d]) => ({
        name,
        date: new Date(`${d}T00:00:00+08:00`),
    }));
}

export function moyu(now = cnToday()) {
    const y = now.getFullYear();
    const week = '日一二三四五六'[now.getDay()];
    const lines = [`【摸鱼办】今天是 ${y}年${now.getMonth() + 1}月${now.getDate()}日 星期${week}`];
    lines.push('工作再累，一定不要忘记摸鱼哦！有事没事起身去茶水间、去厕所、去走廊走走，钱是老板的，但命是自己的。');
    const toSat = (6 - now.getDay() + 7) % 7;
    lines.push(now.getDay() === 0 || now.getDay() === 6 ? '🎉 今天就是周末！' : `距离周末还有 ${toSat} 天`);
    const upcoming = [...holidays(y), ...holidays(y + 1)]
        .map((h) => ({ ...h, days: daysBetween(now, h.date) }))
        .filter((h) => h.days >= 0)
        .sort((a, b) => a.days - b.days)
        .slice(0, 6);
    for (const h of upcoming) lines.push(h.days === 0 ? `🎉 今天是${h.name}！` : `距离${h.name}还有 ${h.days} 天`);
    const start = new Date(`${y}-01-01T00:00:00+08:00`);
    const end = new Date(`${y + 1}-01-01T00:00:00+08:00`);
    const pct = ((now - start) / (end - start)) * 100;
    const bar = '▓'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
    lines.push(`${y} 年已过去 ${pct.toFixed(1)}%  ${bar}`);
    if (!LUNAR[y + 1]) lines.push('（农历节日表只到 2028 年，需要更新 plugins/moyu.mjs）');
    return lines.join('\n');
}

export default definePlugin({
    name: 'moyu',
    description: '摸鱼日历、倒数日',
    commands: [
        {
            name: 'moyu',
            permission: 'everyone',
            aliases: ['摸鱼'],
            description: '摸鱼日历：离周末和节假日还有几天',
            run: (ctx) => ctx.edit(moyu()),
        },
        {
            name: 'countdown',
            aliases: ['倒数', 'cd'],
            usage: '<YYYY-MM-DD 或 MM-DD> [名称]  |  add <日期> <名称>  |  del <名称>  |  list',
            description: '倒数日；add 保存后直接 ,countdown 查看全部',
            run: (ctx) => {
                const saved = ctx.store.get('days', {});
                const parse = (s) => {
                    const full = /^\d{1,2}-\d{1,2}$/.test(s) ? `${cnToday().getFullYear()}-${s}` : s;
                    const m = full?.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
                    if (!m) return null;
                    let d = new Date(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T00:00:00+08:00`);
                    if (s.length <= 5 && d < cnToday()) d = new Date(d.setFullYear(d.getFullYear() + 1));
                    return Number.isNaN(d.getTime()) ? null : d;
                };
                const show = (name, d) => {
                    const n = daysBetween(cnToday(), d);
                    return n > 0 ? `距离${name}还有 ${n} 天` : n === 0 ? `🎉 今天就是${name}` : `${name}已经过去 ${-n} 天`;
                };
                const [sub, a, ...rest] = ctx.args;
                if (sub === 'add') {
                    const d = parse(a ?? '');
                    if (!d || !rest.length) ctx.usage();
                    saved[rest.join(' ')] = a;
                    ctx.store.set('days', saved);
                    return ctx.edit(show(rest.join(' '), d), { ttl: 30 });
                }
                if (sub === 'del' || sub === 'rm') {
                    const name = [a, ...rest].join(' ');
                    if (!(name in saved)) ctx.usage(`没有「${name}」`);
                    delete saved[name];
                    ctx.store.set('days', saved);
                    return ctx.edit(`已删除 ${name}`, { ttl: 15 });
                }
                if (!sub || sub === 'list') {
                    const lines = Object.entries(saved).map(([name, s]) => show(name, parse(s)));
                    return ctx.edit(lines.length ? lines.join('\n') : '还没有保存的倒数日，用 ,countdown add 12-25 圣诞', { ttl: 60 });
                }
                const d = parse(sub);
                if (!d) ctx.usage('日期格式: 2027-02-06 或 02-06');
                return ctx.edit(show([a, ...rest].join(' ') || sub, d));
            },
        },
    ],
});
