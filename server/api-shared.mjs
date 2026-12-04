/* ============================================================
   شارکوت | Charcot — ابزارهای مشترک API (اعتبارسنجی و نتیجه)
   ============================================================ */

import { badRequest, forbidden, unauthorized } from './http.mjs';

/* ---------- نتیجهٔ پاسخ ---------- */
export const RESULT = Symbol('charcot.result');
export const ok = (body, status = 200, headers = {}) => ({ [RESULT]: true, status, body, headers });
export const created = (body) => ok(body, 201);
export const noContent = (headers = {}) => ({ [RESULT]: true, status: 204, body: null, headers });
export const isResult = (value) => !!(value && value[RESULT]);

/* ---------- اعتبارسنجی ---------- */
export const PATTERNS = {
    username: /^[A-Za-z0-9._-]{3,30}$/,
    phone: /^09\d{9}$/,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
};

/**
 * اعتبارسنجی چند فیلد با جمع‌کردن خطاها در یک پاسخ.
 *   const v = new Validator();
 *   v.text('fullname', body.fullname, { label: 'نام و نام خانوادگی', min: 3, max: 80, required: true });
 *   const data = v.done();
 */
export class Validator {
    constructor() {
        this.errors = {};
        this.data = {};
    }

    fail(name, message) {
        if (!this.errors[name]) this.errors[name] = message;
    }

    text(name, value, { label = name, required = false, min = 0, max = 500, pattern = null, patternMessage = null, allowEmpty = true } = {}) {
        const raw = value === undefined || value === null ? '' : String(value);
        const text = raw.trim();
        if (!text) {
            if (required) this.fail(name, `${label} را وارد کن.`);
            else if (allowEmpty) this.data[name] = '';
            return this.data[name];
        }
        if (min && text.length < min) {
            this.fail(name, `${label} باید حداقل ${min} کاراکتر باشد.`);
        }
        if (max && text.length > max) {
            this.fail(name, `${label} نباید بیشتر از ${max} کاراکتر باشد.`);
        }
        if (pattern && !pattern.test(text)) {
            this.fail(name, patternMessage || `${label} معتبر نیست.`);
        }
        this.data[name] = text;
        return text;
    }

    email(name, value, { label = 'ایمیل', required = true } = {}) {
        const text = this.text(name, value, { label, required, max: 190 });
        if (text && !PATTERNS.email.test(text)) {
            this.fail(name, 'ایمیل معتبر نیست (مثال: name@mail.com).');
        }
        if (text) this.data[name] = text.toLowerCase();
        return this.data[name];
    }

    username(name, value, { label = 'نام کاربری', required = true } = {}) {
        const text = this.text(name, value, { label, required, max: 30 });
        if (text && !PATTERNS.username.test(text)) {
            this.fail(name, 'نام کاربری باید ۳ تا ۳۰ کاراکتر لاتین، رقم، نقطه، خط تیره یا زیرخط باشد.');
        }
        return this.data[name];
    }

    phone(name, value, { label = 'شمارهٔ موبایل', required = false } = {}) {
        const text = this.text(name, value, { label, required, max: 11 });
        if (text && !PATTERNS.phone.test(text)) {
            this.fail(name, 'شمارهٔ موبایل باید ۱۱ رقم و با 09 شروع شود (مثال: 09123456789).');
        }
        return this.data[name];
    }

    choice(name, value, allowed, { label = name, required = true } = {}) {
        const text = value === undefined || value === null ? '' : String(value).trim();
        if (!text) {
            if (required) this.fail(name, `${label} را انتخاب کن.`);
            return null;
        }
        if (!allowed.includes(text)) {
            this.fail(name, `${label} مقدار مجاز ندارد.`);
            return null;
        }
        this.data[name] = text;
        return text;
    }

    done() {
        if (Object.keys(this.errors).length) {
            throw badRequest('VALIDATION', 'چند مورد از ورودی‌ها درست نیست؛ لطفاً اصلاح کن.', this.errors);
        }
        return this.data;
    }
}

/* ---------- گاردهای دسترسی ---------- */
export function requireLogin(c) {
    if (!c.user) throw unauthorized();
    return c.user;
}

export function requireAdmin(c) {
    const user = requireLogin(c);
    if (user.role !== 'admin') {
        throw forbidden('NOT_ADMIN', 'این بخش فقط برای مدیر سایت است.');
    }
    return user;
}

/* ---------- ابزار ---------- */
export function paginate(query, { defaultLimit = 25, maxLimit = 100 } = {}) {
    const page = Math.max(1, parseInt(query.get('page') || '1', 10) || 1);
    const limit = Math.min(maxLimit, Math.max(1, parseInt(query.get('limit') || String(defaultLimit), 10) || defaultLimit));
    return { page, limit, offset: (page - 1) * limit };
}

export function likeParam(value) {
    const text = String(value ?? '').trim();
    return text ? `%${text.replace(/[%_]/g, (m) => '\\' + m)}%` : null;
}

export function slugKey(title, fallbackPrefix = 'cms') {
    const latin = String(title || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (latin.length >= 3) return latin.slice(0, 40);
    const rand = Math.random().toString(36).slice(2, 8);
    return `${fallbackPrefix}-${rand}`;
}

export function truncate(text, max = 160) {
    const value = String(text ?? '').replace(/\s+/g, ' ').trim();
    return value.length <= max ? value : value.slice(0, max - 1) + '…';
}
