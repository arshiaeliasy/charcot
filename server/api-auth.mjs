/* ============================================================
   شارکوت | Charcot — API احراز هویت (از صفر، بدون سرویس بیرونی)
   ------------------------------------------------------------
   ثبت‌نام، ورود، خروج، تغییر رمز، درخواست بازیابی رمز و
   تعیین رمز جدید با توکن یک‌بارمصرف.
   هر کاربری که از این مسیرها ساخته می‌شود فقط «عضو» است (role=user)
   و هیچ راهی برای گرفتن نقش ادمین از سمت سایت وجود ندارد.
   ============================================================ */

import { config } from './config.mjs';
import { HttpError, badRequest, forbidden } from './http.mjs';
import {
    hashPassword,
    verifyPassword,
    checkPasswordStrength,
    generateToken,
    hashToken,
} from './passwords.mjs';
import {
    createSession,
    revokeSession,
    revokeOtherSessions,
    buildSessionCookie,
    clearSessionCookie,
    rateLimit,
} from './auth.mjs';
import { nowIso, addMinutes, publicUser, audit, cleanupExpired } from './db.mjs';
import { Validator, ok, noContent, requireLogin } from './api-shared.mjs';

const MAX_FAILED = 8;
const LOCK_MINUTES = 15;
const RESET_LINK_MINUTES = 45;

/**
 * هش ساختگی برای یکسان‌کردن زمان پاسخ ورود.
 * وقتی حساب وجود ندارد هم یک بار scrypt اجرا می‌شود تا مهاجم از روی زمان
 * پاسخ نفهمد کدام ایمیل/نام کاربری در سایت ثبت شده است.
 */
let dummyHashPromise = null;
function dummyHash() {
    if (!dummyHashPromise) dummyHashPromise = hashPassword('charcot-login-timing-equalizer');
    return dummyHashPromise;
}

function findUserByIdentifier(db, identifier) {
    return db
        .prepare('SELECT * FROM users WHERE email = ? OR username = ? LIMIT 1')
        .get(String(identifier), String(identifier));
}

function tooManyRequests(retryAfterMs, message) {
    const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000));
    return new HttpError(429, 'RATE_LIMITED', message || `تلاش‌های زیادی انجام شده؛ ${minutes} دقیقهٔ دیگر دوباره امتحان کن.`);
}

function checkRate(key, rules, message) {
    const result = rateLimit(key, rules);
    if (!result.ok) throw tooManyRequests(result.retryAfterMs, message);
}

