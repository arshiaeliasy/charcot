/* ============================================================
   شارکوت | Charcot — API پنل کاربری اعضا (فقط نقش «عضو»)
   ------------------------------------------------------------
   هر عضو فقط به اطلاعات خودش دسترسی دارد: پروفایل، نشان‌ها،
   نشست‌های فعال و حذف حساب خودش. هیچ‌کدام از این مسیرها اجازهٔ
   دیدن اطلاعات عضو دیگر یا کارهای مدیریتی نمی‌دهد.
   ============================================================ */

import crypto from 'node:crypto';
import { HttpError, badRequest, notFound } from './http.mjs';
import { verifyPassword } from './passwords.mjs';
import { revokeSessionHash, revokeOtherSessions, clearSessionCookie } from './auth.mjs';
import { nowIso, publicUser, audit } from './db.mjs';
import { Validator, ok, noContent, requireLogin } from './api-shared.mjs';

/** شناسهٔ عمومی نشست: از هش ذخیره‌شده مشتق می‌شود و خودِ توکن را لو نمی‌دهد. */
export function sessionId(storedTokenHash) {
    return crypto.createHash('sha256').update(String(storedTokenHash)).digest('hex').slice(0, 16);
}

function bookmarksOf(db, userId) {
    return db
        .prepare(
            `SELECT b.page_slug, b.item_key, b.title, b.created_at,
                    COALESCE(p.title, i.title, b.title, b.item_key) AS page_title
               FROM bookmarks b
               LEFT JOIN pages p ON p.slug = b.page_slug
               LEFT JOIN items i ON i.page_slug = b.page_slug AND i.item_key = b.item_key
              WHERE b.user_id = ?
              ORDER BY b.created_at DESC`
        )
        .all(userId);
}

function sessionsOf(db, userId, currentTokenHash) {
    return db
        .prepare('SELECT token, created_at, expires_at, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY created_at DESC')
        .all(userId)
        .map((row) => ({
            id: sessionId(row.token),
            created_at: row.created_at,
            expires_at: row.expires_at,
            ip: row.ip || '',
            user_agent: row.user_agent || '',
            current: row.token === currentTokenHash,
        }));
}

