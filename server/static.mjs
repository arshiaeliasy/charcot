/* ============================================================
   شارکوت | Charcot — سرو فایل‌های استاتیک + رندر محتوا + تزریق بستهٔ تغییرات
   ------------------------------------------------------------
   نکات امنیتی این لایه:
     • فقط مسیرهای «مجاز» سرو می‌شوند (allow-list): صفحه‌های HTML ریشه،
       پوشه‌های css/ js/ img/ fonts/ و چند فایل ریشه؛ بقیه (مستندات،
       پشتیبان‌ها، کد سرور، دیتابیس، فایل‌های تنظیمات) هرگز.
     • مسیر درخواستی با realpath به نام واقعی فایل روی دیسک تبدیل می‌شود؛
       پس حروف بزرگ/کوچک، نام کوتاه ۸.۳ و `::$DATA` ویندوزی هم نمی‌توانند
       بررسی‌ها را دور بزنند.
     • صفحه‌های HTML با nonce برای اسکریپت‌های درون‌خطی سرو می‌شوند تا
       CSP بتواند `unsafe-inline` را برای اسکریپت ممنوع کند.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from './config.mjs';
import { getMeta } from './db.mjs';
import { applyHeaders, securityHeaders } from './http.mjs';
import { pageContent, publicSettings } from './api-public.mjs';
import { renderPageHtml, renderSignature } from './render.mjs';
import { writeSearchIndex } from './search-index.mjs';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.pdf': 'application/pdf',
    '.webmanifest': 'application/manifest+json',
};

const TEXT_TYPES = /^(text\/|application\/(json|xml|manifest\+json)|image\/svg)/;

/** فایل‌های ریشهٔ سایت که سرو می‌شوند */
const ALLOWED_ROOT_FILES = new Set(['favicon.ico', 'robots.txt', 'sitemap.xml', '10990.jpg']);
/** پوشه‌هایی که محتوایشان سرو می‌شود */
const ALLOWED_DIRS = ['css/', 'js/', 'img/', 'fonts/'];
/** فایل‌های دیگری که لازم است سرو شوند (محتوای عمومی، بدون دادهٔ محرمانه) */
const ALLOWED_EXTRA_FILES = new Set(['supabase/seed-content.json', 'supabase/seed-study.json']);
/** لایهٔ دوم: مسیرهایی که هرگز سرو نمی‌شوند */
const BLOCKED_PREFIXES = ['server/', 'data/', 'tools/', 'supabase/', 'backup-charcot/', 'node_modules/', '.git/', '.vscode/'];
const BLOCKED_FILES = new Set([
    '.env',
    '.env.local',
    '.env.example',
    'package.json',
    'package-lock.json',
    'pnpm-lock.yaml',
    'readme.md',
    'backend.md',
    'database.md',
    '.gitignore',
]);
/** صفحه‌هایی که محتوای پویا در آن‌ها اعمال نمی‌شود (داشبوردها) */
const NO_INJECT = new Set(['admin.html', 'panel.html']);

const INJECT_MARKER = '<script src="js/main.js"></script>';

function isHtmlName(rel) {
    return rel.toLowerCase().endsWith('.html');
}

/** آیا این مسیر نسبی اجازهٔ سرو دارد؟ */
export function isServable(rel) {
    const lower = String(rel).toLowerCase();
    if (!lower || lower.includes('..')) return false;
    if (ALLOWED_EXTRA_FILES.has(lower)) return true;
    if (BLOCKED_FILES.has(lower)) return false;
    if (BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix))) return false;
    if (ALLOWED_ROOT_FILES.has(lower)) return true;
    if (ALLOWED_DIRS.some((dir) => lower.startsWith(dir))) return true;
    // فقط صفحه‌های HTML ریشهٔ سایت
    if (isHtmlName(lower) && !lower.includes('/')) return true;
    return false;
}

function safeJoin(root, urlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPath);
    } catch {
        return null;
    }
    if (decoded.includes('\0')) return null;
    const clean = path.posix.normalize(decoded.replace(/\\/g, '/'));
    const rel = clean.replace(/^\/+/, '');
    if (!rel) return { rel: 'index.html', abs: path.join(root, 'index.html') };

    const segments = rel.split('/');
    for (const segment of segments) {
        if (!segment || segment === '..' || segment.startsWith('.')) return null;
        // ویندوز: نام جایگزین/stream داده و نقطه/فاصلهٔ انتهایی را رد کن
        if (segment.includes(':') || /[ .]$/.test(segment)) return null;
        if (segment.length > 120) return null;
    }

    const abs = path.resolve(root, rel);
    const relative = path.relative(root, abs);
    if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
    return { rel, abs };
}

