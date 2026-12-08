// sh / eval. These run code on this computer, so they only exist when config.json has
// "unsafe": true, and only owners can use them.
import { exec } from 'node:child_process';
import util from 'node:util';
import { seg } from '../message.mjs';

const MAX_OUT = 3000;

function clip(text) {
    const t = String(text).trimEnd();
    return t.length > MAX_OUT ? `${t.slice(0, MAX_OUT)}\n…(共 ${t.length} 字，已截断)` : t || '(无输出)';
}

export default (app) => ({
    name: 'dev',
    description: app.config.unsafe ? 'sh / eval（unsafe 已开启）' : 'sh / eval（config.unsafe 未开启，已停用）',
    commands: app.config.unsafe
        ? [
              {
                  name: 'sh',
                  aliases: ['shell', 'cmd'],
                  usage: '<命令>',
                  description: '在本机执行命令（Windows 下为 PowerShell），60 秒超时',
                  permission: 'owner',
                  run: async (ctx) => {
                      if (!ctx.rest) ctx.usage();
                      const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
                      const cmd =
                          process.platform === 'win32'
                              ? `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${ctx.rest}`
                              : ctx.rest;
                      const out = await new Promise((resolve) => {
                          exec(cmd, { shell, timeout: 60_000, maxBuffer: 4 << 20, windowsHide: true, encoding: 'utf8' },
                              (error, stdout, stderr) => {
                                  const code = error ? (error.killed ? '超时被终止' : `退出码 ${error.code}`) : '';
                                  resolve([stdout, stderr, code].filter(Boolean).join('\n'));
                              });
                      });
                      await ctx.edit([seg.text(`$ ${ctx.rest}\n${clip(out)}`)]);
                  },
              },
              {
                  name: 'eval',
                  aliases: ['js'],
                  usage: '<JavaScript>',
                  description: '执行 JS，可用 ctx / app / bot / call()，支持 await',
                  permission: 'owner',
                  run: async (ctx) => {
                      if (!ctx.rest) ctx.usage();
                      const AsyncFunction = (async () => {}).constructor;
                      const body = /^\s*(const|let|var|for|if|while|await\s+\w+\s*=|return)\b|;/.test(ctx.rest)
                          ? ctx.rest
                          : `return (${ctx.rest});`;
                      let result;
                      try {
                          const fn = new AsyncFunction('ctx', 'app', 'bot', 'call', 'require', body);
                          result = await fn(ctx, ctx.app, ctx.bot, (a, p) => ctx.call(a, p), (m) => import(m));
                      } catch (error) {
                          result = error;
                      }
                      const text = typeof result === 'string' ? result : util.inspect(result, { depth: 3 });
                      await ctx.edit(clip(text));
                  },
              },
          ]
        : [],
});