export function registerAuthRoutes(router, ctx) {
    const { db } = ctx;

    /* ---------- ثبت‌نام عضو جدید ---------- */
    router.post('/api/auth/register', async (c) => {
        if (!config.allowRegister) {
            throw forbidden('REGISTER_DISABLED', 'ثبت‌نام در حال حاضر غیرفعال است. کمی بعد دوباره سر بزن.');
        }
        checkRate(`register:${c.ip}`, config.rateLimits.register, 'تعداد ثبت‌نام‌ها از این دستگاه زیاد بوده؛ یک ساعت دیگر امتحان کن.');

        const body = c.body || {};
        const v = new Validator();
        v.text('fullname', body.fullname, { label: 'نام و نام خانوادگی', required: true, min: 3, max: 80 });
        v.username('username', body.username);
        v.email('email', body.email);
        v.phone('phone', body.phone, { label: 'شمارهٔ موبایل', required: true });
        v.text('university', body.university, { label: 'دانشگاه', max: 120 });
        const data = v.done();

        const password = String(body.password ?? '');
        const confirm = String(body.password_confirm ?? body.confirmPassword ?? '');
        const strength = checkPasswordStrength(password, { min: 8, label: 'رمز عبور' });
        const pwErrors = {};
        if (!strength.ok) pwErrors.password = strength.message;
        if (password !== confirm) pwErrors.password_confirm = 'رمز عبور و تکرار آن یکسان نیستند.';
        if (Object.keys(pwErrors).length) {
            throw badRequest('VALIDATION', 'رمز عبور را اصلاح کن.', pwErrors);
        }

        const conflicts = {};
        if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) {
            conflicts.email = 'با این ایمیل قبلاً ثبت‌نام شده است؛ از فرم ورود استفاده کن.';
        }
        if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(data.username)) {
            conflicts.username = 'این نام کاربری قبلاً گرفته شده است؛ نام دیگری انتخاب کن.';
        }
        if (data.phone && db.prepare('SELECT 1 FROM users WHERE phone = ?').get(data.phone)) {
            conflicts.phone = 'این شمارهٔ موبایل قبلاً ثبت شده است.';
        }
        if (Object.keys(conflicts).length) {
            // در حالت «پیام امن» مشخص نمی‌شود کدام فیلد تکراری است تا وجود
            // حساب‌ها لو نرود (SAFE_REGISTRATION_MESSAGES=1 در .env).
            if (config.safeRegistrationMessages) {
                throw new HttpError(
                    409,
                    'ALREADY_REGISTERED',
                    'امکان ثبت‌نام با این اطلاعات وجود ندارد. اگر قبلاً عضو شده‌ای، از فرم ورود استفاده کن یا رمزت را بازیابی کن.'
                );
            }
            throw new HttpError(409, 'ALREADY_REGISTERED', 'این اطلاعات قبلاً در سایت ثبت شده است.', conflicts);
        }

        const passwordHash = await hashPassword(password);
        let userId;
        try {
            const result = db
                .prepare(
                    `INSERT INTO users (fullname, username, email, phone, university, password_hash, role, status, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, 'user', 'active', ?, ?)`
                )
                .run(data.fullname, data.username, data.email, data.phone, data.university, passwordHash, nowIso(), nowIso());
            userId = Number(result.lastInsertRowid);
        } catch (err) {
            if (String(err.message).includes('UNIQUE')) {
                throw new HttpError(409, 'ALREADY_REGISTERED', 'این اطلاعات قبلاً ثبت شده است.');
            }
            throw err;
        }

        const session = createSession(db, userId, { ip: c.ip, userAgent: c.req.headers['user-agent'] });
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        audit(db, {
            actorId: userId,
            actorLabel: user.username,
            action: 'user.register',
            target: `user:${userId}`,
            detail: 'ثبت‌نام عضو جدید',
            ip: c.ip,
        });

        return ok(
            { user: publicUser(user) },
            201,
            { 'Set-Cookie': buildSessionCookie(session.token, c.req, config.sessionTtlDays * 86400) }
        );
    });

    /* ---------- ورود ---------- */
    router.post('/api/auth/login', async (c) => {
        const body = c.body || {};
        const v = new Validator();
        v.text('identifier', body.identifier ?? body.email ?? body.username, {
            label: 'ایمیل یا نام کاربری',
            required: true,
            max: 190,
        });
        const data = v.done();
        const password = String(body.password ?? '');
        if (!password) {
            throw badRequest('VALIDATION', 'رمز عبور را وارد کن.', { password: 'رمز عبور را وارد کن.' });
        }

        checkRate(`login-ip:${c.ip}`, config.rateLimits.login);
        checkRate(`login-id:${data.identifier.toLowerCase()}`, config.rateLimits.login,
            'تلاش‌های ناموفق زیاد بوده؛ چند دقیقه بعد دوباره امتحان کن.');

        const user = findUserByIdentifier(db, data.identifier);
        const genericError = new HttpError(401, 'INVALID_CREDENTIALS', 'ایمیل/نام کاربری یا رمز عبور نادرست است.');
        if (!user) {
            // کار کریپتوگرافی همسان با حالت «کاربر موجود» انجام می‌شود،
            // وگرنه زمان پاسخ وجود حساب را لو می‌دهد.
            await verifyPassword(password, await dummyHash());
            throw genericError;
        }
        if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
            const minutes = Math.max(1, Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000));
            throw new HttpError(
                423,
                'ACCOUNT_LOCKED',
                `حساب به‌دلیل تلاش‌های ناموفق موقتاً قفل شده است؛ ${minutes} دقیقهٔ دیگر امتحان کن.`
            );
        }

        const valid = await verifyPassword(password, user.password_hash);
        if (!valid) {
            const attempts = (user.failed_attempts || 0) + 1;
            const lock = attempts >= MAX_FAILED ? addMinutes(LOCK_MINUTES) : null;
            db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(
                lock ? 0 : attempts,
                lock,
                nowIso(),
                user.id
            );
            audit(db, {
                actorId: user.id,
                actorLabel: user.username,
                action: lock ? 'auth.locked' : 'auth.login_failed',
                target: `user:${user.id}`,
                detail: `تلاش ناموفق ورود (${attempts})`,
                ip: c.ip,
            });
            if (lock) {
                throw new HttpError(423, 'ACCOUNT_LOCKED', `تلاش‌های ناموفق زیاد بود؛ حساب برای ${LOCK_MINUTES} دقیقه قفل شد.`);
            }
            throw genericError;
        }

        if (user.status !== 'active') {
            throw forbidden('ACCOUNT_DISABLED', 'حساب کاربری تو توسط مدیر سایت غیرفعال شده است.');
        }
        if (body.adminOnly && user.role !== 'admin') {
            audit(db, {
                actorId: user.id,
                actorLabel: user.username,
                action: 'auth.admin_denied',
                target: `user:${user.id}`,
                detail: 'تلاش ورود به پنل ادمین توسط عضو عادی',
                ip: c.ip,
            });
            throw forbidden('NOT_ADMIN', 'این حساب دسترسی مدیریت ندارد.');
        }

        db.prepare(
            'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, last_login_ip = ?, updated_at = ? WHERE id = ?'
        ).run(nowIso(), c.ip, nowIso(), user.id);

        const session = createSession(db, user.id, { ip: c.ip, userAgent: c.req.headers['user-agent'] });
        cleanupExpired(db);
        audit(db, {
            actorId: user.id,
            actorLabel: user.username,
            action: 'auth.login',
            target: `user:${user.id}`,
            detail: user.role === 'admin' ? 'ورود ادمین' : 'ورود عضو',
            ip: c.ip,
        });

        const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        return ok(
            { user: publicUser(fresh) },
            200,
            { 'Set-Cookie': buildSessionCookie(session.token, c.req, config.sessionTtlDays * 86400) }
        );
    });

    /* ---------- خروج ---------- */
    router.post('/api/auth/logout', async (c) => {
        if (c.sessionToken) revokeSession(db, c.sessionToken);
        return noContent({ 'Set-Cookie': clearSessionCookie(c.req) });
    });

    /* ---------- وضعیت نشست ---------- */
    router.get('/api/auth/me', async (c) => {
        if (!c.user) throw new HttpError(401, 'UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.');
        return ok({ user: publicUser(c.user) });
    });

    /* ---------- تغییر رمز عبور (کاربر وارد‌شده) ---------- */
    router.post('/api/auth/change-password', async (c) => {
        const user = requireLogin(c);
        const body = c.body || {};
        const current = String(body.currentPassword ?? body.current ?? '');
        const next = String(body.newPassword ?? body.password ?? '');
        const confirm = String(body.confirmPassword ?? body.password_confirm ?? next);

        const fields = {};
        if (!current) fields.currentPassword = 'رمز عبور فعلی را وارد کن.';
        const strength = checkPasswordStrength(next, { min: 8, label: 'رمز عبور جدید' });
        if (!strength.ok) fields.newPassword = strength.message;
        if (next && confirm !== next) fields.confirmPassword = 'رمز عبور جدید و تکرار آن یکسان نیستند.';
        if (Object.keys(fields).length) throw badRequest('VALIDATION', 'فرم تغییر رمز را کامل کن.', fields);

        const valid = await verifyPassword(current, user.password_hash);
        if (!valid) {
            throw badRequest('WRONG_PASSWORD', 'رمز عبور فعلی درست نیست.', { currentPassword: 'رمز عبور فعلی درست نیست.' });
        }
        if (await verifyPassword(next, user.password_hash)) {
            throw badRequest('SAME_PASSWORD', 'رمز جدید با رمز فعلی یکسان است؛ رمز دیگری انتخاب کن.', {
                newPassword: 'رمز جدید با رمز فعلی یکسان است.',
            });
        }

        const hash = await hashPassword(next);
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(
            hash,
            nowIso(),
            user.id
        );
        revokeOtherSessions(db, user.id, c.sessionToken);
        audit(db, {
            actorId: user.id,
            actorLabel: user.username,
            action: 'auth.password_changed',
            target: `user:${user.id}`,
            detail: 'تغییر رمز عبور توسط کاربر',
            ip: c.ip,
        });
        return ok({ ok: true, message: 'رمز عبور با موفقیت تغییر کرد.' });
    });

    /* ---------- درخواست بازیابی رمز ---------- */
    router.post('/api/auth/forgot', async (c) => {
        checkRate(`forgot:${c.ip}`, config.rateLimits.forgot);
        const body = c.body || {};
        const v = new Validator();
        v.text('identifier', body.identifier ?? body.email ?? body.username, {
            label: 'ایمیل یا نام کاربری',
            required: true,
            max: 190,
        });
        const data = v.done();

        const user = findUserByIdentifier(db, data.identifier);
        if (user && user.status === 'active') {
            const pending = db
                .prepare("SELECT id, created_at FROM password_resets WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
                .get(user.id);
            const recent =
                pending && Date.now() - new Date(pending.created_at).getTime() < 60 * 60 * 1000;
            if (!recent) {
                db.prepare(
                    `INSERT INTO password_resets (user_id, token_hash, status, created_at, expires_at)
                     VALUES (?, '', 'pending', ?, ?)`
                ).run(user.id, nowIso(), addMinutes(60 * 24));
                audit(db, {
                    actorId: user.id,
                    actorLabel: user.username,
                    action: 'auth.reset_requested',
                    target: `user:${user.id}`,
                    detail: 'درخواست بازیابی رمز عبور',
                    ip: c.ip,
                });
            }
        }
        // پاسخ همیشه یکسان است تا وجود/عدم وجود حساب لو نرود.
        return ok({
            ok: true,
            message:
                'اگر این حساب در شارکوت ثبت شده باشد، درخواست بازیابی ثبت شد. مدیر سایت لینک تعیین رمز جدید را برایت می‌فرستد.',
        });
    });

    /* ---------- تعیین رمز جدید با توکن یک‌بارمصرف ---------- */
    router.post('/api/auth/reset', async (c) => {
        const body = c.body || {};
        const token = String(body.token ?? '').trim();
        const next = String(body.newPassword ?? body.password ?? '');
        const confirm = String(body.confirmPassword ?? body.password_confirm ?? next);

        const fields = {};
        if (!token) fields.token = 'توکن بازیابی موجود نیست.';
        const strength = checkPasswordStrength(next, { min: 8, label: 'رمز عبور جدید' });
        if (!strength.ok) fields.newPassword = strength.message;
        if (next && confirm !== next) fields.confirmPassword = 'رمز عبور جدید و تکرار آن یکسان نیستند.';
        if (Object.keys(fields).length) throw badRequest('VALIDATION', 'فرم تعیین رمز را کامل کن.', fields);

        const row = db
            .prepare("SELECT * FROM password_resets WHERE token_hash = ? AND status = 'approved'")
            .get(hashToken(token));
        if (!row || row.used_at || !row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) {
            throw badRequest('INVALID_TOKEN', 'این لینک بازیابی معتبر نیست یا منقضی شده است؛ دوباره درخواست بده.');
        }

        const hash = await hashPassword(next);
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(
            hash,
            nowIso(),
            row.user_id
        );
        db.prepare("UPDATE password_resets SET status = 'used', used_at = ? WHERE id = ?").run(nowIso(), row.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
        audit(db, {
            actorId: row.user_id,
            actorLabel: null,
            action: 'auth.password_reset',
            target: `user:${row.user_id}`,
            detail: 'تعیین رمز جدید با لینک بازیابی',
            ip: c.ip,
        });
        return ok({ ok: true, message: 'رمز عبور جدید ثبت شد؛ حالا می‌توانی وارد شوی.' });
    });

    return router;
}

export const AUTH_CONSTANTS = { RESET_LINK_MINUTES, MAX_FAILED, LOCK_MINUTES };
