/* ============================================================
   شارکوت | Charcot — ابزار مشترک تست‌ها
   ------------------------------------------------------------
   یک سرور واقعی روی پورت تصادفی و با دیتابیس موقت بالا می‌آورد،
   سپس تست‌ها با fetch واقعی (و کوکی واقعی) با آن کار می‌کنند.
   ============================================================ */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- رنگ‌های سادهٔ ترمینال ---------- */
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text);
export const color = {
    green: (t) => c('32', t),
    red: (t) => c('31', t),
    yellow: (t) => c('33', t),
    dim: (t) => c('2', t),
    bold: (t) => c('1', t),
};

export function createReporter(title) {
    const results = { passed: 0, failed: 0, failures: [] };
    console.log('\n' + color.bold(title));
    console.log('─'.repeat(Math.min(72, title.length + 10)));
    return {
        ok(name, condition, detail = '') {
            if (condition) {
                results.passed += 1;
                console.log(`  ${color.green('✔')} ${name}`);
            } else {
                results.failed += 1;
                results.failures.push({ name, detail });
                console.log(`  ${color.red('✘')} ${name}${detail ? color.dim(' — ' + detail) : ''}`);
            }
        },
        group(name) {
            console.log('\n' + color.bold('▸ ' + name));
        },
        summary() {
            console.log('\n' + '─'.repeat(60));
            console.log(
                `${color.bold('نتیجه')}: ${color.green(results.passed + ' موفق')} / ` +
                    (results.failed ? color.red(results.failed + ' ناموفق') : '0 ناموفق')
            );
            if (results.failures.length) {
                console.log(color.red('\nموارد ناموفق:'));
                results.failures.forEach((f) => console.log('  • ' + f.name + (f.detail ? ' — ' + f.detail : '')));
            }
            return results.failed === 0;
        },
    };
}

/* ---------- کلاینت HTTP با کوکی ---------- */
export function createClient(base) {
    const jar = new Map();

    function cookieHeader() {
        return Array.from(jar.entries())
            .map(([key, value]) => `${key}=${value}`)
            .join('; ');
    }

    function storeCookies(headers) {
        const list = headers.getSetCookie ? headers.getSetCookie() : [];
        for (const raw of list) {
            const [pair] = raw.split(';');
            const eq = pair.indexOf('=');
            if (eq === -1) continue;
            const name = pair.slice(0, eq).trim();
            const value = pair.slice(eq + 1).trim();
            if (value === '' || /Max-Age=0/i.test(raw)) jar.delete(name);
            else jar.set(name, value);
        }
        return list;
    }

    async function request(method, urlPath, { body, headers = {}, csrf = true, raw = false } = {}) {
        const upper = method.toUpperCase();
        const canHaveBody = upper !== 'GET' && upper !== 'HEAD';
        const finalHeaders = { Accept: 'application/json', ...headers };
        if (body !== undefined && !raw && canHaveBody) finalHeaders['Content-Type'] = 'application/json';
        if (canHaveBody && csrf) finalHeaders['X-Charcot'] = '1';
        const cookie = cookieHeader();
        if (cookie) finalHeaders.Cookie = cookie;

        const res = await fetch(base + urlPath, {
            method: upper,
            headers: finalHeaders,
            body: body === undefined || !canHaveBody ? undefined : raw ? body : JSON.stringify(body),
            redirect: 'manual',
        });
        const setCookies = storeCookies(res.headers);
        const text = await res.text();
        let json = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = null;
        }
        return { status: res.status, json, text, headers: res.headers, setCookies, cookies: jar };
    }

    return {
        jar,
        cookieHeader,
        request,
        get: (p, options) => request('GET', p, options),
        post: (p, body, options) => request('POST', p, { ...options, body }),
        patch: (p, body, options) => request('PATCH', p, { ...options, body }),
        put: (p, body, options) => request('PUT', p, { ...options, body }),
        del: (p, body, options) => request('DELETE', p, { ...options, body }),
        async login(identifier, password, options) {
            return request('POST', '/api/auth/login', { body: { identifier, password, ...(options || {}) } });
        },
        async register(fields) {
            return request('POST', '/api/auth/register', { body: fields });
        },
    };
}

/* ---------- بالا آوردن سرور آزمایشی ---------- */
export async function startTestServer({ name = 'run', env = {} } = {}) {
    const dataDir = path.join(ROOT, 'data', 'test-runs', `${name}-${Date.now()}`);
    fs.mkdirSync(dataDir, { recursive: true });
    const port = 20000 + Math.floor(Math.random() * 20000);
    const adminUsername = 'test_admin';
    const adminPassword = 'TestAdmin!2345';

    const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
        cwd: ROOT,
        env: {
            ...process.env,
            PORT: String(port),
            HOST: '127.0.0.1',
            DATA_DIR: dataDir,
            ADMIN_USERNAME: adminUsername,
            ADMIN_PASSWORD: adminPassword,
            ADMIN_EMAIL: 'test_admin@example.com',
            ADMIN_FULLNAME: 'مدیر آزمایشی',
            ALLOW_REGISTRATION: 'true',
            NODE_ENV: 'test',
            SESSION_TTL_DAYS: '1',
            RATE_LOGIN_LIMIT: '50',
            RATE_REGISTER_LIMIT: '50',
            RATE_FORGOT_LIMIT: '50',
            RATE_WRITE_LIMIT: '5000',
            ACCESS_LOG: '0',
            ...env,
        },
        stdio: 'ignore',
    });

    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(base + '/api/health');
            if (res.ok) {
                ready = true;
                break;
            }
        } catch {
            /* هنوز بالا نیامده */
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    if (!ready) {
        child.kill();
        throw new Error('سرور آزمایشی در زمان مقرر بالا نیامد');
    }

    return {
        base,
        port,
        dataDir,
        dbFile: path.join(dataDir, 'charcot.db'),
        admin: { username: adminUsername, password: adminPassword },
        client: () => createClient(base),
        openDb() {
            return new DatabaseSync(path.join(dataDir, 'charcot.db'));
        },
        async close() {
            child.kill();
            await new Promise((resolve) => setTimeout(resolve, 250));
            try {
                fs.rmSync(dataDir, { recursive: true, force: true });
            } catch {
                /* ignore */
            }
        },
    };
}

/* ---------- داده‌های آزمایشی ---------- */
let counter = 0;
export function unique(prefix = 'user') {
    counter += 1;
    const stamp = Date.now().toString(36) + counter.toString(36);
    return {
        username: `${prefix}_${stamp}`.slice(0, 28),
        email: `${prefix}_${stamp}@example.com`,
        phone: '09' + String(100000000 + Math.floor(Math.random() * 899999999)).slice(0, 9),
        password: 'Member!2345Pass',
        fullname: 'کاربر آزمایشی ' + stamp,
        university: 'دانشگاه آزمایشی',
    };
}

export function memberPayload(extra = {}) {
    const base = unique();
    return {
        fullname: base.fullname,
        username: base.username,
        email: base.email,
        phone: base.phone,
        university: base.university,
        password: base.password,
        password_confirm: base.password,
        ...extra,
    };
}
