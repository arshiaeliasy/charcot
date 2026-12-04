/* ============================================================
   شارکوت | Charcot — همگام‌سازی داده با مخزن گیت‌هاب
   ------------------------------------------------------------
   چرا؟ هاست‌های رایگان (مثل Render Free) دیسک پایدار ندارند؛ با هر
   ری‌استارت یا خواب، فایل data/charcot.db پاک می‌شود و حساب‌های
   کاربری از بین می‌روند. این ماژول:

     • در شروع سرور، اگر دیتابیس محلی نبود، آخرین نسخه را از مخزن
       گیت‌هاب برمی‌گرداند (restore).
     • بعد از هر تغییر مهم (ثبت‌نام، ورود، ویرایش محتوا و ...) با
       تأخیر کوتاه، یک بستهٔ فشرده از دیتابیس را در مخزن ذخیره می‌کند.
     • در حالت عادی بسته با AES-256-GCM رمزنگاری می‌شود تا هش رمزهای
       عبور اعضا حتی در مخزن هم خوانا نباشد.

   متغیرهای محیطی: GITHUB_BACKUP_REPO, GITHUB_BACKUP_TOKEN,
   GITHUB_BACKUP_KEY (توصیه‌شده), GITHUB_BACKUP_PATH, GITHUB_BACKUP_BRANCH
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.mjs';
import { nowIso } from './db.mjs';

const KEY_SALT = 'charcot-sync-v1';

function deriveKey(secret) {
    return crypto.scryptSync(String(secret), KEY_SALT, 32);
}

/* ---------- ساخت و بازکردن بستهٔ پشتیبان ---------- */
export function packBundle({ dbFile, secretFile, key }) {
    const inner = {
        app: 'charcot',
        version: 1,
        created_at: nowIso(),
        db: fs.readFileSync(dbFile).toString('base64'),
        sessionSecret: fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8').trim() : '',
    };
    const payload = Buffer.from(JSON.stringify(inner), 'utf8');

    if (!key) {
        return Buffer.from(
            JSON.stringify({ app: 'charcot', version: 1, encrypted: false, data: payload.toString('base64') }),
            'utf8'
        );
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(key), iv);
    const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
    return Buffer.from(
        JSON.stringify({
            app: 'charcot',
            version: 1,
            encrypted: true,
            alg: 'aes-256-gcm',
            created_at: inner.created_at,
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            data: encrypted.toString('base64'),
        }),
        'utf8'
    );
}

export function unpackBundle(raw, key) {
    const parsed = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
    if (!parsed || parsed.app !== 'charcot' || !parsed.data) {
        throw new Error('این فایل، بستهٔ پشتیبان شارکوت نیست.');
    }
    let payload;
    if (parsed.encrypted) {
        if (!key) throw new Error('این بسته رمزنگاری‌شده است؛ GITHUB_BACKUP_KEY لازم است.');
        const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(key), Buffer.from(parsed.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
        payload = Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()]);
    } else {
        payload = Buffer.from(parsed.data, 'base64');
    }
    const inner = JSON.parse(payload.toString('utf8'));
    return {
        created_at: inner.created_at || parsed.created_at || null,
        db: Buffer.from(inner.db || '', 'base64'),
        sessionSecret: inner.sessionSecret || '',
    };
}

