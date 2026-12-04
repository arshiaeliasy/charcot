/* ============================================================
   شارکوت | Charcot — سرور اصلی (HTTP + API + استاتیک)
   ------------------------------------------------------------
   اجرا:  node server/index.mjs      یا      npm start
   این سرور هم خودِ سایت را سرو می‌کند و هم API پنل کاربری و ادمین.
   ============================================================ */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config, ensureDataDirs } from './config.mjs';
import { openDatabase, cleanupExpired, nowIso, audit } from './db.mjs';
import {
    Router,
    handleError,
    readJson,
    sendJson,
    sendNoContent,
    clientIp,
    assertSafeRequest,
    assertAllowedHost,
    corsHeaders,
    notFound,
    HttpError,
    applyHeaders,
    securityHeaders,
} from './http.mjs';
import { isResult } from './api-shared.mjs';
import { parseCookies, sessionUser, rateLimit } from './auth.mjs';
import { generatePassword, hashPassword } from './passwords.mjs';
import { seedContent, contentChanged } from './seed.mjs';
import { writeSearchIndex } from './search-index.mjs';
import { createSyncManager } from './sync.mjs';
import { createStaticHandler } from './static.mjs';
import { registerAuthRoutes } from './api-auth.mjs';
import { registerMemberRoutes } from './api-member.mjs';
import { registerAdminRoutes } from './api-admin.mjs';
import { registerPublicRoutes } from './api-public.mjs';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** ساخت (یا یافتن) حساب مدیر سایت */
export async function ensureAdmin(db, { silent = false } = {}) {
    const existing = db.prepare("SELECT id, username FROM users WHERE role = 'admin' LIMIT 1").get();
    if (existing) return { created: false, username: existing.username, password: null };

    const username = config.admin.username;
    let password = config.admin.password;
    let generated = false;
    if (!password) {
        password = generatePassword(18);
        generated = true;
    }
    const hash = await hashPassword(password);
    db.prepare(
        `INSERT INTO users (fullname, username, email, phone, university, password_hash, role, status, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, 'admin', 'active', ?, ?)`
    ).run(config.admin.fullname, username, config.admin.email, hash, nowIso(), nowIso());

    if (!silent) {
        console.log('[charcot] حساب مدیر سایت ساخته شد.');
        console.log(`[charcot] نام کاربری ادمین: ${username}`);
        if (generated) console.log(`[charcot] رمز عبور ادمین (یک‌بار نمایش داده می‌شود): ${password}`);
    }
    audit(db, {
        actorId: null,
        actorLabel: 'system',
        action: 'admin.bootstrapped',
        target: `user:${username}`,
        detail: 'ساخت حساب مدیر در نخستین اجرا',
        ip: null,
    });
    return { created: true, username, password: generated ? password : null };
}

export function createApp({ db, root, sync = null }) {
    const router = new Router();

    const reindexNow = async () => writeSearchIndex(db, root, { verbose: false });
    let reindexTimer = null;
    const scheduleReindex = () => {
        if (reindexTimer) clearTimeout(reindexTimer);
        reindexTimer = setTimeout(() => {
            reindexTimer = null;
            reindexNow().catch((err) => console.error('[charcot] بازسازی ایندکس ناموفق:', err.message));
        }, 1200);
        if (reindexTimer.unref) reindexTimer.unref();
    };

    const ctx = { db, root, reindexNow, scheduleReindex, sync };

    registerPublicRoutes(router, ctx);
    registerAuthRoutes(router, ctx);
    registerMemberRoutes(router, ctx);
    registerAdminRoutes(router, ctx);

    const handleStatic = createStaticHandler(ctx);

    const server = http.createServer(async (req, res) => {
        const started = Date.now();
        try {
            // محافظت از سرویس در برابر DNS rebinding (اگر ALLOWED_HOSTS تعریف شده باشد)
            assertAllowedHost(req);

            const url = new URL(req.url || '/', 'http://localhost');
            const pathname = url.pathname;

            // ---- پیش‌پرواز CORS ----
            if (req.method === 'OPTIONS') {
                applyHeaders(res, { ...securityHeaders(), ...corsHeaders(req) });
                res.writeHead(204);
                res.end();
                return;
            }

            if (pathname === '/api' || pathname.startsWith('/api/')) {
                assertSafeRequest(req);

                const match = router.match(req.method, pathname);
                if (!match) throw notFound('این آدرس API وجود ندارد.');

                const cookies = parseCookies(req.headers.cookie);
                const token = cookies[config.sessionCookie] || null;
                const user = sessionUser(db, token);
                const ip = clientIp(req);

                if (MUTATING.has(req.method)) {
                    const limited = rateLimit(`write:${ip}`, config.rateLimits.write);
                    if (!limited.ok) {
                        throw new HttpError(429, 'RATE_LIMITED', 'درخواست‌های زیادی از این دستگاه ارسال شده؛ کمی بعد دوباره امتحان کن.');
                    }
                }

                const body = MUTATING.has(req.method) ? await readJson(req) : {};
                const c = {
                    req,
                    res,
                    params: match.params,
                    query: url.searchParams,
                    body,
                    user,
                    sessionToken: token,
                    ip,
                    db,
                    root,
                    sync,
                };

                const result = await match.route.handler(c);
                const cors = corsHeaders(req);
                // هر تغییر موفق، داده را «کثیف» می‌کند تا در فرصت مناسب در
                // مخزن گیت‌هاب پشتیبان گرفته شود (برای هاست‌های با دیسک موقت).
                const status = isResult(result) ? result.status : 200;
                if (sync && MUTATING.has(req.method) && status < 400) sync.markDirty();
                if (isResult(result)) {
                    if (result.status === 204) return sendNoContent(res, { ...cors, ...result.headers });
                    return sendJson(res, result.status, result.body, { ...cors, ...result.headers });
                }
                if (result === undefined) return; // هندلر خودش پاسخ داده است
                return sendJson(res, 200, result, cors);
            }

            const served = await handleStatic(req, res, pathname);
            if (!served) {
                sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'این متد پشتیبانی نمی‌شود.' } });
            }
        } catch (err) {
            handleError(res, err, req);
        } finally {
            if (process.env.ACCESS_LOG === '1') {
                const ms = Date.now() - started;
                console.log(`${req.method} ${req.url} → ${res.statusCode} (${ms}ms)`);
            }
        }
    });

    server.on('clientError', (err, socket) => {
        try {
            socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        } catch {
            /* ignore */
        }
    });

    return { server, db, router, reindexNow, scheduleReindex };
}

