/* ============================================================
   شارکوت | Charcot — ابزارهای HTTP (پاسخ، بدنه، امنیت، مسیرها)
   ============================================================ */

import { config } from './config.mjs';

/* ---------- خطای قابل‌نمایش ---------- */
export class HttpError extends Error {
    constructor(status, code, message, fields = null) {
        super(message);
        this.status = status;
        this.code = code;
        this.fields = fields;
    }
}

export const badRequest = (code, message, fields) => new HttpError(400, code, message, fields);
export const unauthorized = (message = 'برای این کار باید وارد حساب خود شوی.') =>
    new HttpError(401, 'UNAUTHENTICATED', message);
export const forbidden = (code, message) => new HttpError(403, code, message);
export const notFound = (message = 'موردی که خواستی پیدا نشد.') => new HttpError(404, 'NOT_FOUND', message);
export const conflict = (code, message) => new HttpError(409, code, message);

/* ---------- هدرهای امنیتی ---------- */
export function securityHeaders() {
    return {
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Frame-Options': 'SAMEORIGIN',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    };
}

export function applyHeaders(res, headers) {
    for (const [key, value] of Object.entries(headers || {})) {
        if (value !== undefined && value !== null) res.setHeader(key, value);
    }
}

export function sendJson(res, status, payload, headers = {}) {
    const body = Buffer.from(JSON.stringify(payload ?? null), 'utf8');
    applyHeaders(res, { ...securityHeaders(), ...headers });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(status);
    res.end(body);
}

export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', headers = {}) {
    const body = Buffer.from(String(text ?? ''), 'utf8');
    applyHeaders(res, { ...securityHeaders(), ...headers });
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(body.length));
    res.writeHead(status);
    res.end(body);
}

export function sendNoContent(res, headers = {}) {
    applyHeaders(res, { ...securityHeaders(), ...headers });
    res.writeHead(204);
    res.end();
}

/* ---------- خواندن بدنهٔ JSON ---------- */
export function readJson(req, limit = config.maxJsonBody) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let rejected = false;
        req.on('data', (chunk) => {
            if (rejected) return;
            size += chunk.length;
            if (size > limit) {
                // بدنهٔ بزرگ را پردازش نمی‌کنیم؛ پاسخ ۴۱۳ می‌دهیم و بقیهٔ
                // بدنه را نادیده می‌گیریم (اتصال بعد از پاسخ بسته می‌شود).
                rejected = true;
                reject(new HttpError(413, 'BODY_TOO_LARGE', 'حجم درخواست بیش از حد مجاز است.'));
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (rejected) return;
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) return resolve({});
            try {
                const parsed = JSON.parse(raw);
                resolve(parsed && typeof parsed === 'object' ? parsed : {});
            } catch {
                reject(new HttpError(400, 'INVALID_JSON', 'ساختار درخواست معتبر نیست.'));
            }
        });
        req.on('error', () => {
            if (rejected) return;
            rejected = true;
            reject(new HttpError(400, 'REQUEST_ERROR', 'درخواست ناتمام ماند.'));
        });
    });
}

/* ---------- آی‌پی کاربر ---------- */
export function clientIp(req) {
    if (config.trustProxy) {
        // زنجیرهٔ X-Forwarded-For: «کلاینت، پروکسی۱، پروکسی۲ …»
        // مقدارهای سمت چپ قابل جعل‌اند؛ پس به تعداد هاپ‌های مورد اعتماد
        // از راست می‌شماریم (پیش‌فرض: یک پروکسی).
        const chain = String(req.headers['x-forwarded-for'] || '')
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean);
        const hops = Math.max(1, config.trustedProxyHops);
        if (chain.length >= hops) return chain[chain.length - hops];
        const real = req.headers['x-real-ip'];
        if (real) return String(real).trim();
    }
    return (req.socket && req.socket.remoteAddress) || 'unknown';
}

/* ---------- بررسی مبدأ درخواست (ضد CSRF) ---------- */
export function isAllowedOrigin(origin, req) {
    if (!origin) return true;
    let host;
    let protocol;
    try {
        const parsed = new URL(origin);
        host = parsed.host;
        protocol = parsed.protocol;
    } catch {
        return false;
    }

    const normalized = origin.replace(/\/+$/, '');
    if (config.allowedOrigins.includes(normalized)) return true;

    // میزبان خودِ سایت از هدر Host خوانده می‌شود؛ هدرهای پروکسی فقط وقتی
    // TRUST_PROXY روشن است باور می‌شوند (وگرنه مهاجم می‌تواند مبدأ خودش را
    // «مجاز» جا بزند).
    const hostHeader = config.trustProxy ? req.headers['x-forwarded-host'] || req.headers.host : req.headers.host;
    const selfHost = String(hostHeader || '').split(',')[0].trim().toLowerCase();
    if (!selfHost || !host) return false;
    if (host.toLowerCase() !== selfHost) return false;

    // اگر فهرست میزبان‌های مجاز تعریف شده باشد، همان ملاک است.
    if (config.allowedHosts.length) {
        const bare = selfHost.replace(/:\d+$/, '');
        if (!config.allowedHosts.includes(bare)) return false;
    }
    if (config.publicUrl) {
        try {
            const expected = new URL(config.publicUrl);
            if (expected.protocol !== protocol) return false;
        } catch {
            /* ignore */
        }
    }
    return true;
}