function etagFor(buffer, extra = '') {
    return 'W/"' + crypto.createHash('sha1').update(buffer).update(extra).digest('hex').slice(0, 24) + '"';
}

/** بستهٔ تغییرات محتوا برای تزریق در صفحه */
export function buildContentPayload(db, slug, providedContent = null) {
    const version = getMeta(db, 'content_hash', '') || '1';
    const settings = publicSettings(db);
    const content = providedContent === null ? pageContent(db, slug) : providedContent;
    const items = [];
    const bodies = {};
    if (content) {
        for (const item of content.items) {
            // بخش پنهان: فقط شناسه و جایگاهش فرستاده می‌شود تا از مرورگر
            // کاربر پاک شود؛ عنوان و متنش هرگز به کاربر نمی‌رسد.
            if (item.status !== 'published') {
                items.push({
                    item_key: item.item_key,
                    kind: item.kind,
                    level: item.level,
                    ordinal: item.ordinal,
                    sort_order: item.sort_order,
                    status: 'hidden',
                    origin: item.origin,
                });
                continue;
            }
            items.push({
                item_key: item.item_key,
                kind: item.kind,
                level: item.level,
                ordinal: item.ordinal,
                title: item.title,
                icon: item.icon || '',
                subtitle: item.subtitle || '',
                sort_order: item.sort_order,
                status: item.status,
                origin: item.origin,
                edited: !!item.edited,
            });
            if (item.origin === 'admin' || item.edited) {
                bodies[item.item_key] = item.body_html;
            }
        }
    }
    return {
        version,
        slug,
        page: content ? content.page : null,
        items,
        bodies,
        settings,
    };
}

