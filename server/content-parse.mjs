/* ============================================================
   شارکوت | Charcot — خواندن و تجزیهٔ محتوای صفحه‌های HTML سایت
   ------------------------------------------------------------
   این ماژول «نسخهٔ اولیه» محتوا را از فایل‌های HTML استاتیک
   استخراج می‌کند تا در دیتابیس بذرپاشی شود. بعد از آن، مرجع
   اصلی محتوا جدول items است و پنل ادمین همان را ویرایش می‌کند.
   پشتیبانی از دو نوع بخش:
     • accordion : عناصر <div class="accordion-item" id="...">
     • section   : صفحه‌های سرفصل‌محور (h2/h3/h4)
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';

/** صفحه‌هایی که «محتوای آموزشی» ندارند و در دیتابیس بذر نمی‌خورند */
export const NON_CONTENT_PAGES = new Set(['index.html', 'admin.html', 'panel.html', '404.html', 'whats-new.html', 'print-cases.html']);

export function listSitePages(root) {
    return fs
        .readdirSync(root)
        .filter((name) => name.endsWith('.html') && !name.startsWith('_') && !NON_CONTENT_PAGES.has(name))
        .sort();
}

export function readText(file) {
    return fs.readFileSync(file, 'utf8');
}

/* ---------- ابزارهای HTML ---------- */
export function stripTags(html) {
    return String(html ?? '').replace(/<[^>]*>/g, '');
}