export function registerMemberRoutes(router, ctx) {
    const { db } = ctx;

    /* ---------- نمای کلی حساب ---------- */
    router.get('/api/me', async (c) => {
        const user = requireLogin(c);
        return ok({
            user: publicUser(user),
            bookmarks: bookmarksOf(db, user.id),
            sessions: sessionsOf(db, user.id, user.token),
            stats: {
                bookmarks: db.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ?').get(user.id).n,
            },
        });
    });

    /* ---------- ویرایش پروفایل ---------- */
    router.patch('/api/me', async (c) => {
        const user = requireLogin(c);
        const body = c.body || {};
        const v = new Validator();
        v.text('fullname', body.fullname, { label: 'نام و نام خانوادگی', required: true, min: 3, max: 80 });
        v.username('username', body.username);
        v.phone('phone', body.phone, { label: 'شمارهٔ موبایل', required: false });
        v.text('university', body.university, { label: 'دانشگاه', max: 120 });
        const data = v.done();

        const conflicts = {};
        const dupUser = db.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').get(data.username, user.id);
        if (dupUser) conflicts.username = 'این نام کاربری قبلاً گرفته شده است.';
        if (data.phone) {
            const dupPhone = db.prepare('SELECT id FROM users WHERE phone = ? AND id <> ?').get(data.phone, user.id);
            if (dupPhone) conflicts.phone = 'این شمارهٔ موبایل قبلاً ثبت شده است.';
        }
        if (Object.keys(conflicts).length) {
            throw new HttpError(409, 'ALREADY_REGISTERED', 'این اطلاعات قبلاً استفاده شده است.', conflicts);
        }

        db.prepare('UPDATE users SET fullname = ?, username = ?, phone = ?, university = ?, updated_at = ? WHERE id = ?').run(
            data.fullname,
            data.username,
            data.phone || null,
            data.university,
            nowIso(),
            user.id
        );
        audit(db, {
            actorId: user.id,
            actorLabel: data.username,
            action: 'member.profile_updated',
            target: `user:${user.id}`,
            detail: 'ویرایش پروفایل توسط عضو',
            ip: c.ip,
        });
        const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        return ok({ user: publicUser(fresh), message: 'پروفایل با موفقیت ذخیره شد.' });
    });

    /* ---------- نشان‌کردن یک بخش ---------- */
    router.post('/api/me/bookmarks', async (c) => {
        const user = requireLogin(c);
        const body = c.body || {};
        const pageSlug = String(body.page_slug ?? '').trim();
        const itemKey = String(body.item_key ?? '').trim();
        if (!pageSlug || !itemKey) {
            throw badRequest('VALIDATION', 'اطلاعات بخش ناقص است.');
        }
        const page = db.prepare('SELECT slug FROM pages WHERE slug = ? AND status = ?').get(pageSlug, 'published');
        const item = db
            .prepare('SELECT title, status FROM items WHERE page_slug = ? AND item_key = ?')
            .get(pageSlug, itemKey);
        if (!page || !item || item.status !== 'published') {
            throw notFound('این بخش در سایت پیدا نشد.');
        }
        const title = String(body.title ?? '').trim() || item.title;
        db.prepare(
            `INSERT INTO bookmarks (user_id, page_slug, item_key, title, created_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id, page_slug, item_key) DO UPDATE SET title = excluded.title`
        ).run(user.id, pageSlug, itemKey, title.slice(0, 200), nowIso());
        return ok({ bookmark: { page_slug: pageSlug, item_key: itemKey, title }, message: 'به نشان‌شده‌ها اضافه شد.' }, 201);
    });

    /* ---------- برداشتن نشان ---------- */
    router.delete('/api/me/bookmarks', async (c) => {
        const user = requireLogin(c);
        const pageSlug = c.query.get('page_slug') || '';
        const itemKey = c.query.get('item_key') || '';
        if (!pageSlug || !itemKey) throw badRequest('VALIDATION', 'اطلاعات بخش ناقص است.');
        db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND page_slug = ? AND item_key = ?').run(user.id, pageSlug, itemKey);
        return noContent();
    });

    /* ---------- خروج از یک دستگاه دیگر ---------- */
    router.post('/api/me/sessions/revoke', async (c) => {
        const user = requireLogin(c);
        const id = String((c.body || {}).id ?? '').trim();
        if (!id) throw badRequest('VALIDATION', 'شناسهٔ نشست را بفرست.', { id: 'شناسهٔ نشست لازم است.' });
        const rows = db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(user.id);
        const target = rows.find((row) => sessionId(row.token) === id);
        if (!target) throw notFound('این نشست پیدا نشد.');
        if (target.token === c.user.token) {
            throw badRequest('CURRENT_SESSION', 'برای خارج‌شدن از این دستگاه از دکمهٔ «خروج» استفاده کن.');
        }
        revokeSessionHash(db, target.token);
        audit(db, {
            actorId: user.id,
            actorLabel: user.username,
            action: 'member.session_revoked',
            target: `session:${id}`,
            detail: 'خروج از یک دستگاه دیگر',
            ip: c.ip,
        });
        return ok({ ok: true, message: 'آن دستگاه از حساب خارج شد.' });
    });

    /* ---------- خروج از همهٔ دستگاه‌ها ---------- */
    router.post('/api/me/sessions/revoke-all', async (c) => {
        const user = requireLogin(c);
        revokeOtherSessions(db, user.id, c.sessionToken);
        audit(db, {
            actorId: user.id,
            actorLabel: user.username,
            action: 'member.sessions_revoked_all',
            target: `user:${user.id}`,
            detail: 'خروج از همهٔ دستگاه‌های دیگر',
            ip: c.ip,
        });
        return ok({ ok: true, message: 'همهٔ دستگاه‌های دیگر از حساب خارج شدند.' });
    });

    /* ---------- تغییر رمز عبور از پنل (همان مسیر مشترک) ---------- */
    // در api-auth پیاده‌سازی شده است: POST /api/auth/change-password

    /* ---------- حذف حساب کاربری خود عضو ---------- */
    router.delete('/api/me', async (c) => {
        const user = requireLogin(c);
        const password = String((c.body || {}).password ?? '');
        if (!password) {
            throw badRequest('VALIDATION', 'برای حذف حساب، رمز عبور را وارد کن.', { password: 'رمز عبور لازم است.' });
        }
        const valid = await verifyPassword(password, user.password_hash);
        if (!valid) {
            throw badRequest('WRONG_PASSWORD', 'رمز عبور درست نیست.', { password: 'رمز عبور درست نیست.' });
        }
        db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
        audit(db, {
            actorId: null,
            actorLabel: user.username,
            action: 'member.account_deleted',
            target: `user:${user.id}`,
            detail: 'حذف حساب توسط خود عضو',
            ip: c.ip,
        });
        return ok({ ok: true, message: 'حساب کاربری حذف شد. خدانگهدار!' }, 200, {
            'Set-Cookie': clearSessionCookie(c.req),
        });
    });

    return router;
}
