/* ============================================================
   شارکوت | Charcot — بذرپاشی محتوا: از فایل‌های HTML به دیتابیس
   ------------------------------------------------------------
   • بار اول: همهٔ صفحه‌ها و بخش‌ها ساخته می‌شوند.
   • دفعات بعد: بخش‌های تازه اضافه می‌شوند و تغییرات فایل‌های HTML
     فقط روی بخش‌هایی اعمال می‌شود که ادمین آن‌ها را ویرایش نکرده
     باشد (edited = 0). پس ویرایش‌های پنل ادمین هرگز پاک نمی‌شوند.
   ============================================================ */

import crypto from 'node:crypto';
import { nowIso, setMeta, getMeta, tx } from './db.mjs';
import { parseSite } from './content-parse.mjs';

export function seedContent(db, root, { verbose = false } = {}) {
    const pages = parseSite(root);
    const stats = { pages: 0, pagesNew: 0, items: 0, inserted: 0, refreshed: 0, kept: 0 };

    tx(db, () => {
        let order = 0;
        for (const page of pages) {
            const existing = db.prepare('SELECT slug, title, description FROM pages WHERE slug = ?').get(page.slug);
            // توضیح صفحه: متن معرفی دیدنی (اگر باشد) وگرنه توضیح متا
            const desiredDescription = page.intro || page.description;
            if (!existing) {
                db.prepare(
                    `INSERT INTO pages (slug, title, description, sort_order, status, updated_at)
                     VALUES (?, ?, ?, ?, 'published', ?)`
                ).run(page.slug, page.title, desiredDescription, order, nowIso());
                stats.pagesNew += 1;
            } else {
                db.prepare('UPDATE pages SET sort_order = ? WHERE slug = ?').run(order, page.slug);
                // اگر توضیح ذخیره‌شده همان مقدار خودکارِ متا باشد، با متن معرفی
                // واقعی صفحه جایگزین می‌شود (ویرایش دستی ادمین دست‌نخورده می‌ماند).
                if (page.intro && existing.description === page.description && page.intro !== page.description) {
                    db.prepare('UPDATE pages SET description = ?, updated_at = ? WHERE slug = ?').run(
                        page.intro,
                        nowIso(),
                        page.slug
                    );
                    stats.pagesRefreshed = (stats.pagesRefreshed || 0) + 1;
                }
            }
            stats.pages += 1;
            order += 1;

            let itemOrder = 0;
            for (const item of page.items) {
                stats.items += 1;
                const row = db
                    .prepare('SELECT id, origin, edited FROM items WHERE page_slug = ? AND item_key = ?')
                    .get(page.slug, item.item_key);

                if (!row) {
                    db.prepare(
                        `INSERT INTO items
                           (page_slug, item_key, kind, level, ordinal, title, icon, subtitle,
                            body_html, sort_order, status, origin, edited, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'static', 0, ?, ?)`
                    ).run(
                        page.slug,
                        item.item_key,
                        item.kind,
                        item.level,
                        item.ordinal,
                        item.title,
                        item.icon,
                        item.subtitle,
                        item.body_html,
                        itemOrder,
                        nowIso(),
                        nowIso()
                    );
                    stats.inserted += 1;
                } else if (row.origin === 'static' && !row.edited) {
                    db.prepare(
                        `UPDATE items
                            SET kind = ?, level = ?, ordinal = ?, title = ?, icon = ?, subtitle = ?,
                                body_html = ?, updated_at = ?
                          WHERE id = ?`
                    ).run(
                        item.kind,
                        item.level,
                        item.ordinal,
                        item.title,
                        item.icon,
                        item.subtitle,
                        item.body_html,
                        nowIso(),
                        row.id
                    );
                    stats.refreshed += 1;
                } else {
                    stats.kept += 1;
                }
                itemOrder += 1;
            }
        }
        setMeta(db, 'content_seeded_at', nowIso());
        setMeta(db, 'content_hash', contentSignature(pages));
    });

    if (verbose) {
        console.log(
            `[charcot] بذرپاشی محتوا: ${stats.pages} صفحه (${stats.pagesNew} تازه) — ` +
                `${stats.items} بخش (${stats.inserted} درج، ${stats.refreshed} نوسازی، ${stats.kept} دست‌نخورده)`
        );
    }
    return stats;
}

export function contentSignature(pages) {
    const h = crypto.createHash('sha1');
    for (const page of pages) {
        h.update(page.slug);
        h.update('|');
        h.update(page.title);
        h.update('|');
        h.update(String(page.items.length));
        h.update(';');
    }
    return h.digest('hex').slice(0, 16);
}

/** آیا فایل‌های سایت از آخرین بذرپاشی تغییر کرده‌اند؟ */
export function contentChanged(db, root) {
    try {
        const pages = parseSite(root);
        return getMeta(db, 'content_hash', '') !== contentSignature(pages);
    } catch {
        return false;
    }
}
