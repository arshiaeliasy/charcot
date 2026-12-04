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
                return state.content_pages.filter((row) => admin || row.status === 'published');
            case 'content_items':
                return state.content_items.filter((row) => admin || row.status === 'published');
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
            case 'quiz_questions':
            case 'flashcards':
            case 'glossary':
                return admin;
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
                            ['notes', 'quiz_questions', 'flashcards', 'glossary'].includes(table)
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