/**
 * محافظت از سرویس در برابر DNS rebinding: اگر فهرست میزبان‌های مجاز
 * تعریف شده باشد، هر درخواستی با Host دیگر رد می‌شود.
 */
export function assertAllowedHost(req) {
    if (!config.allowedHosts.length) return;
    const host = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
    if (!config.allowedHosts.includes(host)) {
        throw new HttpError(421, 'HOST_NOT_ALLOWED', 'این دامنه برای این سرویس مجاز نیست.');
    }
}

/**
 * درخواست‌های تغییردهنده باید هدر X-Charcot: 1 داشته باشند (جلوگیری از
 * ارسال فرم از سایت دیگر) و مبدأشان در فهرست مجاز باشد.
 */
export function assertSafeRequest(req) {
    const method = req.method.toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return;
    if (req.headers['x-charcot'] !== '1') {
        throw forbidden('CSRF', 'درخواست از منبع نامعتبر رد شد. صفحه را دوباره باز کن.');
    }
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin, req)) {
        throw forbidden('CSRF_ORIGIN', 'مبدأ درخواست مجاز نیست.');
    }
}

export function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin || !isAllowedOrigin(origin, req)) return {};
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Charcot',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
    };
}

/* ---------- مسیریابی ساده با پارامتر ---------- */
export function compilePattern(pattern) {
    const keys = [];
    const source = pattern
        .split('/')
        .map((part) => {
            if (part.startsWith(':')) {
                keys.push(part.slice(1));
                return '([^/]+)';
            }
            return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('/');
    return { regex: new RegExp('^' + source + '/?$'), keys };
}

export class Router {
    constructor() {
        this.routes = [];
    }

    add(method, pattern, handler) {
        const { regex, keys } = compilePattern(pattern);
        this.routes.push({ method: method.toUpperCase(), regex, keys, handler, pattern });
        return this;
    }

    get(p, h) { return this.add('GET', p, h); }
    post(p, h) { return this.add('POST', p, h); }
    patch(p, h) { return this.add('PATCH', p, h); }
    put(p, h) { return this.add('PUT', p, h); }
    delete(p, h) { return this.add('DELETE', p, h); }

    match(method, pathname) {
        let pathExists = false;
        for (const route of this.routes) {
            const m = route.regex.exec(pathname);
            if (!m) continue;
            pathExists = true;
            if (route.method !== method.toUpperCase()) continue;
            const params = {};
            for (let i = 0; i < route.keys.length; i += 1) {
                let value;
                try {
                    value = decodeURIComponent(m[i + 1]);
                } catch {
                    throw new HttpError(400, 'BAD_PATH', 'آدرس درخواست معتبر نیست.');
                }
                params[route.keys[i]] = value;
            }
            return { route, params };
        }
        if (pathExists) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'این متد برای این آدرس مجاز نیست.');
        return null;
    }
}

/** تبدیل خطا به پاسخ JSON با پیام فارسی */
export function handleError(res, err, req = null) {
    const status = err instanceof HttpError ? err.status : 500;
    const code = err instanceof HttpError ? err.code : 'SERVER_ERROR';
    const message =
        err instanceof HttpError
            ? err.message
            : 'خطای داخلی سرور رخ داد. اگر تکرار شد به پشتیبانی اطلاع بده.';
    if (!(err instanceof HttpError)) {
        console.error('[charcot] خطای پیش‌بینی‌نشده:', err);
    }
    if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
    }
    const headers = req ? corsHeaders(req) : {};
    if (code === 'BODY_TOO_LARGE') {
        // بدنهٔ نیمه‌خوانده‌شده باقی می‌ماند؛ اتصال را می‌بندیم تا وضعیت مبهم نماند.
        headers.Connection = 'close';
    }
    sendJson(res, status, {
        error: { code, message, ...(err && err.fields ? { fields: err.fields } : {}) },
    }, headers);
    if (code === 'BODY_TOO_LARGE' && req) {
        try {
            req.destroy();
        } catch {
            /* ignore */
        }
    }
}
