/* ============================================================
   شارکوت | Charcot — احراز هویت با بک‌اند اختصاصی سایت
   ------------------------------------------------------------
   برخلاف نسخهٔ قبلی (که مستقیم با Supabase حرف می‌زد)، همهٔ کارها از
   طریق API خودِ سایت انجام می‌شود:
     • ثبت‌نام عضو جدید  →  POST /api/auth/register
     • ورود (ایمیل یا نام کاربری)  →  POST /api/auth/login
     • درخواست بازیابی رمز  →  POST /api/auth/forgot
     • تعیین رمز جدید با لینک یک‌بارمصرف  →  POST /api/auth/reset
     • خروج  →  POST /api/auth/logout
   هر حساب ساخته‌شده از این مسیر فقط «عضو» است؛ نقش ادمین فقط از
   سمت سرور و برای مدیر سایت ساخته می‌شود.
   ============================================================ */
(function () {
    'use strict';

    var api = window.CharcotAPI;
    var recoveryToken = readRecoveryToken();

    var PANELS = {
        login: 'loginForm',
        register: 'registerForm',
        forgot: 'forgotPasswordForm',
        reset: 'resetPasswordForm',
        profile: 'userProfile',
    };

    /* ---------- ابزارها ---------- */
    function $(id) {
        return document.getElementById(id);
    }

    function val(id) {
        var el = $(id);
        return el ? el.value.trim() : '';
    }

    function toast(message, type) {
        if (typeof window.showToast === 'function') window.showToast(message, type || 'info');
    }

    function setText(id, text) {
        var el = $(id);
        if (el) el.textContent = text;
    }

    function setBusy(btn, busy, label) {
        if (!btn) return;
        if (busy) {
            if (!btn.dataset.label) btn.dataset.label = btn.textContent;
            btn.textContent = label || 'لطفاً صبر کنید...';
            btn.disabled = true;
            btn.setAttribute('aria-busy', 'true');
        } else {
            btn.textContent = btn.dataset.label || btn.textContent;
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
        }
    }

    function showNotice(message, kind) {
        var box = $('authNotice');
        if (!box) {
            toast(message, kind === 'error' ? 'error' : 'info');
            return;
        }
        box.textContent = message;
        box.className = 'auth-notice ' + (kind || 'info');
        box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    }

    function hideNotice() {
        var box = $('authNotice');
        if (box) box.className = 'auth-notice hidden';
    }

    /* ---------- نمایش پنل‌ها ---------- */
    function showPanel(name) {
        Object.keys(PANELS).forEach(function (key) {
            var el = $(PANELS[key]);
            if (el) el.classList.toggle('hidden', key !== name);
        });

        var tabs = $('authTabs');
        var showTabs = name === 'login' || name === 'register';
        if (tabs) tabs.classList.toggle('hidden', !showTabs);

        var tabLogin = $('tabLogin');
        var tabRegister = $('tabRegister');
        if (tabLogin && tabRegister) {
            tabLogin.classList.toggle('active', name === 'login');
            tabRegister.classList.toggle('active', name === 'register');
            tabLogin.setAttribute('aria-selected', String(name === 'login'));
            tabRegister.setAttribute('aria-selected', String(name === 'register'));
        }
    }

    /* ---------- خطاهای فیلدها ---------- */
    function clearFieldErrors(form) {
        if (!form) return;
        form.querySelectorAll('.field-error').forEach(function (el) {
            el.remove();
        });
        form.querySelectorAll('[aria-invalid="true"]').forEach(function (el) {
            el.removeAttribute('aria-invalid');
        });
    }

    function showFieldErrors(form, fields) {
        if (!form || !fields) return;
        Object.keys(fields).forEach(function (key) {
            var input = form.querySelector('[name="' + key + '"]');
            if (!input) return;
            input.setAttribute('aria-invalid', 'true');
            var error = document.createElement('div');
            error.className = 'field-error';
            error.setAttribute('role', 'alert');
            error.textContent = fields[key];
            if (input.parentNode) input.parentNode.appendChild(error);
        });
        var first = form.querySelector('[aria-invalid="true"]');
        if (first && typeof first.focus === 'function') first.focus();
    }

    function reportError(form, err) {
        var message = api ? api.errorMessage(err) : 'خطایی رخ داد.';
        if (err && err.fields) showFieldErrors(form, err.fields);
        if (err && err.code === 'NETWORK') {
            showNotice(message, 'error');
        } else {
            toast(message, 'error');
        }
    }

    /* ---------- لینک بازیابی رمز ----------
       دو حالت پشتیبانی می‌شود:
         • بک‌اند Node   →  #reset=TOKEN
         • Supabase      →  #access_token=...&type=recovery
                            (که window.__CHARCOT_RECOVERY__ را true می‌کند) */
    function readRecoveryToken() {
        if (window.__CHARCOT_RECOVERY__) return 'supabase';
        var hash = window.location.hash || '';
        var search = window.location.search || '';
        var match = hash.match(/reset=([^&]+)/) || search.match(/reset=([^&]+)/);
        return match ? decodeURIComponent(match[1]) : '';
    }

    function clearRecoveryToken() {
        recoveryToken = '';
        if (window.history && window.history.replaceState) {
            window.history.replaceState(null, '', window.location.pathname + window.location.search.replace(/[?&]reset=[^&]+/, ''));
        }
    }

    /* ---------- اعتبارسنجی سمت مرورگر ---------- */
    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    var USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/;
    var PHONE_RE = /^09\d{9}$/;

    function validateRegister(fields) {
        var errors = {};
        if (!fields.fullname || fields.fullname.length < 3) errors.fullname = 'نام و نام خانوادگی را کامل بنویس.';
        if (!USERNAME_RE.test(fields.username)) {
            errors.username = 'نام کاربری باید ۳ تا ۳۰ کاراکتر لاتین، رقم، نقطه، خط تیره یا زیرخط باشد.';
        }
        if (!EMAIL_RE.test(fields.email)) errors.email = 'ایمیل معتبر نیست (مثال: name@mail.com).';
        if (!PHONE_RE.test(fields.phone)) errors.phone = 'شمارهٔ موبایل باید ۱۱ رقم و با 09 شروع شود.';
        if (!fields.password || fields.password.length < 8) errors.password = 'رمز عبور باید حداقل ۸ کاراکتر باشد.';
        if (fields.password !== fields.password_confirm) errors.password_confirm = 'رمز عبور و تکرار آن یکسان نیستند.';
        return errors;
    }

    /* ---------- فرم‌ها ---------- */
    function onRegister(event) {
        event.preventDefault();
        if (!api) return;
        var form = event.currentTarget;
        var btn = $('regBtn');
        clearFieldErrors(form);

        var fields = {
            fullname: val('fullname'),
            username: val('username'),
            email: val('regEmail'),
            phone: val('phone'),
            university: val('university'),
            password: $('regPassword') ? $('regPassword').value : '',
            password_confirm: $('regConfirmPassword') ? $('regConfirmPassword').value : '',
        };
        var errors = validateRegister(fields);
        if (Object.keys(errors).length) {
            showFieldErrors(form, errors);
            toast('چند مورد از فرم را اصلاح کن.', 'error');
            return;
        }

        setBusy(btn, true, 'در حال ثبت‌نام...');
        api.auth
            .register(fields)
            .then(function (data) {
                if (data && data.needsConfirmation) {
                    // در Supabase ممکن است «تأیید ایمیل» روشن باشد
                    toast(data.message || 'ثبت‌نام انجام شد؛ لینک تأیید را از ایمیلت باز کن.', 'success');
                    if (form.reset) form.reset();
                    showPanel('login');
                    return;
                }
                toast('ثبت‌نام شما با موفقیت انجام شد! خوش آمدی 🎉', 'success');
                if (form.reset) form.reset();
                if (data && data.user) renderUser(data.user);
            })
            .catch(function (err) {
                reportError(form, err);
                if (err && err.code === 'ALREADY_REGISTERED') showPanel('login');
            })
            .then(function () {
                setBusy(btn, false);
            });
    }

    function onLogin(event) {
        event.preventDefault();
        if (!api) return;
        var form = event.currentTarget;
        var btn = $('loginBtn');
        clearFieldErrors(form);

        var identifier = val('loginEmail');
        var password = $('loginPassword') ? $('loginPassword').value : '';
        var errors = {};
        if (!identifier) errors.email = 'ایمیل یا نام کاربری را وارد کن.';
        if (!password) errors.password = 'رمز عبور را وارد کن.';
        if (Object.keys(errors).length) {
            showFieldErrors(form, errors);
            return;
        }

        setBusy(btn, true, 'در حال ورود...');
        api.auth
            .login(identifier, password)
            .then(function (user) {
                toast('ورود با موفقیت انجام شد!', 'success');
                if (form.reset) form.reset();
                renderUser(user);
            })
            .catch(function (err) {
                reportError(form, err);
            })
            .then(function () {
                setBusy(btn, false);
            });
    }

    function onForgot(event) {
        event.preventDefault();
        if (!api) return;
        var form = event.currentTarget;
        var btn = $('forgotBtn');
        clearFieldErrors(form);

        var identifier = val('forgotEmail');
        if (!identifier) {
            showFieldErrors(form, { email: 'ایمیل یا نام کاربری را وارد کن.' });
            return;
        }

        setBusy(btn, true, 'در حال ارسال...');
        api.auth
            .forgot(identifier)
            .then(function (data) {
                showNotice(
                    (data && data.message) ||
                        'اگر این حساب در سایت باشد، درخواست بازیابی ثبت شد. مدیر سایت لینک تعیین رمز را می‌فرستد.',
                    'success'
                );
                if (form.reset) form.reset();
                showPanel('login');
            })
            .catch(function (err) {
                reportError(form, err);
            })
            .then(function () {
                setBusy(btn, false);
            });
    }

    function onReset(event) {
        event.preventDefault();
        if (!api) return;
        var form = event.currentTarget;
        var btn = $('resetBtn');
        clearFieldErrors(form);

        var p1 = $('newPassword') ? $('newPassword').value : '';
        var p2 = $('newPassword2') ? $('newPassword2').value : '';
        var errors = {};
        if (!recoveryToken) errors.password = 'لینک بازیابی معتبر نیست؛ دوباره درخواست بده.';
        if (p1.length < 8) errors.password = 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد.';
        if (p1 !== p2) errors.password_confirm = 'رمز عبور و تکرار آن یکسان نیستند.';
        if (Object.keys(errors).length) {
            showFieldErrors(form, errors);
            return;
        }

        setBusy(btn, true, 'در حال ذخیره...');
        api.auth
            .reset(recoveryToken, p1, p2)
            .then(function (data) {
                toast((data && data.message) || 'رمز عبور جدید ثبت شد.', 'success');
                clearRecoveryToken();
                if (form.reset) form.reset();
                showPanel('login');
            })
            .catch(function (err) {
                reportError(form, err);
                if (err && (err.code === 'INVALID_TOKEN' || err.status === 400)) {
                    clearRecoveryToken();
                    showPanel('forgot');
                }
            })
            .then(function () {
                setBusy(btn, false);
            });
    }

    function onLogout() {
        if (!api) return;
        var btn = $('logoutBtn');
        setBusy(btn, true, 'در حال خروج...');
        api.auth
            .logout()
            .then(function () {
                toast('شما از حساب کاربری خارج شدید.', 'info');
                renderUser(null);
            })
            .catch(function (err) {
                reportError(null, err);
            })
            .then(function () {
                setBusy(btn, false);
            });
    }

    /* ---------- نمایش وضعیت کاربر ---------- */
    function renderUser(user) {
        var adminLink = $('adminLink');
        if (!user) {
            if (adminLink) adminLink.classList.add('hidden');
            showPanel(recoveryToken ? 'reset' : 'login');
            return;
        }
        setText('welcomeName', user.fullname || user.username || 'کاربر گرامی');
        var details = [];
        if (user.username) details.push('نام کاربری: ' + user.username);
        if (user.email) details.push('ایمیل: ' + user.email);
        if (user.university) details.push('دانشگاه: ' + user.university);
        details.push(user.role === 'admin' ? 'نقش: مدیر سایت' : 'نقش: عضو');
        setText('welcomeDetails', details.join(' • '));

        if (adminLink) adminLink.classList.toggle('hidden', user.role !== 'admin');
        showPanel('profile');
    }

    /* ---------- اتصال رویدادها ---------- */
    function bindUI() {
        var on = function (id, event, handler) {
            var el = $(id);
            if (el) el.addEventListener(event, handler);
        };

        on('tabLogin', 'click', function () {
            hideNotice();
            showPanel('login');
        });
        on('tabRegister', 'click', function () {
            hideNotice();
            showPanel('register');
        });
        on('forgotLink', 'click', function (e) {
            e.preventDefault();
            hideNotice();
            showPanel('forgot');
        });
        on('backToLoginLink', 'click', function (e) {
            e.preventDefault();
            hideNotice();
            showPanel('login');
        });
        on('backToLoginLink2', 'click', function (e) {
            e.preventDefault();
            clearRecoveryToken();
            hideNotice();
            showPanel('login');
        });
        on('logoutBtn', 'click', onLogout);

        on('loginForm', 'submit', onLogin);
        on('registerForm', 'submit', onRegister);
        on('forgotPasswordForm', 'submit', onForgot);
        on('resetPasswordForm', 'submit', onReset);
    }

    function disableForms(reason) {
        ['loginForm', 'registerForm', 'forgotPasswordForm', 'resetPasswordForm'].forEach(function (id) {
            var form = $(id);
            if (!form) return;
            form.querySelectorAll('input, button').forEach(function (el) {
                el.disabled = true;
            });
        });
        showNotice(reason, 'error');
    }

    /* ---------- راه‌اندازی ---------- */
    function init() {
        bindUI();

        if (!api) {
            disableForms('ارتباط با سرور سایت برقرار نشد؛ صفحه را دوباره باز کن. بقیهٔ سایت بدون مشکل کار می‌کند.');
            return;
        }

        // کلاینت برای اسکریپت‌های دیگر (مثل پنل کاربری) در دسترس می‌ماند
        window.charcotAuth = { api: api };

        api.onUserChange(function (user) {
            if (user) renderUser(user);
            else if (api.isLoaded) renderUser(null);
        });

        if (recoveryToken) {
            showPanel('reset');
            showNotice('رمز عبور جدیدت را وارد کن و ذخیره کن.', 'info');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
