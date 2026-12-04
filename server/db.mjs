/* ============================================================
   شارکوت | Charcot — لایهٔ دیتابیس (SQLite داخلی Node)
   ------------------------------------------------------------
   از ماژول داخلی node:sqlite استفاده می‌کنیم؛ پس نه npm install
   لازم است و نه سرور دیتابیس جداگانه. فایل دیتابیس در data/ است.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.mjs';

/* ---------- بررسی نسخهٔ Node ----------
   ماژول داخلی node:sqlite در Node 24+ بدون پرچم کار می‌کند؛ در ۲۲.۵ تا ۲۳
   به پرچم --experimental-sqlite نیاز دارد. پیام روشن بده تا کاربر سردرگم نشود. */
const nodeMajor = parseInt(String(process.versions.node).split('.')[0], 10);
if (nodeMajor < 24 && !process.execArgv.includes('--experimental-sqlite')) {
    console.error(
        `[charcot] این نسخه از Node.js (${process.versions.node}) ماژول داخلی node:sqlite را بدون پرچم پشتیبانی نمی‌کند.`
    );
    console.error('          یا Node.js 24 یا بالاتر نصب کن، یا سرور را این‌طور اجرا کن:');
    console.error('          node --experimental-sqlite server/index.mjs');
    process.exit(1);
}

export const SCHEMA_VERSION = 1;

/* ---------- زمان ---------- */
export function nowIso() {
    return new Date().toISOString();
}

export function addDays(days) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function addMinutes(minutes) {
    return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

/* ---------- اسکیمای دیتابیس ---------- */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    fullname             TEXT NOT NULL,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email                TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone                TEXT UNIQUE,
    university           TEXT,
    password_hash        TEXT NOT NULL,
    role                 TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_attempts      INTEGER NOT NULL DEFAULT 0,
    locked_until         TEXT,
    last_login_at        TEXT,
    last_login_ip        TEXT,
    created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT NOT NULL,
    ip         TEXT,
    user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','used','expired','rejected')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT,
    used_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id, status);

CREATE TABLE IF NOT EXISTS pages (
    slug        TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    description TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    page_slug   TEXT NOT NULL REFERENCES pages(slug) ON DELETE CASCADE,
    item_key    TEXT NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'accordion' CHECK (kind IN ('accordion','section')),
    level       INTEGER NOT NULL DEFAULT 3,
    ordinal     INTEGER NOT NULL DEFAULT 0,
    title       TEXT NOT NULL,
    icon        TEXT,
    subtitle    TEXT,
    body_html   TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden')),
    origin      TEXT NOT NULL DEFAULT 'static' CHECK (origin IN ('static','admin')),
    edited      INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (page_slug, item_key)
);
CREATE INDEX IF NOT EXISTS idx_items_page ON items(page_slug, sort_order);

CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS bookmarks (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_slug  TEXT NOT NULL,
    item_key   TEXT NOT NULL,
    title      TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (user_id, page_slug, item_key)
);

CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id    INTEGER,
    actor_label TEXT,
    action      TEXT NOT NULL,
    target      TEXT,
    detail      TEXT,
    ip          TEXT,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
