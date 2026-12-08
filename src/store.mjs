// Tiny JSON key/value store, one file per plugin under data/. Writes are atomic (temp file + rename).
import fs from 'node:fs';
import path from 'node:path';

export class JsonStore {
    #file;
    #data;
    #timer = null;

    constructor(dir, name) {
        fs.mkdirSync(dir, { recursive: true });
        this.#file = path.join(dir, `${name.replace(/[^\w.-]/g, '_')}.json`);
        try {
            this.#data = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw new Error(`无法读取 ${this.#file}: ${error.message}`);
            }
            this.#data = {};
        }
    }

    get(key, fallback = undefined) {
        return key in this.#data ? this.#data[key] : fallback;
    }

    set(key, value) {
        this.#data[key] = value;
        this.#schedule();
        return value;
    }

    delete(key) {
        delete this.#data[key];
        this.#schedule();
    }

    all() {
        return { ...this.#data };
    }

    #schedule() {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.flush(), 200);
    }

    flush() {
        clearTimeout(this.#timer);
        this.#timer = null;
        const tmp = `${this.#file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.#data, null, 2));
        fs.renameSync(tmp, this.#file);
    }
}
