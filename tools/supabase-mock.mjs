/* ============================================================
   شارکوت | Charcot — Supabase تقلبی برای تست
   ------------------------------------------------------------
   یک سرور محلی که بخش‌های لازم Supabase را شبیه‌سازی می‌کند:
     • GoTrue  : signup / token / logout / user / recover
     • PostgREST: select / insert / upsert / update / delete + فیلترها
     • RLS      : همان سیاست‌های supabase/schema.sql (تا امنیت واقعی تست شود)
   پس می‌توانیم کل منطق سایت را بدون اینترنت و بدون پروژهٔ واقعی بیازماییم.
   ============================================================ */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function uuid() {
    return crypto.randomUUID();
}

function nowIso() {
    return new Date().toISOString();
}

export async function startMockSupabase({ root = process.cwd(), emailConfirm = false } = {}) {
    const state = {
        users: [], // {id, email, password, raw_user_meta_data, confirmed}
        profiles: [],
        content_pages: [],
        content_items: [],
        site_settings: [],
        bookmarks: [],
        audit_log: [],
        reading_progress: [],
        notes: [],
        quiz_questions: [],
        quiz_answers: [],
        quiz_attempts: [],
        flashcards: [],
        flashcard_reviews: [],
        content_reviews: [],
        content_revisions: [],
        content_reports: [],
        qna: [],
        item_ratings: [],
        storage_files: [],
        glossary: [],
        page_views: [],
        tokens: new Map(), // token -> {userId, kind: 'access'|'refresh'}
        recoveryRequests: [],
        emailConfirm,
        nextItemId: 1,
        requests: [],
        rateLimited: false,
    };

    /* ---------- کمک‌تابع‌های RLS ---------- */
    function userFromToken(token) {
        const entry = state.tokens.get(token);
        if (!entry) return null;
        return state.users.find((u) => u.id === entry.userId) || null;
    }

    function profileOf(userId) {
        return state.profiles.find((p) => p.id === userId) || null;
    }

    function isAdmin(user) {
        if (!user) return false;
        const profile = profileOf(user.id);
        return !!(profile && profile.role === 'admin' && profile.status === 'active');
    }

    function authUser(req) {
        const header = String(req.headers.authorization || '');
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!token || token === 'test-anon-key') return null;
        return userFromToken(token);
    }

    function issueTokens(user) {
        const access = 'access-' + crypto.randomBytes(12).toString('hex');
        const refresh = 'refresh-' + crypto.randomBytes(12).toString('hex');
        state.tokens.set(access, { userId: user.id, kind: 'access' });
        state.tokens.set(refresh, { userId: user.id, kind: 'refresh' });
        return { access, refresh };
    }

    function authPayload(user) {
        const { access, refresh } = issueTokens(user);
        return {
            access_token: access,
            refresh_token: refresh,
            token_type: 'bearer',
            expires_in: 3600,
            user: {
                id: user.id,
                email: user.email,
                user_metadata: user.raw_user_meta_data || {},
                identities: user.identities === undefined ? [{ id: 'x' }] : user.identities,
                email_confirmed_at: user.confirmed ? nowIso() : null,
            },
        };
    }

    /* ---------- پاسخ‌دهی ---------- */
    function json(res, status, payload, headers = {}) {
        const body = Buffer.from(JSON.stringify(payload === undefined ? null : payload), 'utf8');
        res.writeHead(status, {
            'Content-Type': 'application/json',
            'Content-Length': body.length,
            ...headers,
        });
        res.end(body);
    }

    function uniqueViolation(res, constraint) {
        return json(
            res,
            409,
            {
                code: '23505',
                message: `duplicate key value violates unique constraint "${constraint}"`,
                details: `Key (${constraint}) already exists.`,
                hint: null,
            },
            { 'Content-Type': 'application/json' }
        );
    }

    /* ---------- فیلترهای PostgREST ---------- */
    function applyFilters(rows, params) {
        let out = rows.slice();
        for (const [key, raw] of params.entries()) {
            if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue;
            const value = String(raw);
            if (key === 'or') {
                const parts = value.replace(/^\(|\)$/g, '').split(',');
                out = out.filter((row) =>
                    parts.some((part) => {
                        const m = part.match(/^([a-zA-Z_]+)\.(eq|neq|ilike|is)\.(.*)$/);
                        if (!m) return false;
                        const [, col, op, target] = m;
                        return matchOp(row[col], op, target);
                    })
                );
                continue;
            }
            const m = value.match(/^(eq|neq|gt|gte|lt|lte|ilike|is|in|not)\.(.*)$/);
            if (!m) continue;
            const [, op, target] = m;
            if (op === 'in') {
                const list = target.replace(/^\(|\)$/g, '').split(',').map((v) => v.trim());
                out = out.filter((row) => list.includes(String(row[key])));
                continue;
            }
            if (op === 'not') {
                const inner = target.match(/^(eq|is)\.(.*)$/);
                if (inner) out = out.filter((row) => !matchOp(row[key], inner[1], inner[2]));
                continue;
            }
            out = out.filter((row) => matchOp(row[key], op, target));
        }
        return out;
    }

    function matchOp(current, op, target) {
        const a = current === null || current === undefined ? '' : String(current);
        const b = String(target).replace(/^\*|\*$/g, '');
        switch (op) {
            case 'eq':
                return a === String(target);
            case 'neq':
                return a !== String(target);
            case 'gt':
                return a > String(target);
            case 'gte':
                return a >= String(target);
            case 'lt':
                return a < String(target);
            case 'lte':
                return a <= String(target);
            case 'ilike':
                return a.toLowerCase().includes(b.toLowerCase());
            case 'is':
                if (String(target) === 'null') return current === null || current === undefined;
                if (String(target) === 'true') return current === true;
                if (String(target) === 'false') return current === false;
                return a === String(target);
            default:
                return false;
        }
    }

    function orderRows(rows, params) {
        const order = params.get('order');
        if (!order) return rows;
        const clauses = order.split(',').map((clause) => {
            const [col, dir] = clause.split('.');
            return { col, desc: dir === 'desc' };
        });
        return rows.slice().sort((x, y) => {
            for (const { col, desc } of clauses) {
                const av = x[col] === null || x[col] === undefined ? '' : x[col];
                const bv = y[col] === null || y[col] === undefined ? '' : y[col];
                if (av === bv) continue;
                const cmp = av > bv ? 1 : -1;
                return desc ? -cmp : cmp;
            }
            return 0;
        });
    }

    /* ---------- سیاست‌های دسترسی (RLS) ---------- */
    function readRows(table, user) {
        const admin = isAdmin(user);
        switch (table) {
            case 'profiles':
                return state.profiles.filter((row) => admin || (user && row.id === user.id));
            case 'content_pages':
                return state.content_pages.filter(
                    (row) => admin || (row.status === 'published' && (!row.publish_at || new Date(row.publish_at) <= new Date()))
                );
            case 'content_items':
                return state.content_items.filter(
                    (row) => admin || (row.status === 'published' && (!row.publish_at || new Date(row.publish_at) <= new Date()))
                );
            case 'content_revisions':
                return admin ? state.content_revisions.slice() : [];
            case 'content_reports':
                return state.content_reports.filter((row) => admin || (user && row.user_id === user.id));
            case 'qna':
                return state.qna.filter(
                    (row) => admin || row.status === 'approved' || (user && row.user_id === user.id)
                );
            case 'item_ratings':
                return state.item_ratings.filter((row) => admin || (user && row.user_id === user.id));
            case 'site_settings':
                return state.site_settings.slice();
            case 'bookmarks':
                return state.bookmarks.filter((row) => admin || (user && row.user_id === user.id));
            case 'audit_log':
                return admin ? state.audit_log.slice() : [];
            case 'reading_progress':
                return state.reading_progress.filter((row) => admin || (user && row.user_id === user.id));
            case 'notes':
                return state.notes.filter((row) => admin || (user && row.user_id === user.id));
            case 'quiz_questions':
                return state.quiz_questions.filter((row) => admin || row.status === 'published');
            case 'quiz_answers':
                // هیچ سیاستی ندارد: فقط توابع امن به آن دسترسی دارند
                return [];
            case 'quiz_attempts':
                return state.quiz_attempts.filter((row) => admin || (user && row.user_id === user.id));
            case 'flashcards':
                return state.flashcards.filter((row) => admin || row.status === 'published');
            case 'flashcard_reviews':
                return state.flashcard_reviews.filter((row) => admin || (user && row.user_id === user.id));
            case 'content_reviews':
                return state.content_reviews.filter((row) => admin || (user && row.user_id === user.id));
            case 'glossary':
                return state.glossary.filter((row) => admin || row.status === 'published');
            case 'page_views':
                return admin ? state.page_views.slice() : [];
            default:
                return [];
        }
    }

    /** آیا این جدول برای این کاربر خواندنی است؟ (شبیه RLS) */
    function canRead(table, user) {
        const admin = isAdmin(user);
        switch (table) {
            case 'site_settings':
            case 'content_pages':
            case 'content_items':
            case 'quiz_questions':
            case 'flashcards':
            case 'glossary':
                return true;
            case 'profiles':
            case 'bookmarks':
            case 'reading_progress':
            case 'notes':
            case 'quiz_attempts':
            case 'flashcard_reviews':
                return !!user || admin;
            case 'content_revisions':
                return admin;
            case 'qna':
                return true;
            case 'content_reports':
            case 'item_ratings':
                return !!user || admin;
            case 'content_reviews':
                return !!user || admin;
            case 'audit_log':
            case 'page_views':
                return admin;
            default:
                return false;
        }
    }

    function canWrite(table, user, action) {
        const admin = isAdmin(user);
        if (!user && table !== 'site_settings') return false;
        switch (table) {
            case 'profiles':
                if (admin) return true;
                return user ? true : false; // insert/update/delete خود (با محافظ role)
            case 'content_pages':
            case 'content_items':
            case 'site_settings':
                return admin;
            case 'bookmarks':
                return !!user;
            case 'reading_progress':
            case 'notes':
            case 'quiz_attempts':
            case 'flashcard_reviews':
                return !!user;
            case 'content_reviews':
                return !!user;
            case 'quiz_questions':
            case 'flashcards':
            case 'glossary':
                return admin;
            case 'content_revisions':
                return admin;
            case 'content_reports':
            case 'qna':
            case 'item_ratings':
                return !!user;
            case 'audit_log':
                return action === 'insert' ? !!user : admin;
            default:
                return false;
        }
    }

    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const params = url.searchParams;
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            let body = null;
            const raw = Buffer.concat(chunks).toString('utf8');
            if (raw) {
                try {
                    body = JSON.parse(raw);
                } catch {
                    body = raw;
                }
            }
            state.requests.push({ method: req.method, path: url.pathname });

            // ---------- فایل‌های ایستا (برای تست importContent) ----------
            if (url.pathname.startsWith('/supabase/') || url.pathname.startsWith('/js/')) {
                const file = path.join(root, url.pathname.replace(/^\//, ''));
                if (fs.existsSync(file)) {
                    const content = fs.readFileSync(file);
                    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': content.length });
                    res.end(content);
                    return;
                }
                return json(res, 404, { message: 'Not found' });
            }

            // ---------- Storage (آپلود عکس و PDF) ----------
            if (url.pathname.startsWith('/storage/v1/object/')) {
                const rest = url.pathname.slice('/storage/v1/object/'.length);
                const storageUser = authUser(req);

                if (rest.startsWith('list/')) {
                    const bucket = rest.slice('list/'.length);
                    const rows = state.storage_files
                        .filter((file) => file.bucket === bucket)
                        .map((file) => ({
                            name: file.name,
                            id: file.id,
                            updated_at: file.created_at,
                            created_at: file.created_at,
                            metadata: { size: file.size, mimetype: file.type },
                        }));
                    return json(res, 200, rows);
                }

                const parts = rest.split('/');
                const bucket = decodeURIComponent(parts.shift() || '');
                const objectPath = parts.map((part) => decodeURIComponent(part)).join('/');

                if (req.method === 'POST') {
                    if (!isAdmin(storageUser)) {
                        return json(res, 403, { message: 'new row violates row-level security policy' });
                    }
                    const raw = Buffer.concat(chunks);
                    state.storage_files = state.storage_files.filter((file) => file.path !== objectPath);
                    state.storage_files.push({
                        bucket,
                        path: objectPath,
                        name: objectPath.split('/').pop(),
                        id: uuid(),
                        size: raw.length,
                        type: String(req.headers['content-type'] || ''),
                        created_at: nowIso(),
                    });
                    return json(res, 200, { Key: bucket + '/' + objectPath });
                }

                if (req.method === 'DELETE') {
                    if (!isAdmin(storageUser)) {
                        return json(res, 403, { message: 'permission denied' });
                    }
                    const prefixes = (body && body.prefixes) || [];
                    state.storage_files = state.storage_files.filter((file) => !prefixes.includes(file.path));
                    return json(res, 200, []);
                }

                return json(res, 404, { message: 'object not found' });
            }

            if (state.rateLimited && url.pathname.startsWith('/auth/')) {
                return json(res, 429, { code: 429, msg: 'For security purposes, you can only request this after 60 seconds.' });
            }

            // ---------- GoTrue ----------
            if (url.pathname === '/auth/v1/signup' && req.method === 'POST') {
                const email = String((body && body.email) || '').toLowerCase();
                if (state.users.some((u) => u.email === email)) {
                    return json(res, 400, { code: 400, error_code: 'user_already_exists', msg: 'User already registered' });
                }
                const meta = (body && body.data) || {};
                if (meta.username && state.profiles.some((p) => p.username === meta.username)) {
                    return uniqueViolation(res, 'profiles_username_key');
                }
                if (meta.phone && state.profiles.some((p) => p.phone === meta.phone)) {
                    return uniqueViolation(res, 'profiles_phone_key');
                }
                const user = {
                    id: uuid(),
                    email,
                    password: (body && body.password) || '',
                    raw_user_meta_data: meta,
                    confirmed: !state.emailConfirm,
                };
                state.users.push(user);
                if (user.confirmed) {
                    state.profiles.push({
                        id: user.id,
                        fullname: meta.fullname || '',
                        username: meta.username || email.split('@')[0],
                        email,
                        phone: meta.phone || null,
                        university: meta.university || null,
                        role: 'user',
                        status: 'active',
                        last_login_at: null,
                        created_at: nowIso(),
                        updated_at: nowIso(),
                    });
                    return json(res, 200, authPayload(user));
                }
                return json(res, 200, { id: user.id, email, user_metadata: meta, identities: [{ id: 'x' }] });
            }

            if (url.pathname === '/auth/v1/token') {
                const grant = params.get('grant_type');
                if (grant === 'password') {
                    const email = String((body && body.email) || '').toLowerCase();
                    const user = state.users.find((u) => u.email === email);
                    if (!user || user.password !== (body && body.password)) {
                        return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
                    }
                    if (!user.confirmed) {
                        return json(res, 400, { error: 'email_not_confirmed', error_description: 'Email not confirmed' });
                    }
                    return json(res, 200, authPayload(user));
                }
                if (grant === 'refresh_token') {
                    const entry = state.tokens.get(String((body && body.refresh_token) || ''));
                    if (!entry) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
                    const user = state.users.find((u) => u.id === entry.userId);
                    state.tokens.delete(String(body.refresh_token));
                    return json(res, 200, authPayload(user));
                }
                return json(res, 400, { error: 'unsupported_grant_type' });
            }

            if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
                const user = authUser(req);
                const scope = params.get('scope') || 'global';
                if (user) {
                    for (const [token, entry] of state.tokens.entries()) {
                        if (entry.userId !== user.id) continue;
                        if (scope === 'global' || scope === 'local') state.tokens.delete(token);
                        if (scope === 'others') {
                            const header = String(req.headers.authorization || '').replace('Bearer ', '');
                            if (token !== header) state.tokens.delete(token);
                        }
                    }
                }
                return json(res, 204, null);
            }

            if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
                const user = authUser(req);
                if (!user) return json(res, 401, { message: 'invalid claim: missing sub claim' });
                return json(res, 200, {
                    id: user.id,
                    email: user.email,
                    user_metadata: user.raw_user_meta_data || {},
                });
            }

            if (url.pathname === '/auth/v1/user' && req.method === 'PUT') {
                const user = authUser(req);
                if (!user) return json(res, 401, { message: 'invalid token' });
                if (body && body.password) {
                    if (String(body.password).length < 6) {
                        return json(res, 422, { code: 422, msg: 'Password should be at least 6 characters' });
                    }
                    user.password = body.password;
                }
                return json(res, 200, { id: user.id, email: user.email, user_metadata: user.raw_user_meta_data || {} });
            }

            if (url.pathname === '/auth/v1/recover' && req.method === 'POST') {
                const email = String((body && body.email) || '').toLowerCase();
                if (!state.users.some((u) => u.email === email)) {
                    return json(res, 404, { code: 404, msg: 'User not found' });
                }
                state.recoveryRequests.push({ email, at: nowIso() });
                return json(res, 200, {});
            }

            // ---------- PostgREST ----------
            const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/(.+)$/);
            if (rpcMatch) {
                if (rpcMatch[1] === 'email_for_login') {
                    const identifier = String((body && body.identifier) || '').toLowerCase();
                    const profile = state.profiles.find(
                        (p) => String(p.username).toLowerCase() === identifier || String(p.email || '').toLowerCase() === identifier
                    );
                    return json(res, 200, profile ? profile.email : null);
                }

                const rpcUser = authUser(req);
                const fn = rpcMatch[1];

                /* ---------- بستهٔ یادگیری ---------- */
                if (fn === 'track_view') {
                    const raw = String((body && body.p_path) || '');
                    let target = raw.toLowerCase().replace(/[?#].*$/, '').replace(/^.*\//, '');
                    if (!target) target = 'index.html';
                    if (!/^[a-z0-9._-]{1,80}$/.test(target)) return json(res, 200, null);
                    const known =
                        ['index.html', 'admin.html', 'panel.html', '404.html'].includes(target) ||
                        state.content_pages.some((row) => row.slug === target);
                    if (!known) target = 'other';
                    const day = nowIso().slice(0, 10);
                    const existing = state.page_views.find((row) => row.day === day && row.path === target);
                    if (existing) existing.hits += 1;
                    else state.page_views.push({ day, path: target, hits: 1 });
                    return json(res, 200, null);
                }

                if (fn === 'submit_answer') {
                    if (!rpcUser) {
                        return json(res, 400, { code: '28000', message: 'برای پاسخ‌دادن اول وارد حساب خود شو.' });
                    }
                    const questionId = String((body && body.p_question) || '');
                    const chosen = Number(body && body.p_chosen);
                    const question = state.quiz_questions.find((row) => row.id === questionId && row.status === 'published');
                    const answer = question ? state.quiz_answers.find((row) => row.question_id === questionId) : null;
                    if (!question || !answer) return json(res, 400, { code: 'P0002', message: 'سؤال پیدا نشد.' });
                    const correct = chosen === answer.answer_index;
                    state.quiz_attempts.push({
                        id: state.quiz_attempts.length + 1,
                        user_id: rpcUser.id,
                        question_id: questionId,
                        chosen,
                        is_correct: correct,
                        created_at: nowIso(),
                    });
                    return json(res, 200, {
                        correct,
                        answer_index: answer.answer_index,
                        explanation: answer.explanation || '',
                    });
                }

                if (fn === 'study_summary') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const summary = state.content_pages.map((page) => {
                        const items = state.content_items.filter(
                            (item) => item.page_slug === page.slug && item.status === 'published'
                        );
                        const reads = state.reading_progress.filter(
                            (row) => row.user_id === rpcUser.id && row.page_slug === page.slug
                        );
                        const last = reads.reduce((acc, row) => (!acc || row.read_at > acc ? row.read_at : acc), null);
                        return {
                            page_slug: page.slug,
                            total_items: items.length,
                            read_items: reads.filter((row) => items.some((item) => item.item_key === row.item_key)).length,
                            last_read: last,
                        };
                    });
                    return json(res, 200, summary);
                }

                if (fn === 'admin_quiz_list') {
                    if (!isAdmin(rpcUser)) return json(res, 200, []);
                    const page = (body && body.p_page) || null;
                    const list = state.quiz_questions
                        .filter((row) => !page || row.page_slug === page)
                        .map((row) => {
                            const answer = state.quiz_answers.find((item) => item.question_id === row.id) || {};
                            return {
                                ...row,
                                answer_index: answer.answer_index === undefined ? 0 : answer.answer_index,
                                explanation: answer.explanation || '',
                            };
                        });
                    return json(res, 200, list);
                }

                if (fn === 'admin_save_question') {
                    if (!isAdmin(rpcUser)) {
                        return json(res, 403, { code: '42501', message: 'فقط مدیر سایت اجازهٔ این کار را دارد.' });
                    }
                    const input = (body && body.p_question) || {};
                    const options = Array.isArray(input.options)
                        ? input.options.map((option) => String(option || '').trim()).filter(Boolean)
                        : [];
                    if (!input.page_slug || !input.question_key) {
                        return json(res, 400, { code: '22023', message: 'صفحه و کلید سؤال الزامی است.' });
                    }
                    if (options.length < 2) {
                        return json(res, 400, { code: '22023', message: 'سؤال باید حداقل دو گزینه داشته باشد.' });
                    }
                    const answerIndex = Number(input.answer_index) || 0;
                    if (answerIndex < 0 || answerIndex >= options.length) {
                        return json(res, 400, { code: '22023', message: 'شمارهٔ پاسخ درست خارج از محدودهٔ گزینه‌هاست.' });
                    }
                    let row =
                        state.quiz_questions.find((item) => item.id === input.id) ||
                        state.quiz_questions.find(
                            (item) => item.page_slug === input.page_slug && item.question_key === input.question_key
                        );
                    if (!row) {
                        row = { id: uuid(), created_at: nowIso(), origin: 'admin' };
                        state.quiz_questions.push(row);
                    }
                    Object.assign(row, {
                        page_slug: input.page_slug,
                        question_key: input.question_key,
                        stem: input.stem || '',
                        options,
                        difficulty: input.difficulty || 'متوسط',
                        sort_order: Number(input.sort_order) || 0,
                        status: input.status === 'hidden' ? 'hidden' : 'published',
                        updated_at: nowIso(),
                    });
                    const answerRow = {
                        question_id: row.id,
                        answer_index: answerIndex,
                        explanation: input.explanation || '',
                    };
                    const existingAnswer = state.quiz_answers.find((item) => item.question_id === row.id);
                    if (existingAnswer) Object.assign(existingAnswer, answerRow);
                    else state.quiz_answers.push(answerRow);
                    return json(res, 200, { ok: true, id: row.id });
                }

                /* ---------- حلقهٔ مرور (نسخهٔ ۳) ---------- */
                const dayStr = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

                if (fn === 'review_content') {
                    if (!rpcUser) {
                        return json(res, 403, { code: '28000', message: 'برای مرور کردن اول وارد حساب خود شو.' });
                    }
                    const page = String((body && body.p_page) || '');
                    const item = String((body && body.p_item) || '');
                    const grade = String((body && body.p_grade) || 'good');
                    if (!page || !item) {
                        return json(res, 400, { code: '22023', message: 'مطلب نامعتبر است.' });
                    }
                    const intervals = [0, 1, 3, 7, 16, 35];
                    let row = state.content_reviews.find(
                        (r) => r.user_id === rpcUser.id && r.page_slug === page && r.item_key === item
                    );
                    let box = row ? Number(row.box) || 1 : 0;
                    let lapses = row ? Number(row.lapses) || 0 : 0;
                    if (grade === 'again') {
                        box = 1;
                        lapses += 1;
                    } else if (grade === 'easy') {
                        box = Math.min(5, Math.max(1, box + 2));
                    } else {
                        box = Math.min(5, Math.max(1, box + 1));
                    }
                    const due = grade === 'again' ? dayStr(0) : dayStr(intervals[box] || 1);
                    if (!row) {
                        row = {
                            user_id: rpcUser.id,
                            page_slug: page,
                            item_key: item,
                            box,
                            due_on: due,
                            reviews: 0,
                            lapses,
                            last_reviewed_at: nowIso(),
                        };
                        state.content_reviews.push(row);
                    }
                    row.box = box;
                    row.due_on = due;
                    row.reviews = (Number(row.reviews) || 0) + 1;
                    row.lapses = lapses;
                    row.last_reviewed_at = nowIso();
                    return json(res, 200, { box, due_on: due, reviews: row.reviews });
                }

                if (fn === 'content_review_due') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const limit = Math.max(1, Math.min(100, Number(body && body.p_limit) || 20));
                    const today = dayStr(0);
                    const rows = state.reading_progress
                        .filter((row) => row.user_id === rpcUser.id)
                        .map((row) => {
                            const review = state.content_reviews.find(
                                (r) =>
                                    r.user_id === row.user_id &&
                                    r.page_slug === row.page_slug &&
                                    r.item_key === row.item_key
                            );
                            const dueOn = review
                                ? review.due_on
                                : new Date(new Date(row.read_at).getTime() + 86400000).toISOString().slice(0, 10);
                            const item = state.content_items.find(
                                (i) => i.page_slug === row.page_slug && i.item_key === row.item_key
                            );
                            const pageRow = state.content_pages.find((p) => p.slug === row.page_slug);
                            return {
                                page_slug: row.page_slug,
                                item_key: row.item_key,
                                page_title: pageRow ? pageRow.title : row.page_slug,
                                title: item ? item.title : row.item_key,
                                due_on: dueOn,
                                box: review ? review.box : 0,
                                read_at: row.read_at,
                            };
                        })
                        .filter((row) => String(row.due_on) <= today)
                        .sort((a, b) => String(a.due_on).localeCompare(String(b.due_on)))
                        .slice(0, limit);
                    return json(res, 200, rows);
                }

                if (fn === 'mistake_questions') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const limit = Math.max(1, Math.min(100, Number(body && body.p_limit) || 20));
                    const latest = new Map();
                    state.quiz_attempts
                        .filter((row) => row.user_id === rpcUser.id)
                        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
                        .forEach((row) => latest.set(row.question_id, row));
                    const out = [];
                    latest.forEach((attempt, questionId) => {
                        if (attempt.is_correct) return;
                        const question = state.quiz_questions.find(
                            (q) => q.id === questionId && q.status === 'published'
                        );
                        if (!question) return;
                        out.push({
                            id: question.id,
                            page_slug: question.page_slug,
                            page_title: question.page_slug,
                            stem: question.stem,
                            options: question.options,
                            difficulty: question.difficulty,
                            wrong_at: attempt.created_at,
                        });
                    });
                    out.sort((a, b) => String(b.wrong_at).localeCompare(String(a.wrong_at)));
                    return json(res, 200, out.slice(0, limit));
                }

                if (fn === 'study_calendar') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const days = Math.max(7, Math.min(365, Number(body && body.p_days) || 120));
                    const out = [];
                    for (let i = days - 1; i >= 0; i -= 1) {
                        const day = dayStr(-i);
                        out.push({
                            day,
                            reads: state.reading_progress.filter(
                                (row) => row.user_id === rpcUser.id && String(row.read_at).slice(0, 10) === day
                            ).length,
                            quiz: state.quiz_attempts.filter(
                                (row) => row.user_id === rpcUser.id && String(row.created_at).slice(0, 10) === day
                            ).length,
                            cards: state.flashcard_reviews.filter(
                                (row) =>
                                    row.user_id === rpcUser.id && String(row.last_reviewed_at || '').slice(0, 10) === day
                            ).length,
                        });
                    }
                    return json(res, 200, out);
                }

                if (fn === 'weak_pages') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const byPage = new Map();
                    state.quiz_attempts
                        .filter((row) => row.user_id === rpcUser.id)
                        .forEach((row) => {
                            const question = state.quiz_questions.find((q) => q.id === row.question_id);
                            if (!question) return;
                            const entry = byPage.get(question.page_slug) || { attempts: 0, correct: 0 };
                            entry.attempts += 1;
                            if (row.is_correct) entry.correct += 1;
                            byPage.set(question.page_slug, entry);
                        });
                    const out = [...byPage.entries()].map(([page, entry]) => ({
                        page_slug: page,
                        page_title: page,
                        attempts: entry.attempts,
                        correct: entry.correct,
                        percent: Math.round((entry.correct / Math.max(1, entry.attempts)) * 100),
                    }));
                    out.sort((a, b) => a.percent - b.percent || b.attempts - a.attempts);
                    return json(res, 200, out);
                }

                if (fn === 'random_quiz') {
                    if (!rpcUser) return json(res, 401, { message: 'permission denied' });
                    const limit = Math.max(1, Math.min(50, Number(body && body.p_limit) || 10));
                    const pages = body && Array.isArray(body.p_pages) ? body.p_pages : null;
                    const pool = state.quiz_questions.filter(
                        (q) => q.status === 'published' && (!pages || pages.includes(q.page_slug))
                    );
                    for (let i = pool.length - 1; i > 0; i -= 1) {
                        const j = Math.floor(Math.random() * (i + 1));
                        [pool[i], pool[j]] = [pool[j], pool[i]];
                    }
                    return json(
                        res,
                        200,
                        pool.slice(0, limit).map((q) => ({
                            id: q.id,
                            page_slug: q.page_slug,
                            stem: q.stem,
                            options: q.options,
                            difficulty: q.difficulty,
                        }))
                    );
                }

                if (fn === 'submit_exam') {
                    if (!rpcUser) {
                        return json(res, 403, { code: '28000', message: 'برای شرکت در آزمون اول وارد حساب خود شو.' });
                    }
                    const answers = body && Array.isArray(body.p_answers) ? body.p_answers : [];
                    const out = [];
                    answers.forEach((item) => {
                        const questionId = String(item && item.q ? item.q : '');
                        const chosen = Number(item && item.c);
                        const question = state.quiz_questions.find(
                            (q) => q.id === questionId && q.status === 'published'
                        );
                        const answer = question
                            ? state.quiz_answers.find((a) => a.question_id === questionId)
                            : null;
                        if (!question || !answer) return;
                        const correct = chosen === answer.answer_index;
                        state.quiz_attempts.push({
                            id: state.quiz_attempts.length + 1,
                            user_id: rpcUser.id,
                            question_id: questionId,
                            chosen,
                            is_correct: correct,
                            created_at: nowIso(),
                        });
                        out.push({
                            id: questionId,
                            correct,
                            answer_index: answer.answer_index,
                            explanation: answer.explanation || '',
                        });
                    });
                    return json(res, 200, out);
                }

                /* ---------- تعامل کاربران (نسخهٔ ۵) ---------- */
                if (fn === 'item_ratings_summary') {
                    const page = String((body && body.p_page) || '');
                    const grouped = new Map();
                    state.item_ratings
                        .filter((row) => row.page_slug === page)
                        .forEach((row) => {
                            const entry = grouped.get(row.item_key) || { sum: 0, votes: 0 };
                            entry.sum += Number(row.rating) || 0;
                            entry.votes += 1;
                            grouped.set(row.item_key, entry);
                        });
                    const out = [...grouped.entries()].map(([itemKey, entry]) => ({
                        item_key: itemKey,
                        average: Math.round((entry.sum / entry.votes) * 10) / 10,
                        votes: entry.votes,
                    }));
                    return json(res, 200, out);
                }

                if (fn === 'admin_ratings_summary') {
                    if (!isAdmin(rpcUser)) return json(res, 200, []);
                    const grouped = new Map();
                    state.item_ratings.forEach((row) => {
                        const key = row.page_slug + '|' + row.item_key;
                        const entry =
                            grouped.get(key) || { page_slug: row.page_slug, item_key: row.item_key, sum: 0, votes: 0 };
                        entry.sum += Number(row.rating) || 0;
                        entry.votes += 1;
                        grouped.set(key, entry);
                    });
                    const out = [...grouped.values()].map((entry) => {
                        const item = state.content_items.find(
                            (row) => row.page_slug === entry.page_slug && row.item_key === entry.item_key
                        );
                        return {
                            page_slug: entry.page_slug,
                            item_key: entry.item_key,
                            title: item ? item.title : entry.item_key,
                            average: Math.round((entry.sum / entry.votes) * 10) / 10,
                            votes: entry.votes,
                        };
                    });
                    out.sort((a, b) => a.average - b.average || b.votes - a.votes);
                    return json(res, 200, out);
                }

                if (fn === 'recent_updates') {
                    const days = Math.max(1, Math.min(365, Number(body && body.p_days) || 60));
                    const limit = Math.max(1, Math.min(100, Number(body && body.p_limit) || 40));
                    const cutoff = Date.now() - days * 86400000;
                    const out = state.content_items
                        .filter(
                            (item) =>
                                item.status === 'published' &&
                                (!item.publish_at || new Date(item.publish_at) <= new Date()) &&
                                new Date(item.updated_at || 0).getTime() >= cutoff
                        )
                        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
                        .slice(0, limit)
                        .map((item) => {
                            const pageRow = state.content_pages.find((p) => p.slug === item.page_slug);
                            return {
                                page_slug: item.page_slug,
                                item_key: item.item_key,
                                title: item.title,
                                subtitle: item.subtitle || '',
                                updated_at: item.updated_at,
                                page_title: pageRow ? pageRow.title : item.page_slug,
                            };
                        });
                    return json(res, 200, out);
                }

                if (fn === 'track_time') {
                    const raw = String((body && body.p_path) || '');
                    let target = raw.toLowerCase().replace(/[?#].*$/, '').replace(/^.*\//, '');
                    if (!target) target = 'index.html';
                    if (!/^[a-z0-9._-]{1,80}$/.test(target)) return json(res, 200, null);
                    const known =
                        ['index.html', 'admin.html', 'panel.html', '404.html', 'whats-new.html', 'print-cases.html'].includes(target) ||
                        state.content_pages.some((row) => row.slug === target);
                    if (!known) target = 'other';
                    const seconds = Math.max(0, Math.min(3600, Number(body && body.p_seconds) || 0));
                    if (seconds < 3) return json(res, 200, null);
                    const day = nowIso().slice(0, 10);
                    const existing = state.page_views.find((row) => row.day === day && row.path === target);
                    if (existing) existing.total_seconds = (existing.total_seconds || 0) + seconds;
                    else state.page_views.push({ day, path: target, hits: 0, total_seconds: seconds });
                    return json(res, 200, null);
                }

                if (fn === 'admin_quiz_stats') {
                    if (!isAdmin(rpcUser)) return json(res, 200, []);
                    const byPage = new Map();
                    state.quiz_attempts.forEach((attempt) => {
                        const question = state.quiz_questions.find((q) => q.id === attempt.question_id);
                        if (!question) return;
                        const entry = byPage.get(question.page_slug) || { attempts: 0, correct: 0 };
                        entry.attempts += 1;
                        if (attempt.is_correct) entry.correct += 1;
                        byPage.set(question.page_slug, entry);
                    });
                    const out = [...byPage.entries()].map(([page, entry]) => ({
                        page_slug: page,
                        page_title: page,
                        attempts: entry.attempts,
                        correct: entry.correct,
                        percent: Math.round((entry.correct / Math.max(1, entry.attempts)) * 100),
                    }));
                    out.sort((a, b) => a.percent - b.percent || b.attempts - a.attempts);
                    return json(res, 200, out);
                }

                return json(res, 404, { message: 'function not found' });
            }

            const tableMatch = url.pathname.match(/^\/rest\/v1\/([A-Za-z_]+)$/);
            if (tableMatch) {
                const table = tableMatch[1];
                const user = authUser(req);
                const prefer = String(req.headers.prefer || '');
                const wantsRepresentation = prefer.includes('return=representation');
                const wantsCount = prefer.includes('count=exact');
                const mergeDuplicates = prefer.includes('resolution=merge-duplicates');
                const rows = state[table];
                if (!rows) return json(res, 404, { message: 'relation not found' });

                if (req.method === 'GET') {
                    if (!canRead(table, user)) {
                        return json(res, 401, { message: 'permission denied' });
                    }
                    let out = applyFilters(readRows(table, user), params);
                    out = orderRows(out, params);
                    const limit = parseInt(params.get('limit') || '0', 10);
                    if (limit) out = out.slice(0, limit);
                    const range = String(req.headers.range || '');
                    const rangeMatch = range.match(/^(\d+)-(\d+)$/);
                    if (rangeMatch) out = out.slice(parseInt(rangeMatch[1], 10), parseInt(rangeMatch[2], 10) + 1);
                    const headers = {};
                    if (wantsCount) {
                        const total = applyFilters(readRows(table, user), params).length;
                        headers['Content-Range'] = `0-${Math.max(0, out.length - 1)}/${total}`;
                    }
                    return json(res, 200, out, headers);
                }

                if (req.method === 'POST') {
                    if (!canWrite(table, user, 'insert')) {
                        return json(res, 403, { code: '42501', message: 'new row violates row-level security policy' });
                    }
                    const incoming = Array.isArray(body) ? body : [body];
                    const saved = [];
                    for (const row of incoming) {
                        if (row.id === undefined && table === 'content_items') row.id = state.nextItemId++;
                        if (
                            (row.id === undefined || row.id === null) &&
                            ['notes', 'quiz_questions', 'flashcards', 'glossary', 'content_reports', 'qna'].includes(table)
                        ) {
                            row.id = uuid();
                        }
                        if (table === 'profiles') {
                            const usernameTaken = state.profiles.some((p) => p.username === row.username && p.id !== row.id);
                            if (usernameTaken) return uniqueViolation(res, 'profiles_username_key');
                            const emailTaken = state.profiles.some((p) => p.email === row.email && p.id !== row.id);
                            if (emailTaken) return uniqueViolation(res, 'profiles_email_key');
                            const phoneTaken = row.phone && state.profiles.some((p) => p.phone === row.phone && p.id !== row.id);
                            if (phoneTaken) return uniqueViolation(res, 'profiles_phone_key');
                        }
                        const onConflict = params.get('on_conflict');
                        let existing = null;
                        if (mergeDuplicates) {
                            const keys = (onConflict || 'id').split(',');
                            existing = rows.find((r) => keys.every((k) => String(r[k]) === String(row[k])));
                        } else if (table === 'content_items') {
                            existing = rows.find((r) => r.page_slug === row.page_slug && r.item_key === row.item_key);
                        }
                        if (existing) {
                            if (table === 'content_items') {
                                return uniqueViolation(res, 'content_items_page_slug_item_key_key');
                            }
                            Object.assign(existing, row, { updated_at: nowIso() });
                            saved.push(existing);
                            continue;
                        }
                        const created = {
                            created_at: nowIso(),
                            updated_at: nowIso(),
                            ...row,
                        };
                        if (table === 'profiles') {
                            created.role = created.role || 'user';
                            created.status = created.status || 'active';
                        }
                        if (table === 'content_reports') {
                            created.status = created.status || 'new';
                            created.kind = created.kind || 'error';
                            created.message = created.message || '';
                            created.item_key = created.item_key || '';
                            created.item_title = created.item_title || '';
                            created.contact = created.contact || '';
                            created.admin_note = created.admin_note || '';
                        }
                        if (table === 'qna') {
                            created.status = created.status || 'pending';
                            created.answer = created.answer || '';
                            created.author_label = created.author_label || '';
                            created.item_key = created.item_key || '';
                        }
                        if (table === 'item_ratings') {
                            created.rating = Number(created.rating) || 3;
                        }
                        rows.push(created);
                        saved.push(created);
                    }
                    return json(res, 201, wantsRepresentation ? saved : null);
                }

                if (req.method === 'PATCH') {
                    if (!canWrite(table, user, 'update')) {
                        return json(res, 403, { code: '42501', message: 'new row violates row-level security policy' });
                    }
                    const targets = applyFilters(readRows(table, user), params);
                    if (!isAdmin(user) && table === 'profiles') {
                        // محافظ: کاربر عادی نمی‌تواند نقش/وضعیت را عوض کند
                        for (const row of targets) {
                            delete body.role;
                            delete body.status;
                            delete body.id;
                        }
                    }
                    if (table === 'profiles' && body.username) {
                        if (state.profiles.some((p) => p.username === body.username && p.id !== targets[0]?.id)) {
                            return uniqueViolation(res, 'profiles_username_key');
                        }
                    }
                    const updated = [];
                    for (const row of targets) {
                        if (table === 'qna' && user && !isAdmin(user)) {
                            // تریگر محافظ: کاربر عادی نه تأیید می‌کند نه پاسخ می‌گذارد
                            body.status = row.status;
                            body.answer = row.answer;
                            body.answered_by = row.answered_by;
                            body.answered_at = row.answered_at;
                            body.user_id = row.user_id;
                            body.page_slug = row.page_slug;
                            body.item_key = row.item_key;
                            body.author_label = row.author_label;
                        }
                        if (table === 'content_items') {
                            const changed = ['body_html', 'title', 'subtitle', 'icon', 'status'].some(
                                (key) => body[key] !== undefined && body[key] !== row[key]
                            );
                            if (changed) {
                                const actor = isAdmin(user) ? user : null;
                                const actorProfile = actor ? profileOf(actor.id) : null;
                                state.content_revisions.push({
                                    id: state.content_revisions.length + 1,
                                    page_slug: row.page_slug,
                                    item_key: row.item_key,
                                    snapshot: JSON.parse(JSON.stringify(row)),
                                    action: 'update',
                                    actor_id: actor ? actor.id : null,
                                    actor_label: actorProfile ? actorProfile.username : null,
                                    created_at: nowIso(),
                                });
                                const mine = state.content_revisions.filter(
                                    (rev) => rev.page_slug === row.page_slug && rev.item_key === row.item_key
                                );
                                while (mine.length > 20) {
                                    const oldest = mine.shift();
                                    state.content_revisions = state.content_revisions.filter((rev) => rev !== oldest);
                                }
                            }
                        }
                        Object.assign(row, body, { updated_at: nowIso() });
                        updated.push(row);
                    }
                    return json(res, 200, wantsRepresentation ? updated : null);
                }

                if (req.method === 'DELETE') {
                    if (!canWrite(table, user, 'delete')) {
                        return json(res, 403, { code: '42501', message: 'new row violates row-level security policy' });
                    }
                    const targets = applyFilters(readRows(table, user), params);
                    for (const row of targets) {
                        const index = rows.indexOf(row);
                        if (index !== -1) rows.splice(index, 1);
                        if (table === 'profiles') {
                            for (let i = state.bookmarks.length - 1; i >= 0; i -= 1) {
                                if (state.bookmarks[i].user_id === row.id) state.bookmarks.splice(i, 1);
                            }
                        }
                        if (table === 'quiz_questions') {
                            state.quiz_answers = state.quiz_answers.filter((item) => item.question_id !== row.id);
                            state.quiz_attempts = state.quiz_attempts.filter((item) => item.question_id !== row.id);
                        }
                        if (table === 'flashcards') {
                            state.flashcard_reviews = state.flashcard_reviews.filter((item) => item.card_id !== row.id);
                        }
                    }
                    return json(res, 200, wantsRepresentation ? targets : null);
                }
            }

            json(res, 404, { message: 'not found: ' + url.pathname });
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    return {
        base,
        state,
        url: `${base}`,
        close: () => new Promise((resolve) => server.close(resolve)),
        /** ارتقا دادن یک کاربر به ادمین (همان کاری که با SQL در Supabase می‌کنند) */
        makeAdmin(username) {
            const profile = state.profiles.find((p) => p.username === username);
            if (profile) profile.role = 'admin';
            return !!profile;
        },
        setStatus(username, status) {
            const profile = state.profiles.find((p) => p.username === username);
            if (profile) profile.status = status;
            return !!profile;
        },
        /** افزودن یک عضو تازه (برای تست فهرست اعضا) */
        seedMember({ username, email, phone = null, fullname = 'عضو آزمایشی', role = 'user', status = 'active' }) {
            const user = { id: uuid(), email, password: 'Member!2345', raw_user_meta_data: {}, confirmed: true };
            state.users.push(user);
            const profile = {
                id: user.id,
                fullname,
                username,
                email,
                phone,
                university: null,
                role,
                status,
                last_login_at: null,
                created_at: nowIso(),
                updated_at: nowIso(),
            };
            state.profiles.push(profile);
            return profile;
        },
        seedContent(data) {
            state.content_pages.push(...(data.pages || []));
            state.content_items.push(
                ...(data.items || []).map((item) => ({ id: state.nextItemId++, ...item, created_at: nowIso(), updated_at: nowIso() }))
            );
            state.site_settings.push(...(data.settings || []).map((s) => ({ ...s, updated_at: nowIso() })));
        },
    };
}