export function decodeEntities(text) {
    return String(text ?? '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&hellip;/g, '…')
        .replace(/&mdash;/g, '—');
}

export function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** HTML → متن ساده (برای ایندکس جستجو) */
export function htmlToText(html) {
    let s = String(html ?? '');
    s = s.replace(/<br\s*\/?>/gi, ' ');
    s = s.replace(/<\/(p|li|div|h1|h2|h3|h4|tr|section)>/gi, ' \n');
    s = s.replace(/<[^>]+>/g, ' ');
    s = decodeEntities(s);
    s = s.replace(/[\u25bc\u25b2]/g, ' ');
    s = s.replace(/[ \t\u200c]+/g, ' ');
    s = s.replace(/\n\s*\n+/g, '\n');
    return s.trim();
}

/**
 * پاک‌سازی HTML ورودی ادمین با روش «فهرست مجاز» (allow-list).
 * ------------------------------------------------------------
 * برخلاف روش‌های حذفی (regexهای «این را پاک کن»)، اینجا فقط تگ‌ها و
 * ویژگی‌های شناخته‌شده حفظ می‌شوند و بقیه بازنویسی می‌شود؛ پس ترفندهای
 * رایج مثل `<img/src=x/onerror=alert(1)>` یا `<svg/onload=...>` بی‌اثرند.
 */
const ALLOWED_TAGS = new Set([
    'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sup', 'sub', 'mark',
    'code', 'pre', 'kbd', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'span', 'div', 'section', 'article', 'aside',
    'figure', 'figcaption', 'img', 'table', 'caption', 'thead', 'tbody', 'tfoot',
    'tr', 'th', 'td', 'details', 'summary',
]);

const ALLOWED_ATTRS = new Set([
    'href', 'src', 'alt', 'title', 'class', 'id', 'rel', 'target', 'scope',
    'colspan', 'rowspan', 'dir', 'lang', 'width', 'height', 'loading', 'start',
    'role', 'aria-label', 'aria-hidden', 'aria-labelledby', 'aria-describedby',
    'aria-expanded', 'aria-controls', 'aria-selected',
]);

/** تگ‌هایی که باید همراه محتوایشان کامل حذف شوند */
const DROP_WITH_CONTENT = /<\s*(script|style|iframe|object|embed|form|template|svg|math|noscript|link|meta|base|input|button|textarea|select|option|label)\b[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi;

/** تطبیق یک تگ کامل (باز یا بسته) با پشتیبانی از مقدارهای نقل‌قول‌دار */
const TAG_RE = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

function safeUrl(value) {
    const url = String(value || '').trim().replace(/[\u0000-\u001f]/g, '');
    if (!url) return '';
    if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
    if (url.startsWith('#') || url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) return url;
    // مسیرهای نسبی داخلی مثل «clinical-notes.html#sle»
    if (/^[a-zA-Z0-9._~%\-]+([/?#][^\s"'<>]*)?$/.test(url)) return url;
    return '';
}

function escapeAttr(value) {
    return String(value ?? '')
        // «&» فقط وقتی escape می‌شود که از قبل بخشی از یک entity نباشد؛
        // این کار پاک‌سازی را idempotent نگه می‌دارد (اجرای دوباره = همان خروجی).
        .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * متن بین تگ‌ها: هر `<` باقی‌مانده escape می‌شود.
 * این خط دفاعی، «تگ باز و بسته‌نشده» را هم خنثی می‌کند؛ مثلاً
 *   <img src=x onerror=alert(1)
 * که بدون `>` تمام می‌شود و در قالب صفحه با `>` بعدی کامل می‌شد.
 */
function escapeText(text) {
    return String(text ?? '').replace(/</g, '&lt;');
}

function renderTag(isClosing, rawTag, rawAttrs) {
    const tag = String(rawTag).toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (isClosing) return `</${tag}>`;

    const attrs = [];
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]*)))?/g;
    let m;
    while ((m = attrRe.exec(rawAttrs || '')) !== null) {
        const name = String(m[1]).toLowerCase();
        if (!ALLOWED_ATTRS.has(name)) continue;
        const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
        if (name === 'href' || name === 'src') {
            const url = safeUrl(value);
            if (!url) continue;
            attrs.push(`${name}="${escapeAttr(url)}"`);
            continue;
        }
        if (name === 'target') {
            const target = String(value).trim();
            if (target !== '_blank' && target !== '_self') continue;
            attrs.push('target="' + target + '"');
            if (target === '_blank') attrs.push('rel="noopener noreferrer"');
            continue;
        }
        if (name === 'width' || name === 'height' || name === 'colspan' || name === 'rowspan' || name === 'start') {
            if (!/^\d{1,5}$/.test(String(value).trim())) continue;
            attrs.push(`${name}="${escapeAttr(String(value).trim())}"`);
            continue;
        }
        if (name === 'loading') {
            if (!['lazy', 'eager'].includes(String(value).trim())) continue;
        }
        attrs.push(`${name}="${escapeAttr(value)}"`);
    }
    return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`;
}

/**
 * پاک‌سازی HTML ورودی ادمین با روش «فهرست مجاز» (allow-list).
 * ------------------------------------------------------------
 * ۱) بلوک‌های خطرناک (script/style/iframe/svg/...) با محتوایشان حذف می‌شوند.
 * ۲) کامنت‌ها حذف می‌شوند.
 * ۳) فقط تگ‌ها و ویژگی‌های مجاز بازنویسی می‌شوند.
 * ۴) هر `<` باقی‌مانده در متن، escape می‌شود؛ پس تگ باز و بسته‌نشده هم
 *    نمی‌تواند با `>` قالب صفحه کامل شود و عنصر اجرایی بسازد.
 */
export function sanitizeHtml(html) {
    let s = String(html ?? '').replace(/\u0000/g, '');
    s = s.replace(DROP_WITH_CONTENT, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '');

    const tagRe = new RegExp(TAG_RE.source, 'g');
    const out = [];
    let last = 0;
    let m;
    while ((m = tagRe.exec(s)) !== null) {
        out.push(escapeText(s.slice(last, m.index)));
        out.push(renderTag(m[1] === '/', m[2], m[3] || ''));
        last = tagRe.lastIndex;
    }
    out.push(escapeText(s.slice(last)));
    return out.join('').trim();
}

/** اعتبارسنجی لینک‌های تنظیمات سایت (نوار اطلاعیه و ...) */
export function sanitizeLink(value) {
    return safeUrl(value);
}

/** جدا کردن ایموجی ابتدای عنوان: «🧪 فیزیولوژی» → {icon:'🧪', title:'فیزیولوژی'} */
export function splitIcon(rawTitle) {
    const text = String(rawTitle ?? '').replace(/\s+/g, ' ').trim();
    const match = text.match(/^([\p{Extended_Pictographic}\u200d\ufe0f\u20e3]+)\s*(.*)$/u);
    if (match && match[2]) {
        return { icon: match[1], title: match[2].trim() };
    }
    return { icon: '', title: text };
}

/** محتوای داخل <main>…</main> */
export function mainRegion(html) {
    const m = String(html ?? '').match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    return m ? m[1] : String(html ?? '');
}

export function pageTitle(html) {
    const h1 = String(html ?? '').match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1) return decodeEntities(stripTags(h1[1])).replace(/\s+/g, ' ').trim();
    const t = String(html ?? '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return t ? decodeEntities(stripTags(t[1])).replace(/\s+/g, ' ').trim() : '';
}

export function pageDescription(html) {
    const m = String(html ?? '').match(/<meta\s+name="description"\s+content="([^"]*)"/i);
    return m ? decodeEntities(m[1]).trim() : '';
}

/** متن پاراگراف معرفی صفحه (زیر تیتر) اگر وجود داشته باشد */
export function pageIntro(region) {
    const m = String(region ?? '').match(/<p class="page-desc"[^>]*>([\s\S]*?)<\/p>/i);
    return m ? decodeEntities(stripTags(m[1])).replace(/\s+/g, ' ').trim() : '';
}

/* ---------- جدا کردن بدنهٔ آکاردئون ---------- */
/**
 * محتوای داخل <div class="accordion-content"> … </div> را برمی‌گرداند.
 * مرز پایان با شمردن تودرتویی div پیدا می‌شود تا محتوای همسایه (مثل جعبهٔ
 * «قدم بعدی» که بعد از آخرین آکاردئون می‌آید) اشتباهاً داخل مطلب نیفتد.
 */
function accordionBody(chunk) {
    const marker = '<div class="accordion-content">';
    const idx = chunk.indexOf(marker);
    if (idx === -1) return '';
    const rest = chunk.slice(idx + marker.length);
    let depth = 1;
    const re = /<\/?div\b[^>]*>/gi;
    let m;
    while ((m = re.exec(rest)) !== null) {
        if (m[0].startsWith('</')) {
            depth -= 1;
            if (depth === 0) return rest.slice(0, m.index).trim();
        } else {
            depth += 1;
        }
    }
    return rest.trim();
}

function accordionTitle(headerHtml) {
    let inner = String(headerHtml ?? '').replace(
        /<span class="accordion-icon"[^>]*>[\s\S]*?<\/span>/gi,
        ' '
    );
    return decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim();
}

/* ---------- تجزیهٔ صفحه ---------- */
/**
 * @returns {{slug:string,title:string,description:string,items:Array<object>}}
 */
export function parsePage(slug, html) {
    const region = mainRegion(html);
    const title = pageTitle(html) || slug;
    const description = pageDescription(html);
    // متن معرفی صفحه (زیر تیتر) اولویت دارد؛ وگرنه توضیح متا استفاده می‌شود.
    const intro = pageIntro(region);
    const items = [];

    // نکته: ناحیهٔ main بدون تگ </main> بریده می‌شود؛ پس پایان رشته هم مرز معتبر است.
    const accRe = /<div class="accordion-item" id="([^"]+)"[^>]*>([\s\S]*?)(?=<div class="accordion-item" id="|<\/main>|$)/gi;
    let m;
    let order = 0;
    while ((m = accRe.exec(region)) !== null) {
        const key = m[1];
        const chunk = m[2];
        const header = chunk.match(/<button class="accordion-header"[^>]*>([\s\S]*?)<\/button>/i);
        const rawTitle = accordionTitle(header ? header[1] : '');
        const { icon, title: cleanTitle } = splitIcon(rawTitle);
        items.push({
            item_key: key,
            kind: 'accordion',
            level: 3,
            ordinal: order,
            title: cleanTitle || key,
            icon,
            subtitle: '',
            body_html: sanitizeHtml(accordionBody(chunk)),
            sort_order: order,
        });
        order += 1;
    }

    if (items.length === 0) {
        // صفحهٔ سرفصل‌محور
        const marks = [];
        const headRe = /<(h2|h3|h4)([^>]*)>([\s\S]*?)<\/\1>/gi;
        let h;
        while ((h = headRe.exec(region)) !== null) {
            marks.push({
                start: h.index,
                end: h.index + h[0].length,
                level: parseInt(h[1].slice(1), 10),
                attrs: h[2] || '',
                text: h[3],
            });
        }
        for (let i = 0; i < marks.length; i += 1) {
            const mark = marks[i];
            const stop = i + 1 < marks.length ? marks[i + 1].start : region.length;
            const idMatch = mark.attrs.match(/id="([^"]+)"/i);
            const rawTitle = decodeEntities(stripTags(mark.text)).replace(/\s+/g, ' ').trim();
            const { icon, title: cleanTitle } = splitIcon(rawTitle);
            let body = region.slice(mark.end, stop);
            body = body.replace(/(?:\s|<!--[\s\S]*?-->)+$/u, '');
            items.push({
                item_key: idMatch ? idMatch[1] : `sec-${i + 1}`,
                kind: 'section',
                level: mark.level,
                ordinal: i,
                title: cleanTitle || rawTitle || `بخش ${i + 1}`,
                icon,
                subtitle: '',
                body_html: sanitizeHtml(body),
                sort_order: i,
            });
        }
    }

    return { slug, title, description, intro, items };
}

/** تجزیهٔ همهٔ صفحه‌های محتوایی سایت */
export function parseSite(root) {
    const pages = [];
    for (const slug of listSitePages(root)) {
        const file = path.join(root, slug);
        try {
            const html = readText(file);
            const parsed = parsePage(slug, html);
            parsed.mtime = fs.statSync(file).mtime.toISOString();
            pages.push(parsed);
        } catch (err) {
            console.error('[charcot] تجزیهٔ صفحه ناموفق بود:', slug, err.message);
        }
    }
    return pages;
}
