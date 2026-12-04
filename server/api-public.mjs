/* ============================================================
   شارکوت | Charcot — API عمومی (محتوای سایت و تنظیمات)
   ------------------------------------------------------------
   این مسیرها برای همه باز است و فقط محتوای منتشرشده را برمی‌گرداند.
   بخش‌های «پنهان‌شده» فقط با پرچم status=hidden فرستاده می‌شوند تا
   صفحهٔ استاتیک بتواند آن‌ها را از دید کاربر بردارد.
   ============================================================ */

import { notFound } from './http.mjs';
import { getMeta, allSettings } from './db.mjs';
import { ok } from './api-shared.mjs';

export const PUBLIC_SETTING_KEYS = ['site', 'announcement', 'hero', 'stats', 'faq', 'footer'];

export function publicSettings(db) {
    const all = allSettings(db);
    const out = {};
    for (const key of PUBLIC_SETTING_KEYS) {
        if (all[key] !== undefined) out[key] = all[key];
    }
    return out;
}

export function pageContent(db, slug) {
    const page = db.prepare('SELECT slug, title, description, status, updated_at FROM pages WHERE slug = ?').get(slug);
    if (!page || page.status !== 'published') return null;
    const items = db
        .prepare(
            `SELECT id, item_key, kind, level, ordinal, title, icon, subtitle, body_html,
                    sort_order, status, origin, edited, updated_at
               FROM items
              WHERE page_slug = ?
              ORDER BY sort_order ASC, id ASC`
        )
        .all(slug);
    return { page, items };
}

export function registerPublicRoutes(router, ctx) {
    const { db } = ctx;

    router.get('/api/health', async () => {
        const counts = {
            pages: db.prepare('SELECT COUNT(*) AS n FROM pages').get().n,
            items: db.prepare('SELECT COUNT(*) AS n FROM items').get().n,
            users: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'user'").get().n,
        };
        // نکتهٔ امنیتی: هیچ مسیر فایلی یا اطلاعات داخلی سرور اینجا برنمی‌گردد.
        return ok({
            ok: true,
            service: 'charcot-backend',
            version: '1.0.0',
            schema: getMeta(db, 'schema_version', '1'),
            content_hash: getMeta(db, 'content_hash', ''),
            counts,
        });
    });

    router.get('/api/site', async () => {
        const payload = publicSettings(db);
        payload.version = getMeta(db, 'content_hash', '') || '1';
        return ok({ settings: payload, version: payload.version });
    });

    router.get('/api/content', async (c) => {
        const slug = String(c.query.get('page') || 'index.html').trim();
        const data = pageContent(db, slug);
        if (!data) throw notFound('این بخش از سایت پیدا نشد.');
        // محتوای بخش‌های پنهان هرگز برای مرورگر فرستاده نمی‌شود؛ فقط شناسه و
        // جایگاهشان می‌آید تا صفحهٔ استاتیک بتواند آن بخش را بردارد.
        const items = data.items.map((item) => {
            if (item.status === 'published') return item;
            return {
                item_key: item.item_key,
                kind: item.kind,
                level: item.level,
                ordinal: item.ordinal,
                sort_order: item.sort_order,
                status: 'hidden',
                origin: item.origin,
            };
        });
        return ok({ page: data.page, items });
    });

    return router;
}