export async function startServer({ port = config.port, host = config.host } = {}) {
    ensureDataDirs();

    // اگر روی هاستی با دیسک موقت هستیم (مثل Render Free)، آخرین نسخهٔ
    // دیتابیس از مخزن گیت‌هاب برگردانده می‌شود تا حساب‌ها پاک نشوند.
    const sync = createSyncManager();
    if (sync.state.enabled) {
        try {
            const restored = await sync.restoreIfMissing();
            if (restored.restored) {
                console.log(`[charcot] دیتابیس از پشتیبان گیت‌هاب بازگردانده شد (${restored.bytes} بایت).`);
            }
        } catch (err) {
            console.error('[charcot] بازگردانی از گیت‌هاب ناموفق بود:', err.message);
        }
    }

    const db = openDatabase(config.dbFile);
    sync.attachDb(db);
    sync.start();

    // بذرپاشی محتوا در نخستین اجرا یا وقتی فایل‌های HTML سایت تغییر کرده‌اند
    const pageCount = db.prepare('SELECT COUNT(*) AS n FROM pages').get().n;
    const needsSeed = pageCount === 0 || contentChanged(db, config.root);
    if (needsSeed) seedContent(db, config.root, { verbose: true });

    const admin = await ensureAdmin(db);

    // ایندکس جستجو
    const indexFile = path.join(config.root, 'js', 'search-index.json');
    if (needsSeed || !fs.existsSync(indexFile)) {
        writeSearchIndex(db, config.root, { verbose: true });
    }

    cleanupExpired(db);

    const app = createApp({ db, root: config.root, sync });
    await new Promise((resolve, reject) => {
        app.server.once('error', reject);
        app.server.listen(port, host, resolve);
    });

    const url = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`;
    return {
        ...app,
        url,
        admin,
        close: async () => {
            sync.stop();
            try {
                if (sync.state.enabled && sync.state.dirty) {
                    await Promise.race([sync.pushNow({ force: true }), new Promise((r) => setTimeout(r, 4000))]);
                }
            } catch {
                /* ignore */
            }
            await new Promise((resolve) => app.server.close(resolve));
            try {
                db.close();
            } catch {
                /* ignore */
            }
        },
    };
}

/* ---------- اجرای مستقیم ---------- */
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
    startServer()
        .then((app) => {
            console.log('');
            console.log('  🧠 شارکوت | Charcot — سرور آماده است');
            console.log(`  ➜ سایت:        ${app.url}/index.html`);
            console.log(`  ➜ پنل کاربری:  ${app.url}/panel.html`);
            console.log(`  ➜ پنل ادمین:   ${app.url}/admin.html`);
            console.log(`  ➜ نام کاربری ادمین: ${app.admin.username}`);
            console.log('  ➜ توقف سرور: Ctrl + C');
            console.log('');

            const shutdown = async (signal) => {
                console.log(`\n[charcot] دریافت ${signal} — خاموش‌کردن سرور...`);
                await app.close();
                process.exit(0);
            };
            process.on('SIGINT', () => shutdown('SIGINT'));
            process.on('SIGTERM', () => shutdown('SIGTERM'));
        })
        .catch((err) => {
            console.error('[charcot] سرور بالا نیامد:', err);
            process.exit(1);
        });
}