/* ---------- کلاینت گیت‌هاب ---------- */
async function githubFetch(url, options = {}) {
    const res = await fetch(url, {
        ...options,
        headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'charcot-sync',
            Authorization: `Bearer ${config.sync.token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(options.headers || {}),
        },
    });
    const text = await res.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        json = null;
    }
    return { status: res.status, json, text };
}

/** خواندن بستهٔ پشتیبان از مخزن (null اگر وجود نداشته باشد) */
export async function pullBundle() {
    const { repo, path: filePath, branch, apiBase } = config.sync;
    const url = `${apiBase}/repos/${repo}/contents/${encodeURIComponent(filePath)}?ref=${encodeURIComponent(branch)}`;
    const res = await githubFetch(url);
    if (res.status === 404) return { found: false };
    if (res.status !== 200) {
        throw new Error(`گیت‌هاب پاسخ ${res.status} داد: ${(res.text || '').slice(0, 200)}`);
    }
    const content = Buffer.from(res.json.content || '', 'base64');
    return { found: true, sha: res.json.sha, raw: content };
}

/** نوشتن بستهٔ پشتیبان در مخزن */
export async function pushBundle(buffer) {
    const { repo, path: filePath, branch, apiBase } = config.sync;
    const url = `${apiBase}/repos/${repo}/contents/${encodeURIComponent(filePath)}`;

    let sha = null;
    try {
        const existing = await pullBundle();
        if (existing.found) sha = existing.sha;
    } catch {
        /* اگر خواندن ممکن نبود، بدون sha تلاش می‌کنیم */
    }

    const body = {
        message: `charcot backup ${nowIso()}`,
        content: buffer.toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
    };
    let res = await githubFetch(url, { method: 'PUT', body: JSON.stringify(body) });
    if (res.status === 409 || res.status === 422) {
        // تضاد نسخه: یک بار با sha تازه دوباره تلاش کن
        const fresh = await pullBundle();
        if (fresh.found) {
            res = await githubFetch(url, {
                method: 'PUT',
                body: JSON.stringify({ ...body, sha: fresh.sha }),
            });
        }
    }
    if (res.status !== 200 && res.status !== 201) {
        throw new Error(`ذخیره در گیت‌هاب ناموفق بود (${res.status}): ${(res.text || '').slice(0, 200)}`);
    }
    return { sha: res.json && res.json.content ? res.json.content.sha : null };
}

/* ---------- مدیر همگام‌سازی ---------- */
export function createSyncManager({ db = null } = {}) {
    let database = db;
    const state = {
        enabled: config.sync.enabled,
        reason: config.sync.enabled
            ? null
            : 'GITHUB_BACKUP_REPO یا GITHUB_BACKUP_TOKEN تنظیم نشده است',
        lastPushAt: null,
        lastPullAt: null,
        lastError: null,
        lastBytes: 0,
        pushes: 0,
        dirty: false,
    };

    const dbFile = config.dbFile;
    const secretFile = path.join(config.dataDir, 'session-secret');
    let timer = null;
    let busy = false;
    let lastAttempt = 0;

    /** فایل دیتابیس را با تمام تغییرات WAL آمادهٔ خواندن می‌کند */
    function checkpoint() {
        if (!database) return;
        try {
            database.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch {
            /* اگر نشد، همان فایل فعلی خوانده می‌شود */
        }
    }

    /** بازگردانی در شروع سرور (اگر دیتابیس محلی وجود نداشته باشد) */
    async function restoreIfMissing({ force = false } = {}) {
        if (!state.enabled) return { restored: false, reason: state.reason };
        if (!force && fs.existsSync(dbFile)) return { restored: false, reason: 'دیتابیس محلی موجود است' };
        if (config.sync.key === '' && !config.sync.allowPlaintext) {
            return { restored: false, reason: 'کلید رمزنگاری تنظیم نشده است' };
        }
        const pulled = await pullBundle();
        if (!pulled.found) {
            state.lastPullAt = nowIso();
            return { restored: false, reason: 'نسخهٔ پشتیبانی در مخزن نبود' };
        }
        const bundle = unpackBundle(pulled.raw, config.sync.key);
        fs.mkdirSync(path.dirname(dbFile), { recursive: true });
        // فایل‌های WAL قبلی نباید بمانند، وگرنه با دیتابیس تازه تضاد می‌کنند
        for (const suffix of ['-wal', '-shm']) {
            try {
                fs.rmSync(dbFile + suffix, { force: true });
            } catch {
                /* ignore */
            }
        }
        fs.writeFileSync(dbFile, bundle.db);
        if (bundle.sessionSecret) {
            try {
                fs.writeFileSync(secretFile, bundle.sessionSecret + '\n', { mode: 0o600 });
            } catch {
                /* ignore */
            }
        }
        state.lastPullAt = nowIso();
        state.lastError = null;
        return { restored: true, created_at: bundle.created_at, bytes: bundle.db.length };
    }

    /** ذخیرهٔ فوری */
    async function pushNow({ force = false } = {}) {
        if (!state.enabled) return { pushed: false, reason: state.reason };
        if (busy && !force) return { pushed: false, reason: 'همگام‌سازی دیگری در جریان است' };
        if (!config.sync.key && !config.sync.allowPlaintext) {
            return { pushed: false, reason: 'کلید رمزنگاری تنظیم نشده است' };
        }

        // محافظ داده: اگر این نصب تازه است (هیچ عضوی ندارد) ولی در مخزن یک
        // پشتیبان بزرگ‌تر هست، یعنی احتمالاً بازگردانی در شروع سرور ناموفق
        // بوده؛ در این حالت ذخیرهٔ خودکار را متوقف می‌کنیم تا داده‌های واقعی
        // کاربران با یک دیتابیس خالی بازنویسی نشوند.
        if (!force) {
            const guard = await dataLossGuard();
            if (guard.blocked) {
                state.lastError = guard.reason;
                console.error('[charcot] ' + guard.reason);
                return { pushed: false, blocked: true, reason: guard.reason };
            }
        }

        busy = true;
        lastAttempt = Date.now();
        try {
            checkpoint();
            const buffer = packBundle({ dbFile, secretFile, key: config.sync.key });
            const result = await pushBundle(buffer);
            state.lastPushAt = nowIso();
            state.lastBytes = buffer.length;
            state.pushes += 1;
            state.lastError = null;
            state.dirty = false;
            return { pushed: true, bytes: buffer.length, sha: result.sha, encrypted: !!config.sync.key };
        } catch (err) {
            state.lastError = err.message;
            console.error('[charcot] همگام‌سازی با گیت‌هاب ناموفق بود:', err.message);
            return { pushed: false, error: err.message };
        } finally {
            busy = false;
        }
    }

    /** آیا ذخیره‌کردن، دادهٔ کاربران را از بین می‌برد؟ */
    async function dataLossGuard() {
        try {
            const members = database
                ? database.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'user'").get().n
                : 0;
            if (members > 0) return { blocked: false };
            const localSize = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
            const remote = await pullBundle();
            if (!remote.found) return { blocked: false };
            const remoteSize = remote.raw.length;
            if (remoteSize > Math.max(20 * 1024, localSize * 2)) {
                return {
                    blocked: true,
                    reason:
                        'پشتیبان مخزن داده‌های بیشتری از این نصب دارد و این نصب هیچ عضوی ندارد؛ ' +
                        'برای جلوگیری از پاک‌شدن حساب‌ها، ذخیرهٔ خودکار متوقف شد. ' +
                        'اگر مطمئنی این نصب درست است، از خط فرمان «npm run sync» را اجرا کن یا از پنل ادمین ' +
                        'دکمهٔ «ذخیرهٔ فوری پشتیبان» را بزن.',
                };
            }
            return { blocked: false };
        } catch {
            // اگر نتوانستیم بررسی کنیم، اجازهٔ ذخیره می‌دهیم (خطای شبکه موقتی)
            return { blocked: false };
        }
    }

    function markDirty() {
        if (!state.enabled) return;
        state.dirty = true;
    }

    function start() {
        if (!state.enabled) return;
        if (!config.sync.key) {
            console.warn(
                '[charcot] هشدار: GITHUB_BACKUP_KEY تنظیم نشده است؛ پشتیبان بدون رمزنگاری ذخیره می‌شود. ' +
                    'مخزن پشتیبان را «خصوصی» نگه دار یا کلید بگذار.'
            );
        }
        timer = setInterval(() => {
            if (state.dirty && Date.now() - lastAttempt >= config.sync.minIntervalMs) {
                pushNow().catch(() => {});
            }
        }, Math.min(config.sync.intervalMs, 60000));
        if (timer.unref) timer.unref();
    }

    function stop() {
        if (timer) clearInterval(timer);
        timer = null;
    }

    return {
        state,
        attachDb(newDb) {
            database = newDb;
        },
        restoreIfMissing,
        pushNow,
        markDirty,
        start,
        stop,
        packBundle,
        unpackBundle,
    };
}
