/* ============================================================
   شارکوت | Charcot — API پنل ادمین
   ------------------------------------------------------------
   همهٔ این مسیرها با requireAdmin محافظت می‌شوند؛ یعنی فقط حسابی
   که role='admin' دارد (همان حساب مدیر) می‌تواند محتوا، کاربران و
   تنظیمات سایت را تغییر دهد. اعضای عادی هیچ راهی به این بخش ندارند.
   ============================================================ */

import { config, baseUrl } from './config.mjs';
import { HttpError, badRequest, forbidden, notFound } from './http.mjs';
import { generateToken, hashToken, generatePassword, hashPassword } from './passwords.mjs';
import { nowIso, addMinutes, publicUser, audit, allSettings, setSetting, getMeta } from './db.mjs';
import { AUTH_CONSTANTS } from './api-auth.mjs';
import { publicSettings, PUBLIC_SETTING_KEYS } from './api-public.mjs';
import { sanitizeHtml, sanitizeLink } from './content-parse.mjs';
import { Validator, ok, requireAdmin, paginate, likeParam, slugKey } from './api-shared.mjs';

/* ---------- پاک‌سازی تنظیمات سایت ---------- */
function text(value, max) {
    return String(value ?? '').replace(/\r/g, '').trim().slice(0, max);
}

function sanitizeSettings(input) {
    if (!input || typeof input !== 'object') {
        throw badRequest('VALIDATION', 'تنظیمات ارسالی معتبر نیست.');
    }
    const out = {};
    if (input.site) {
        const site = input.site;
        out.site = {
            title: text(site.title, 200) || 'شارکوت | Charcot',
            description: text(site.description, 500),
        };
    }
    if (input.announcement) {
        const a = input.announcement;
        const type = ['info', 'warn', 'success'].includes(String(a.type)) ? String(a.type) : 'info';
        out.announcement = {
            enabled: !!a.enabled,
            type,
            text: text(a.text, 400),
            link: sanitizeLink(a.link),
            link_label: text(a.link_label, 80),
        };
    }
    if (input.hero) {
        const h = input.hero;
        const notes = Array.isArray(h.notes) ? h.notes.slice(0, 6).map((n) => text(n, 90)).filter(Boolean) : [];
        out.hero = {
            badge: text(h.badge, 140),
            title_html: sanitizeHtml(text(h.title_html, 400)),
            text: text(h.text, 800),
            notes,
            cta_primary: text(h.cta_primary, 80),
            cta_secondary: text(h.cta_secondary, 80),
        };
    }
    if (input.stats) {
        if (!Array.isArray(input.stats)) throw badRequest('VALIDATION', 'آمار سایت باید فهرست باشد.');
        out.stats = input.stats.slice(0, 8).map((row) => ({
            value: text(row && row.value, 20),
            label: text(row && row.label, 60),
        })).filter((row) => row.value || row.label);
    }
    if (input.faq) {
        if (!Array.isArray(input.faq)) throw badRequest('VALIDATION', 'پرسش‌های متداول باید فهرست باشد.');
        out.faq = input.faq.slice(0, 40).map((row) => ({
            q: text(row && row.q, 250),
            a: text(row && row.a, 2000),
        })).filter((row) => row.q || row.a);
    }
    if (input.footer) {
        const f = input.footer;
        out.footer = {
            about: text(f.about, 500),
            tagline: text(f.tagline, 120),
            copyright: text(f.copyright, 220),
        };
    }
    if (Object.keys(out).length === 0) {
        throw badRequest('VALIDATION', 'هیچ تنظیم شناخته‌شده‌ای در درخواست نبود.');
    }
    return out;
}

/* ---------- وضعیت همگام‌سازی با گیت‌هاب ---------- */
function syncStatus(c) {
    const manager = c.sync;
    if (!manager) {
        return { enabled: false, reason: 'در این اجرا فعال نیست', pending: false };
    }
    const s = manager.state;
    return {
        enabled: !!s.enabled,
        reason: s.reason || null,
        last_push_at: s.lastPushAt,
        last_pull_at: s.lastPullAt,
        last_error: s.lastError,
        pushes: s.pushes,
        pending: !!s.dirty,
    };
}