function jsonForScript(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function injectIntoHtml(html, payload) {
    const scripts = [];
    if (!html.includes('js/config.js')) scripts.push('<script src="js/config.js"></script>\n    ');
    if (!html.includes('js/supabase-lite.js')) scripts.push('<script src="js/supabase-lite.js"></script>\n    ');
    if (!html.includes('js/charcot-api.js')) scripts.push('<script src="js/charcot-api.js"></script>\n    ');
    if (!html.includes('js/site-content.js')) scripts.push('<script src="js/site-content.js"></script>\n    ');
    scripts.push('<script>window.__CHARCOT__=' + jsonForScript(payload) + ';</script>\n    ');
    const snippet = scripts.join('');
    if (html.includes(INJECT_MARKER)) {
        return html.replace(INJECT_MARKER, snippet + INJECT_MARKER);
    }
    if (html.includes('</body>')) {
        return html.replace('</body>', snippet + '</body>');
    }
    return snippet + html;
}

/** افزودن nonce به همهٔ اسکریپت‌های درون‌خطی صفحه */
function applyScriptNonce(html, nonce) {
    return html.replace(/<script(?![^>]*\bsrc=)(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
}

function cspFor(nonce) {
    return [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "object-src 'none'",
    ].join('; ');
}

/**
 * ساخت هندلر استاتیک.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, urlPath: string) => Promise<boolean>}
 */
export function createStaticHandler(ctx) {
    const { db, root } = ctx;
    /** کش رندر محتوا: کلید = امضای نسخهٔ محتوا + اسلاگ */
    const renderCache = new Map();

    let realRoot = root;
    try {
        realRoot = fs.realpathSync.native(root);
    } catch {
        /* از همان مسیر معمولی استفاده می‌کنیم */
    }

    return async function handleStatic(req, res, urlPath) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return false;

        let target = safeJoin(root, urlPath);
        if (!target && (urlPath === '/' || urlPath === '')) target = { rel: 'index.html', abs: path.join(root, 'index.html') };
        if (!target) {
            sendPlain(res, 403, 'دسترسی به این مسیر مجاز نیست.');
            return true;
        }

        // نام واقعی فایل روی دیسک (حروف بزرگ/کوچک، نام کوتاه ۸.۳، لینک‌ها)
        let realPath = null;
        try {
            realPath = fs.realpathSync.native(target.abs);
        } catch {
            realPath = null;
        }
        if (!realPath) {
            sendNotFound(res, urlPath);
            return true;
        }
        const rel = path.relative(realRoot, realPath).split(path.sep).join('/');
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !isServable(rel)) {
            sendPlain(res, 403, 'دسترسی به این مسیر مجاز نیست.');
            return true;
        }

        let stat = fs.statSync(realPath);
        if (stat.isDirectory()) {
            const indexAbs = path.join(realPath, 'index.html');
            if (fs.existsSync(indexAbs)) {
                realPath = indexAbs;
                stat = fs.statSync(indexAbs);
            }
        }
        if (!stat.isFile()) {
            sendNotFound(res, urlPath);
            return true;
        }

        const ext = path.extname(realPath).toLowerCase();
        const type = MIME[ext] || 'application/octet-stream';
        let body = fs.readFileSync(realPath);
        let extraKey = `${stat.size}:${stat.mtimeMs}`;
        let nonce = null;

        // صفحه‌های محتوایی: اعمال تغییرات ادمین روی HTML (سمت سرور) + تزریق بستهٔ تغییرات
        if (isHtmlName(rel)) {
            const slug = rel;
            const known = db.prepare('SELECT status FROM pages WHERE slug = ?').get(slug);
            if (known && known.status !== 'published') {
                // صفحه‌ای که ادمین پنهان کرده، برای بازدیدکننده وجود ندارد.
                sendPlain(res, 404, 'این بخش از سایت موقتاً در دسترس نیست.');
                return true;
            }
            const content = isServable(slug) ? pageContent(db, slug) : null;
            if (slug === 'index.html' || content) {
                let html = body.toString('utf8');
                const payload = buildContentPayload(db, slug, content);

                if (content) {
                    const signature = slug + '|' + payload.version + '|' + renderSignature(content.page, content.items);
                    const cached = renderCache.get(signature);
                    if (cached) {
                        html = cached;
                    } else {
                        html = renderPageHtml(html, content.page, content.items);
                        if (renderCache.size > 60) renderCache.clear();
                        renderCache.set(signature, html);
                    }
                }

                if (!NO_INJECT.has(slug)) {
                    html = injectIntoHtml(html, payload);
                }
                nonce = crypto.randomBytes(16).toString('base64');
                html = applyScriptNonce(html, nonce);
                body = Buffer.from(html, 'utf8');
                extraKey +=
                    ':' +
                    payload.version +
                    ':' +
                    crypto.createHash('sha1').update(JSON.stringify(payload.items) + JSON.stringify(payload.bodies)).digest('hex').slice(0, 8);
            }
        }

        // اگر صفحهٔ HTML بدون تزریق سرو شد (مثل admin/panel)، برای CSP هم nonce لازم است
        if (isHtmlName(rel) && !nonce) {
            nonce = crypto.randomBytes(16).toString('base64');
            body = Buffer.from(applyScriptNonce(body.toString('utf8'), nonce), 'utf8');
        }

        const etag = etagFor(body, extraKey + type);
        const cacheControl = ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=3600';

        applyHeaders(res, securityHeaders());
        res.setHeader('Content-Type', type);
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('Last-Modified', new Date(stat.mtimeMs).toUTCString());
        res.setHeader('X-Content-Type-Options', 'nosniff');

        if (isHtmlName(rel)) {
            res.setHeader('Content-Security-Policy', cspFor(nonce));
        }

        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304);
            res.end();
            return true;
        }

        const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
        const compressible = TEXT_TYPES.test(type) && body.length > 1024;
        if (acceptsGzip && compressible) {
            body = zlib.gzipSync(body, { level: 6 });
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
        }

        res.setHeader('Content-Length', String(body.length));
        res.writeHead(200);
        if (req.method === 'HEAD') res.end();
        else res.end(body);
        return true;
    };
}

function sendPlain(res, status, message) {
    applyHeaders(res, securityHeaders());
    const html = `<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"><title>${status}</title></head>
<body style="font-family:sans-serif;background:#07161B;color:#E6F1F4;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 style="font-size:3rem;margin:0">${status}</h1><p>${message}</p>
<p><a href="index.html" style="color:#5EEAD4">بازگشت به صفحهٔ اصلی</a></p></div></body></html>`;
    const body = Buffer.from(html, 'utf8');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.writeHead(status);
    res.end(body);
}

function sendNotFound(res, urlPath) {
    applyHeaders(res, securityHeaders());
    const wantsHtml = !/\.[a-z0-9]{2,5}$/i.test(urlPath);
    if (wantsHtml) {
        sendPlain(res, 404, 'صفحه‌ای که خواستی پیدا نشد.');
        return;
    }
    const body = Buffer.from('404 not found', 'utf8');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Length', String(body.length));
    res.writeHead(404);
    res.end(body);
}
