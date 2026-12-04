/* ============================================================
   شارکوت | Charcot — سازندهٔ ایندکس جستجوی متن (نسخهٔ Node)
   ------------------------------------------------------------
   خروجی همان قالب قبلی js/search-index.json است، ولی این بار
   محتوا از دیتابیس خوانده می‌شود؛ پس هر تغییری که ادمین در پنل
   بدهد، بلافاصله در جستجوی سایت دیده می‌شود.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { nowIso, setMeta } from './db.mjs';
import { htmlToText, parsePage } from './content-parse.mjs';

export const MAX_TEXT = 4000;
export const MIN_TEXT = 40;
const INDEX_PAGE_MIN_TEXT = 250; // مثل نسخهٔ پایتون: در صفحهٔ اصلی فقط بخش‌های توضیحی

const PAGE_WEIGHT = {
    'index.html': 9,
    'basic-sciences.html': 1,
    'externship.html': 1,
    'clinical-notes.html': 1,
    'clinical-cases.html': 2,
    'pathophysiology.html': 2,
    'pre-internship.html': 2,
    'internship.html': 2,
};

export function buildSearchIndexData(db, root) {
    const pages = {};
    const pageRows = db
        .prepare("SELECT slug, title FROM pages WHERE status = 'published' ORDER BY sort_order ASC")
        .all();

    for (const page of pageRows) {
        const items = db
            .prepare(
                `SELECT item_key, title, body_html FROM items
                  WHERE page_slug = ? AND status = 'published'
                  ORDER BY sort_order ASC, id ASC`
            )
            .all(page.slug);
        const sections = [];
        const seen = new Set();
        for (const item of items) {
            let text = htmlToText(item.body_html);
            // بخش‌های بسیار کوتاه (مثلاً مطلبی که ادمین تازه ساخته و متن کمی دارد)
            // به‌جای حذف‌شدن، با عنوانشان قابل جستجو می‌مانند.
            if (text.length < MIN_TEXT) {
                if (String(item.title || '').length >= 6) text = item.title;
                else continue;
            }
            const key = `${item.item_key}|${item.title}`;
            if (seen.has(key)) continue;
            seen.add(key);
            // لنگر فقط وقتی معتبر است که واقعاً در HTML وجود داشته باشد؛
            // بخش‌های سرفصل‌محورِ بدون id، لنگر خالی می‌گیرند (مثل نسخهٔ پایتون).
            const anchor = /^sec-\d+$/.test(item.item_key) ? '' : item.item_key;
            sections.push({
                id: anchor,
                title: item.title,
                text: text.slice(0, MAX_TEXT),
            });
        }
        pages[page.slug] = {
            title: page.title,
            weight: PAGE_WEIGHT[page.slug] ?? 3,
            sections,
        };
    }

    // صفحهٔ اصلی: بخش‌های توضیحی و پرسش‌های متداول از فایل استاتیک خوانده می‌شوند
    const indexFile = path.join(root, 'index.html');
    if (fs.existsSync(indexFile)) {
        try {
            const parsed = parsePage('index.html', fs.readFileSync(indexFile, 'utf8'));
            const sections = [];
            const seen = new Set();
            for (const item of parsed.items) {
                const text = htmlToText(item.body_html);
                if (text.length < INDEX_PAGE_MIN_TEXT) continue;
                const key = `${item.item_key}|${item.title}`;
                if (seen.has(key)) continue;
                seen.add(key);
                sections.push({ id: '', title: item.title, text: text.slice(0, MAX_TEXT) });
            }
            pages['index.html'] = { title: parsed.title, weight: PAGE_WEIGHT['index.html'], sections };
        } catch (err) {
            console.error('[charcot] ایندکس صفحهٔ اصلی ساخته نشد:', err.message);
        }
    }

    return { generated: nowIso().slice(0, 10), pages };
}

export function writeSearchIndex(db, root, { verbose = false } = {}) {
    const data = buildSearchIndexData(db, root);
    const outFile = path.join(root, 'js', 'search-index.json');
    const json = JSON.stringify(data);
    const tmp = outFile + '.tmp';
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(tmp, json, 'utf8');
    fs.renameSync(tmp, outFile);
    const sections = Object.values(data.pages).reduce((sum, page) => sum + page.sections.length, 0);
    setMeta(db, 'search_index_at', nowIso());
    const stats = {
        pages: Object.keys(data.pages).length,
        sections,
        bytes: Buffer.byteLength(json, 'utf8'),
        file: path.relative(root, outFile),
    };
    if (verbose) {
        console.log(`[charcot] ایندکس جستجو: ${stats.pages} صفحه، ${stats.sections} بخش، ${(stats.bytes / 1024).toFixed(1)} کیلوبایت`);
    }
    return stats;
}
