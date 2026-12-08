// Discovers, loads and hot-reloads plugins (built-in ones from src/builtin, user scripts from the
// configured plugin directories).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PERMISSIONS = new Set(['owner', 'sudo', 'everyone']);
const SCOPES = new Set(['any', 'group', 'private']);

function normalizeCommand(raw, key, pluginName) {
    const cmd = typeof raw === 'function' ? { run: raw } : { ...raw };
    cmd.name = String(cmd.name ?? key ?? '').toLowerCase();
    if (!cmd.name || /\s/.test(cmd.name)) {
        throw new Error(`插件 ${pluginName} 有一个命令名为空或带空格`);
    }
    if (typeof cmd.run !== 'function') {
        throw new Error(`命令 ${cmd.name} 缺少 run(ctx)`);
    }
    cmd.aliases = (cmd.aliases ?? []).map((a) => String(a).toLowerCase());
    cmd.description ??= '';
    cmd.usage ??= '';
    cmd.permission ??= 'sudo';
    cmd.scope ??= 'any';
    if (!PERMISSIONS.has(cmd.permission)) {
        throw new Error(`命令 ${cmd.name} 的 permission 必须是 owner/sudo/everyone`);
    }
    if (!SCOPES.has(cmd.scope)) {
        throw new Error(`命令 ${cmd.name} 的 scope 必须是 any/group/private`);
    }
    return cmd;
}

function normalizePlugin(def, file) {
    const fallback = path.basename(file).replace(/\.[cm]?js$/, '');
    const plugin = { ...def };
    plugin.name = String(plugin.name ?? fallback);
    plugin.description ??= '';
    const raw = plugin.commands ?? [];
    plugin.commands = Array.isArray(raw)
        ? raw.map((c) => normalizeCommand(c, c?.name, plugin.name))
        : Object.entries(raw).map(([k, c]) => normalizeCommand(c, k, plugin.name));
    return plugin;
}

export class PluginManager {
    constructor(app, builtinDir) {
        this.app = app;
        this.builtinDir = builtinDir;
        this.plugins = new Map();
        this.commands = new Map();
        this.errors = [];
    }

    #files() {
        const out = [];
        const scan = (dir, builtin) => {
            if (!fs.existsSync(dir)) {
                return;
            }
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name.startsWith('_') || entry.name.startsWith('.')) {
                    continue; // _foo.mjs = disabled / helper module
                }
                const full = path.join(dir, entry.name);
                if (entry.isFile() && /\.m?js$/.test(entry.name)) {
                    out.push({ file: full, builtin });
                } else if (entry.isDirectory() && fs.existsSync(path.join(full, 'index.mjs'))) {
                    out.push({ file: path.join(full, 'index.mjs'), builtin });
                }
            }
        };
        scan(this.builtinDir, true);
        for (const dir of this.app.config.pluginDirs) {
            scan(path.resolve(this.app.root, dir), false);
        }
        return out;
    }

    async loadAll() {
        this.errors = [];
        for (const { file, builtin } of this.#files()) {
            try {
                // The query string busts Node's module cache so ,reload picks up edits.
                const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}`);
                let def = mod.default ?? mod.plugin;
                if (typeof def === 'function') {
                    def = await def(this.app);
                }
                if (!def || typeof def !== 'object') {
                    throw new Error('没有 export default 插件对象');
                }
                const plugin = normalizePlugin(def, file);
                plugin.file = file;
                plugin.builtin = builtin;
                if (this.plugins.has(plugin.name)) {
                    this.app.log.warn(`[plugins] ${plugin.name} 重名，${file} 覆盖了先加载的同名插件`);
                    await this.#teardown(this.plugins.get(plugin.name));
                }
                this.plugins.set(plugin.name, plugin);
                if (this.isEnabled(plugin.name)) {
                    await plugin.setup?.(this.app);
                }
            } catch (error) {
                this.errors.push({ file, error });
                this.app.log.error(`[plugins] 加载 ${file} 失败: ${error.stack ?? error.message}`);
            }
        }
        this.#index();
        const n = [...this.plugins.values()].filter((p) => this.isEnabled(p.name)).length;
        this.app.log.info(`[plugins] 已加载 ${n} 个插件，${this.commands.size} 个命令名`);
    }

    #index() {
        this.commands.clear();
        for (const plugin of this.plugins.values()) {
            if (!this.isEnabled(plugin.name)) {
                continue;
            }
            for (const cmd of plugin.commands) {
                for (const key of [cmd.name, ...cmd.aliases]) {
                    const prev = this.commands.get(key);
                    if (prev && prev.plugin !== plugin) {
                        // User scripts win over built-ins; otherwise the later file wins.
                        if (!plugin.builtin || prev.plugin.builtin) {
                            this.app.log.warn(`[plugins] 命令 ${key}: ${plugin.name} 覆盖了 ${prev.plugin.name}`);
                        } else {
                            continue;
                        }
                    }
                    this.commands.set(key, { cmd, plugin });
                }
            }
        }
    }

    async #teardown(plugin) {
        try {
            await plugin?.teardown?.(this.app);
        } catch (error) {
            this.app.log.warn(`[plugins] ${plugin.name} teardown 出错: ${error.message}`);
        }
    }

    async reload() {
        for (const plugin of this.plugins.values()) {
            if (this.isEnabled(plugin.name)) {
                await this.#teardown(plugin);
            }
        }
        this.plugins.clear();
        await this.loadAll();
    }

    /** Resolves a typed name: user aliases (,alias) first, then command names and their aliases. */
    find(name) {
        const key = String(name).toLowerCase();
        const alias = this.app.coreStore.get('aliases', {})[key];
        if (alias && this.commands.has(alias)) {
            return this.commands.get(alias);
        }
        return this.commands.get(key) ?? null;
    }

    isEnabled(name) {
        const disabled = new Set([
            ...this.app.config.disabledPlugins,
            ...this.app.coreStore.get('disabledPlugins', []),
        ]);
        return !disabled.has(name);
    }

    async setEnabled(name, enabled) {
        const plugin = this.plugins.get(name);
        if (!plugin) {
            throw new Error(`没有叫 ${name} 的插件`);
        }
        if (plugin.name === 'system' && !enabled) {
            throw new Error('system 插件不能禁用');
        }
        const list = new Set(this.app.coreStore.get('disabledPlugins', []));
        const was = this.isEnabled(name);
        if (enabled) list.delete(name);
        else list.add(name);
        this.app.coreStore.set('disabledPlugins', [...list]);
        if (was && !enabled) await this.#teardown(plugin);
        if (!was && enabled) await plugin.setup?.(this.app);
        this.#index();
        if (enabled && !this.isEnabled(name)) {
            throw new Error(`${name} 在 config.json 的 disabledPlugins 里，需要先从那里去掉`);
        }
    }

    /** Plugins with listeners for every message / every event. */
    listeners() {
        return [...this.plugins.values()].filter(
            (p) => this.isEnabled(p.name) && (p.onMessage || p.onEvent),
        );
    }
}
