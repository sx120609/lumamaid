// Console + file logger (logs/lumamaid.log, rotated at 5 MB).
import fs from 'node:fs';
import path from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(dir, level = 'info', name = 'lumamaid') {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}.log`);
    const min = LEVELS[level] ?? 20;
    const write = (lvl, msg) => {
        if (LEVELS[lvl] < min) return;
        const line = `${new Date().toLocaleString('sv-SE', { hour12: false })} ${lvl.toUpperCase().padEnd(5)} ${msg}`;
        (lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log)(line);
        try {
            if (fs.existsSync(file) && fs.statSync(file).size > 5 * 1024 * 1024) {
                fs.renameSync(file, `${file}.1`);
            }
            fs.appendFileSync(file, `${line}\n`);
        } catch {
            /* logging must never crash the bot */
        }
    };
    return {
        file,
        debug: (m) => write('debug', m),
        info: (m) => write('info', m),
        warn: (m) => write('warn', m),
        error: (m) => write('error', m),
    };
}
