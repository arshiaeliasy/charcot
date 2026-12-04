/* ============================================================
   شارکوت | Charcot — پیکربندی سرور (بدون هیچ وابستگی بیرونی)
   ------------------------------------------------------------
   همهٔ تنظیمات از متغیرهای محیطی یا فایل .env خوانده می‌شوند.
   فایل .env هرگز در گیت ذخیره نمی‌شود (در .gitignore هست).
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** ریشهٔ پروژه (پوشه‌ای که index.html در آن است) */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- خوانندهٔ سادهٔ .env ---------- */
function loadDotEnv(file) {
    if (!fs.existsSync(file)) return {};
    const out = {};
    let raw = '';
    try {
        raw = fs.readFileSync(file, 'utf8');
    } catch {
        return out;
    }
    for (const line of raw.split(/\r?\n/)) {
        const text = line.trim();
        if (!text || text.startsWith('#')) continue;
        const eq = text.indexOf('=');
        if (eq === -1) continue;
        const key = text.slice(0, eq).trim();
        let value = text.slice(eq + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        out[key] = value;
        // متغیرهای محیطی واقعی اولویت دارند
        if (process.env[key] === undefined) process.env[key] = value;
    }
    return out;
}

loadDotEnv(path.join(ROOT, '.env'));

/* ---------- کمک‌تابع‌های محیطی ---------- */
function envStr(name, fallback) {
    const v = process.env[name];
    return v === undefined || v === '' ? fallback : String(v);
}

function envInt(name, fallback) {
    const v = parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(v) ? v : fallback;
}

function envBool(name, fallback) {
    const v = (process.env[name] ?? '').toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off'].includes(v)) return false;
    return fallback;
}

function envList(name) {
    return envStr(name, '')
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
}

/* ---------- کلید امضای نشست ---------- */
function loadSessionSecret(dataDir) {
    const fromEnv = envStr('SESSION_SECRET', '');
    if (fromEnv) return fromEnv;
    const file = path.join(dataDir, 'session-secret');
    try {
        if (fs.existsSync(file)) {
            const saved = fs.readFileSync(file, 'utf8').trim();
            if (saved.length >= 32) return saved;
        }
        fs.mkdirSync(dataDir, { recursive: true });
        const generated = crypto.randomBytes(48).toString('base64url');
        fs.writeFileSync(file, generated + '\n', { mode: 0o600 });
        return generated;
    } catch {
        // اگر نتوانستیم روی دیسک بنویسیم، کلید موقت می‌سازیم (نشست‌ها با ری‌استارت پاک می‌شوند)
        return crypto.randomBytes(48).toString('base64url');
    }
}

const isProduction = envStr('NODE_ENV', '') === 'production';
const dataDir = path.resolve(ROOT, envStr('DATA_DIR', 'data'));

export const config = {
    root: ROOT,
    isProduction,

    /** آدرس و پورت سرور */
    host: envStr('HOST', isProduction ? '0.0.0.0' : '127.0.0.1'),
    port: envInt('PORT', 8080),
    /** آدرس عمومی سایت (برای ساخت لینک بازیابی رمز و لینک دعوت) */
    publicUrl: envStr('PUBLIC_URL', '').replace(/\/+$/, ''),

    /** دیتابیس و پیکربندی */
    dataDir,
    dbFile: path.resolve(dataDir, 'charcot.db'),
    contentDir: path.resolve(dataDir, 'content-backups'),

    /** نشست‌ها */
    sessionSecret: loadSessionSecret(dataDir),
    sessionTtlDays: envInt('SESSION_TTL_DAYS', 30),
    sessionCookie: envStr('SESSION_COOKIE', 'charcot_session'),
    /** lax (پیش‌فرض) یا none (وقتی سایت روی دامنهٔ دیگری است؛ نیازمند HTTPS) */
    cookieSameSite: (() => {
        const value = envStr('COOKIE_SAMESITE', 'lax').toLowerCase();
        return value === 'none' ? 'None' : value === 'strict' ? 'Strict' : 'Lax';
    })(),

    /** امنیت */
    allowedOrigins: envList('API_ALLOWED_ORIGINS'),
    /**
     * میزبان‌های مجاز (بدون پورت). اگر پر شود، هر درخواست با Host دیگر رد
     * می‌شود؛ این تنها محافظ واقعی در برابر DNS rebinding است.
     */
    allowedHosts: envList('ALLOWED_HOSTS').map((host) => host.split(':')[0].toLowerCase()),
    /**
     * اعتماد به هدرهای پروکسی (X-Forwarded-For/Host/Proto).
     * پیش‌فرض خاموش است؛ اگر پشت Nginx/Cloudflare هستی صریحاً 1 کن.
     */
    trustProxy: envBool('TRUST_PROXY', false),
    /** تعداد پروکسی‌های مطمئن در زنجیرهٔ X-Forwarded-For */
    trustedProxyHops: Math.max(1, envInt('TRUSTED_PROXY_HOPS', 1)),
    allowRegister: envBool('ALLOW_REGISTRATION', true),
    /**
     * اگر روشن باشد، ثبت‌نام به‌جای پیام «این ایمیل قبلاً ثبت شده»
     * یک پیام عمومی برمی‌گرداند (ضد افشای وجود حساب).
     */
    safeRegistrationMessages: envBool('SAFE_REGISTRATION_MESSAGES', false),
    maxJsonBody: envInt('MAX_JSON_BODY', 1024 * 1024), // ۱ مگابایت
    maxBodyHtml: envInt('MAX_BODY_HTML', 400000), // سقف متن هر بخش محتوا

    /** حساب ادمین اولیه (فقط بار اول ساخته می‌شود) */
    admin: {
        username: envStr('ADMIN_USERNAME', 'arshia_admin'),
        password: envStr('ADMIN_PASSWORD', ''),
        email: envStr('ADMIN_EMAIL', 'admin@charcot.local'),
        fullname: envStr('ADMIN_FULLNAME', 'مدیر سایت شارکوت'),
    },

    /** محدودیت نرخ درخواست (پنجرهٔ لغزان) */
    rateLimits: {
        login: { limit: envInt('RATE_LOGIN_LIMIT', 10), windowMs: 10 * 60 * 1000 },
        register: { limit: envInt('RATE_REGISTER_LIMIT', 6), windowMs: 60 * 60 * 1000 },
        forgot: { limit: envInt('RATE_FORGOT_LIMIT', 5), windowMs: 60 * 60 * 1000 },
        write: { limit: envInt('RATE_WRITE_LIMIT', 240), windowMs: 10 * 60 * 1000 },
    },

    /**
     * همگام‌سازی خودکار داده با یک مخزن گیت‌هاب (برای هاست‌های رایگانی که
     * دیسک پایدار ندارند، مثل Render Free). با هر تغییر مهم، دیتابیس به‌صورت
     * رمزنگاری‌شده در مخزن ذخیره می‌شود و در شروع بعدی برگردانده می‌شود.
     */
    sync: {
        repo: envStr('GITHUB_BACKUP_REPO', ''), // مثل: arshiaeliasy/charcot-data
        token: envStr('GITHUB_BACKUP_TOKEN', ''),
        path: envStr('GITHUB_BACKUP_PATH', 'charcot-backup.json'),
        branch: envStr('GITHUB_BACKUP_BRANCH', 'main'),
        /** کلید رمزنگاری پشتیبان (اگر خالی باشد، هشدار می‌دهد و ساده ذخیره می‌کند) */
        key: envStr('GITHUB_BACKUP_KEY', ''),
        apiBase: envStr('GITHUB_API_BASE', 'https://api.github.com').replace(/\/+$/, ''),
        intervalMs: Math.max(10000, envInt('GITHUB_BACKUP_INTERVAL_MS', 120000)),
        minIntervalMs: Math.max(5000, envInt('GITHUB_BACKUP_MIN_INTERVAL_MS', 30000)),
        enabled: envBool('GITHUB_BACKUP_ENABLED', true) && !!envStr('GITHUB_BACKUP_REPO', '') && !!envStr('GITHUB_BACKUP_TOKEN', ''),
        /** اگر true، در نبود کلید رمزنگاری هم پشتیبان گرفته می‌شود */
        allowPlaintext: envBool('GITHUB_BACKUP_ALLOW_PLAINTEXT', true),
    },
};

export function ensureDataDirs() {
    for (const dir of [config.dataDir, config.contentDir]) {
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch (err) {
            console.error('[charcot] ساخت پوشهٔ داده ناموفق بود:', dir, err.message);
        }
    }
}

/** آدرس پایهٔ عمومی برای ساخت لینک‌ها */
export function baseUrl(req) {
    if (config.publicUrl) return config.publicUrl;
    const proto = config.trustProxy
        ? (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket.encrypted ? 'https' : 'http')
        : req.socket.encrypted
        ? 'https'
        : 'http';
    const host = config.trustProxy
        ? req.headers['x-forwarded-host'] || req.headers.host
        : req.headers.host || `localhost:${config.port}`;
    return `${proto}://${host}`;
}

export default config;
