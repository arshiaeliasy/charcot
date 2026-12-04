/* ============================================================
   شارکوت | Charcot — رندر محتوا روی سرور
   ------------------------------------------------------------
   تغییرات پنل ادمین (ویرایش، افزودن، پنهان‌کردن) مستقیماً روی HTML
   سروشده اعمال می‌شود. چرا این کار مهم است؟

     • «پنهان‌کردن» یک مطلب واقعاً آن را از خروجی حذف می‌کند؛ با
       روش کلاینتی، متن پنهان‌شده همچنان در view-source دیده می‌شد.
     • متن ویرایش‌شده جایگزین متن قدیمی می‌شود؛ پس نسخهٔ قبلی در
       فایل استاتیک باقی نمی‌ماند.
     • بدون جاوااسکریپت هم محتوای تازه دیده می‌شود (سازگاری با
       خزنده‌های جستجو و مرورگرهای قدیمی).
   فایل‌های HTML روی دیسک دست‌نخورده می‌مانند؛ رندر فقط در زمان سرو
   انجام می‌شود و با کلید نسخهٔ محتوا کش می‌شود.
   ============================================================ */

import { escapeHtml, sanitizeHtml } from './content-parse.mjs';

/**
 * متن مطلب پیش از درج در صفحه دوباره پاک‌سازی می‌شود (دفاع لایه‌ای).
 * حتی اگر رکوردی در دیتابیس از نسخهٔ قدیمی‌تر یا راه دیگری وارد شده باشد،
 * چیزی اجرایی به مرورگر کاربران نمی‌رسد.
 */
function safeBody(html) {
    return sanitizeHtml(html);
}

const ICON_SPAN = '<span class="accordion-icon" aria-hidden="true">▼</span>';
/* ---------- ابزارهای متنی ---------- */
function splitMain(html) {
    const m = String(html).match(/<main([^>]*)>([\s\S]*)<\/main>/i);
    if (!m) return null;
    return { before: html.slice(0, m.index), attrs: m[1], inner: m[2], after: html.slice(m.index + m[0].length) };
}

function indentOf(text) {
    const m = String(text).match(/(^|\n)([ \t]*)<div class="accordion-item"/);
    return m ? m[2] : '        ';
}

/* ---------- رندر آکاردئون ---------- */
function renderAccordionItem(item, indent) {
    const title = `${item.icon ? item.icon + ' ' : ''}${item.title}`;
    return (
        `<div class="accordion-item" id="${escapeHtml(item.item_key)}">\n` +
        `${indent}    <button class="accordion-header" type="button" aria-expanded="false">\n` +
        `${indent}        <span>${escapeHtml(title)}</span>\n` +
        `${indent}        ${ICON_SPAN}\n` +
        `${indent}    </button>\n` +
        `${indent}    <div class="accordion-content">\n` +
        `${safeBody(item.body_html)}\n` +
        `${indent}    </div>\n` +
        `${indent}</div>`
    );
}

/** پایان «بلوک خودِ آیتم» با شمردن تودرتویی div (شروع از عمق ۱) */
function ownBlockEnd(chunk) {
    let depth = 1;
    const re = /<\/?div\b[^>]*>/gi;
    let m;
    while ((m = re.exec(chunk)) !== null) {
        if (m[0].startsWith('</')) {
            depth -= 1;
            if (depth === 0) return re.lastIndex;
        } else {
            depth += 1;
        }
    }
    return chunk.length;
}

function renderAccordionPage(parts, items) {
    const inner = parts.inner;
    const re = /<div class="accordion-item" id="([^"]+)"[^>]*>/gi;
    const marks = [];
    let m;
    while ((m = re.exec(inner)) !== null) {
        marks.push({ key: m[1], openEnd: m.index + m[0].length, index: m.index });
    }
    if (marks.length === 0) return null;

    const beforeFirst = inner.slice(0, marks[0].index);
    const indent = indentOf(inner) || '        ';

    // برای هر آیتم: «پیشوند» = هر چیزی که بین پایان آیتم قبلی و شروع این آیتم
    // است (کامنت‌ها، تیترهای گروهی مثل «کورس‌های مینور»، جعبه‌های نکته و ...).
    // این محتوا همراه همان آیتم جابه‌جا می‌شود تا ترتیب ادمین هم درست بماند.
    const prefixes = new Map();
    let cursor = marks[0].index;
    for (let i = 0; i < marks.length; i += 1) {
        const stop = i + 1 < marks.length ? marks[i + 1].index : inner.length;
        const chunk = inner.slice(marks[i].openEnd, stop);
        const ownEnd = marks[i].openEnd + ownBlockEnd(chunk);
        prefixes.set(marks[i].key, inner.slice(cursor, marks[i].index));
        cursor = ownEnd;
    }
    const afterAll = inner.slice(cursor);

    const ordered = items
        .filter((item) => item.status === 'published')
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);

    let out = beforeFirst;
    for (const item of ordered) {
        const known = prefixes.has(item.item_key);
        // فقط مطلب‌هایی که در فایل استاتیک وجود دارند یا ادمین ساخته‌اند رندر می‌شوند
        if (!known && item.origin !== 'admin') continue;
        if (known) out += prefixes.get(item.item_key);
        out += renderAccordionItem(item, indent) + '\n\n';
    }
    out += afterAll;

    return parts.before + '<main' + parts.attrs + '>' + out + '</main>' + parts.after;
}

