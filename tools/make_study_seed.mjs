/* ============================================================
   شارکوت | Charcot — ساخت فایل بستهٔ یادگیری
   ------------------------------------------------------------
   ورودی : data/study-raw.json  (خروجی خام تولید محتوا)
   خروجی : supabase/seed-study.json

   اجرا:
     node tools/make_study_seed.mjs [مسیر ورودی] [مسیر خروجی]

   کارهایی که انجام می‌دهد:
     • حذف رکوردهای ناقص یا تکراری
     • کوتاه‌کردن متن‌های بیش از حد بلند
     • مرتب‌کردن و افزودن فیلدهای لازم (status/origin/sort_order)
     • اعتبارسنجی: هر سؤال باید حداقل ۲ گزینه و پاسخ درست معتبر داشته باشد
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inputPath = path.resolve(ROOT, process.argv[2] || 'data/study-raw.json');
const outputPath = path.resolve(ROOT, process.argv[3] || 'supabase/seed-study.json');

const ALLOWED_PAGES = new Set([
    'about-us.html',
    'basic-sciences.html',
    'case-acs.html',
    'case-sepsis.html',
    'case-stroke.html',
    'clinical-cases.html',
    'clinical-notes.html',
    'externship.html',
    'internship.html',
    'pathophysiology.html',
    'pre-internship.html',
]);

const CATEGORIES = new Set([
    'نورولوژی',
    'قلب و عروق',
    'عفونی',
    'تنفسی',
    'غدد',
    'گوارش',
    'روماتولوژی',
    'کلیه و ادرار',
    'خون',
    'عمومی',
]);

function clean(value, max) {
    const text = String(value === undefined || value === null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim();
    return text.length > max ? text.slice(0, max - 1).trim() + '…' : text;
}

function slugKey(value, fallback) {
    const latin = String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return latin || fallback;
}

const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));

/* ---------- سؤال‌ها ---------- */
const questions = [];
const questionKeys = new Set();
let droppedQuestions = 0;
(raw.questions || []).forEach((item, index) => {
    if (!item || !ALLOWED_PAGES.has(String(item.page_slug || ''))) {
        droppedQuestions += 1;
        return;
    }
    const options = (Array.isArray(item.options) ? item.options : [])
        .map((option) => clean(option, 300))
        .filter(Boolean);
    const answerIndex = Number(item.answer_index);
    const stem = clean(item.stem, 600);
    if (options.length < 2 || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length || stem.length < 10) {
        droppedQuestions += 1;
        return;
    }
    let key = slugKey(item.question_key, 'q-' + (index + 1));
    while (questionKeys.has(item.page_slug + '|' + key)) key += '-b';
    questionKeys.add(item.page_slug + '|' + key);
    questions.push({
        page_slug: item.page_slug,
        question_key: key,
        stem,
        options,
        answer_index: answerIndex,
        explanation: clean(item.explanation, 800),
        difficulty: ['آسان', 'متوسط', 'پیشرفته'].includes(item.difficulty) ? item.difficulty : 'متوسط',
        sort_order: questions.length + 1,
        status: 'published',
        origin: 'static',
    });
});

/* ---------- فلش‌کارت‌ها ---------- */
const flashcards = [];
const cardKeys = new Set();
let droppedCards = 0;
(raw.flashcards || []).forEach((item, index) => {
    if (!item) {
        droppedCards += 1;
        return;
    }
    const pageSlug = ALLOWED_PAGES.has(String(item.page_slug || '')) ? item.page_slug : '';
    const front = clean(item.front, 500);
    const back = clean(item.back, 2000);
    if (front.length < 5 || back.length < 2) {
        droppedCards += 1;
        return;
    }
    let key = slugKey(item.card_key, 'card-' + (index + 1));
    while (cardKeys.has(pageSlug + '|' + key)) key += '-b';
    cardKeys.add(pageSlug + '|' + key);
    flashcards.push({
        page_slug: pageSlug,
        card_key: key,
        front,
        back,
        hint: clean(item.hint, 200),
        sort_order: flashcards.length + 1,
        status: 'published',
        origin: 'static',
    });
});

/* ---------- واژه‌نامه ---------- */
const glossary = [];
const terms = new Set();
let droppedTerms = 0;
(raw.glossary || []).forEach((item) => {
    if (!item) {
        droppedTerms += 1;
        return;
    }
    const termEn = clean(item.term_en, 120);
    const key = termEn.toLowerCase();
    if (termEn.length < 2 || terms.has(key)) {
        droppedTerms += 1;
        return;
    }
    terms.add(key);
    glossary.push({
        term_en: termEn,
        term_fa: clean(item.term_fa, 120),
        definition: clean(item.definition, 600),
        category: CATEGORIES.has(item.category) ? item.category : 'عمومی',
        status: 'published',
        origin: 'static',
    });
});

glossary.sort((a, b) => a.term_en.localeCompare(b.term_en, 'en'));

const payload = {
    generated_at: new Date().toISOString(),
    source: path.relative(ROOT, inputPath).replace(/\\/g, '/'),
    questions,
    flashcards,
    glossary,
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');

const sizeKb = (fs.statSync(outputPath).size / 1024).toFixed(1);
console.log('فایل ساخته شد: ' + path.relative(ROOT, outputPath).replace(/\\/g, '/') + ' (' + sizeKb + ' کیلوبایت)');
console.log('سؤال: ' + questions.length + ' (حذف‌شده: ' + droppedQuestions + ')');
console.log('فلش‌کارت: ' + flashcards.length + ' (حذف‌شده: ' + droppedCards + ')');
console.log('واژه: ' + glossary.length + ' (حذف‌شده: ' + droppedTerms + ')');
const perPage = {};
flashcards.forEach((card) => {
    perPage[card.page_slug || '-'] = (perPage[card.page_slug || '-'] || 0) + 1;
});
console.log('فلش‌کارت به تفکیک صفحه:', JSON.stringify(perPage));
