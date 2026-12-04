/* ============================================================
   شارکوت | Charcot — نشست‌ها، کوکی‌ها و احراز هویت پایه
   ------------------------------------------------------------
   نشست‌ها در دیتابیس ذخیره می‌شوند (نه در حافظه) تا با ری‌استارت
   سرور از بین نروند. کوکی HttpOnly + SameSite=Lax است و در
   اتصال HTTPS خودکار Secure می‌شود.
   ============================================================ */

import crypto from 'node:crypto';
import { config } from './config.mjs';
import { nowIso, addDays } from './db.mjs';

/* ---------- کوکی ---------- */
export function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of String(header).split(';')) {
        const eq = part.indexOf('=');
        if (eq === -1) continue;
        const name = part.slice(0, eq).trim();
        if (!name) continue;
        try {
            out[name] = decodeURIComponent(part.slice(eq + 1).trim());
        } catch {
            out[name] = part.slice(eq + 1).trim();
        }
    }
    return out;
}

export function buildSessionCookie(token, req, maxAgeSeconds) {
    const secure = isSecureRequest(req) || config.cookieSameSite === 'None';
    const parts = [
        `${config.sessionCookie}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        `SameSite=${config.cookieSameSite}`,
        `Max-Age=${maxAgeSeconds}`,
    ];
    if (secure) parts.push('Secure');
    return parts.join('; ');
}

export function clearSessionCookie(req) {
    const secure = isSecureRequest(req) || config.cookieSameSite === 'None';
    const parts = [`${config.sessionCookie}=`, 'Path=/', 'HttpOnly', `SameSite=${config.cookieSameSite}`, 'Max-Age=0'];
    if (secure) parts.push('Secure');
    return parts.join('; ');
}

export function isSecureRequest(req) {
    // هدر پروکسی فقط وقتی باور می‌شود که TRUST_PROXY روشن باشد؛ وگرنه
    // مهاجم می‌توانست با هدر جعلی، فلگ Secure کوکی را تحت تأثیر بگذارد.
    if (config.trustProxy) {
        const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        if (proto) return proto === 'https';
    }
    return !!req.socket.encrypted;
}

/* ---------- نشست ---------- */
/**
 * توکن نشست در کوکی می‌رود و در دیتابیس فقط هش SHA-256 آن ذخیره می‌شود؛
 * پس اگر فایل دیتابیس لو برود، نشست‌ها قابل استفادهٔ مجدد نیستند.
 */
export function hashSessionToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function createSession(db, userId, { ip = null, userAgent = null } = {}) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(token);
    const expiresAt = addDays(config.sessionTtlDays);
    db.prepare(
        'INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(tokenHash, userId, nowIso(), expiresAt, ip, userAgent ? String(userAgent).slice(0, 300) : null);
    return { token, tokenHash, expiresAt };
}

/** کاربر نشست جاری؛ اگر نشست منقضی یا کاربر غیرفعال باشد null برمی‌گرداند. */
export function sessionUser(db, token) {
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const row = db
        .prepare(
            `SELECT s.token, s.expires_at, u.*
               FROM sessions s JOIN users u ON u.id = s.user_id
              WHERE s.token = ?`
        )
        .get(tokenHash);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash);
        return null;
    }
    if (row.status !== 'active') return null;

    // تمدید کشویی: اگر کمتر از نیمی از عمر نشست مانده باشد، تمدید می‌شود
    const remaining = new Date(row.expires_at).getTime() - Date.now();
    const half = (config.sessionTtlDays * 24 * 60 * 60 * 1000) / 2;
    if (remaining < half) {
        const expiresAt = addDays(config.sessionTtlDays);
        db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(expiresAt, tokenHash);
        row.expires_at = expiresAt;
    }
    return row;
}

/** باطل‌کردن نشست با توکن خام (مقدار کوکی) */
export function revokeSession(db, token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(hashSessionToken(token));
}

/** باطل‌کردن نشست با مقدار ذخیره‌شده در دیتابیس (هش) */
export function revokeSessionHash(db, tokenHash) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash);
}

export function revokeOtherSessions(db, userId, keepToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(userId, keepToken ? hashSessionToken(keepToken) : '');
}


/* ---------- محدودیت نرخ درخواست (پنجرهٔ لغزان در حافظه) ---------- */
const buckets = new Map();

export function rateLimit(key, { limit, windowMs }) {
    const now = Date.now();
    const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (hits.length >= limit) {
        buckets.set(key, hits);
        return { ok: false, retryAfterMs: windowMs - (now - hits[0]) };
    }
    hits.push(now);
    buckets.set(key, hits);
    if (buckets.size > 5000) {
        // جلوگیری از رشد بی‌پایان حافظه
        for (const [k, v] of buckets) {
            if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
        }
    }
    return { ok: true };
}