/* ---------- رندر صفحه‌های سرفصل‌محور ---------- */
function renderSectionPage(parts, items) {
    const inner = parts.inner;
    const headRe = /<(h2|h3|h4)([^>]*)>([\s\S]*?)<\/\1>/gi;
    const marks = [];
    let m;
    while ((m = headRe.exec(inner)) !== null) {
        marks.push({
            index: m.index,
            end: m.index + m[0].length,
            full: m[0],
            level: parseInt(m[1].slice(1), 10),
            attrs: m[2] || '',
        });
    }
    if (marks.length === 0) return null;

    const beforeFirst = inner.slice(0, marks[0].index);
    const blocks = [];
    for (let i = 0; i < marks.length; i += 1) {
        const stop = i + 1 < marks.length ? marks[i + 1].index : inner.length;
        blocks.push({
            heading: marks[i].full,
            level: marks[i].level,
            body: inner.slice(marks[i].end, stop),
            ordinal: i,
        });
    }

    const usedOrdinals = new Set();
    let out = beforeFirst;
    const ordered = items
        .filter((item) => item.status === 'published')
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);

    for (const item of ordered) {
        const block = item.kind === 'section' && item.ordinal >= 0 && item.ordinal < blocks.length ? blocks[item.ordinal] : null;
        if (block && !usedOrdinals.has(block.ordinal)) {
            usedOrdinals.add(block.ordinal);
            if (item.origin === 'static' && !item.edited) {
                // دست‌نخورده: عیناً همان نشانه‌گذاری فایل حفظ می‌شود
                out += block.heading + block.body;
                continue;
            }
            const title = `${item.icon ? item.icon + ' ' : ''}${item.title}`;
            out += `<h${item.level || block.level} id="${escapeHtml(item.item_key)}">${escapeHtml(title)}</h${item.level || block.level}>\n`;
            out += `<div class="cms-section-body">\n${safeBody(item.body_html)}\n</div>\n`;
            continue;
        }
        if (item.origin !== 'admin') continue;
        const title = `${item.icon ? item.icon + ' ' : ''}${item.title}`;
        out += `<h${item.level || 3} id="${escapeHtml(item.item_key)}">${escapeHtml(title)}</h${item.level || 3}>\n`;
        out += `<div class="cms-section-body">\n${safeBody(item.body_html)}\n</div>\n`;
    }

    // بلوک‌هایی که در دیتابیس نیستند (مثلاً بخش تازه‌ای در فایل) حفظ می‌شوند
    blocks.forEach((block) => {
        if (!usedOrdinals.has(block.ordinal)) out += block.heading + block.body;
    });

    let result = parts.before + '<main' + parts.attrs + '>' + out + '</main>' + parts.after;
    return result;
}

/** اعمال عنوان/توضیح صفحه روی HTML */
function applyPageMeta(html, page) {
    if (!page) return html;
    let out = html;
    if (page.title) {
        out = out.replace(/(<h1[^>]*>)[\s\S]*?(<\/h1>)/i, (match, open, close) => open + escapeHtml(page.title) + close);
    }
    if (page.description) {
        const hasIntro = /<p class="page-desc"[^>]*>[\s\S]*?<\/p>/i.test(out);
        if (hasIntro) {
            // صفحه پاراگراف معرفی دارد؛ همان متن دیدنی به‌روز می‌شود و توضیح
            // متا (که متنی جداگانه برای موتورهای جستجو است) دست‌نخورده می‌ماند.
            out = out.replace(/(<p class="page-desc"[^>]*>)[\s\S]*?(<\/p>)/i, (match, open, close) => open + escapeHtml(page.description) + close);
        } else {
            out = out.replace(
                /(<meta\s+name="description"\s+content=")[^"]*(")/i,
                (match, open, close) => open + escapeHtml(page.description) + close
            );
        }
    }
    return out;
}

/**
 * اعمال محتوای دیتابیس روی HTML یک صفحه.
 * @param {string} html محتوای فایل
 * @param {object} page ردیف pages
 * @param {Array} items بخش‌های همان صفحه
 */
export function renderPageHtml(html, page, items) {
    if (!items || items.length === 0) return applyPageMeta(html, page);
    const parts = splitMain(html);
    if (!parts) return applyPageMeta(html, page);

    const hasAccordion = items.some((item) => item.kind === 'accordion');
    if (hasAccordion) {
        const rendered = renderAccordionPage(parts, items);
        if (rendered) return applyPageMeta(rendered, page);
    } else {
        const rendered = renderSectionPage(parts, items);
        if (rendered) return applyPageMeta(rendered, page);
    }
    return applyPageMeta(html, page);
}

/** امضای محتوا برای کش کردن رندر */
export function renderSignature(page, items) {
    const parts = [page ? `${page.title}|${page.description}|${page.status}|${page.updated_at}` : '-'];
    items.forEach((item) => {
        parts.push(
            `${item.id}:${item.item_key}:${item.status}:${item.edited}:${item.sort_order}:${item.level}:${item.title.length}:${item.body_html.length}:${item.updated_at}`
        );
    });
    return parts.join('~');
}