`;

/* ---------- تنظیمات پیش‌فرض سایت ---------- */
export const DEFAULT_SETTINGS = {
    site: {
        title: 'شارکوت | Charcot - مرجع تخصصی دانشجویان پزشکی',
        description:
            'پلتفرم هوشمند یادگیری و پژوهش ویژه دانشجویان پزشکی؛ درسنامه‌های علوم پایه، کورس‌های استاجری، کیس‌های بالینی و بانک سوالات بر اساس رفرنس‌های روز.',
    },
    announcement: {
        enabled: false,
        type: 'info',
        text: '',
        link: '',
        link_label: '',
    },
    hero: {
        badge: '🎓 مرجع تخصصی دانشجویان پزشکی',
        title_html: 'از علوم پایه تا <span>کارورزی بالینی</span>، یک مسیر یادگیری کامل',
        text: 'شارکوت؛ درسنامه‌های ساختاریافته، کورس‌های استاجری، کیس‌های واقعی بیمارستانی و بانک سوالات — همه در یک جا و بر اساس رفرنس‌های روز پزشکی.',
        notes: ['✅ رایگان و بدون نصب', '🔍 جستجوی سریع با Ctrl + K', '🌙 حالت روز و شب'],
        cta_primary: '🚀 شروع یادگیری رایگان',
        cta_secondary: '📚 مشاهده بخش‌های آموزشی',
    },
    stats: [
        { value: '۹', label: 'بخش آموزشی جامع' },
        { value: '۵۰+', label: 'درس و کورس تخصصی' },
        { value: '۱۴', label: 'کورس بالینی استاجری' },
        { value: '۳', label: 'کیس تشریحی بالینی' },
    ],
    faq: [
        {
            q: '💡 آیا استفاده از شارکوت رایگان است؟',
            a: 'بله؛ تمام بخش‌های آموزشی شامل علوم پایه، فیزیوپاتولوژی، راهنمای استاجری و کیس‌های بالینی کاملاً رایگان هستند و هیچ هزینه‌ای دریافت نمی‌شود.',
        },
        {
            q: '📱 آیا باید نرم‌افزار خاصی نصب کنم؟',
            a: 'خیر. شارکوت یک وب‌سایت است و در مرورگر موبایل، تبلت و کامپیوتر اجرا می‌شود. کافی است کد QR پایین صفحه را اسکن کنی یا آدرس سایت را ذخیره کنی.',
        },
        {
            q: '🔎 چطور سریع یک درس یا کیس پیدا کنم؟',
            a: 'روی ذره‌بین بالای صفحه بزن یا کلیدهای Ctrl + K (در مک: Cmd + K) را فشار بده. جستجو با تایپ فارسی ساده هم کار می‌کند؛ مثلاً «قلب»، «کودکان» یا «آناتومی».',
        },
        {
            q: '📚 محتوا بر اساس کدام منابع است؟',
            a: 'محتوا بر اساس رفرنس‌های استاندارد پزشکی مانند هاریسون، دیویدسون، گایتون، رابینز و گایدلاین‌های روز بالینی مرتب شده و به‌روزرسانی می‌شود.',
        },
        {
            q: '🧠 کیس‌های بالینی شامل چه چیزی هستند؟',
            a: 'هر کیس شامل شرح‌حال و سناریوی واقعی بیمار، یافته‌های معاینه، اقدامات تشخیصی، افتراق‌های مهم و در نهایت پاسخ تشریحی با طرح درمان استاندارد است.',
        },
    ],
    footer: {
        about: 'پلتفرم هوشمند یادگیری و پژوهش ویژه دانشجویان پزشکی؛ از علوم پایه تا کارورزی بالینی.',
        tagline: 'Educate • Research • Inspire',
        copyright: '© 2026 شارکوت (Charcot) — همه حقوق محفوظ است.',
    },
};

/* ---------- باز کردن و آماده‌سازی دیتابیس ---------- */
export function openDatabase(file = config.dbFile) {
    if (file !== ':memory:') {
        fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(SCHEMA);
    setMeta(db, 'schema_version', String(SCHEMA_VERSION));
    seedDefaultSettings(db);
    return db;
}

/* ---------- تراکنش ---------- */
export function tx(db, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (err) {
        try {
            db.exec('ROLLBACK');
        } catch {
            /* ignore */
        }
        throw err;
    }
}

/* ---------- کلید/مقدار ---------- */
export function setMeta(db, key, value) {
    db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, String(value));
}

export function getMeta(db, key, fallback = null) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : fallback;
}

export function getSetting(db, key, fallback = null) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try {
        return JSON.parse(row.value);
    } catch {
        return fallback;
    }
}

export function setSetting(db, key, value) {
    db.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(key, JSON.stringify(value), nowIso());
}

export function allSettings(db) {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const out = {};
    for (const row of rows) {
        try {
            out[row.key] = JSON.parse(row.value);
        } catch {
            out[row.key] = null;
        }
    }
    return out;
}

function seedDefaultSettings(db) {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        const exists = db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key);
        if (!exists) setSetting(db, key, value);
    }
}

/* ---------- گزارش رویدادها ---------- */
export function audit(db, { actorId = null, actorLabel = null, action, target = null, detail = null, ip = null }) {
    try {
        db.prepare(
            `INSERT INTO audit_log (actor_id, actor_label, action, target, detail, ip)
             VALUES (?, ?, ?, ?, ?, ?)`
        ).run(actorId, actorLabel, action, target, detail ? String(detail).slice(0, 500) : null, ip);
    } catch (err) {
        console.error('[charcot] ثبت لاگ ناموفق:', err.message);
    }
}

/** پاک‌سازی نشست‌ها و درخواست‌های منقضی */
export function cleanupExpired(db) {
    const now = nowIso();
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    db.prepare("UPDATE password_resets SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at <= ?").run(now);
}

/* ---------- نگاشت ردیف کاربر به شکل عمومی ---------- */
export function publicUser(row) {
    if (!row) return null;
    return {
        id: row.id,
        fullname: row.fullname,
        username: row.username,
        email: row.email,
        phone: row.phone || '',
        university: row.university || '',
        role: row.role,
        status: row.status,
        must_change_password: !!row.must_change_password,
        created_at: row.created_at,
        updated_at: row.updated_at,
        last_login_at: row.last_login_at,
    };
}
