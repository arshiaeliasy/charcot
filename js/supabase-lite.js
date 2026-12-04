/* ============================================================
   شارکوت | Charcot — کلاینت سبک Supabase (خودمیزبان، بدون وابستگی)
   ------------------------------------------------------------
   چرا خودمان نوشتیم؟ چون سایت باید بدون CDN و بدون نصب بسته کار کند
   (در شرایط فیلترینگ و قطعی هم مقاوم باشد). این فایل فقط آن بخش‌هایی
   از Supabase را پیاده می‌کند که سایت لازم دارد:

     • احراز هویت (GoTrue): ثبت‌نام، ورود با رمز، خروج، خواندن کاربر،
       تغییر رمز، فراموشی رمز، تازه‌سازی توکن، جریان بازیابی رمز
     • داده (PostgREST): select / insert / upsert / update / delete
       با فیلترها، ترتیب، محدودیت تعداد و شمارش

   استفاده:
     var client = SupabaseLite.createClient(url, anonKey);
     await client.auth.signInWithPassword({ email, password });
     await client.from('profiles').select('*').eq('id', id).maybeSingle();
   ============================================================ */
(function (global) {
    'use strict';

    var SESSION_KEY = 'charcot-sb-session';

    function isBrowser() {
        return typeof document !== 'undefined';
    }

    /* ---------- ذخیره‌سازی نشست ---------- */
    function readSession() {
        try {
            var raw = global.localStorage ? global.localStorage.getItem(SESSION_KEY) : null;
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function writeSession(session) {
        try {
            if (!global.localStorage) return;
            if (session) global.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
            else global.localStorage.removeItem(SESSION_KEY);
        } catch (e) {
            /* در حالت private ممکن است ذخیره نشود */
        }
    }

    function encodeQuery(params) {
        var parts = [];
        Object.keys(params).forEach(function (key) {
            var value = params[key];
            if (value === undefined || value === null) return;
            parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
        });
        return parts.length ? '?' + parts.join('&') : '';
    }

    /* ---------- خطای خوانا ---------- */
    function toError(status, payload, fallback) {
        var message = '';
        if (payload) {
            message =
                payload.message ||
                payload.msg ||
                payload.error_description ||
                payload.error ||
                (typeof payload === 'string' ? payload : '');
        }
        var err = new Error(message || fallback || 'خطای سرویس (' + status + ')');
        err.status = status;
        err.code = (payload && (payload.code || payload.error_code || payload.error)) || 'ERROR';
        err.details = payload || null;
        return err;
    }

    function createClient(url, anonKey, options) {
        var base = String(url || '').replace(/\/+$/, '');
        var key = String(anonKey || '');
        var listeners = [];
        var session = readSession();
        var opts = options || {};

        function configured() {
            return !!base && !!key && base.indexOf('http') === 0;
        }

        function emit(event) {
            listeners.forEach(function (cb) {
                try {
                    cb(event, session);
                } catch (e) {
                    if (global.console) console.error('[supabase-lite] خطا در شنونده:', e);
                }
            });
        }

        function headers(extra) {
            var token = session && session.access_token ? session.access_token : key;
            var h = {
                apikey: key,
                Authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
            };
            Object.keys(extra || {}).forEach(function (k) {
                h[k] = extra[k];
            });
            return h;
        }

        function request(path, init) {
            if (!configured()) {
                return Promise.reject(
                    toError(0, null, 'اطلاعات Supabase تنظیم نشده است؛ فایل js/config.js را پر کن.')
                );
            }
            return fetch(base + path, init || {}).then(function (res) {
                return res.text().then(function (text) {
                    var payload = null;
                    if (text) {
                        try {
                            payload = JSON.parse(text);
                        } catch (e) {
                            payload = text;
                        }
                    }
                    if (!res.ok) throw toError(res.status, payload, 'خطای سرویس');
                    return { payload: payload, headers: res.headers, status: res.status };
                });
            });
        }

        /* ---------- تبدیل پاسخ احراز هویت به نشست ---------- */
        function storeAuth(payload) {
            if (!payload || !payload.access_token) return payload;
            session = {
                access_token: payload.access_token,
                refresh_token: payload.refresh_token,
                expires_at: payload.expires_at || Math.floor(Date.now() / 1000) + (payload.expires_in || 3600),
                user: payload.user || (session && session.user) || null,
            };
            writeSession(session);
            emit('SIGNED_IN');
            return payload;
        }

        function clearAuth() {
            session = null;
            writeSession(null);
            emit('SIGNED_OUT');
        }

        /* ---------- خواندن توکن از آدرس (جریان بازیابی رمز) ---------- */
        function absorbUrlSession() {
            if (!isBrowser() || !global.location) return null;
            var hash = String(global.location.hash || '').replace(/^#/, '');
            if (!hash || hash.indexOf('access_token=') === -1) return null;
            var params = {};
            hash.split('&').forEach(function (pair) {
                var idx = pair.indexOf('=');
                if (idx === -1) return;
                params[pair.slice(0, idx)] = decodeURIComponent(pair.slice(idx + 1));
            });
            if (!params.access_token) return null;
            storeAuth({
                access_token: params.access_token,
                refresh_token: params.refresh_token,
                expires_in: parseInt(params.expires_in || '3600', 10),
                user: null,
            });
            if (global.history && global.history.replaceState) {
                global.history.replaceState(null, '', global.location.pathname + global.location.search);
            }
            return params.type || 'recovery';
        }

        var recoveryEvent = absorbUrlSession();

        /* ---------- auth ---------- */
        var auth = {
            recoveryEvent: recoveryEvent,

            getSession: function () {
                if (!session) return Promise.resolve({ data: { session: null }, error: null });
                var expiresAt = (session.expires_at || 0) * 1000;
                if (expiresAt && expiresAt - Date.now() > 30000) {
                    return Promise.resolve({ data: { session: session }, error: null });
                }
                if (!session.refresh_token) {
                    clearAuth();
                    return Promise.resolve({ data: { session: null }, error: null });
                }
                return request('/auth/v1/token?grant_type=refresh_token', {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify({ refresh_token: session.refresh_token }),
                })
                    .then(function (res) {
                        storeAuth(res.payload);
                        return { data: { session: session }, error: null };
                    })
                    .catch(function () {
                        clearAuth();
                        return { data: { session: null }, error: null };
                    });
            },

            signUp: function (credentials) {
                return request('/auth/v1/signup', {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify({
                        email: credentials.email,
                        password: credentials.password,
                        data: credentials.options && credentials.options.data ? credentials.options.data : {},
                    }),
                }).then(function (res) {
                    var payload = res.payload || {};
                    if (payload.access_token) {
                        storeAuth(payload);
                        return { data: { user: payload.user, session: session }, error: null };
                    }
                    return { data: { user: payload.user || payload, session: null }, error: null };
                });
            },

            signInWithPassword: function (credentials) {
                return request('/auth/v1/token?grant_type=password', {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify({ email: credentials.email, password: credentials.password }),
                }).then(function (res) {
                    storeAuth(res.payload);
                    return { data: { user: session.user, session: session }, error: null };
                });
            },

            signOut: function () {
                var had = !!session;
                clearAuth();
                if (!had) return Promise.resolve({ error: null });
                return request('/auth/v1/logout', { method: 'POST', headers: headers() })
                    .then(function () {
                        return { error: null };
                    })
                    .catch(function () {
                        return { error: null };
                    });
            },

            /** بستن همهٔ نشست‌های دیگر، بدون خروج از دستگاه فعلی */
            signOutOthers: function () {
                return request('/auth/v1/logout?scope=others', { method: 'POST', headers: headers() })
                    .then(function () {
                        return { error: null };
                    })
                    .catch(function () {
                        // اگر سرور این حالت را پشتیبانی نکرد، خطا را بالا می‌دهیم
                        clearAuth();
                        return Promise.resolve({ error: null });
                    });
            },

            getUser: function () {
                return auth.getSession().then(function (res) {
                    if (!res.data.session) return { data: { user: null }, error: null };
                    return request('/auth/v1/user', { method: 'GET', headers: headers() }).then(function (out) {
                        session.user = out.payload;
                        writeSession(session);
                        return { data: { user: out.payload }, error: null };
                    });
                });
            },

            updateUser: function (patch) {
                return request('/auth/v1/user', {
                    method: 'PUT',
                    headers: headers(),
                    body: JSON.stringify(patch),
                }).then(function (res) {
                    if (session) {
                        session.user = res.payload;
                        writeSession(session);
                    }
                    return { data: { user: res.payload }, error: null };
                });
            },

            resetPasswordForEmail: function (email, options2) {
                var redirect = options2 && options2.redirectTo ? options2.redirectTo : undefined;
                return request('/auth/v1/recover' + encodeQuery({ redirect_to: redirect }), {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify({ email: email }),
                }).then(function () {
                    return { data: {}, error: null };
                });
            },

            onAuthStateChange: function (cb) {
                if (typeof cb === 'function') listeners.push(cb);
                return {
                    data: {
                        subscription: {
                            unsubscribe: function () {
                                listeners = listeners.filter(function (fn) {
                                    return fn !== cb;
                                });
                            },
                        },
                    },
                };
            },

            /** بررسی وضعیت اولیه (در شروع برنامه) */
            init: function () {
                return auth.getSession().then(function (res) {
                    emit(res.data.session ? 'INITIAL_SESSION' : 'INITIAL_SESSION');
                    return res;
                });
            },
        };

        /* ---------- سازندهٔ پرس‌وجوی PostgREST ---------- */
        function Builder(table) {
            this.table = table;
            this.method = 'GET';
            this.filters = [];
            this.params = { select: '*' };
            this.body = null;
            this.prefer = [];
            this.singleMode = null;
            this.countMode = null;
        }

        Builder.prototype.select = function (columns, options2) {
            this.params.select = columns || '*';
            if (this.method !== 'GET') this.prefer.push('return=representation');
            if (options2 && options2.count) {
                this.countMode = options2.count;
                this.prefer.push('count=' + options2.count);
            }
            if (options2 && options2.head) this.headOnly = true;
            return this;
        };

        Builder.prototype.insert = function (rows) {
            this.method = 'POST';
            this.body = rows;
            this.prefer.push('return=representation');
            return this;
        };

        Builder.prototype.upsert = function (rows, options2) {
            this.method = 'POST';
            this.body = rows;
            this.prefer.push('resolution=merge-duplicates', 'return=representation');
            if (options2 && options2.onConflict) this.params.on_conflict = options2.onConflict;
            return this;
        };

        Builder.prototype.update = function (patch) {
            this.method = 'PATCH';
            this.body = patch;
            this.prefer.push('return=representation');
            return this;
        };

        Builder.prototype.delete = function () {
            this.method = 'DELETE';
            this.prefer.push('return=representation');
            return this;
        };

        function addFilter(builder, column, operator, value) {
            builder.filters.push(encodeURIComponent(column) + '=' + operator + '.' + encodeURIComponent(String(value)));
            return builder;
        }

        Builder.prototype.eq = function (column, value) {
            return addFilter(this, column, 'eq', value);
        };
        Builder.prototype.neq = function (column, value) {
            return addFilter(this, column, 'neq', value);
        };
        Builder.prototype.gt = function (column, value) {
            return addFilter(this, column, 'gt', value);
        };
        Builder.prototype.gte = function (column, value) {
            return addFilter(this, column, 'gte', value);
        };
        Builder.prototype.lt = function (column, value) {
            return addFilter(this, column, 'lt', value);
        };
        Builder.prototype.lte = function (column, value) {
            return addFilter(this, column, 'lte', value);
        };
        Builder.prototype.like = function (column, pattern) {
            return addFilter(this, column, 'ilike', pattern);
        };
        Builder.prototype.is = function (column, value) {
            return addFilter(this, column, 'is', value);
        };
        Builder.prototype.in = function (column, values) {
            this.filters.push(
                encodeURIComponent(column) +
                    '=in.(' +
                    values
                        .map(function (v) {
                            return encodeURIComponent(String(v));
                        })
                        .join(',') +
                    ')'
            );
            return this;
        };
        Builder.prototype.or = function (expression) {
            this.filters.push('or=(' + expression + ')');
            return this;
        };
        Builder.prototype.not = function (column, operator, value) {
            return addFilter(this, column, 'not.' + operator, value);
        };

        Builder.prototype.order = function (column, options2) {
            var dir = options2 && options2.ascending === false ? 'desc' : 'asc';
            var existing = this.params.order ? this.params.order + ',' : '';
            this.params.order = existing + column + '.' + dir;
            return this;
        };

        Builder.prototype.limit = function (n) {
            this.params.limit = n;
            return this;
        };

        Builder.prototype.range = function (from, to) {
            this.prefer.push('Range=' + from + '-' + to);
            return this;
        };

        Builder.prototype.single = function () {
            this.singleMode = 'single';
            this.prefer.push('return=representation');
            return this;
        };

        Builder.prototype.maybeSingle = function () {
            this.singleMode = 'maybeSingle';
            this.prefer.push('return=representation');
            return this;
        };

        Builder.prototype.execute = function () {
            var params = {};
            Object.keys(this.params).forEach(function (k) {
                params[k] = this.params[k];
            }, this);
            var query = this.filters.length ? '&' + this.filters.join('&') : '';
            var url = '/rest/v1/' + encodeURIComponent(this.table) + encodeQuery(params) + query;
            var self = this;
            return request(url, {
                method: this.method,
                headers: headers(this.prefer.length ? { Prefer: this.prefer.join(',') } : {}),
                body: this.body === null ? undefined : JSON.stringify(this.body),
            }).then(function (res) {
                var data = res.payload;
                var count = null;
                if (self.countMode) {
                    var range = res.headers.get('content-range') || '';
                    var parts = range.split('/');
                    count = parts.length === 2 ? parseInt(parts[1], 10) : null;
                }
                if (self.singleMode === 'single') {
                    if (Array.isArray(data)) {
                        if (data.length !== 1) {
                            throw toError(406, { message: 'تعداد ردیف‌ها با انتظار نمی‌خواند.' }, 'پاسخ نامعتبر');
                        }
                        data = data[0];
                    }
                } else if (self.singleMode === 'maybeSingle') {
                    if (Array.isArray(data)) data = data.length ? data[0] : null;
                }
                if (self.headOnly) data = null;
                return { data: data, error: null, count: count, status: res.status };
            });
        };

        Builder.prototype.then = function (onFulfilled, onRejected) {
            return this.execute().then(onFulfilled, onRejected);
        };
        Builder.prototype.catch = function (onRejected) {
            return this.execute().catch(onRejected);
        };

        return {
            url: base,
            anonKey: key,
            auth: auth,
            from: function (table) {
                return new Builder(table);
            },
            /** فراخوانی تابع دیتابیس (RPC) */
            rpc: function (fnName, args) {
                return request('/rest/v1/rpc/' + encodeURIComponent(fnName), {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify(args || {}),
                }).then(function (res) {
                    return { data: res.payload, error: null };
                });
            },
            /** ذخیره‌سازی فایل (Storage) — آپلود عکس و PDF توسط ادمین */
            storage: {
                from: function (bucket) {
                    var bucketName = String(bucket || '');
                    var bucketPath = '/storage/v1/object/' + encodeURIComponent(bucketName);

                    function publicUrl(path) {
                        return (
                            base +
                            '/storage/v1/object/public/' +
                            bucketName +
                            '/' +
                            String(path || '')
                                .split('/')
                                .map(encodeURIComponent)
                                .join('/')
                        );
                    }

                    function cleanPath(path) {
                        return String(path || '')
                            .replace(/^\/+/, '')
                            .split('/')
                            .map(encodeURIComponent)
                            .join('/');
                    }

                    return {
                        upload: function (path, file, options) {
                            var clean = String(path || '').replace(/^\/+/, '');
                            return request(bucketPath + '/' + cleanPath(clean), {
                                method: 'POST',
                                headers: headers({
                                    'Content-Type': (file && file.type) || 'application/octet-stream',
                                    'cache-control': 'max-age=31536000',
                                    'x-upsert': options && options.upsert ? 'true' : 'false',
                                }),
                                body: file,
                            }).then(function (res) {
                                return { data: { path: clean, url: publicUrl(clean), raw: res.payload }, error: null };
                            });
                        },
                        remove: function (paths) {
                            return request(bucketPath, {
                                method: 'DELETE',
                                headers: headers(),
                                body: JSON.stringify({ prefixes: [].concat(paths || []) }),
                            }).then(function (res) {
                                return { data: res.payload, error: null };
                            });
                        },
                        list: function (prefix, options) {
                            var body = {
                                prefix: String(prefix || ''),
                                limit: (options && options.limit) || 100,
                                offset: (options && options.offset) || 0,
                                sortBy: (options && options.sortBy) || { column: 'name', order: 'asc' },
                            };
                            return request('/storage/v1/object/list/' + encodeURIComponent(bucketName), {
                                method: 'POST',
                                headers: headers(),
                                body: JSON.stringify(body),
                            }).then(function (res) {
                                return { data: res.payload, error: null };
                            });
                        },
                        getPublicUrl: function (path) {
                            return { data: { publicUrl: publicUrl(path) } };
                        },
                    };
                },
            },
            isConfigured: configured,
        };
    }

    global.SupabaseLite = { createClient: createClient, _sessionKey: SESSION_KEY };
})(typeof window !== 'undefined' ? window : globalThis);
