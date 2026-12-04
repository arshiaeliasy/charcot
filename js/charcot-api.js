/* ============================================================
   شارکوت | Charcot — لایهٔ ارتباط با داده (دوحالته)
   ------------------------------------------------------------
   این فایل خودش تشخیص می‌دهد کدام حالت فعال است:

     ۱) حالت Supabase (پیش‌فرض): اگر در js/config.js مقدارهای
        url و anonKey پر شده باشند، همهٔ کارها (ثبت‌نام، ورود،
        نشان‌ها، محتوا، پنل ادمین) مستقیم با Supabase انجام می‌شود.
        → سایت روی GitHub Pages کار می‌کند، بدون هیچ سروری،
          بدون خواب و بدون نیاز به لپ‌تاپ شما.

     ۲) حالت بک‌اند Node (پشتیبان): اگر config پر نباشد، همان API
        سرور خودمان (/api/...) استفاده می‌شود (برای اجرای محلی).

   رابط (window.CharcotAPI) در هر دو حالت یکسان است؛ پس js/auth.js،
   js/panel.js، js/admin.js و js/site-content.js بدون تغییر کار می‌کنند.
   ============================================================ */
(function () {
    'use strict';

    var SB_CONFIG = window.CHARCOT_SUPABASE || {};
    var useSupabase = !!(SB_CONFIG.url && SB_CONFIG.anonKey && window.SupabaseLite);

    /* ============================================================
       لایهٔ مشترک: ساخت شیء رابط
       ============================================================ */
    function createApiShell() {
        var listeners = [];
        var shell = {
            user: null,
            isLoaded: false,
            isAdmin: false,
            capabilities: {
                mode: 'unknown',
                serverRender: false,
                sessions: false,
                tempPassword: false,
                passwordResetEmail: false,
                resetQueue: false,
                reindex: false,
                sync: false,
                import: false,
                export: true,
                userDelete: true,
                study: false,
                engage: false,
            },
            _setUser: function (user) {
                shell.user = user || null;
                shell.isAdmin = !!(user && user.role === 'admin');
                shell.isLoaded = true;
                listeners.forEach(function (cb) {
                    try {
                        cb(shell.user);
                    } catch (e) {
                        console.error('[charcot] خطا در شنوندهٔ وضعیت کاربر:', e);
                    }
                });
                return shell.user;
            },
            _emit: function () {
                listeners.forEach(function (cb) {
                    try {
                        cb(shell.user);
                    } catch (e) {
                        console.error('[charcot] خطا در شنوندهٔ وضعیت کاربر:', e);
                    }
                });
            },
            onUserChange: function (cb) {
                if (typeof cb !== 'function') return function () {};
                listeners.push(cb);
                cb(shell.user);
                return function () {
                    listeners = listeners.filter(function (fn) {
                        return fn !== cb;
                    });
                };
            },
            errorMessage: function (err) {
                if (!err) return 'خطای ناشناخته';
                return err.message || 'خطایی رخ داد؛ دوباره تلاش کن.';
            },
        };
        return shell;
    }

    /* ============================================================
       ۱) پیاده‌سازی Supabase
       ============================================================ */
    function buildSupabaseApi(client) {
        var api = createApiShell();
        api.capabilities = {
            mode: 'supabase',
            serverRender: false,
            sessions: false,
            tempPassword: false,
            passwordResetEmail: true,
            resetQueue: false,
            reindex: false,
            sync: false,
            import: true,
            export: true,
            userDelete: true,
            study: true,
            engage: true,
        };

        // سطل فایل‌ها (عکس و PDF) در Supabase Storage
        var MEDIA_BUCKET = 'charcot-media';

        /* ---------- خطاهای خوانا ---------- */
        function err(code, message, status, fields) {
            var e = new Error(message);
            e.code = code;
            e.status = status || 0;
            if (fields) e.fields = fields;
            return e;
        }

        function friendly(input) {
            if (input && input.__charcot) return input;
            var code = String((input && input.code) || '');
            var msg = String((input && input.message) || '');
            var details = '';
            try {
                details = JSON.stringify((input && input.details) || '');
            } catch (e) {
                details = '';
            }
            var all = (msg + ' ' + details).toLowerCase();

            if (all.indexOf('profiles_username_key') !== -1) {
                return err('USERNAME_TAKEN', 'این نام کاربری قبلاً گرفته شده است؛ نام دیگری انتخاب کن.', 409, {
                    username: 'این نام کاربری قبلاً گرفته شده است.',
                });
            }
            if (all.indexOf('profiles_email_key') !== -1 || all.indexOf('user already registered') !== -1) {
                return err('EMAIL_TAKEN', 'با این ایمیل قبلاً ثبت‌نام شده است؛ از فرم ورود استفاده کن.', 409, {
                    email: 'با این ایمیل قبلاً ثبت‌نام شده است.',
                });
            }
            if (all.indexOf('profiles_phone_key') !== -1) {
                return err('PHONE_TAKEN', 'این شمارهٔ موبایل قبلاً ثبت شده است.', 409, {
                    phone: 'این شماره قبلاً ثبت شده است.',
                });
            }
            if (code === '23505' || all.indexOf('duplicate key') !== -1) {
                return err('ALREADY_REGISTERED', 'این اطلاعات قبلاً در سایت ثبت شده است.', 409);
            }
            if (code === '23503') return err('NOT_FOUND', 'مورد مرتبط پیدا نشد.', 404);
            if (code === '42501' || all.indexOf('row-level security') !== -1 || all.indexOf('permission denied') !== -1) {
                return err('NOT_ADMIN', 'اجازهٔ این کار را نداری؛ این بخش فقط برای مدیر سایت است.', 403);
            }
            if (all.indexOf('invalid login credentials') !== -1) {
                return err('INVALID_CREDENTIALS', 'ایمیل/نام کاربری یا رمز عبور نادرست است.', 401);
            }
            if (all.indexOf('email not confirmed') !== -1) {
                return err('EMAIL_NOT_CONFIRMED', 'ایمیلت هنوز تأیید نشده است؛ لینک تأیید را از ایمیلت باز کن.', 403);
            }
            if (all.indexOf('password should be at least') !== -1 || all.indexOf('weak password') !== -1) {
                return err('WEAK_PASSWORD', 'رمز عبور باید حداقل ۶ کاراکتر باشد.', 422);
            }
            if (all.indexOf('for security purposes') !== -1 || all.indexOf('rate limit') !== -1 || input.status === 429) {
                return err('RATE_LIMITED', 'تلاش‌های زیادی انجام شده؛ چند دقیقهٔ دیگر دوباره امتحان کن.', 429);
            }
            if (all.indexOf('token has expired') !== -1 || all.indexOf('invalid token') !== -1) {
                return err('INVALID_TOKEN', 'این لینک بازیابی معتبر نیست یا منقضی شده است؛ دوباره درخواست بده.', 400);
            }
            if ((input && input.status === 0) || all.indexOf('failed to fetch') !== -1 || all.indexOf('networkerror') !== -1) {
                return err(
                    'NETWORK',
                    'ارتباط با سرویس برقرار نشد. اینترنت را بررسی کن؛ اگر فیلترشکن داری روشن/خاموش کن و صفحه را دوباره باز کن.',
                    0
                );
            }
            if (all.indexOf('jwt expired') !== -1) {
                return err('UNAUTHENTICATED', 'نشستت منقضی شده است؛ دوباره وارد شو.', 401);
            }
            if (all.indexOf('database error') !== -1) {
                return err('SERVER_ERROR', 'خطای دیتابیس رخ داد؛ اگر تکرار شد به پشتیبانی اطلاع بده.', 500);
            }
            return err(code || 'ERROR', msg || 'خطایی رخ داد؛ دوباره تلاش کن.', (input && input.status) || 0);
        }

        function guard(promise) {
            return promise.catch(function (e) {
                throw friendly(e);
            });
        }

        function result(promise) {
            return promise.then(
                function (res) {
                    if (res && res.error) throw friendly(res.error);
                    return res;
                },
                function (e) {
                    throw friendly(e);
                }
            );
        }

        function nowIso() {
            return new Date().toISOString();
        }

        /* ---------- پروفایل ---------- */
        function mapProfile(row, authUser) {
            if (!row) return null;
            return {
                id: row.id,
                fullname: row.fullname || '',
                username: row.username || '',
                email: row.email || (authUser && authUser.email) || '',
                phone: row.phone || '',
                university: row.university || '',
                role: row.role || 'user',
                status: row.status || 'active',
                must_change_password: false,
                created_at: row.created_at,
                updated_at: row.updated_at,
                last_login_at: row.last_login_at,
            };
        }

        function currentAuthUser() {
            var s = client.auth.getSession && client.auth._currentSession ? client.auth._currentSession : null;
            void s;
            return null;
        }

        /** پروفایل کاربر جاری را می‌خواند و اگر نبود، می‌سازد */
        function fetchProfile(authUser) {
            if (!authUser) return Promise.resolve(null);
            return guard(
                client
                    .from('profiles')
                    .select('*')
                    .eq('id', authUser.id)
                    .maybeSingle()
            ).then(function (res) {
                if (res.data) return res.data;
                var meta = authUser.user_metadata || {};
                return guard(
                    client
                        .from('profiles')
                        .insert({
                            id: authUser.id,
                            fullname: meta.fullname || '',
                            username: meta.username || 'user' + String(authUser.id).slice(0, 8),
                            email: authUser.email,
                            phone: meta.phone || null,
                            university: meta.university || null,
                        })
                        .select()
                        .single()
                ).then(function (ins) {
                    return ins.data;
                });
            });
        }

        function loadUser() {
            return result(client.auth.getSession()).then(function (res) {
                var session = res.data && res.data.session;
                if (!session) {
                    api._setUser(null);
                    return null;
                }
                var authUser = session.user;
                if (!authUser) {
                    return result(client.auth.getUser()).then(function (u) {
                        authUser = u.data && u.data.user;
                        if (!authUser) {
                            api._setUser(null);
                            return null;
                        }
                        return afterAuth(authUser, false);
                    });
                }
                return afterAuth(authUser, false);
            });
        }

        function afterAuth(authUser, isLogin) {
            return fetchProfile(authUser).then(function (profile) {
                if (profile && profile.status === 'disabled') {
                    return result(client.auth.signOut()).then(function () {
                        api._setUser(null);
                        throw err('ACCOUNT_DISABLED', 'حساب کاربری تو توسط مدیر سایت غیرفعال شده است.', 403);
                    });
                }
                var user = mapProfile(profile, authUser);
                api._setUser(user);
                if (isLogin && profile) {
                    // ثبت آخرین ورود (بی‌صدا؛ اگر RLS اجازه نداد مهم نیست)
                    client
                        .from('profiles')
                        .update({ last_login_at: nowIso() })
                        .eq('id', profile.id)
                        .then(function () {})
                        .catch(function () {});
                }
                return user;
            });
        }

        /** پیدا کردن ایمیل از نام کاربری (تابع امن در دیتابیس) */
        function emailFor(identifier) {
            var value = String(identifier || '').trim();
            if (!value) return Promise.resolve(null);
            if (value.indexOf('@') !== -1) return Promise.resolve(value);
            return guard(client.rpc('email_for_login', { identifier: value })).then(function (res) {
                var data = res.data;
                if (Array.isArray(data)) data = data.length ? data[0] : null;
                if (data && typeof data === 'object') data = data.email_for_login || data.email || null;
                return data || null;
            });
        }

        function audit(action, target, detail) {
            var user = api.user;
            client
                .from('audit_log')
                .insert({
                    actor_id: user ? user.id : null,
                    actor_label: user ? user.username : null,
                    action: action,
                    target: target || null,
                    detail: detail || null,
                })
                .then(function () {})
                .catch(function () {});
        }

        /* ---------- احراز هویت ---------- */
        api.auth = {
            me: function () {
                return loadUser().catch(function (e) {
                    if (e.code === 'UNAUTHENTICATED' || e.code === 'NETWORK') {
                        api._setUser(null);
                        if (e.code === 'NETWORK') throw e;
                        return null;
                    }
                    throw e;
                });
            },

            register: function (form) {
                var payload = {
                    email: String(form.email || '').trim().toLowerCase(),
                    password: form.password,
                    options: {
                        data: {
                            fullname: form.fullname || '',
                            username: form.username || '',
                            phone: form.phone || '',
                            university: form.university || '',
                        },
                    },
                };
                return guard(client.auth.signUp(payload)).then(function (res) {
                    var user = res.data && res.data.user;
                    var session = res.data && res.data.session;
                    // Supabase برای ایمیل تکراری، کاربر جعلی با identities خالی برمی‌گرداند
                    if (user && user.identities && user.identities.length === 0) {
                        throw err('EMAIL_TAKEN', 'با این ایمیل قبلاً ثبت‌نام شده است؛ از فرم ورود استفاده کن.', 409);
                    }
                    if (!session) {
                        return { needsConfirmation: true, user: null, message: 'ثبت‌نام انجام شد؛ لینک تأیید به ایمیلت فرستاده شد.' };
                    }
                    return afterAuth(user, true).then(function () {
                        audit('user.register', 'user:' + user.id, 'ثبت‌نام عضو جدید');
                        return { user: api.user };
                    });
                });
            },

            login: function (identifier, password, options) {
                var isEmail = String(identifier || '').indexOf('@') !== -1;
                return emailFor(identifier).then(function (email) {
                    if (!email) throw err('INVALID_CREDENTIALS', 'ایمیل/نام کاربری یا رمز عبور نادرست است.', 401);
                    return guard(client.auth.signInWithPassword({ email: email, password: password })).then(function (res) {
                        var authUser = res.data && res.data.user;
                        return afterAuth(authUser, true).then(function () {
                            if (options && options.adminOnly && (!api.user || api.user.role !== 'admin')) {
                                return result(client.auth.signOut()).then(function () {
                                    api._setUser(null);
                                    throw err('NOT_ADMIN', 'این حساب دسترسی مدیریت ندارد.', 403);
                                });
                            }
                            audit('auth.login', 'user:' + (api.user ? api.user.id : ''), 'ورود کاربر');
                            return api.user;
                        });
                    });
                });
            },

            logout: function () {
                return result(client.auth.signOut()).then(function () {
                    api._setUser(null);
                });
            },

            forgot: function (identifier) {
                var generic = {
                    ok: true,
                    message:
                        'اگر این حساب در شارکوت ثبت شده باشد، لینک تعیین رمز جدید به ایمیل آن فرستاده می‌شود.',
                };
                return emailFor(identifier).then(function (email) {
                    if (!email) return generic;
                    return guard(
                        client.auth.resetPasswordForEmail(email, {
                            redirectTo: window.location.origin + window.location.pathname,
                        })
                    )
                        .then(function () {
                            return generic;
                        })
                        .catch(function () {
                            // پاسخ همیشه یکسان است تا وجود/عدم وجود حساب لو نرود
                            return generic;
                        });
                });
            },

            reset: function (token, password, confirm) {
                void token;
                if (password !== confirm && confirm !== undefined) {
                    throw err('VALIDATION', 'رمز عبور و تکرار آن یکسان نیستند.', 400, {
                        password_confirm: 'رمز عبور و تکرار آن یکسان نیستند.',
                    });
                }
                return guard(client.auth.updateUser({ password: password })).then(function () {
                    return { ok: true, message: 'رمز عبور جدید ثبت شد؛ حالا می‌توانی وارد شوی.' };
                });
            },

            changePassword: function (currentPassword, newPassword, confirmPassword) {
                if (newPassword !== confirmPassword && confirmPassword !== undefined) {
                    throw err('VALIDATION', 'رمز عبور جدید و تکرار آن یکسان نیستند.', 400, {
                        confirmPassword: 'رمز عبور جدید و تکرار آن یکسان نیستند.',
                    });
                }
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                // برای اطمینان از درستی رمز فعلی، یک بار ورود مجدد انجام می‌شود
                return guard(
                    client.auth.signInWithPassword({ email: user.email, password: currentPassword })
                )
                    .catch(function () {
                        throw err('WRONG_PASSWORD', 'رمز عبور فعلی درست نیست.', 400, {
                            currentPassword: 'رمز عبور فعلی درست نیست.',
                        });
                    })
                    .then(function () {
                        return guard(client.auth.updateUser({ password: newPassword }));
                    })
                    .then(function () {
                        audit('auth.password_changed', 'user:' + user.id, 'تغییر رمز عبور');
                        return { ok: true, message: 'رمز عبور با موفقیت تغییر کرد.' };
                    });
            },
        };

        /* ---------- پنل عضو ---------- */
        api.member = {
            profile: function () {
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                return guard(
                    client
                        .from('bookmarks')
                        .select('page_slug,item_key,title,created_at')
                        .eq('user_id', user.id)
                        .order('created_at', { ascending: false })
                ).then(function (res) {
                    return {
                        user: user,
                        bookmarks: res.data || [],
                        sessions: [],
                        stats: { bookmarks: (res.data || []).length },
                    };
                });
            },

            updateProfile: function (patch) {
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                return guard(
                    client
                        .from('profiles')
                        .update({
                            fullname: patch.fullname,
                            username: patch.username,
                            phone: patch.phone ? patch.phone : null,
                            university: patch.university || null,
                        })
                        .eq('id', user.id)
                        .select()
                        .single()
                ).then(function (res) {
                    api._setUser(mapProfile(res.data, null));
                    audit('member.profile_updated', 'user:' + user.id, 'ویرایش پروفایل');
                    return { user: api.user, message: 'پروفایل با موفقیت ذخیره شد.' };
                });
            },

            addBookmark: function (bookmark) {
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                return guard(
                    client
                        .from('bookmarks')
                        .upsert(
                            {
                                user_id: user.id,
                                page_slug: bookmark.page_slug,
                                item_key: bookmark.item_key,
                                title: bookmark.title || bookmark.item_key,
                            },
                            { onConflict: 'user_id,page_slug,item_key' }
                        )
                        .select()
                ).then(function (res) {
                    return { bookmark: res.data && res.data[0], message: 'به نشان‌شده‌ها اضافه شد.' };
                });
            },

            removeBookmark: function (pageSlug, itemKey) {
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                return guard(
                    client.from('bookmarks').delete().eq('user_id', user.id).eq('page_slug', pageSlug).eq('item_key', itemKey)
                ).then(function () {
                    return { ok: true };
                });
            },

            revokeSession: function () {
                throw err(
                    'NOT_SUPPORTED',
                    'در حالت Supabase فهرست دستگاه‌ها در دسترس نیست؛ برای بستن همهٔ نشست‌های دیگر از دکمهٔ «خروج از همهٔ دستگاه‌ها» استفاده کن.',
                    400
                );
            },

            revokeAllSessions: function () {
                return guard(client.auth.signOutOthers()).then(function () {
                    return { ok: true, message: 'همهٔ دستگاه‌های دیگر از حساب خارج شدند.' };
                });
            },

            deleteAccount: function (password) {
                var user = api.user;
                if (!user) throw err('UNAUTHENTICATED', 'وارد حساب خود نشده‌ای.', 401);
                return guard(client.auth.signInWithPassword({ email: user.email, password: password }))
                    .catch(function () {
                        throw err('WRONG_PASSWORD', 'رمز عبور درست نیست.', 400, { password: 'رمز عبور درست نیست.' });
                    })
                    .then(function () {
                        return guard(client.from('profiles').delete().eq('id', user.id));
                    })
                    .then(function () {
                        return result(client.auth.signOut());
                    })
                    .then(function () {
                        api._setUser(null);
                        return { ok: true, message: 'حساب کاربری حذف شد. خدانگهدار!' };
                    });
            },
        };

        /* ---------- تعامل کاربران: گزارش خطا، پرسش و پاسخ، امتیاز ---------- */
        api.engage = {
            report: function (payload) {
                var user = requireUser();
                var kinds = ['error', 'typo', 'suggestion', 'other'];
                var message = String((payload && payload.message) || '').trim().slice(0, 2000);
                if (message.length < 5) throw err('TOO_SHORT', 'متن گزارش خیلی کوتاه است.', 400);
                var row = {
                    user_id: user.id,
                    page_slug: payload.page_slug,
                    item_key: payload.item_key || '',
                    item_title: String(payload.item_title || '').slice(0, 200),
                    kind: kinds.indexOf(payload.kind) !== -1 ? payload.kind : 'error',
                    message: message,
                    contact: String(payload.contact || '').trim().slice(0, 120),
                };
                return guard(client.from('content_reports').insert(row).select()).then(function (res) {
                    audit('engage.report', 'page:' + row.page_slug, 'گزارش محتوایی');
                    return { report: res.data && res.data[0], message: 'گزارشت ثبت شد؛ ممنون که کمک می‌کنی!' };
                });
            },

            myReports: function () {
                var user = requireUser();
                return guard(
                    client
                        .from('content_reports')
                        .select('id,page_slug,item_key,kind,status,admin_note,created_at')
                        .eq('user_id', user.id)
                        .order('created_at', { ascending: false })
                        .limit(50)
                ).then(function (res) {
                    return res.data || [];
                });
            },

            ask: function (payload) {
                var user = requireUser();
                var question = String((payload && payload.question) || '').trim().slice(0, 2000);
                if (question.length < 5) throw err('TOO_SHORT', 'سؤالت را کامل‌تر بنویس.', 400);
                var label = String(user.fullname || user.username || 'کاربر').trim().split(' ')[0] || 'کاربر';
                return guard(
                    client
                        .from('qna')
                        .insert({
                            user_id: user.id,
                            author_label: label,
                            page_slug: payload.page_slug,
                            item_key: payload.item_key || '',
                            question: question,
                            status: 'pending',
                        })
                        .select()
                ).then(function (res) {
                    return {
                        question: res.data && res.data[0],
                        message: 'پرسشت ثبت شد؛ بعد از پاسخ مدیر همین‌جا دیده می‌شود.',
                    };
                });
            },

            questions: function (pageSlug, itemKey) {
                var q = client
                    .from('qna')
                    .select('id,user_id,page_slug,item_key,question,answer,author_label,status,created_at,answered_at')
                    .eq('page_slug', pageSlug);
                if (itemKey) q = q.eq('item_key', itemKey);
                return guard(q.order('created_at', { ascending: false }).limit(150)).then(function (res) {
                    var me = api.user;
                    return (res.data || []).filter(function (row) {
                        return row.status === 'approved' || (me && row.user_id === me.id);
                    });
                });
            },

            rate: function (pageSlug, itemKey, rating) {
                var user = requireUser();
                var value = Math.max(1, Math.min(5, Number(rating) || 0));
                if (!value) throw err('BAD_RATING', 'امتیاز نامعتبر است.', 400);
                return guard(
                    client.from('item_ratings').upsert(
                        { user_id: user.id, page_slug: pageSlug, item_key: itemKey, rating: value },
                        { onConflict: 'user_id,page_slug,item_key' }
                    )
                ).then(function () {
                    return { ok: true, rating: value, message: 'امتیازت ثبت شد. ممنون!' };
                });
            },

            myRatings: function (pageSlug) {
                var user = requireUser();
                var q = client.from('item_ratings').select('item_key,rating').eq('user_id', user.id);
                if (pageSlug) q = q.eq('page_slug', pageSlug);
                return guard(q.limit(1000)).then(function (res) {
                    return res.data || [];
                });
            },

            ratings: function (pageSlug) {
                return guard(client.rpc('item_ratings_summary', { p_page: pageSlug })).then(function (res) {
                    var rows = parseRpc(res);
                    if (!Array.isArray(rows)) return [];
                    return rows.map(function (row) {
                        return {
                            item_key: row.item_key,
                            average: Number(row.average) || 0,
                            votes: Number(row.votes) || 0,
                        };
                    });
                });
            },

            recentUpdates: function (days, limit) {
                return guard(
                    client.rpc('recent_updates', {
                        p_days: Math.max(1, Math.min(365, Number(days) || 60)),
                        p_limit: Math.max(1, Math.min(100, Number(limit) || 40)),
                    })
                ).then(function (res) {
                    var rows = parseRpc(res);
                    return Array.isArray(rows) ? rows : [];
                });
            },

            /* ----- مدیریت تعامل (فقط ادمین) ----- */
            admin: {
                reports: function (status) {
                    var q = client
                        .from('content_reports')
                        .select('id,page_slug,item_key,item_title,kind,message,contact,status,admin_note,created_at')
                        .order('created_at', { ascending: false })
                        .limit(200);
                    if (status) q = q.eq('status', status);
                    return guard(q).then(function (res) {
                        return res.data || [];
                    });
                },

                setReportStatus: function (id, status, note) {
                    var allowed = ['new', 'seen', 'done', 'rejected'];
                    return guard(
                        client
                            .from('content_reports')
                            .update({
                                status: allowed.indexOf(status) !== -1 ? status : 'seen',
                                admin_note: String(note || '').slice(0, 1000),
                            })
                            .eq('id', id)
                            .select()
                    ).then(function (res) {
                        audit('engage.report_status', 'report:' + id, 'تغییر وضعیت گزارش');
                        return { report: res.data && res.data[0], message: 'وضعیت گزارش ذخیره شد.' };
                    });
                },

                deleteReport: function (id) {
                    return guard(client.from('content_reports').delete().eq('id', id)).then(function () {
                        return { ok: true, message: 'گزارش حذف شد.' };
                    });
                },

                questions: function (status) {
                    var q = client
                        .from('qna')
                        .select('id,user_id,author_label,page_slug,item_key,question,answer,answered_by,status,created_at')
                        .order('created_at', { ascending: false })
                        .limit(200);
                    if (status) q = q.eq('status', status);
                    return guard(q).then(function (res) {
                        return res.data || [];
                    });
                },

                answerQuestion: function (id, answer, approve) {
                    var user = api.user;
                    if (!user || user.role !== 'admin') {
                        throw err('FORBIDDEN', 'فقط مدیر سایت اجازهٔ این کار را دارد.', 403);
                    }
                    var text = String(answer || '').trim().slice(0, 4000);
                    if (approve && text.length < 2) {
                        throw err('EMPTY_ANSWER', 'برای تأیید، متن پاسخ را بنویس.', 400);
                    }
                    return guard(
                        client
                            .from('qna')
                            .update({
                                answer: text,
                                answered_by: user.fullname || user.username || 'مدیر',
                                answered_at: new Date().toISOString(),
                                status: approve ? 'approved' : 'rejected',
                            })
                            .eq('id', id)
                            .select()
                    ).then(function (res) {
                        audit('engage.answer', 'qna:' + id, approve ? 'پاسخ و تأیید پرسش' : 'رد پرسش');
                        return {
                            question: res.data && res.data[0],
                            message: approve ? 'پاسخ ثبت و پرسش منتشر شد.' : 'پرسش رد شد.',
                        };
                    });
                },

                deleteQuestion: function (id) {
                    return guard(client.from('qna').delete().eq('id', id)).then(function () {
                        return { ok: true, message: 'پرسش حذف شد.' };
                    });
                },

                ratings: function () {
                    return guard(client.rpc('admin_ratings_summary')).then(function (res) {
                        var rows = parseRpc(res);
                        if (!Array.isArray(rows)) return [];
                        return rows.map(function (row) {
                            return {
                                page_slug: row.page_slug,
                                item_key: row.item_key,
                                title: row.title || row.item_key,
                                average: Number(row.average) || 0,
                                votes: Number(row.votes) || 0,
                            };
                        });
                    });
                },

                counts: function () {
                    return Promise.all([
                        guard(client.from('content_reports').select('id', { count: 'exact', head: true }).eq('status', 'new')),
                        guard(client.from('qna').select('id', { count: 'exact', head: true }).eq('status', 'pending')),
                    ]).then(function (res) {
                        return { reports: res[0].count || 0, questions: res[1].count || 0 };
                    });
                },

                /** نرخ پاسخ درست هر بخش در کل اعضا */
                quizStats: function () {
                    return guard(client.rpc('admin_quiz_stats')).then(function (res) {
                        var rows = parseRpc(res);
                        if (!Array.isArray(rows)) return [];
                        return rows.map(function (row) {
                            return {
                                page_slug: row.page_slug,
                                page_title: row.page_title || row.page_slug,
                                attempts: Number(row.attempts) || 0,
                                correct: Number(row.correct) || 0,
                                percent: Number(row.percent) || 0,
                            };
                        });
                    });
                },
            },
        };

        /* ---------- محتوای عمومی ---------- */
        api.site = {
            settings: function () {
                return guard(client.from('site_settings').select('key,value,updated_at')).then(function (res) {
                    var rows = res.data || [];
                    if (!rows.length) return { settings: null, version: null };
                    var settings = {};
                    var version = '';
                    rows.forEach(function (row) {
                        settings[row.key] = row.value;
                        if (String(row.updated_at || '') > version) version = String(row.updated_at);
                    });
                    return { settings: settings, version: version };
                });
            },

            content: function (pageSlug) {
                return guard(
                    client.from('content_pages').select('slug,title,description,status').eq('slug', pageSlug).maybeSingle()
                ).then(function (res) {
                    if (!res.data) return null; // محتوا در Supabase وارد نشده → نسخهٔ استاتیک استفاده می‌شود
                    var page = res.data;
                    return guard(
                        client
                            .from('content_items')
                            .select('id,item_key,kind,level,ordinal,title,icon,subtitle,summary,sort_order,status,origin,edited')
                            .eq('page_slug', pageSlug)
                            .order('sort_order', { ascending: true })
                    ).then(function (itemsRes) {
                        var items = itemsRes.data || [];
                        return guard(
                            client
                                .from('content_items')
                                .select('item_key,body_html')
                                .eq('page_slug', pageSlug)
                                .eq('status', 'published')
                                .or('edited.eq.true,origin.eq.admin')
                        ).then(function (bodiesRes) {
                            var bodies = {};
                            (bodiesRes.data || []).forEach(function (row) {
                                bodies[row.item_key] = row.body_html;
                            });
                            return { page: page, items: items, bodies: bodies };
                        });
                    });
                });
            },

            /** ایندکس جستجو را با تغییرات ادمین هم‌گام می‌کند (فقط در زمان جستجو) */
            patchSearchIndex: function (index) {
                if (!index || !index.pages) return Promise.resolve(index);
                return guard(
                    client.from('content_items').select('page_slug,item_key,title,status,origin,edited')
                )
                    .then(function (res) {
                        var rows = res.data || [];
                        var hidden = [];
                        var changed = [];
                        rows.forEach(function (row) {
                            if (row.status === 'hidden') hidden.push(row);
                            else if (row.edited || row.origin === 'admin') changed.push(row);
                        });
                        return guard(
                            client
                                .from('content_items')
                                .select('page_slug,item_key,body_html')
                                .eq('status', 'published')
                                .or('edited.eq.true,origin.eq.admin')
                        ).then(function (bodiesRes) {
                            var bodies = {};
                            (bodiesRes.data || []).forEach(function (row) {
                                bodies[row.page_slug + '#' + row.item_key] = row.body_html;
                            });
                            return { hidden: hidden, changed: changed, bodies: bodies };
                        });
                    })
                    .then(function (data) {
                        function textOf(html) {
                            return String(html || '')
                                .replace(/<br\s*\/?>/gi, ' ')
                                .replace(/<[^>]+>/g, ' ')
                                .replace(/&nbsp;/g, ' ')
                                .replace(/&amp;/g, '&')
                                .replace(/\s+/g, ' ')
                                .trim();
                        }
                        data.hidden.forEach(function (row) {
                            var page = index.pages[row.page_slug];
                            if (!page) return;
                            page.sections = (page.sections || []).filter(function (section) {
                                return section.id !== row.item_key;
                            });
                        });
                        data.changed.forEach(function (row) {
                            var page = index.pages[row.page_slug];
                            if (!page) return;
                            page.sections = page.sections || [];
                            var found = null;
                            page.sections.forEach(function (section) {
                                if (!found && section.id === row.item_key) found = section;
                            });
                            var bodyText = textOf(data.bodies[row.page_slug + '#' + row.item_key] || '');
                            if (found) {
                                found.title = row.title || found.title;
                                if (bodyText) found.text = bodyText;
                            } else {
                                page.sections.push({
                                    id: row.item_key,
                                    title: row.title,
                                    text: bodyText || row.title,
                                });
                            }
                        });
                        return index;
                    });
            },
        };

        /* ---------- پنل ادمین ---------- */
        function countOf(table, apply) {
            var q = client.from(table).select('*', { count: 'exact', head: true });
            if (apply) q = apply(q);
            return guard(q).then(function (res) {
                return res.count || 0;
            });
        }

        function slugKey(title) {
            var latin = String(title || '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '');
            if (latin.length >= 3) return latin.slice(0, 40);
            return 'cms-' + Math.random().toString(36).slice(2, 8);
        }

        var SETTING_KEYS = ['site', 'announcement', 'hero', 'stats', 'faq', 'footer'];

        api.admin = {
            overview: function () {
                return Promise.all([
                    countOf('profiles', function (q) {
                        return q.eq('role', 'user');
                    }),
                    countOf('profiles', function (q) {
                        return q.eq('role', 'user').eq('status', 'active');
                    }),
                    countOf('profiles', function (q) {
                        return q.eq('role', 'user').eq('status', 'disabled');
                    }),
                    countOf('content_pages'),
                    countOf('content_items'),
                    countOf('content_items', function (q) {
                        return q.eq('status', 'hidden');
                    }),
                    countOf('content_items', function (q) {
                        return q.eq('origin', 'admin');
                    }),
                    countOf('content_items', function (q) {
                        return q.eq('edited', true);
                    }),
                    countOf('bookmarks'),
                    countOf('audit_log'),
                ]).then(function (counts) {
                    return guard(
                        client
                            .from('profiles')
                            .select('id,fullname,username,email,status,created_at,last_login_at')
                            .eq('role', 'user')
                            .order('created_at', { ascending: false })
                            .limit(6)
                    ).then(function (usersRes) {
                        return guard(
                            client
                                .from('audit_log')
                                .select('id,actor_label,action,target,detail,created_at')
                                .order('created_at', { ascending: false })
                                .limit(12)
                        ).then(function (auditRes) {
                            return {
                                counts: {
                                    users: counts[0],
                                    activeUsers: counts[1],
                                    disabledUsers: counts[2],
                                    pages: counts[3],
                                    items: counts[4],
                                    hiddenItems: counts[5],
                                    customItems: counts[6],
                                    editedItems: counts[7],
                                    bookmarks: counts[8],
                                    resetRequests: 0,
                                    sessions: 0,
                                },
                                recentUsers: usersRes.data || [],
                                recentAudit: auditRes.data || [],
                                content_hash: null,
                                seeded_at: null,
                                search_index_at: null,
                                sync: {
                                    enabled: false,
                                    reason: 'در حالت Supabase داده‌ها همیشه در فضای ابری می‌مانند و نیازی به پشتیبان گیت‌هاب نیست.',
                                    pending: false,
                                },
                            };
                        });
                    });
                });
            },

            pages: function () {
                return guard(client.from('content_pages').select('*').order('sort_order', { ascending: true })).then(
                    function (pagesRes) {
                        var pages = pagesRes.data || [];
                        return guard(client.from('content_items').select('page_slug,status,origin,kind')).then(function (itemsRes) {
                            var items = itemsRes.data || [];
                            var out = pages.map(function (page) {
                                var mine = items.filter(function (item) {
                                    return item.page_slug === page.slug;
                                });
                                return {
                                    slug: page.slug,
                                    title: page.title,
                                    description: page.description,
                                    status: page.status,
                                    sort_order: page.sort_order,
                                    publish_at: page.publish_at || null,
                                    updated_at: page.updated_at,
                                    item_count: mine.length,
                                    hidden_count: mine.filter(function (i) {
                                        return i.status === 'hidden';
                                    }).length,
                                    custom_count: mine.filter(function (i) {
                                        return i.origin === 'admin';
                                    }).length,
                                    accordion_count: mine.filter(function (i) {
                                        return i.kind === 'accordion';
                                    }).length,
                                };
                            });
                            return { pages: out };
                        });
                    }
                );
            },

            updatePage: function (slug, patch) {
                return guard(client.from('content_pages').update(patch).eq('slug', slug).select().single()).then(
                    function (res) {
                        audit('page.updated', 'page:' + slug, 'ویرایش مشخصات صفحه');
                        return { page: res.data };
                    }
                );
            },

            items: function (pageSlug) {
                var q = client.from('content_items').select('*');
                if (pageSlug) q = q.eq('page_slug', pageSlug);
                return guard(q.order('sort_order', { ascending: true })).then(function (res) {
                    return { items: res.data || [] };
                });
            },

            createItem: function (item) {
                var key = slugKey(item.item_key || item.title);
                return guard(
                    client
                        .from('content_items')
                        .select('item_key')
                        .eq('page_slug', item.page_slug)
                        .eq('item_key', key)
                        .maybeSingle()
                ).then(function (existing) {
                    if (existing.data) key = key + '-' + Date.now().toString(36).slice(-4);
                    return guard(
                        client
                            .from('content_items')
                            .select('sort_order')
                            .eq('page_slug', item.page_slug)
                            .order('sort_order', { ascending: false })
                            .limit(1)
                            .maybeSingle()
                    ).then(function (last) {
                        var order = ((last.data && last.data.sort_order) || 0) + 1;
                        return guard(
                            client
                                .from('content_items')
                                .insert({
                                    page_slug: item.page_slug,
                                    item_key: key,
                                    kind: item.kind || 'accordion',
                                    level: item.level || 3,
                                    ordinal: order,
                                    title: item.title,
                                    icon: item.icon || '',
                                    subtitle: item.subtitle || '',
                                    summary: String(item.summary || '').slice(0, 500),
                                    body_html: item.body_html || '',
                                    sort_order: order,
                                    status: item.status || 'published',
                                    publish_at: item.publish_at || null,
                                    origin: 'admin',
                                    edited: true,
                                })
                                .select()
                                .single()
                        ).then(function (res) {
                            audit('item.created', 'item:' + key, 'افزودن مطلب «' + item.title + '»');
                            return { item: res.data };
                        });
                    });
                });
            },

            updateItem: function (id, patch) {
                var clean = {
                    title: patch.title,
                    icon: patch.icon || '',
                    subtitle: patch.subtitle || '',
                    summary: String(patch.summary || '').slice(0, 500),
                    status: patch.status || 'published',
                    edited: true,
                };
                if (patch.body_html !== undefined) clean.body_html = patch.body_html;
                if (patch.level) clean.level = patch.level;
                if (patch.sort_order !== undefined) clean.sort_order = patch.sort_order;
                if (patch.publish_at !== undefined) clean.publish_at = patch.publish_at || null;
                return guard(client.from('content_items').update(clean).eq('id', id).select().single()).then(function (res) {
                    audit('item.updated', 'item:' + id, 'ویرایش مطلب');
                    return { item: res.data };
                });
            },

            deleteItem: function (id) {
                return guard(client.from('content_items').select('id,title,origin').eq('id', id).maybeSingle()).then(
                    function (res) {
                        var row = res.data;
                        if (!row) throw err('NOT_FOUND', 'این مطلب پیدا نشد.', 404);
                        if (row.origin === 'admin') {
                            return guard(client.from('content_items').delete().eq('id', id)).then(function () {
                                audit('item.deleted', 'item:' + id, 'حذف کامل مطلب «' + row.title + '»');
                                return { mode: 'deleted', id: id };
                            });
                        }
                        return guard(client.from('content_items').update({ status: 'hidden' }).eq('id', id)).then(function () {
                            audit('item.hidden', 'item:' + id, 'پنهان‌کردن مطلب «' + row.title + '»');
                            return { mode: 'hidden', id: id };
                        });
                    }
                );
            },

            restoreItem: function (id) {
                return guard(client.from('content_items').update({ status: 'published' }).eq('id', id).select().single()).then(
                    function (res) {
                        audit('item.restored', 'item:' + id, 'بازگرداندن مطلب');
                        return { item: res.data };
                    }
                );
            },

            /* ---------- رسانه: آپلود عکس و PDF روی Supabase Storage ---------- */
            uploadMedia: function (file, options) {
                if (!file) throw err('NO_FILE', 'فایلی انتخاب نشده است.', 400);
                if (!client.storage) {
                    throw err('NOT_SUPPORTED', 'آپلود فایل در این حالت پشتیبانی نمی‌شود.', 400);
                }
                var allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
                if (allowed.indexOf(file.type) === -1) {
                    throw err('BAD_TYPE', 'فقط عکس (PNG / JPG / WebP / GIF) یا PDF مجاز است.', 400);
                }
                if (file.size > 10 * 1024 * 1024) {
                    throw err('TOO_BIG', 'حجم فایل باید کمتر از ۱۰ مگابایت باشد.', 400);
                }

                var original = String(file.name || 'file');
                var ext = (original.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                var slug = original
                    .replace(/\.[^.]+$/, '')
                    .toLowerCase()
                    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
                    .replace(/^-+|-+$/g, '')
                    .slice(0, 40) || 'file';
                var folder = String((options && options.folder) || 'media')
                    .replace(/[^a-zA-Z0-9/_-]/g, '')
                    .replace(/^\/+|\/+$/g, '') || 'media';
                var path = folder + '/' + Date.now().toString(36) + '-' + slug + (ext ? '.' + ext : '');

                return guard(
                    client.storage.from(MEDIA_BUCKET).upload(path, file, { upsert: false })
                ).then(function (res) {
                    audit('media.uploaded', 'media:' + path, 'آپلود فایل ' + original);
                    return {
                        url: (res.data && res.data.url) || '',
                        path: path,
                        name: original,
                        type: file.type,
                        size: file.size,
                    };
                });
            },

            /** قطعهٔ HTML آماده برای درج فایل در متن مطلب */
            mediaSnippet: function (media) {
                if (!media) return '';
                var name = String(media.name || '').replace(/["<>]/g, '');
                if (String(media.type || '').indexOf('image/') === 0) {
                    return '<img src="' + media.url + '" alt="' + name + '" loading="lazy">';
                }
                return '<a href="' + media.url + '" target="_blank" rel="noopener">📄 ' + name + '</a>';
            },

            listMedia: function (prefix, limit) {
                if (!client.storage) return Promise.resolve({ files: [] });
                return guard(
                    client.storage.from(MEDIA_BUCKET).list(prefix || '', {
                        limit: Math.min(200, Number(limit) || 60),
                        sortBy: { column: 'created_at', order: 'desc' },
                    })
                ).then(function (res) {
                    var files = (res.data || []).filter(function (row) {
                        return row && row.name && row.id;
                    });
                    return {
                        files: files.map(function (row) {
                            var full = (prefix ? prefix.replace(/\/+$/, '') + '/' : '') + row.name;
                            return {
                                name: row.name,
                                path: full,
                                size: (row.metadata && row.metadata.size) || 0,
                                type: (row.metadata && row.metadata.mimetype) || '',
                                updated_at: row.updated_at || row.created_at || null,
                                url: client.storage.from(MEDIA_BUCKET).getPublicUrl(full).data.publicUrl,
                            };
                        }),
                    };
                });
            },

            deleteMedia: function (paths) {
                if (!client.storage) return Promise.resolve({ ok: false });
                return guard(client.storage.from(MEDIA_BUCKET).remove([].concat(paths || []))).then(function () {
                    audit('media.deleted', 'media', 'حذف فایل');
                    return { ok: true, message: 'فایل حذف شد.' };
                });
            },

            /* ---------- تاریخچهٔ ویرایش ---------- */
            revisions: function (pageSlug, itemKey) {
                var q = client
                    .from('content_revisions')
                    .select('id,page_slug,item_key,action,actor_label,created_at,snapshot')
                    .eq('page_slug', pageSlug);
                if (itemKey) q = q.eq('item_key', itemKey);
                return guard(q.order('created_at', { ascending: false }).limit(40)).then(function (res) {
                    return res.data || [];
                });
            },

            restoreRevision: function (id) {
                return guard(
                    client.from('content_revisions').select('id,snapshot').eq('id', id).maybeSingle()
                ).then(function (res) {
                    var row = res.data;
                    if (!row || !row.snapshot) throw err('NOT_FOUND', 'این نسخه پیدا نشد.', 404);
                    var snap = row.snapshot;
                    var patch = {
                        title: snap.title,
                        icon: snap.icon || '',
                        subtitle: snap.subtitle || '',
                        body_html: snap.body_html || '',
                        status: snap.status === 'hidden' ? 'hidden' : 'published',
                        edited: true,
                    };
                    if (snap.publish_at !== undefined) patch.publish_at = snap.publish_at;
                    return guard(
                        client.from('content_items').update(patch).eq('id', snap.id).select().single()
                    ).then(function (updated) {
                        audit('item.restored_revision', 'item:' + snap.id, 'بازگردانی نسخهٔ قبلی مطلب');
                        return { item: updated.data, message: 'نسخهٔ قبلی بازگردانی شد.' };
                    });
                });
            },

            moveItem: function (id, direction) {
                return guard(client.from('content_items').select('id,page_slug,sort_order,title').eq('id', id).maybeSingle()).then(
                    function (res) {
                        var row = res.data;
                        if (!row) throw err('NOT_FOUND', 'این مطلب پیدا نشد.', 404);
                        return guard(
                            client
                                .from('content_items')
                                .select('id,sort_order')
                                .eq('page_slug', row.page_slug)
                                .order('sort_order', { ascending: true })
                                .order('id', { ascending: true })
                        ).then(function (listRes) {
                            var list = listRes.data || [];
                            var index = -1;
                            list.forEach(function (item, i) {
                                if (item.id === row.id) index = i;
                            });
                            var swapWith = direction === 'up' ? list[index - 1] : list[index + 1];
                            if (!swapWith) return { ok: true, moved: false, message: 'مطلب در ابتدا/انتهای فهرست است.' };
                            return guard(
                                client.from('content_items').update({ sort_order: swapWith.sort_order }).eq('id', row.id)
                            )
                                .then(function () {
                                    return guard(
                                        client.from('content_items').update({ sort_order: row.sort_order }).eq('id', swapWith.id)
                                    );
                                })
                                .then(function () {
                                    return guard(
                                        client
                                            .from('content_items')
                                            .select('*')
                                            .eq('page_slug', row.page_slug)
                                            .order('sort_order', { ascending: true })
                                    );
                                })
                                .then(function (finalRes) {
                                    audit('item.moved', 'item:' + id, 'جابه‌جایی مطلب');
                                    return { ok: true, moved: true, items: finalRes.data || [] };
                                });
                        });
                    }
                );
            },

            reorder: function (pageSlug, order) {
                var chain = Promise.resolve();
                order.forEach(function (key, index) {
                    chain = chain.then(function () {
                        return guard(
                            client
                                .from('content_items')
                                .update({ sort_order: index })
                                .eq('page_slug', pageSlug)
                                .eq('item_key', key)
                        );
                    });
                });
                return chain.then(function () {
                    audit('items.reordered', 'page:' + pageSlug, 'تغییر ترتیب مطالب');
                    return { ok: true };
                });
            },

            users: function (params) {
                var page = Math.max(1, parseInt((params && params.page) || 1, 10));
                var limit = Math.min(100, Math.max(1, parseInt((params && params.limit) || 20, 10)));
                var from = (page - 1) * limit;
                var q = client.from('profiles').select('*,bookmarks(count)', { count: 'exact' }).eq('role', 'user');
                if (params && params.status) q = q.eq('status', params.status);
                if (params && params.q) {
                    var term = String(params.q).replace(/[%,()]/g, '');
                    q = q.or(
                        'fullname.ilike.*' +
                            term +
                            '*,username.ilike.*' +
                            term +
                            '*,email.ilike.*' +
                            term +
                            '*,phone.ilike.*' +
                            term +
                            '*'
                    );
                }
                q = q.order('created_at', { ascending: false }).range(from, from + limit - 1);
                return guard(q).then(function (res) {
                    var users = (res.data || []).map(function (row) {
                        var bookmarksCount = 0;
                        if (Array.isArray(row.bookmarks) && row.bookmarks.length) {
                            bookmarksCount = row.bookmarks[0].count || 0;
                        }
                        return {
                            id: row.id,
                            fullname: row.fullname,
                            username: row.username,
                            email: row.email,
                            phone: row.phone,
                            university: row.university,
                            role: row.role,
                            status: row.status,
                            created_at: row.created_at,
                            updated_at: row.updated_at,
                            last_login_at: row.last_login_at,
                            locked_until: null,
                            must_change_password: false,
                            bookmark_count: bookmarksCount,
                            session_count: null,
                        };
                    });
                    return { users: users, total: res.count || users.length, page: page, limit: limit };
                });
            },

            updateUser: function (id, patch) {
                return guard(
                    client
                        .from('profiles')
                        .update({
                            fullname: patch.fullname,
                            email: patch.email,
                            phone: patch.phone ? patch.phone : null,
                            university: patch.university || null,
                            status: patch.status || 'active',
                        })
                        .eq('id', id)
                        .select()
                        .single()
                ).then(function (res) {
                    audit('user.updated', 'user:' + id, 'ویرایش کاربر');
                    return { user: res.data };
                });
            },

            /** در حالت Supabase رمز توسط خود کاربر بازیابی می‌شود؛ اینجا ایمیل بازیابی می‌فرستیم */
            sendPasswordReset: function (id) {
                return guard(client.from('profiles').select('email,username').eq('id', id).maybeSingle()).then(function (res) {
                    var row = res.data;
                    if (!row || !row.email) throw err('NOT_FOUND', 'ایمیل این کاربر پیدا نشد.', 404);
                    return guard(
                        client.auth.resetPasswordForEmail(row.email, {
                            redirectTo: window.location.origin + window.location.pathname,
                        })
                    ).then(function () {
                        audit('user.password_reset_email', 'user:' + id, 'ارسال ایمیل بازیابی رمز');
                        return {
                            ok: true,
                            message: 'ایمیل بازیابی رمز برای «' + row.username + '» فرستاده شد.',
                        };
                    });
                });
            },

            resetUserPassword: function () {
                throw err(
                    'NOT_SUPPORTED',
                    'در حالت Supabase ساخت «رمز موقت» ممکن نیست (کاربران رمزشان را با ایمیل خودشان عوض می‌کنند). از دکمهٔ «ایمیل بازیابی» استفاده کن.',
                    400
                );
            },

            deleteUser: function (id) {
                return guard(client.from('profiles').delete().eq('id', id)).then(function () {
                    audit('user.deleted', 'user:' + id, 'حذف کاربر');
                    return { ok: true, message: 'کاربر حذف شد.' };
                });
            },

            settings: function () {
                return guard(client.from('site_settings').select('key,value')).then(function (res) {
                    var settings = {};
                    (res.data || []).forEach(function (row) {
                        settings[row.key] = row.value;
                    });
                    return { settings: settings, keys: SETTING_KEYS };
                });
            },

            saveSettings: function (settings) {
                var rows = Object.keys(settings)
                    .filter(function (key) {
                        return SETTING_KEYS.indexOf(key) !== -1;
                    })
                    .map(function (key) {
                        return { key: key, value: settings[key] };
                    });
                if (!rows.length) throw err('VALIDATION', 'هیچ تنظیم شناخته‌شده‌ای در درخواست نبود.', 400);
                return guard(client.from('site_settings').upsert(rows, { onConflict: 'key' })).then(function () {
                    audit('settings.updated', 'settings', 'به‌روزرسانی تنظیمات سایت');
                    return { settings: settings, updated: rows.map(function (row) {
                        return row.key;
                    }) };
                });
            },

            resetRequests: function () {
                return Promise.resolve({ requests: [] });
            },

            approveReset: function () {
                throw err('NOT_SUPPORTED', 'در حالت Supabase بازیابی رمز مستقیم با ایمیل خود کاربر انجام می‌شود.', 400);
            },

            rejectReset: function () {
                throw err('NOT_SUPPORTED', 'در حالت Supabase بازیابی رمز مستقیم با ایمیل خود کاربر انجام می‌شود.', 400);
            },

            reindex: function () {
                return Promise.resolve({
                    ok: true,
                    sections: 0,
                    message: 'در حالت Supabase، جستجو هنگام باز شدن خودکار با تغییرات ادمین هم‌گام می‌شود؛ کاری لازم نیست.',
                });
            },

            sync: function () {
                return Promise.resolve({
                    ok: true,
                    message: 'داده‌ها در Supabase ذخیره می‌شوند و همیشه می‌مانند؛ پشتیبان گیت‌هاب لازم نیست.',
                });
            },

            audit: function (limit) {
                return guard(
                    client
                        .from('audit_log')
                        .select('id,actor_id,actor_label,action,target,detail,created_at')
                        .order('created_at', { ascending: false })
                        .limit(Math.min(200, limit || 60))
                ).then(function (res) {
                    return { entries: res.data || [] };
                });
            },

            export: function () {
                return Promise.all([
                    guard(client.from('site_settings').select('*')),
                    guard(client.from('content_pages').select('*')),
                    guard(client.from('content_items').select('*')),
                ]).then(function (res) {
                    return {
                        exported_at: nowIso(),
                        settings: res[0].data || [],
                        pages: res[1].data || [],
                        items: res[2].data || [],
                    };
                });
            },

            /** وارد کردن محتوای اولیه از فایل supabase/seed-content.json */
            importContent: function (onProgress) {
                var report = typeof onProgress === 'function' ? onProgress : function () {};
                return fetch('supabase/seed-content.json', { cache: 'no-store' })
                    .then(function (res) {
                        if (!res.ok) throw err('NOT_FOUND', 'فایل supabase/seed-content.json پیدا نشد.', 404);
                        return res.json();
                    })
                    .then(function (data) {
                        var pages = data.pages || [];
                        var items = (data.items || []).map(function (item) {
                            // در فایل‌های قدیمی این ستون ۰/۱ است؛ اینجا به boolean تبدیل می‌شود
                            var edited = item.edited === true || item.edited === 1 || item.edited === '1' || item.edited === 'true';
                            return {
                                page_slug: item.page_slug,
                                item_key: item.item_key,
                                kind: item.kind || 'accordion',
                                level: Number(item.level) || 3,
                                ordinal: Number(item.ordinal) || 0,
                                title: item.title,
                                icon: item.icon || '',
                                subtitle: item.subtitle || '',
                                body_html: item.body_html || '',
                                sort_order: Number(item.sort_order) || 0,
                                status: item.status === 'hidden' ? 'hidden' : 'published',
                                origin: item.origin === 'admin' ? 'admin' : 'static',
                                edited: edited,
                            };
                        });
                        var settings = data.settings || [];
                        var chain = Promise.resolve();
                        var done = 0;
                        var total = pages.length + items.length + settings.length;

                        function batch(rows, size, fn) {
                            var chunks = [];
                            for (var i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
                            chunks.forEach(function (chunk) {
                                chain = chain.then(function () {
                                    return fn(chunk).then(function () {
                                        done += chunk.length;
                                        report({ done: done, total: total });
                                    });
                                });
                            });
                        }

                        batch(pages, 60, function (chunk) {
                            return guard(client.from('content_pages').upsert(chunk, { onConflict: 'slug' }));
                        });
                        batch(settings, 10, function (chunk) {
                            return guard(client.from('site_settings').upsert(chunk, { onConflict: 'key' }));
                        });
                        batch(items, 20, function (chunk) {
                            return guard(client.from('content_items').upsert(chunk, { onConflict: 'page_slug,item_key' }));
                        });

                        return chain.then(function () {
                            audit('content.imported', 'supabase', `وارد کردن ${pages.length} صفحه و ${items.length} مطلب`);
                            return {
                                ok: true,
                                pages: pages.length,
                                items: items.length,
                                settings: settings.length,
                                message: `محتوا وارد شد: ${pages.length} صفحه، ${items.length} مطلب، ${settings.length} تنظیمات.`,
                            };
                        });
                    });
            },
        };

        /* ---------- بستهٔ یادگیری: پیشرفت، یادداشت، آزمون، فلش‌کارت، واژه‌نامه ---------- */
        function requireUser() {
            var user = api.user;
            if (!user) throw err('UNAUTHENTICATED', 'برای این کار اول وارد حساب خود شو.', 401);
            return user;
        }

        function isoDay(offset) {
            var d = new Date();
            d.setHours(12, 0, 0, 0);
            if (offset) d.setDate(d.getDate() + offset);
            return d.toISOString().slice(0, 10);
        }

        function chunkRows(rows, size) {
            var out = [];
            for (var i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
            return out;
        }

        function parseRpc(res) {
            var data = res && res.data !== undefined ? res.data : null;
            if (typeof data === 'string') {
                try {
                    data = JSON.parse(data);
                } catch (e) {
                    data = null;
                }
            }
            return data;
        }

        // فاصلهٔ مرور در جعبه‌های لایتنر (روز)
        var LEITNER_DAYS = [0, 1, 3, 7, 16, 35];
        var glossaryCache = null;

        api.study = {
            /* ----- پیشرفت مطالعه ----- */
            progress: {
                list: function (pageSlug) {
                    var user = requireUser();
                    var q = client
                        .from('reading_progress')
                        .select('page_slug,item_key,read_at')
                        .eq('user_id', user.id);
                    if (pageSlug) q = q.eq('page_slug', pageSlug);
                    return guard(q.order('read_at', { ascending: false }).limit(3000)).then(function (res) {
                        return res.data || [];
                    });
                },

                mark: function (pageSlug, itemKey) {
                    var user = requireUser();
                    return guard(
                        client.from('reading_progress').upsert(
                            {
                                user_id: user.id,
                                page_slug: pageSlug,
                                item_key: itemKey,
                                read_at: new Date().toISOString(),
                            },
                            { onConflict: 'user_id,page_slug,item_key' }
                        )
                    ).then(function () {
                        return { ok: true };
                    });
                },

                unmark: function (pageSlug, itemKey) {
                    var user = requireUser();
                    return guard(
                        client
                            .from('reading_progress')
                            .delete()
                            .eq('user_id', user.id)
                            .eq('page_slug', pageSlug)
                            .eq('item_key', itemKey)
                    ).then(function () {
                        return { ok: true };
                    });
                },

                summary: function () {
                    requireUser();
                    return guard(client.rpc('study_summary')).then(function (res) {
                        var rows = parseRpc(res) || [];
                        if (!Array.isArray(rows)) rows = [];
                        return rows.map(function (row) {
                            return {
                                page_slug: row.page_slug,
                                total_items: Number(row.total_items) || 0,
                                read_items: Number(row.read_items) || 0,
                                last_read: row.last_read || null,
                            };
                        });
                    });
                },
            },

            /* ----- یادداشت و هایلایت ----- */
            notes: {
                list: function (pageSlug) {
                    var user = requireUser();
                    var q = client
                        .from('notes')
                        .select('id,page_slug,item_key,quote,body,created_at,updated_at')
                        .eq('user_id', user.id);
                    if (pageSlug) q = q.eq('page_slug', pageSlug);
                    return guard(q.order('created_at', { ascending: false }).limit(500)).then(function (res) {
                        return res.data || [];
                    });
                },

                save: function (note) {
                    var user = requireUser();
                    var row = {
                        page_slug: note.page_slug,
                        item_key: note.item_key || '',
                        quote: String(note.quote || '').slice(0, 800),
                        body: String(note.body || '').slice(0, 5000),
                    };
                    if (note.id) {
                        return guard(
                            client.from('notes').update(row).eq('id', note.id).eq('user_id', user.id).select()
                        ).then(function (res) {
                            return { note: res.data && res.data[0], message: 'یادداشت ذخیره شد.' };
                        });
                    }
                    row.user_id = user.id;
                    return guard(client.from('notes').insert(row).select()).then(function (res) {
                        return { note: res.data && res.data[0], message: 'یادداشت ذخیره شد.' };
                    });
                },

                remove: function (id) {
                    var user = requireUser();
                    return guard(client.from('notes').delete().eq('id', id).eq('user_id', user.id)).then(function () {
                        return { ok: true, message: 'یادداشت حذف شد.' };
                    });
                },
            },

            /* ----- آزمون چهارگزینه‌ای ----- */
            quiz: {
                questions: function (pageSlug) {
                    var q = client
                        .from('quiz_questions')
                        .select('id,page_slug,question_key,stem,options,difficulty,sort_order,status')
                        .eq('status', 'published');
                    if (pageSlug) q = q.eq('page_slug', pageSlug);
                    return guard(q.order('sort_order', { ascending: true }).limit(300)).then(function (res) {
                        return (res.data || []).map(function (row) {
                            row.options = Array.isArray(row.options) ? row.options : [];
                            return row;
                        });
                    });
                },

                counts: function () {
                    return guard(
                        client.from('quiz_questions').select('page_slug', { count: 'exact', head: true }).eq('status', 'published')
                    ).then(function (res) {
                        return res.count || 0;
                    });
                },

                submit: function (questionId, chosen) {
                    requireUser();
                    return guard(
                        client.rpc('submit_answer', { p_question: questionId, p_chosen: Number(chosen) })
                    ).then(function (res) {
                        var data = parseRpc(res) || {};
                        return {
                            correct: data.correct === true,
                            answer_index: Number(data.answer_index) || 0,
                            explanation: data.explanation || '',
                        };
                    });
                },

                history: function (limit) {
                    var user = requireUser();
                    return guard(
                        client
                            .from('quiz_attempts')
                            .select('question_id,chosen,is_correct,created_at')
                            .eq('user_id', user.id)
                            .order('created_at', { ascending: false })
                            .limit(Math.min(200, limit || 60))
                    ).then(function (res) {
                        return res.data || [];
                    });
                },

                stats: function () {
                    var user = requireUser();
                    return guard(
                        client
                            .from('quiz_attempts')
                            .select('question_id,is_correct')
                            .eq('user_id', user.id)
                            .limit(2000)
                    ).then(function (res) {
                        var rows = res.data || [];
                        var seen = {};
                        var correct = {};
                        rows.forEach(function (row) {
                            seen[row.question_id] = true;
                            if (row.is_correct) correct[row.question_id] = true;
                        });
                        var total = Object.keys(seen).length;
                        var right = Object.keys(correct).length;
                        return {
                            attempted: rows.length,
                            unique: total,
                            correct: right,
                            percent: total ? Math.round((right / total) * 100) : 0,
                        };
                    });
                },
            },

            /* ----- فلش‌کارت با تکرار فاصله‌دار ----- */
            cards: {
                deck: function (pageSlug) {
                    var user = api.user;
                    var cardsQuery = client
                        .from('flashcards')
                        .select('id,page_slug,card_key,front,back,hint,sort_order,status')
                        .eq('status', 'published');
                    if (pageSlug) cardsQuery = cardsQuery.eq('page_slug', pageSlug);
                    return guard(cardsQuery.order('sort_order', { ascending: true }).limit(600)).then(function (cardsRes) {
                        var cards = cardsRes.data || [];
                        var reviewsPromise = user
                            ? guard(client.from('flashcard_reviews').select('card_id,box,due_on,reviews,lapses').eq('user_id', user.id).limit(1000))
                            : Promise.resolve({ data: [] });
                        return reviewsPromise.then(function (revRes) {
                            var byId = {};
                            (revRes.data || []).forEach(function (row) {
                                byId[row.card_id] = row;
                            });
                            var today = isoDay(0);
                            return cards.map(function (card) {
                                var row = byId[card.id];
                                return {
                                    id: card.id,
                                    page_slug: card.page_slug,
                                    card_key: card.card_key,
                                    front: card.front,
                                    back: card.back,
                                    hint: card.hint,
                                    box: row ? Number(row.box) || 1 : 0,
                                    due: !row || String(row.due_on) <= today,
                                    due_on: row ? String(row.due_on) : null,
                                    reviews: row ? Number(row.reviews) || 0 : 0,
                                    lapses: row ? Number(row.lapses) || 0 : 0,
                                    seen: !!row,
                                };
                            });
                        });
                    });
                },

                review: function (cardId, grade) {
                    var user = requireUser();
                    var g = grade === 'again' ? 'again' : grade === 'easy' ? 'easy' : 'good';
                    return guard(
                        client
                            .from('flashcard_reviews')
                            .select('box,reviews,lapses')
                            .eq('user_id', user.id)
                            .eq('card_id', cardId)
                            .maybeSingle()
                    ).then(function (res) {
                        var row = res.data;
                        var box = row ? Number(row.box) || 1 : 0;
                        var reviews = row ? Number(row.reviews) || 0 : 0;
                        var lapses = row ? Number(row.lapses) || 0 : 0;
                        if (g === 'again') {
                            box = 1;
                            lapses += 1;
                        } else if (g === 'easy') {
                            box = Math.min(5, Math.max(1, box + 2));
                        } else {
                            box = Math.min(5, Math.max(1, box + 1));
                        }
                        var due = g === 'again' ? isoDay(0) : isoDay(LEITNER_DAYS[box] || 1);
                        return guard(
                            client.from('flashcard_reviews').upsert(
                                {
                                    user_id: user.id,
                                    card_id: cardId,
                                    box: box,
                                    due_on: due,
                                    reviews: reviews + 1,
                                    lapses: lapses,
                                    last_reviewed_at: new Date().toISOString(),
                                },
                                { onConflict: 'user_id,card_id' }
                            )
                        ).then(function () {
                            return { box: box, due_on: due, ok: true };
                        });
                    });
                },
            },

            /* ----- واژه‌نامهٔ پزشکی ----- */
            glossary: {
                all: function () {
                    if (glossaryCache) return Promise.resolve(glossaryCache);
                    return guard(
                        client
                            .from('glossary')
                            .select('id,term_en,term_fa,definition,category')
                            .eq('status', 'published')
                            .order('term_en', { ascending: true })
                            .limit(1000)
                    ).then(function (res) {
                        glossaryCache = res.data || [];
                        return glossaryCache;
                    });
                },

                search: function (term) {
                    var needle = String(term || '').trim().toLowerCase();
                    return this.all().then(function (rows) {
                        if (!needle) return rows.slice(0, 80);
                        return rows
                            .filter(function (row) {
                                return (
                                    String(row.term_en || '').toLowerCase().indexOf(needle) !== -1 ||
                                    String(row.term_fa || '').toLowerCase().indexOf(needle) !== -1 ||
                                    String(row.definition || '').toLowerCase().indexOf(needle) !== -1
                                );
                            })
                            .slice(0, 80);
                    });
                },
            },

            /* ----- آمار بازدید ----- */
            views: {
                track: function (path) {
                    try {
                        return client
                            .rpc('track_view', { p_path: String(path || '') })
                            .then(function () {
                                return { ok: true };
                            })
                            .catch(function () {
                                return { ok: false };
                            });
                    } catch (e) {
                        return Promise.resolve({ ok: false });
                    }
                },

                /** ثبت زمان ماندن در صفحه (ثانیه) — بدون هیچ دادهٔ شخصی */
                trackTime: function (path, seconds) {
                    var value = Math.max(0, Math.min(3600, Math.round(Number(seconds) || 0)));
                    if (value < 3) return Promise.resolve({ ok: false });
                    try {
                        return client
                            .rpc('track_time', { p_path: String(path || ''), p_seconds: value })
                            .then(function () {
                                return { ok: true };
                            })
                            .catch(function () {
                                return { ok: false };
                            });
                    } catch (e) {
                        return Promise.resolve({ ok: false });
                    }
                },

                stats: function (days) {
                    var span = Math.max(1, Math.min(180, Number(days) || 30));
                    return guard(
                        client
                            .from('page_views')
                            .select('day,path,hits,total_seconds')
                            .gte('day', isoDay(-span))
                            .order('day', { ascending: false })
                            .limit(3000)
                    ).then(function (res) {
                        var rows = res.data || [];
                        var total = 0;
                        var byPath = {};
                        var byDay = {};
                        var timeByPath = {};
                        rows.forEach(function (row) {
                            var hits = Number(row.hits) || 0;
                            var seconds = Number(row.total_seconds) || 0;
                            total += hits;
                            byPath[row.path] = (byPath[row.path] || 0) + hits;
                            byDay[row.day] = (byDay[row.day] || 0) + hits;
                            timeByPath[row.path] = (timeByPath[row.path] || 0) + seconds;
                        });
                        return {
                            total: total,
                            totalSeconds: Object.keys(timeByPath).reduce(function (acc, path) {
                                return acc + timeByPath[path];
                            }, 0),
                            pages: Object.keys(byPath)
                                .map(function (path) {
                                    var hits = byPath[path];
                                    var seconds = timeByPath[path] || 0;
                                    return {
                                        path: path,
                                        hits: hits,
                                        seconds: seconds,
                                        avgSeconds: hits ? Math.round(seconds / hits) : 0,
                                    };
                                })
                                .sort(function (a, b) {
                                    return b.hits - a.hits;
                                }),
                            series: Object.keys(byDay)
                                .sort()
                                .map(function (day) {
                                    return { day: day, hits: byDay[day] };
                                }),
                        };
                    });
                },
            },

            /* ----- حلقهٔ مرور هوشمند: بانک اشتباه‌ها، مرور مطالب، تقویم، آزمون ترکیبی ----- */
            review: {
                dueContent: function (limit) {
                    requireUser();
                    var size = Math.min(100, Number(limit) || 20);
                    return guard(client.rpc('content_review_due', { p_limit: size })).then(function (res) {
                        var rows = parseRpc(res);
                        return Array.isArray(rows) ? rows : [];
                    });
                },

                saveContent: function (pageSlug, itemKey, grade) {
                    requireUser();
                    var value = grade === 'again' ? 'again' : grade === 'easy' ? 'easy' : 'good';
                    return guard(
                        client.rpc('review_content', { p_page: pageSlug, p_item: itemKey, p_grade: value })
                    ).then(function (res) {
                        return parseRpc(res) || { ok: true };
                    });
                },

                mistakes: function (limit) {
                    requireUser();
                    var size = Math.min(100, Number(limit) || 20);
                    return guard(client.rpc('mistake_questions', { p_limit: size })).then(function (res) {
                        var rows = parseRpc(res);
                        if (!Array.isArray(rows)) return [];
                        return rows.map(function (row) {
                            row.options = Array.isArray(row.options) ? row.options : [];
                            return row;
                        });
                    });
                },

                calendar: function (days) {
                    requireUser();
                    var span = Math.max(7, Math.min(365, Number(days) || 120));
                    return guard(client.rpc('study_calendar', { p_days: span })).then(function (res) {
                        var rows = parseRpc(res);
                        return Array.isArray(rows) ? rows : [];
                    });
                },

                weakPages: function () {
                    requireUser();
                    return guard(client.rpc('weak_pages')).then(function (res) {
                        var rows = parseRpc(res);
                        return Array.isArray(rows) ? rows : [];
                    });
                },

                randomQuiz: function (limit, pages) {
                    requireUser();
                    var size = Math.min(50, Number(limit) || 10);
                    var list = Array.isArray(pages) && pages.length ? pages : null;
                    return guard(client.rpc('random_quiz', { p_limit: size, p_pages: list })).then(function (res) {
                        var rows = parseRpc(res);
                        if (!Array.isArray(rows)) return [];
                        return rows.map(function (row) {
                            row.options = Array.isArray(row.options) ? row.options : [];
                            return row;
                        });
                    });
                },

                submitExam: function (answers) {
                    requireUser();
                    var payload = (answers || []).map(function (row) {
                        return { q: row.id, c: Number(row.chosen) };
                    });
                    return guard(client.rpc('submit_exam', { p_answers: payload })).then(function (res) {
                        var rows = parseRpc(res);
                        if (!Array.isArray(rows)) return [];
                        return rows.map(function (row) {
                            return {
                                id: row.id,
                                correct: row.correct === true,
                                answer_index: Number(row.answer_index) || 0,
                                explanation: row.explanation || '',
                            };
                        });
                    });
                },
            },

            /* ----- مدیریت (فقط ادمین) ----- */
            adminApi: {
                quizList: function (pageSlug) {
                    return guard(
                        client.rpc('admin_quiz_list', { p_page: pageSlug || null })
                    ).then(function (res) {
                        var rows = parseRpc(res);
                        return Array.isArray(rows) ? rows : [];
                    });
                },

                saveQuestion: function (question) {
                    return guard(
                        client.rpc('admin_save_question', { p_question: question })
                    ).then(function (res) {
                        return parseRpc(res) || { ok: true };
                    });
                },

                deleteQuestion: function (id) {
                    return guard(client.from('quiz_questions').delete().eq('id', id)).then(function () {
                        return { ok: true, message: 'سؤال حذف شد.' };
                    });
                },

                cardsList: function () {
                    return guard(
                        client
                            .from('flashcards')
                            .select('id,page_slug,card_key,front,back,hint,sort_order,status')
                            .order('page_slug', { ascending: true })
                            .order('sort_order', { ascending: true })
                            .limit(1000)
                    ).then(function (res) {
                        return res.data || [];
                    });
                },

                termsList: function () {
                    return guard(
                        client
                            .from('glossary')
                            .select('id,term_en,term_fa,definition,category,status')
                            .order('term_en', { ascending: true })
                            .limit(2000)
                    ).then(function (res) {
                        return res.data || [];
                    });
                },

                saveCard: function (card) {
                    var row = {
                        page_slug: card.page_slug || '',
                        card_key: card.card_key,
                        front: card.front || '',
                        back: card.back || '',
                        hint: card.hint || '',
                        sort_order: Number(card.sort_order) || 0,
                        status: card.status === 'hidden' ? 'hidden' : 'published',
                        origin: 'admin',
                    };
                    return guard(
                        client.from('flashcards').upsert(row, { onConflict: 'page_slug,card_key' }).select()
                    ).then(function (res) {
                        return { card: res.data && res.data[0], message: 'فلش‌کارت ذخیره شد.' };
                    });
                },

                deleteCard: function (id) {
                    return guard(client.from('flashcards').delete().eq('id', id)).then(function () {
                        return { ok: true, message: 'فلش‌کارت حذف شد.' };
                    });
                },

                saveTerm: function (term) {
                    var row = {
                        term_en: String(term.term_en || '').trim(),
                        term_fa: term.term_fa || '',
                        definition: term.definition || '',
                        category: term.category || '',
                        status: term.status === 'hidden' ? 'hidden' : 'published',
                        origin: 'admin',
                    };
                    return guard(
                        client.from('glossary').upsert(row, { onConflict: 'term_en' }).select()
                    ).then(function (res) {
                        glossaryCache = null;
                        return { term: res.data && res.data[0], message: 'واژه ذخیره شد.' };
                    });
                },

                deleteTerm: function (id) {
                    return guard(client.from('glossary').delete().eq('id', id)).then(function () {
                        glossaryCache = null;
                        return { ok: true, message: 'واژه حذف شد.' };
                    });
                },

                /** وارد کردن آزمون/فلش‌کارت/واژه‌نامه از فایل supabase/seed-study.json */
                importStudy: function (onProgress) {
                    var report = typeof onProgress === 'function' ? onProgress : function () {};
                    return fetch('supabase/seed-study.json', { cache: 'no-store' })
                        .then(function (res) {
                            if (!res.ok) throw err('NOT_FOUND', 'فایل supabase/seed-study.json پیدا نشد.', 404);
                            return res.json();
                        })
                        .then(function (data) {
                            var questions = data.questions || [];
                            var cards = data.flashcards || [];
                            var terms = data.glossary || [];
                            var total = questions.length + cards.length + terms.length;
                            var done = 0;
                            var chain = Promise.resolve();

                            questions.forEach(function (question) {
                                chain = chain.then(function () {
                                    return guard(
                                        client.rpc('admin_save_question', { p_question: question })
                                    ).then(function () {
                                        done += 1;
                                        report({ done: done, total: total });
                                    });
                                });
                            });

                            chunkRows(cards, 40).forEach(function (rows) {
                                chain = chain.then(function () {
                                    return guard(
                                        client.from('flashcards').upsert(rows, { onConflict: 'page_slug,card_key' })
                                    ).then(function () {
                                        done += rows.length;
                                        report({ done: done, total: total });
                                    });
                                });
                            });

                            chunkRows(terms, 40).forEach(function (rows) {
                                chain = chain.then(function () {
                                    return guard(
                                        client.from('glossary').upsert(rows, { onConflict: 'term_en' })
                                    ).then(function () {
                                        done += rows.length;
                                        report({ done: done, total: total });
                                    });
                                });
                            });

                            return chain.then(function () {
                                glossaryCache = null;
                                audit(
                                    'study.imported',
                                    'supabase',
                                    `وارد کردن ${questions.length} سؤال، ${cards.length} فلش‌کارت، ${terms.length} واژه`
                                );
                                return {
                                    ok: true,
                                    questions: questions.length,
                                    flashcards: cards.length,
                                    glossary: terms.length,
                                    message:
                                        'بستهٔ یادگیری وارد شد: ' +
                                        questions.length +
                                        ' سؤال، ' +
                                        cards.length +
                                        ' فلش‌کارت، ' +
                                        terms.length +
                                        ' واژه.',
                                };
                            });
                        });
                },
            },
        };

        /* ---------- سازگاری با فراخوانی‌های قدیمی ---------- */
        api.request = function () {
            return Promise.reject(
                err('NOT_SUPPORTED', 'این درخواست در حالت Supabase پشتیبانی نمی‌شود؛ از متدهای اختصاصی استفاده کن.', 400)
            );
        };
        api.get = api.request;
        api.post = api.request;
        api.patch = api.request;
        api.put = api.request;
        api.del = api.request;
        api.refresh = function () {
            return api.auth.me();
        };

        /* ---------- راه‌اندازی اولیه ---------- */
        client.auth
            .init()
            .then(function () {
                return loadUser();
            })
            .catch(function (e) {
                if (window.console) console.error('[charcot] راه‌اندازی Supabase:', e && e.message);
                api._setUser(null);
            })
            .then(function () {
                if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', api._emit);
                else api._emit();
            });

        void currentAuthUser;
        return api;
    }

    /* ============================================================
       ۲) پیاده‌سازی بک‌اند Node (REST) — همان نسخهٔ قبلی
       ============================================================ */
    function buildRestApi() {
        var api = createApiShell();
        api.capabilities = {
            mode: 'node',
            serverRender: true,
            sessions: true,
            tempPassword: true,
            passwordResetEmail: false,
            resetQueue: true,
            reindex: true,
            sync: true,
            import: false,
            export: true,
            userDelete: true,
            study: false,
            engage: false,
        };

        var API_BASE = String(window.CHARCOT_API_BASE || '').replace(/\/+$/, '');

        function CharcotError(message, code, status, fields) {
            var e = new Error(message);
            e.name = 'CharcotError';
            e.code = code || 'ERROR';
            e.status = status || 0;
            e.fields = fields || null;
            return e;
        }

        function request(method, path, body) {
            var opts = {
                method: method,
                credentials: 'include',
                headers: { Accept: 'application/json' },
            };
            if (body !== undefined && body !== null) {
                opts.headers['Content-Type'] = 'application/json';
                opts.body = JSON.stringify(body);
            }
            if (method !== 'GET' && method !== 'HEAD') opts.headers['X-Charcot'] = '1';

            return fetch(API_BASE + path, opts)
                .then(function (res) {
                    return res.text().then(function (text) {
                        var data = null;
                        if (text) {
                            try {
                                data = JSON.parse(text);
                            } catch (e) {
                                data = null;
                            }
                        }
                        if (res.ok) return data;
                        var info = (data && data.error) || {};
                        var message = info.message;
                        if (!message) {
                            message = data
                                ? 'خطای سرور (' + res.status + ')'
                                : 'سرور سایت در دسترس نیست؛ اگر سایت روی GitHub Pages منتشر شده، ورود و پنل‌ها فقط با اجرای بک‌اند کار می‌کنند.';
                        }
                        var error = CharcotError(
                            message,
                            info.code || (data ? 'SERVER_ERROR' : 'SERVER_UNAVAILABLE'),
                            res.status,
                            info.fields || null
                        );
                        if (res.status === 401 && path.indexOf('/api/auth/me') === -1) api._setUser(null);
                        throw error;
                    });
                })
                .catch(function (e) {
                    if (e && e.name === 'CharcotError') throw e;
                    console.error('[charcot] خطای شبکه:', e);
                    throw CharcotError(
                        'ارتباط با سرور برقرار نشد. اتصال اینترنت یا آدرس سرور را بررسی کن و صفحه را دوباره باز کن.',
                        'NETWORK',
                        0,
                        null
                    );
                });
        }

        function query(params) {
            var parts = [];
            Object.keys(params || {}).forEach(function (key) {
                var value = params[key];
                if (value === undefined || value === null || value === '') return;
                parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
            });
            return parts.length ? '?' + parts.join('&') : '';
        }

        api.request = request;
        api.get = function (path) {
            return request('GET', path);
        };
        api.post = function (path, body) {
            return request('POST', path, body || {});
        };
        api.patch = function (path, body) {
            return request('PATCH', path, body || {});
        };
        api.put = function (path, body) {
            return request('PUT', path, body || {});
        };
        api.del = function (path, body) {
            return request('DELETE', path, body);
        };

        api.refresh = function () {
            return api.auth.me();
        };

        api.auth = {
            me: function () {
                return request('GET', '/api/auth/me')
                    .then(function (data) {
                        return api._setUser(data && data.user ? data.user : null);
                    })
                    .catch(function (e) {
                        if (e.status === 401) return api._setUser(null);
                        throw e;
                    });
            },
            login: function (identifier, password, options) {
                var body = { identifier: identifier, password: password };
                if (options && options.adminOnly) body.adminOnly = true;
                return request('POST', '/api/auth/login', body).then(function (data) {
                    return api._setUser(data && data.user ? data.user : null);
                });
            },
            logout: function () {
                return request('POST', '/api/auth/logout', {}).then(function () {
                    return api._setUser(null);
                });
            },
            register: function (form) {
                return request('POST', '/api/auth/register', form).then(function (data) {
                    return api._setUser(data && data.user ? data.user : null);
                });
            },
            forgot: function (identifier) {
                return request('POST', '/api/auth/forgot', { identifier: identifier });
            },
            reset: function (token, password, confirm) {
                return request('POST', '/api/auth/reset', {
                    token: token,
                    newPassword: password,
                    confirmPassword: confirm === undefined ? password : confirm,
                });
            },
            changePassword: function (currentPassword, newPassword, confirmPassword) {
                return request('POST', '/api/auth/change-password', {
                    currentPassword: currentPassword,
                    newPassword: newPassword,
                    confirmPassword: confirmPassword === undefined ? newPassword : confirmPassword,
                });
            },
        };

        api.member = {
            profile: function () {
                return request('GET', '/api/me');
            },
            updateProfile: function (patch) {
                return request('PATCH', '/api/me', patch).then(function (data) {
                    if (data && data.user) api._setUser(data.user);
                    return data;
                });
            },
            addBookmark: function (bookmark) {
                return request('POST', '/api/me/bookmarks', bookmark);
            },
            removeBookmark: function (pageSlug, itemKey) {
                return request('DELETE', '/api/me/bookmarks' + query({ page_slug: pageSlug, item_key: itemKey }));
            },
            revokeSession: function (id) {
                return request('POST', '/api/me/sessions/revoke', { id: id });
            },
            revokeAllSessions: function () {
                return request('POST', '/api/me/sessions/revoke-all', {});
            },
            deleteAccount: function (password) {
                return request('DELETE', '/api/me', { password: password }).then(function (data) {
                    api._setUser(null);
                    return data;
                });
            },
        };

        api.site = {
            settings: function () {
                return request('GET', '/api/site');
            },
            content: function (pageSlug) {
                return request('GET', '/api/content' + query({ page: pageSlug }));
            },
            patchSearchIndex: function (index) {
                return Promise.resolve(index);
            },
        };

        api.admin = {
            overview: function () {
                return request('GET', '/api/admin/overview');
            },
            pages: function () {
                return request('GET', '/api/admin/pages');
            },
            updatePage: function (slug, patch) {
                return request('PATCH', '/api/admin/pages/' + encodeURIComponent(slug), patch);
            },
            items: function (pageSlug) {
                return request('GET', '/api/admin/items' + query({ page: pageSlug }));
            },
            createItem: function (item) {
                return request('POST', '/api/admin/items', item);
            },
            updateItem: function (id, patch) {
                return request('PATCH', '/api/admin/items/' + encodeURIComponent(id), patch);
            },
            deleteItem: function (id) {
                return request('DELETE', '/api/admin/items/' + encodeURIComponent(id), {});
            },
            restoreItem: function (id) {
                return request('POST', '/api/admin/items/' + encodeURIComponent(id) + '/restore', {});
            },
            moveItem: function (id, direction) {
                return request('POST', '/api/admin/items/' + encodeURIComponent(id) + '/move', { direction: direction });
            },
            reorder: function (pageSlug, order) {
                return request('POST', '/api/admin/items/reorder', { page_slug: pageSlug, order: order });
            },
            users: function (params) {
                return request('GET', '/api/admin/users' + query(params));
            },
            updateUser: function (id, patch) {
                return request('PATCH', '/api/admin/users/' + encodeURIComponent(id), patch);
            },
            resetUserPassword: function (id) {
                return request('POST', '/api/admin/users/' + encodeURIComponent(id) + '/reset-password', {});
            },
            sendPasswordReset: function (id) {
                return api.admin.resetUserPassword(id);
            },
            deleteUser: function (id) {
                return request('DELETE', '/api/admin/users/' + encodeURIComponent(id), {});
            },
            settings: function () {
                return request('GET', '/api/admin/settings');
            },
            saveSettings: function (settings) {
                return request('PUT', '/api/admin/settings', { settings: settings });
            },
            resetRequests: function () {
                return request('GET', '/api/admin/reset-requests');
            },
            approveReset: function (id) {
                return request('POST', '/api/admin/reset-requests/' + encodeURIComponent(id) + '/approve', {});
            },
            rejectReset: function (id) {
                return request('POST', '/api/admin/reset-requests/' + encodeURIComponent(id) + '/reject', {});
            },
            reindex: function () {
                return request('POST', '/api/admin/reindex', {});
            },
            sync: function () {
                return request('POST', '/api/admin/sync', {});
            },
            audit: function (limit) {
                return request('GET', '/api/admin/audit' + query({ limit: limit }));
            },
            export: function () {
                return request('GET', '/api/admin/export');
            },
            importContent: function () {
                return Promise.reject(
                    CharcotError(
                        'در حالت بک‌اند Node، محتوا از فایل‌های HTML سایت خوانده می‌شود و نیازی به وارد کردن نیست.',
                        'NOT_SUPPORTED',
                        400
                    )
                );
            },
        };

        /* ---------- وضعیت اولیهٔ نشست ---------- */
        api.auth
            .me()
            .catch(function () {
                api._setUser(null);
            })
            .then(function () {
                if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', api._emit);
                else api._emit();
            });

        return api;
    }

    /* ============================================================
       ۳) انتخاب حالت
       ============================================================ */
    if (useSupabase) {
        try {
            var sbClient = window.SupabaseLite.createClient(SB_CONFIG.url, SB_CONFIG.anonKey);
            // اگر کاربر از لینک بازیابی رمز آمده باشد، js/auth.js باید فرم رمز جدید را باز کند
            if (sbClient.auth && sbClient.auth.recoveryEvent) window.__CHARCOT_RECOVERY__ = true;
            window.CharcotAPI = buildSupabaseApi(sbClient);
        } catch (e) {
            console.error('[charcot] راه‌اندازی Supabase ناموفق بود؛ حالت بک‌اند Node فعال می‌شود.', e);
            window.CharcotAPI = buildRestApi();
        }
    } else {
        window.CharcotAPI = buildRestApi();
    }
})();
