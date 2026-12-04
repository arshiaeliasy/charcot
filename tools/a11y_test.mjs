/* ============================================================
   شارکوت | Charcot — تست دسترس‌پذیری (npm run test:a11y)
   ------------------------------------------------------------
   بررسی ایستای همهٔ صفحه‌ها: زبان و جهت، لینک پرش به محتوا،
   تصاویر دارای alt، دکمه‌های دارای نام قابل‌خواندن، برچسب فرم‌ها،
   مودال‌های درست و احترام به کاهش حرکت.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { createReporter } from './test-lib.mjs';

const report = createReporter('تست دسترس‌پذیری صفحه‌ها');

const PAGES = fs
    .readdirSync('.')
    .filter((name) => name.endsWith('.html') && !['print-cases.html'].includes(name))
    .sort();

const css = fs.readFileSync('css/style.css', 'utf8') + fs.readFileSync('css/study.css', 'utf8') + fs.readFileSync('css/panel.css', 'utf8');

let problems = {
    lang: [],
    title: [],
    h1: [],
    main: [],
    skip: [],
    imgAlt: [],
    buttonName: [],
    label: [],
    modal: [],
    motion: [],
    ariaCurrent: [],
};

for (const page of PAGES) {
    const html = fs.readFileSync(page, 'utf8');
    const isInternal = ['admin.html', 'panel.html'].includes(page);

    if (!/<html[^>]+lang="fa"/.test(html) || !/<html[^>]+dir="rtl"/.test(html)) problems.lang.push(page);
    if (!/<title>[^<]{4,}<\/title>/.test(html)) problems.title.push(page);

    const h1Count = (html.match(/<h1[\s>]/g) || []).length;
    if (h1Count !== 1) problems.h1.push(page + '(' + h1Count + ')');

    if (!/<main[^>]*\bid="/.test(html)) problems.main.push(page);

    if (!isInternal && !html.includes('class="skip-link"')) problems.skip.push(page);

    for (const match of html.matchAll(/<img\b[^>]*>/g)) {
        const tag = match[0];
        if (!/\balt="[^"]+"/.test(tag) && !/\baria-hidden="true"/.test(tag)) {
            problems.imgAlt.push(page + ' → ' + tag.slice(0, 60));
        }
    }

    for (const match of html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
        const full = match[0];
        const text = match[1].replace(/<[^>]+>/g, '').trim();
        const hasLabel = /aria-label="[^"]+"/.test(full) || /title="[^"]+"/.test(full);
        if (!text && !hasLabel) problems.buttonName.push(page + ' → ' + full.slice(0, 60));
    }

    if (isInternal) {
        for (const match of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
            const tag = match[0];
            if (/type="(hidden|submit|button|checkbox|radio|file|search)"/.test(tag)) continue;
            const id = (tag.match(/\bid="([^"]+)"/) || [])[1];
            const labelled = id && html.includes('for="' + id + '"');
            if (!labelled && !/aria-label="[^"]+"/.test(tag)) {
                problems.label.push(page + ' → ' + tag.slice(0, 60));
            }
        }
    }

    for (const match of html.matchAll(/class="modal-backdrop"[^>]*/g)) {
        const chunk = html.slice(match.index, match.index + 420);
        if (/role="dialog"|role="alertdialog"/.test(chunk) && /aria-modal="true"/.test(chunk)) continue;
        problems.modal.push(page + ' → ' + match[0].slice(0, 50));
    }

    if (/aria-current="page"/.test(html) && !isInternal && page !== '404.html' && page !== 'whats-new.html') {
        problems.ariaCurrent.push(page);
    }
}

if (!/prefers-reduced-motion/.test(css)) problems.motion.push('css');

report.group('ساختار پایه');
report.ok('همهٔ صفحه‌ها lang="fa" و dir="rtl" دارند', problems.lang.length === 0, problems.lang.join(', '));
report.ok('همهٔ صفحه‌ها عنوان مناسب دارند', problems.title.length === 0, problems.title.join(', '));
report.ok('هر صفحه دقیقاً یک h1 دارد', problems.h1.length === 0, problems.h1.join(', '));
report.ok('ناحیهٔ اصلی (main) با شناسه مشخص است', problems.main.length === 0, problems.main.join(', '));
report.ok('لینک «پرش به محتوا» در همهٔ صفحه‌های عمومی هست', problems.skip.length === 0, problems.skip.join(', '));

report.group('تصاویر و دکمه‌ها');
report.ok('همهٔ تصاویر alt دارند', problems.imgAlt.length === 0, problems.imgAlt.slice(0, 3).join(' | '));
report.ok('همهٔ دکمه‌ها نام قابل‌خواندن دارند', problems.buttonName.length === 0, problems.buttonName.slice(0, 3).join(' | '));

report.group('فرم‌ها و پنجره‌ها');
report.ok('همهٔ فیلدهای فرم برچسب دارند', problems.label.length === 0, problems.label.slice(0, 3).join(' | '));
report.ok('پنجره‌های مودال role و aria-modal دارند', problems.modal.length === 0, problems.modal.slice(0, 3).join(' | '));

report.group('ترجیحات کاربر');
report.ok('احترام به prefers-reduced-motion در CSS', problems.motion.length === 0, problems.motion.join(', '));
report.ok(
    'aria-current فقط در صفحهٔ جاری استفاده شده',
    problems.ariaCurrent.length === 0,
    problems.ariaCurrent.join(', ')
);

const passed = report.summary();
process.exit(passed ? 0 : 1);