/* ---------- نگاشت ردیف بخش محتوا ---------- */
function itemPayload(row) {
    return {
        id: row.id,
        page_slug: row.page_slug,
        item_key: row.item_key,
        kind: row.kind,
        level: row.level,
        ordinal: row.ordinal,
        title: row.title,
        icon: row.icon || '',
        subtitle: row.subtitle || '',
        body_html: row.body_html,
        sort_order: row.sort_order,
        status: row.status,
        origin: row.origin,
        edited: !!row.edited,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

export function registerAdminRoutes(router, ctx) {
    const { db, reindexNow, scheduleReindex } = ctx;

    const log = (c, user, action, target, detail) =>
        audit(db, {
            actorId: user.id,
            actorLabel: user.username,
            action,
            target,
            detail,
            ip: c.ip,
        });

    /* ---------- نمای کلی ---------- */
    router.get('/api/admin/overview', async (c) => {
        requireAdmin(c);
        const one = (sql, ...args) => db.prepare(sql).get(...args).n;
        return ok({
            counts: {
                users: one("SELECT COUNT(*) AS n FROM users WHERE role = 'user'"),
                activeUsers: one("SELECT COUNT(*) AS n FROM users WHERE role = 'user' AND status = 'active'"),
                disabledUsers: one("SELECT COUNT(*) AS n FROM users WHERE role = 'user' AND status = 'disabled'"),
                pages: one('SELECT COUNT(*) AS n FROM pages'),
                items: one('SELECT COUNT(*) AS n FROM items'),
                hiddenItems: one("SELECT COUNT(*) AS n FROM items WHERE status = 'hidden'"),
                customItems: one("SELECT COUNT(*) AS n FROM items WHERE origin = 'admin'"),
                editedItems: one('SELECT COUNT(*) AS n FROM items WHERE edited = 1'),
                bookmarks: one('SELECT COUNT(*) AS n FROM bookmarks'),
                resetRequests: one("SELECT COUNT(*) AS n FROM password_resets WHERE status = 'pending'"),
                sessions: one('SELECT COUNT(*) AS n FROM sessions'),
            },
            recentUsers: db
                .prepare(
                    `SELECT id, fullname, username, email, status, created_at, last_login_at
                       FROM users WHERE role = 'user' ORDER BY id DESC LIMIT 6`
                )
                .all(),
            recentAudit: db
                .prepare('SELECT id, actor_label, action, target, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 12')
                .all(),
            content_hash: getMeta(db, 'content_hash', ''),
            seeded_at: getMeta(db, 'content_seeded_at', ''),
            search_index_at: getMeta(db, 'search_index_at', ''),
            sync: syncStatus(c),
        });
    });

    /* ---------- صفحه‌ها ---------- */
    router.get('/api/admin/pages', async (c) => {
        requireAdmin(c);
        const rows = db
            .prepare(
                `SELECT p.slug, p.title, p.description, p.status, p.sort_order, p.updated_at,
                        (SELECT COUNT(*) FROM items i WHERE i.page_slug = p.slug) AS item_count,
                        (SELECT COUNT(*) FROM items i WHERE i.page_slug = p.slug AND i.status = 'hidden') AS hidden_count,
                        (SELECT COUNT(*) FROM items i WHERE i.page_slug = p.slug AND i.origin = 'admin') AS custom_count,
                        (SELECT COUNT(*) FROM items i WHERE i.page_slug = p.slug AND i.kind = 'accordion') AS accordion_count
                   FROM pages p
                  ORDER BY p.sort_order ASC`
            )
            .all();
        return ok({ pages: rows });
    });

    router.patch('/api/admin/pages/:slug', async (c) => {
        const admin = requireAdmin(c);
        const slug = c.params.slug;
        const page = db.prepare('SELECT * FROM pages WHERE slug = ?').get(slug);
        if (!page) throw notFound('این صفحه پیدا نشد.');

        const body = c.body || {};
        const v = new Validator();
        v.text('title', body.title ?? page.title, { label: 'عنوان صفحه', required: true, min: 2, max: 200 });
        v.text('description', body.description ?? page.description ?? '', { label: 'توضیح صفحه', max: 500 });
        v.choice('status', body.status ?? page.status, ['published', 'hidden'], { label: 'وضعیت صفحه' });
        const data = v.done();

        db.prepare('UPDATE pages SET title = ?, description = ?, status = ?, updated_at = ? WHERE slug = ?').run(
            data.title,
            data.description,
            data.status,
            nowIso(),
            slug
        );
        log(c, admin, 'page.updated', `page:${slug}`, `ویرایش صفحه (${data.status})`);
        return ok({ page: db.prepare('SELECT * FROM pages WHERE slug = ?').get(slug) });
    });

    /* ---------- بخش‌های محتوا ---------- */
    router.get('/api/admin/items', async (c) => {
        requireAdmin(c);
        const slug = String(c.query.get('page') || '').trim();
        const rows = slug
            ? db.prepare('SELECT * FROM items WHERE page_slug = ? ORDER BY sort_order ASC, id ASC').all(slug)
            : db.prepare('SELECT * FROM items ORDER BY page_slug ASC, sort_order ASC').all();
        return ok({ items: rows.map(itemPayload) });
    });

    router.post('/api/admin/items', async (c) => {
        const admin = requireAdmin(c);
        const body = c.body || {};
        const v = new Validator();
        v.text('page_slug', body.page_slug, { label: 'صفحه', required: true, max: 120 });
        v.text('title', body.title, { label: 'عنوان بخش', required: true, min: 2, max: 200 });
        v.text('icon', body.icon, { label: 'آیکون', max: 8 });
        v.text('subtitle', body.subtitle, { label: 'زیرعنوان', max: 300 });
        v.choice('status', body.status || 'published', ['published', 'hidden'], { label: 'وضعیت' });
        v.choice('kind', body.kind || '', ['accordion', 'section', ''], { label: 'نوع بخش', required: false });
        const data = v.done();

        const page = db.prepare('SELECT * FROM pages WHERE slug = ?').get(data.page_slug);
        if (!page) throw notFound('این صفحه پیدا نشد.');

        const bodyHtml = sanitizeHtml(String(body.body_html ?? ''));
        if (bodyHtml.length > config.maxBodyHtml) {
            throw badRequest('VALIDATION', 'متن این بخش بیش از حد بلند است.', { body_html: 'متن بیش از حد بلند است.' });
        }
        const accordionCount = db
            .prepare("SELECT COUNT(*) AS n FROM items WHERE page_slug = ? AND kind = 'accordion'")
            .get(data.page_slug).n;
        const kind = data.kind || (accordionCount > 0 ? 'accordion' : 'section');
        const level = [2, 3, 4].includes(Number(body.level)) ? Number(body.level) : kind === 'section' ? 3 : 3;

        let key = slugKey(body.item_key || data.title, 'cms');
        const taken = db.prepare('SELECT 1 FROM items WHERE page_slug = ? AND item_key = ?').get(data.page_slug, key);
        if (taken) key = `${key}-${Date.now().toString(36).slice(-4)}`;

        const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM items WHERE page_slug = ?').get(data.page_slug).m;
        const result = db
            .prepare(
                `INSERT INTO items (page_slug, item_key, kind, level, ordinal, title, icon, subtitle, body_html,
                                    sort_order, status, origin, edited, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', 1, ?, ?)`
            )
            .run(
                data.page_slug,
                key,
                kind,
                level,
                maxOrder + 1,
                data.title,
                data.icon,
                data.subtitle,
                bodyHtml,
                maxOrder + 1,
                data.status,
                nowIso(),
                nowIso()
            );
        log(c, admin, 'item.created', `item:${result.lastInsertRowid}`, `افزودن «${data.title}» به ${data.page_slug}`);
        scheduleReindex();
        const row = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(result.lastInsertRowid));
        return ok({ item: itemPayload(row) }, 201);
    });

    router.patch('/api/admin/items/:id', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
        if (!row) throw notFound('این بخش پیدا نشد.');

        const body = c.body || {};
        const v = new Validator();
        v.text('title', body.title ?? row.title, { label: 'عنوان بخش', required: true, min: 2, max: 200 });
        v.text('icon', body.icon ?? row.icon ?? '', { label: 'آیکون', max: 8 });
        v.text('subtitle', body.subtitle ?? row.subtitle ?? '', { label: 'زیرعنوان', max: 300 });
        v.choice('status', body.status ?? row.status, ['published', 'hidden'], { label: 'وضعیت' });
        const data = v.done();

        const bodyHtml =
            body.body_html === undefined ? row.body_html : sanitizeHtml(String(body.body_html ?? ''));
        if (bodyHtml.length > config.maxBodyHtml) {
            throw badRequest('VALIDATION', 'متن این بخش بیش از حد بلند است.', { body_html: 'متن بیش از حد بلند است.' });
        }
        const level = [2, 3, 4].includes(Number(body.level)) ? Number(body.level) : row.level;
        const sortOrder = Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : row.sort_order;

        db.prepare(
            `UPDATE items SET title = ?, icon = ?, subtitle = ?, body_html = ?, level = ?, sort_order = ?,
                              status = ?, edited = 1, updated_at = ?
              WHERE id = ?`
        ).run(data.title, data.icon, data.subtitle, bodyHtml, level, sortOrder, data.status, nowIso(), id);
        log(c, admin, 'item.updated', `item:${id}`, `ویرایش «${data.title}» در ${row.page_slug}`);
        scheduleReindex();
        return ok({ item: itemPayload(db.prepare('SELECT * FROM items WHERE id = ?').get(id)) });
    });

    router.delete('/api/admin/items/:id', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
        if (!row) throw notFound('این بخش پیدا نشد.');

        if (row.origin === 'admin') {
            db.prepare('DELETE FROM items WHERE id = ?').run(id);
            log(c, admin, 'item.deleted', `item:${id}`, `حذف کامل بخش «${row.title}»`);
            scheduleReindex();
            return ok({ mode: 'deleted', id });
        }
        db.prepare("UPDATE items SET status = 'hidden', updated_at = ? WHERE id = ?").run(nowIso(), id);
        log(c, admin, 'item.hidden', `item:${id}`, `پنهان‌کردن بخش «${row.title}»`);
        scheduleReindex();
        return ok({ mode: 'hidden', id });
    });

    router.post('/api/admin/items/:id/restore', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
        if (!row) throw notFound('این بخش پیدا نشد.');
        db.prepare("UPDATE items SET status = 'published', updated_at = ? WHERE id = ?").run(nowIso(), id);
        log(c, admin, 'item.restored', `item:${id}`, `بازگرداندن بخش «${row.title}»`);
        scheduleReindex();
        return ok({ item: itemPayload(db.prepare('SELECT * FROM items WHERE id = ?').get(id)) });
    });

    /** جابه‌جایی یک پله بالا/پایین در همان صفحه */
    router.post('/api/admin/items/:id/move', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const direction = String((c.body || {}).direction || '').trim();
        if (!['up', 'down'].includes(direction)) {
            throw badRequest('VALIDATION', 'جهت جابه‌جایی مشخص نیست.');
        }
        const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
        if (!row) throw notFound('این بخش پیدا نشد.');

        const neighbours = db
            .prepare('SELECT id, sort_order FROM items WHERE page_slug = ? ORDER BY sort_order ASC, id ASC')
            .all(row.page_slug);
        const index = neighbours.findIndex((n) => n.id === id);
        const swapWith = direction === 'up' ? neighbours[index - 1] : neighbours[index + 1];
        if (!swapWith) {
            return ok({ ok: true, moved: false, message: 'بخش در ابتدا/انتهای فهرست است.' });
        }
        const a = row.sort_order;
        const b = swapWith.sort_order;
        db.prepare('UPDATE items SET sort_order = ? WHERE id = ?').run(b, row.id);
        db.prepare('UPDATE items SET sort_order = ? WHERE id = ?').run(a, swapWith.id);
        log(c, admin, 'item.moved', `item:${id}`, `جابه‌جایی «${row.title}» به ${direction === 'up' ? 'بالا' : 'پایین'}`);
        scheduleReindex();
        return ok({
            ok: true,
            moved: true,
            items: db
                .prepare('SELECT * FROM items WHERE page_slug = ? ORDER BY sort_order ASC, id ASC')
                .all(row.page_slug)
                .map(itemPayload),
        });
    });

    /** ترتیب کامل یک صفحه */
    router.post('/api/admin/items/reorder', async (c) => {
        const admin = requireAdmin(c);
        const body = c.body || {};
        const slug = String(body.page_slug || '').trim();
        const order = Array.isArray(body.order) ? body.order.map(String) : [];
        if (!slug || order.length === 0) throw badRequest('VALIDATION', 'فهرست ترتیب ناقص است.');
        const rows = db.prepare('SELECT item_key FROM items WHERE page_slug = ?').all(slug);
        const known = new Set(rows.map((r) => r.item_key));
        const missing = order.filter((key) => !known.has(key));
        if (missing.length) throw badRequest('VALIDATION', 'بعضی از بخش‌ها در این صفحه نیستند.');
        order.forEach((key, index) => {
            db.prepare('UPDATE items SET sort_order = ?, updated_at = ? WHERE page_slug = ? AND item_key = ?').run(
                index,
                nowIso(),
                slug,
                key
            );
        });
        log(c, admin, 'items.reordered', `page:${slug}`, `تغییر ترتیب ${order.length} بخش`);
        scheduleReindex();
        return ok({ ok: true });
    });

    /* ---------- کاربران (اعضا) ---------- */
    router.get('/api/admin/users', async (c) => {
        requireAdmin(c);
        const { page, limit, offset } = paginate(c.query);
        const q = c.query.get('q') || '';
        const status = c.query.get('status') || '';
        const role = c.query.get('role') || '';
        const where = [];
        const args = [];
        const like = likeParam(q);
        if (like) {
            where.push("(fullname LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
            args.push(like, like, like, like);
        }
        if (['active', 'disabled'].includes(status)) {
            where.push('status = ?');
            args.push(status);
        }
        if (['user', 'admin'].includes(role)) {
            where.push('role = ?');
            args.push(role);
        } else {
            where.push("role = 'user'");
        }
        const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
        const total = db.prepare(`SELECT COUNT(*) AS n FROM users ${clause}`).get(...args).n;
        const users = db
            .prepare(
                `SELECT u.id, u.fullname, u.username, u.email, u.phone, u.university, u.role, u.status,
                        u.created_at, u.updated_at, u.last_login_at, u.locked_until, u.must_change_password,
                        (SELECT COUNT(*) FROM bookmarks b WHERE b.user_id = u.id) AS bookmark_count,
                        (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS session_count
                   FROM users u ${clause}
                  ORDER BY u.id DESC LIMIT ? OFFSET ?`
            )
            .all(...args, limit, offset);
        return ok({ users, total, page, limit });
    });

    router.patch('/api/admin/users/:id', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        if (!row) throw notFound('این کاربر پیدا نشد.');
        if (row.role === 'admin') {
            throw forbidden('ADMIN_IMMUTABLE', 'حساب مدیر سایت از این مسیر قابل تغییر نیست.');
        }
        if (c.body && c.body.role && c.body.role !== 'user') {
            throw badRequest('ROLE_LOCKED', 'نقش اعضا همیشه «عضو» است و به ادمین ارتقا داده نمی‌شود.');
        }

        const body = c.body || {};
        const v = new Validator();
        v.text('fullname', body.fullname ?? row.fullname, { label: 'نام و نام خانوادگی', required: true, min: 3, max: 80 });
        v.email('email', body.email ?? row.email);
        v.phone('phone', body.phone ?? row.phone ?? '', { label: 'شمارهٔ موبایل' });
        v.text('university', body.university ?? row.university ?? '', { label: 'دانشگاه', max: 120 });
        v.choice('status', body.status ?? row.status, ['active', 'disabled'], { label: 'وضعیت حساب' });
        const data = v.done();

        const conflicts = {};
        const dupEmail = db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').get(data.email, id);
        if (dupEmail) conflicts.email = 'این ایمیل برای کاربر دیگری ثبت شده است.';
        if (data.phone) {
            const dupPhone = db.prepare('SELECT id FROM users WHERE phone = ? AND id <> ?').get(data.phone, id);
            if (dupPhone) conflicts.phone = 'این شماره برای کاربر دیگری ثبت شده است.';
        }
        if (Object.keys(conflicts).length) {
            throw new HttpError(409, 'ALREADY_REGISTERED', 'این اطلاعات تکراری است.', conflicts);
        }

        db.prepare(
            'UPDATE users SET fullname = ?, email = ?, phone = ?, university = ?, status = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
        ).run(data.fullname, data.email, data.phone || null, data.university, data.status, nowIso(), id);
        if (data.status === 'disabled') {
            db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        }
        log(c, admin, 'user.updated', `user:${id}`, `ویرایش کاربر «${row.username}» (${data.status})`);
        return ok({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
    });

    /** ساخت رمز موقت برای یک عضو */
    router.post('/api/admin/users/:id/reset-password', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        if (!row) throw notFound('این کاربر پیدا نشد.');
        if (row.role === 'admin') throw forbidden('ADMIN_IMMUTABLE', 'برای تغییر رمز مدیر، از بخش «امنیت» استفاده کن.');

        const temp = generatePassword(12);
        const hash = await hashPassword(temp);
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(
            hash,
            nowIso(),
            id
        );
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        db.prepare("UPDATE password_resets SET status = 'used', used_at = ? WHERE user_id = ? AND status IN ('pending','approved')").run(
            nowIso(),
            id
        );
        log(c, admin, 'user.password_reset', `user:${id}`, `ساخت رمز موقت برای «${row.username}»`);
        return ok({
            tempPassword: temp,
            message: 'رمز موقت ساخته شد؛ آن را به عضو بده و بخواه بعد از ورود تغییرش دهد.',
        });
    });

    router.delete('/api/admin/users/:id', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        if (!row) throw notFound('این کاربر پیدا نشد.');
        if (row.role === 'admin') throw forbidden('ADMIN_IMMUTABLE', 'حساب مدیر سایت حذف نمی‌شود.');
        db.prepare('DELETE FROM users WHERE id = ?').run(id);
        log(c, admin, 'user.deleted', `user:${id}`, `حذف کاربر «${row.username}» (${row.email})`);
        return ok({ ok: true, message: 'کاربر حذف شد.' });
    });

    /* ---------- تنظیمات سایت ---------- */
    router.get('/api/admin/settings', async (c) => {
        requireAdmin(c);
        return ok({ settings: publicSettings(db), keys: PUBLIC_SETTING_KEYS });
    });

    router.put('/api/admin/settings', async (c) => {
        const admin = requireAdmin(c);
        const body = c.body || {};
        const incoming = body.settings && typeof body.settings === 'object' ? body.settings : body;
        const clean = sanitizeSettings(incoming);
        for (const [key, value] of Object.entries(clean)) {
            setSetting(db, key, value);
        }
        log(c, admin, 'settings.updated', 'settings', `به‌روزرسانی: ${Object.keys(clean).join(', ')}`);
        return ok({ settings: publicSettings(db), updated: Object.keys(clean) });
    });

    /* ---------- درخواست‌های بازیابی رمز ---------- */
    router.get('/api/admin/reset-requests', async (c) => {
        requireAdmin(c);
        const rows = db
            .prepare(
                `SELECT r.id, r.status, r.created_at, r.expires_at, r.used_at,
                        u.id AS user_id, u.fullname, u.username, u.email, u.phone, u.status AS user_status
                   FROM password_resets r JOIN users u ON u.id = r.user_id
                  ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, r.id DESC
                  LIMIT 100`
            )
            .all();
        return ok({ requests: rows });
    });

    router.post('/api/admin/reset-requests/:id/approve', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM password_resets WHERE id = ?').get(id);
        if (!row) throw notFound('این درخواست پیدا نشد.');
        if (row.status === 'used') throw badRequest('ALREADY_USED', 'این درخواست قبلاً استفاده شده است.');

        const token = generateToken(32);
        const expiresAt = addMinutes(AUTH_CONSTANTS.RESET_LINK_MINUTES);
        db.prepare("UPDATE password_resets SET token_hash = ?, status = 'approved', expires_at = ?, used_at = NULL WHERE id = ?").run(
            hashToken(token),
            expiresAt,
            id
        );
        const user = db.prepare('SELECT username, email FROM users WHERE id = ?').get(row.user_id);
        const link = `${baseUrl(c.req)}/index.html#reset=${token}`;
        log(c, admin, 'reset.approved', `reset:${id}`, `صدور لینک بازیابی برای «${user.username}»`);
        return ok({
            link,
            expires_at: expiresAt,
            user,
            message: `این لینک تا ${AUTH_CONSTANTS.RESET_LINK_MINUTES} دقیقه معتبر است؛ آن را برای کاربر بفرست.`,
        });
    });

    router.post('/api/admin/reset-requests/:id/reject', async (c) => {
        const admin = requireAdmin(c);
        const id = Number(c.params.id);
        const row = db.prepare('SELECT * FROM password_resets WHERE id = ?').get(id);
        if (!row) throw notFound('این درخواست پیدا نشد.');
        db.prepare("UPDATE password_resets SET status = 'rejected' WHERE id = ?").run(id);
        log(c, admin, 'reset.rejected', `reset:${id}`, 'رد درخواست بازیابی رمز');
        return ok({ ok: true });
    });

    /* ---------- بازسازی ایندکس جستجو ---------- */
    router.post('/api/admin/reindex', async (c) => {
        const admin = requireAdmin(c);
        const result = await reindexNow();
        log(c, admin, 'search.reindexed', 'search-index', `بازسازی ایندکس (${result.sections} بخش)`);
        return ok({ ok: true, ...result, message: `ایندکس جستجو بازسازی شد (${result.sections} بخش).` });
    });

    /* ---------- ذخیرهٔ فوری پشتیبان در گیت‌هاب ---------- */
    router.post('/api/admin/sync', async (c) => {
        const admin = requireAdmin(c);
        const manager = c.sync;
        if (!manager || !manager.state.enabled) {
            throw badRequest(
                'SYNC_DISABLED',
                'همگام‌سازی با گیت‌هاب فعال نیست. مقدارهای GITHUB_BACKUP_REPO و GITHUB_BACKUP_TOKEN را در تنظیمات سرور بگذار.'
            );
        }
        const result = await manager.pushNow({ force: true });
        if (!result.pushed) {
            throw new HttpError(502, 'SYNC_FAILED', result.error || result.reason || 'ذخیرهٔ پشتیبان ناموفق بود.');
        }
        log(c, admin, 'sync.pushed', 'github', `پشتیبان ${Math.round(result.bytes / 1024)} کیلوبایتی ذخیره شد`);
        return ok({
            ok: true,
            bytes: result.bytes,
            encrypted: result.encrypted,
            message: 'پشتیبان با موفقیت در مخزن گیت‌هاب ذخیره شد.',
        });
    });

    /* ---------- گزارش رویدادها ---------- */
    router.get('/api/admin/audit', async (c) => {
        requireAdmin(c);
        const limit = Math.min(200, Math.max(1, parseInt(c.query.get('limit') || '60', 10) || 60));
        const rows = db
            .prepare('SELECT id, actor_id, actor_label, action, target, detail, ip, created_at FROM audit_log ORDER BY id DESC LIMIT ?')
            .all(limit);
        return ok({ entries: rows });
    });

    /* ---------- داده‌های خام برای پشتیبان‌گیری ---------- */
    router.get('/api/admin/export', async (c) => {
        const admin = requireAdmin(c);
        log(c, admin, 'data.exported', 'all', 'دریافت خروجی پشتیبان');
        return ok({
            exported_at: nowIso(),
            settings: allSettings(db),
            pages: db.prepare('SELECT * FROM pages').all(),
            items: db.prepare('SELECT * FROM items').all(),
        });
    });

    return router;
}
