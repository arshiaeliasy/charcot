/* ============================================================
   شارکوت | Charcot - منطق پنل کاربری اعضا
   js/panel.js
   ------------------------------------------------------------
   - وانیلا ES5-پسند، بدون هیچ وابستگی بیرونی.
   - وابسته به: js/main.js (window.showToast) و
     js/charcot-api.js (window.CharcotAPI — واسط ثابت).
   - تمام متنهای رابط فارسی و RTL هستند.
   ============================================================ */
(function () {
    'use strict';

    /* ----------------------------------------------------------
       ۰) ثابتهای عمومی
       ---------------------------------------------------------- */
    var VIEWS = ['overview', 'profile', 'password', 'bookmarks', 'security'];
    var DEFAULT_VIEW = 'overview';
    var USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/;
    var PHONE_RE = /^09[0-9]{9}$/;
    var MIN_PASSWORD = 8;

    /* ----------------------------------------------------------
       ۱) وضعیت داخلی
       ---------------------------------------------------------- */
    var state = {
        user: null,          // کاربر جاری یا null
        bookmarks: [],
        sessions: [],
        view: DEFAULT_VIEW,
        loaded: false,       // آیا دادههای پنل یکبار گرفته شده است
        busy: false,         // عملیات در جریان (جلوگیری از کلیک دوباره)
        lastFocused: null,   // عنصر دارای فوکوس پیش از باز شدن مودال
        announcement: '',    // پیام اختیاری سایت (اگر سرور بدهد)
        announcementWarn: false
    };

    /* ----------------------------------------------------------
       ۲) ابزارهای کوچک DOM
       ---------------------------------------------------------- */
    function $(id) { return document.getElementById(id); }

    function show(el, visible) {
        if (!el) return;
        if (visible) {
            el.hidden = false;
            el.removeAttribute('hidden');
        } else {
            el.hidden = true;
            el.setAttribute('hidden', 'hidden');
        }
    }

    function setText(el, value) {
        if (el) el.textContent = value === undefined || value === null ? '' : String(value);
    }

    function on(el, type, handler) {
        if (el) el.addEventListener(type, handler);
    }

    function toast(message, type) {
        if (typeof window.showToast === 'function') {
            window.showToast(message, type || 'info');
        }
    }

    /* تبدیل ارقام فارسی/عربی به لاتین (ورودی کاربر) */
    function toLatinDigits(value) {
        return String(value || '')
            .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
            .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); });
    }

    var FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

    function toFaDigits(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/[0-9]/g, function (d) { return FA_DIGITS[Number(d)]; });
    }

    /* ----------------------------------------------------------
       ۳) تاریخ و ساعت (تقویم هجری شمسی)
       ---------------------------------------------------------- */
    function parseDate(value) {
        if (!value) return null;
        if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
        if (typeof value === 'number') {
            var fromNumber = new Date(value);
            return isNaN(fromNumber.getTime()) ? null : fromNumber;
        }
        var text = String(value);
        // اگر رشته بدون منطقهٔ زمانی باشد، مرورگر آن را UTC فرض نکند
        var hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(text);
        var date = new Date(hasZone ? text : text.replace(' ', 'T'));
        if (isNaN(date.getTime())) date = new Date(text);
        return isNaN(date.getTime()) ? null : date;
    }

    function formatDate(value) {
        var date = parseDate(value);
        if (!date) return '—';
        try {
            return new Intl.DateTimeFormat('fa-IR', {
                year: 'numeric', month: 'long', day: 'numeric'
            }).format(date);
        } catch (e) {
            return toFaDigits(date.getFullYear() + '/' +
                (date.getMonth() + 1) + '/' + date.getDate());
        }
    }

    function formatDateTime(value) {
        var date = parseDate(value);
        if (!date) return '—';
        try {
            return new Intl.DateTimeFormat('fa-IR', {
                year: 'numeric', month: 'long', day: 'numeric',
                hour: '2-digit', minute: '2-digit'
            }).format(date);
        } catch (e) {
            return formatDate(date);
        }
    }

    /* ----------------------------------------------------------
       ۴) خطاها
       ---------------------------------------------------------- */
    var NETWORK_MESSAGE = 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کن و دوباره تلاش کن.';
    var UNKNOWN_MESSAGE = 'خطای غیرمنتظرهای رخ داد. لطفاً دوباره تلاش کن.';

    function normalizeError(error) {
        if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) {
            if (!error.code) error.code = 'UNKNOWN';
            return error;
        }
        var fallback = new Error(UNKNOWN_MESSAGE);
        fallback.code = 'NETWORK';
        fallback.status = 0;
        return fallback;
    }

    function isUnauthenticated(error) {
        return !!error && (error.code === 'UNAUTHENTICATED' || error.status === 401);
    }

    /* پیام خطای سرور را نمایش بده و در صورت وجود، فیلدها را علامت بزن */
    function toastError(error, prefix) {
        var message = (error && error.message) ? error.message : UNKNOWN_MESSAGE;
        toast(prefix ? prefix + ' ' + message : message, 'error');
    }

    /* ----------------------------------------------------------
       ۵) وضعیتهای سراسری صفحه (بارگذاری/مهمان/خطا/داشبورد)
       ---------------------------------------------------------- */
    function hideAllViews() {
        show($('viewLoading'), false);
        show($('viewGate'), false);
        for (var i = 0; i < VIEWS.length; i++) show($('view' + cap(VIEWS[i])), false);
    }

    function cap(text) {
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function setChrome(visible) {
        show($('dashTabs'), visible);
        show($('dtUser'), visible);
        show($('logoutBtn'), visible);
    }

    function showLoading() {
        hideAllViews();
        show($('viewLoading'), true);
    }

    /**
     * کارت وضعیت سراسری.
     * mode: 'guest' | 'error' | 'library'
     */
    function showGate(mode, message) {
        hideAllViews();
        setChrome(false);
        var title = $('gateTitle');
        var text = $('gateText');
        var errorBox = $('gateError');
        var actions = $('gateActions');
        var retry = $('retryBtn');

        show(errorBox, false);
        setText(errorBox, '');
        show(actions, true);
        show(retry, false);

        if (mode === 'library') {
            setText(title, 'پنل کاربری در دسترس نیست');
            setText(text, 'کتابخانهٔ ارتباط با سرور بارگذاری نشد. این حالت معمولاً با یک بار تازهسازی صفحه برطرف میشود. اگر تکرار شد، بعداً سر بزن.');
            show(actions, false);
            show(retry, true);
        } else if (mode === 'error') {
            setText(title, 'اطلاعات حساب بارگذاری نشد');
            setText(text, 'برای دیدن پنل کاربری باید به سرور شارکوت وصل شویم. اتصال اینترنت را بررسی کن و دوباره تلاش کن.');
            setText(errorBox, message || NETWORK_MESSAGE);
            show(errorBox, true);
            show(retry, true);
        } else {
            setText(title, 'برای دیدن پنل کاربری وارد شوید');
            setText(text, 'این صفحه فقط برای اعضای شارکوت است. برای مشاهدهٔ پروفایل، نشانشدهها و مدیریت امنیت حساب، ابتدا وارد شو یا در چند ثانیه عضو شو.');
            show(actions, true);
        }
        // اعلان اختیاری سایت مستقل از وضعیت ورود نمایش داده میشود
        syncAnnouncement();
    }

    /* ----------------------------------------------------------
       ۶) تبها و مسیریابی با hash
       ---------------------------------------------------------- */
    function isValidView(name) {
        return VIEWS.indexOf(name) !== -1;
    }

    function viewFromHash() {
        var raw = (window.location.hash || '').replace(/^#/, '');
        try { raw = decodeURIComponent(raw); } catch (e) { /* ignore */ }
        return isValidView(raw) ? raw : DEFAULT_VIEW;
    }

    function selectTab(view, focusPanel) {
        if (!isValidView(view)) view = DEFAULT_VIEW;
        state.view = view;

        for (var i = 0; i < VIEWS.length; i++) {
            var name = VIEWS[i];
            var tab = $('tab' + cap(name));
            var panel = $('view' + cap(name));
            var active = name === view;
            if (tab) {
                tab.classList.toggle('active', active);
                tab.setAttribute('aria-selected', active ? 'true' : 'false');
                tab.setAttribute('tabindex', active ? '0' : '-1');
            }
            if (panel) show(panel, active);
        }

        if (view === 'overview') renderOverview();
        if (view === 'profile') renderProfile();
        if (view === 'bookmarks') renderBookmarks();
        if (view === 'security') renderSessions();

        if (focusPanel) {
            var current = $('view' + cap(view));
            if (current && current.focus) {
                try { current.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
            }
        }
    }

    function initTabs() {
        var tabs = document.querySelectorAll('.dash-tab');
        for (var i = 0; i < tabs.length; i++) {
            (function (tab) {
                on(tab, 'click', function () {
                    var view = tab.getAttribute('data-view') || DEFAULT_VIEW;
                    if (window.location.hash !== '#' + view) {
                        window.location.hash = view;   // hashchange بقیه کار را میکند
                    } else {
                        selectTab(view, false);
                    }
                });
                on(tab, 'keydown', function (event) {
                    var list = Array.prototype.slice.call(document.querySelectorAll('.dash-tab'));
                    var index = list.indexOf(tab);
                    var next = null;
                    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                        // در RTL حرکت «راست» یعنی تب قبلی
                        var step = event.key === 'ArrowRight' ? -1 : 1;
                        next = list[(index + step + list.length) % list.length];
                    } else if (event.key === 'Home') {
                        next = list[0];
                    } else if (event.key === 'End') {
                        next = list[list.length - 1];
                    }
                    if (next) {
                        event.preventDefault();
                        next.focus();
                        var view = next.getAttribute('data-view') || DEFAULT_VIEW;
                        if (window.location.hash !== '#' + view) window.location.hash = view;
                        else selectTab(view, false);
                    }
                });
            })(tabs[i]);
        }
        on(window, 'hashchange', function () {
            selectTab(viewFromHash(), true);
        });
    }

    /* ----------------------------------------------------------
       ۷) خطاهای درونپنل + تلاش دوباره
       ---------------------------------------------------------- */
    var panelErrors = {
        profile: 'profileError',
        password: 'passwordError',
        bookmarks: 'bookmarksError',
        security: 'securityError'
    };
    var activeRetry = null;

    function clearPanelError(view) {
        var el = $(panelErrors[view]);
        if (el) {
            setText(el, '');
            show(el, false);
        }
    }

    function clearAllPanelErrors() {
        for (var key in panelErrors) {
            if (Object.prototype.hasOwnProperty.call(panelErrors, key)) clearPanelError(key);
        }
    }

    function showPanelError(view, message, retry) {
        var el = $(panelErrors[view]);
        if (!el) { toast(message, 'error'); return; }
        el.textContent = '';
        var text = document.createElement('span');
        text.textContent = message;
        el.appendChild(text);
        if (typeof retry === 'function') {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-ghost btn-sm';
            btn.textContent = 'تلاش دوباره';
            btn.addEventListener('click', function () {
                clearPanelError(view);
                retry();
            });
            el.appendChild(btn);
        }
        show(el, true);
        activeRetry = { view: view, fn: retry };
    }

    /* ----------------------------------------------------------
       ۸) موفقیت/خطای فرمهای پروفایل و رمز عبور
       ---------------------------------------------------------- */
    var PROFILE_FIELDS = [
        { input: 'pfFullname', error: 'errFullname' },
        { input: 'pfUsername', error: 'errUsername' },
        { input: 'pfPhone', error: 'errPhone' },
        { input: 'pfUniversity', error: 'errUniversity' }
    ];

    function clearFields(fields) {
        for (var i = 0; i < fields.length; i++) {
            var input = $(fields[i].input);
            var error = $(fields[i].error);
            if (input) input.removeAttribute('aria-invalid');
            if (error) {
                setText(error, '');
                show(error, false);
            }
        }
    }

    function setFieldError(input, errorId, message) {
        if (input) input.setAttribute('aria-invalid', 'true');
        var box = $(errorId);
        if (box) {
            setText(box, message);
            show(box, true);
        }
    }

    /* تنها فیلدهای مورد اشاره در error.fields را علامت بزن */
    function applyServerFields(view, fields, map) {
        if (!fields) return false;
        var used = false;
        for (var key in fields) {
            if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
            var target = map[key];
            if (!target) continue;
            setFieldError($(target.input), target.error, fields[key]);
            used = true;
        }
        if (used) clearPanelError(view);
        return used;
    }

    function showFormAlert(id, message) {
        var el = $(id);
        if (!el) return;
        setText(el, message);
        show(el, true);
    }

    function hideFormAlert(id) {
        var el = $(id);
        if (el) {
            setText(el, '');
            show(el, false);
        }
    }

    /* ----------------------------------------------------------
       ۹) نمای کلی
       ---------------------------------------------------------- */
    function initialsOf(user) {
        var source = (user && (user.fullname || user.username)) || '?';
        var parts = String(source).trim().split(/\s+/);
        var out = '';
        for (var i = 0; i < parts.length && out.length < 2; i++) {
            if (parts[i].charAt(0)) out += parts[i].charAt(0);
        }
        return out || '؟';
    }

    function firstName(user) {
        var source = (user && (user.fullname || user.username)) || 'کاربر شارکوت';
        return String(source).trim().split(/\s+/)[0];
    }

    function renderOverview() {
        var user = state.user;
        if (!user) return;
        setText($('dtAvatar'), initialsOf(user));
        setText($('dtUserName'), user.fullname || user.username || 'کاربر شارکوت');
        setText($('welcomeLine'), firstName(user) + ' عزیز، خوش آمدی! 👋');
        setText($('statJoined'), formatDate(user.created_at));
        setText($('statLastLogin'), user.last_login_at ? formatDateTime(user.last_login_at) : 'اولین ورود');
        setText($('statBookmarks'), toFaDigits(state.bookmarks.length));
    }

    /* ----------------------------------------------------------
       ۱۰) پروفایل
       ---------------------------------------------------------- */
    function renderProfile() {
        var user = state.user;
        if (!user) return;
        clearFields(PROFILE_FIELDS);
        var fullname = $('pfFullname');
        var username = $('pfUsername');
        var phone = $('pfPhone');
        var university = $('pfUniversity');
        var email = $('pfEmail');
        if (fullname) fullname.value = user.fullname || '';
        if (username) username.value = user.username || '';
        if (phone) phone.value = toLatinDigits(user.phone || '');
        if (university) university.value = user.university || '';
        if (email) email.value = user.email || '';
    }

    function validateProfile() {
        clearFields(PROFILE_FIELDS);
        var fullname = $('pfFullname');
        var username = $('pfUsername');
        var phone = $('pfPhone');
        var university = $('pfUniversity');
        var ok = true;

        var fullnameValue = (fullname && fullname.value || '').trim();
        var usernameValue = (username && username.value || '').trim();
        var phoneValue = toLatinDigits((phone && phone.value || '').trim());
        var universityValue = (university && university.value || '').trim();

        if (fullnameValue.length < 3) {
            setFieldError(fullname, 'errFullname', 'نام و نام خانوادگی را کامل بنویس (حداقل ۳ حرف).');
            ok = false;
        }
        if (!USERNAME_RE.test(usernameValue)) {
            setFieldError(username, 'errUsername', 'نام کاربری باید ۳ تا ۳۰ کاراکتر لاتین، عدد، نقطه، خط تیره یا زیرخط باشد.');
            ok = false;
        }
        if (!PHONE_RE.test(phoneValue)) {
            setFieldError(phone, 'errPhone', 'شمارهٔ همراه باید ۱۱ رقم و با ۰۹ شروع شود؛ نمونه: ۰۹۱۲۳۴۵۶۷۸۹.');
            ok = false;
        }
        if (universityValue.length > 120) {
            setFieldError(university, 'errUniversity', 'نام دانشگاه حداکثر ۱۲۰ کاراکتر باشد.');
            ok = false;
        }

        if (!ok) {
            showFormAlert('profileError', 'چند مورد را درست کن و دوباره ذخیره کن.');
            var firstInvalid = document.querySelector('#profileForm [aria-invalid="true"]');
            if (firstInvalid && firstInvalid.focus) firstInvalid.focus();
            return null;
        }

        hideFormAlert('profileError');
        // مقدار پاکسازیشده را به کاربر برگردان تا همان چیزی که فرستاده میشود را ببیند
        if (phone) phone.value = phoneValue;
        return {
            fullname: fullnameValue,
            username: usernameValue,
            phone: phoneValue,
            university: universityValue
        };
    }

    function submitProfile(event) {
        if (event) event.preventDefault();
        var payload = validateProfile();
        if (!payload) return;

        var button = $('profileSubmit');
        setBusy(button, true, 'در حال ذخیره…');
        hideFormAlert('profileSuccess');
        api.member.updateProfile(payload).then(function (result) {
            if (result && result.user) state.user = result.user;
            else {
                state.user.fullname = payload.fullname;
                state.user.username = payload.username;
                state.user.phone = payload.phone;
                state.user.university = payload.university;
            }
            renderProfile();
            renderOverview();
            renderBookmarks();
            renderSessions();
            toast('تغییرات پروفایل ذخیره شد.', 'success');
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            var map = {
                fullname: { input: 'pfFullname', error: 'errFullname' },
                username: { input: 'pfUsername', error: 'errUsername' },
                phone: { input: 'pfPhone', error: 'errPhone' },
                university: { input: 'pfUniversity', error: 'errUniversity' }
            };
            if (!applyServerFields('profile', error.fields, map)) toastError(error);
        }).then(function () {
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۱) رمز عبور
       ---------------------------------------------------------- */
    function setBusy(button, busy, busyText) {
        if (!button) return;
        if (busy) {
            if (!button.getAttribute('data-label')) {
                button.setAttribute('data-label', button.textContent);
            }
            button.disabled = true;
            button.classList.add('is-busy');
            button.setAttribute('aria-busy', 'true');
            if (busyText) button.textContent = busyText;
        } else {
            var label = button.getAttribute('data-label');
            button.disabled = false;
            button.classList.remove('is-busy');
            button.removeAttribute('aria-busy');
            if (label) button.textContent = label;
        }
    }

    function clearPasswordForm() {
        var fields = [
            { input: 'pwCurrent', error: 'errCurrent' },
            { input: 'pwNew', error: 'errNew' },
            { input: 'pwRepeat', error: 'errRepeat' }
        ];
        clearFields(fields);
        var values = ['pwCurrent', 'pwNew', 'pwRepeat'];
        for (var i = 0; i < values.length; i++) {
            var input = $(values[i]);
            if (input) input.value = '';
        }
    }

    function submitPassword(event) {
        if (event) event.preventDefault();
        var fields = [
            { input: 'pwCurrent', error: 'errCurrent' },
            { input: 'pwNew', error: 'errNew' },
            { input: 'pwRepeat', error: 'errRepeat' }
        ];
        clearFields(fields);
        clearPanelError('password');

        var current = $('pwCurrent');
        var next = $('pwNew');
        var repeat = $('pwRepeat');
        var currentValue = current ? current.value : '';
        var nextValue = next ? next.value : '';
        var repeatValue = repeat ? repeat.value : '';
        var ok = true;

        if (!currentValue) {
            setFieldError(current, 'errCurrent', 'رمز عبور فعلی را وارد کن.');
            ok = false;
        }
        if (nextValue.length < MIN_PASSWORD) {
            setFieldError(next, 'errNew', 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد.');
            ok = false;
        } else if (nextValue === currentValue) {
            setFieldError(next, 'errNew', 'رمز عبور جدید باید با رمز فعلی متفاوت باشد.');
            ok = false;
        }
        if (repeatValue !== nextValue || !repeatValue) {
            setFieldError(repeat, 'errRepeat', 'تکرار رمز عبور با رمز جدید یکسان نیست.');
            ok = false;
        }
        if (!ok) {
            var firstInvalid = document.querySelector('#passwordForm [aria-invalid="true"]');
            if (firstInvalid && firstInvalid.focus) firstInvalid.focus();
            return;
        }

        var button = $('passwordSubmit');
        setBusy(button, true, 'در حال ذخیره…');
        api.auth.changePassword(currentValue, nextValue).then(function () {
            clearPasswordForm();
            toast('رمز عبور با موفقیت تغییر کرد. نشستهای دیگر همچنان باز هستند؛ برای خروج دستگاههای دیگر به تب «امنیت» برو.', 'success');
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            var map = {
                currentPassword: { input: 'pwCurrent', error: 'errCurrent' },
                current_password: { input: 'pwCurrent', error: 'errCurrent' },
                newPassword: { input: 'pwNew', error: 'errNew' },
                new_password: { input: 'pwNew', error: 'errNew' }
            };
            if (!applyServerFields('password', error.fields, map)) toastError(error);
        }).then(function () {
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۲) نشانشدهها
       ---------------------------------------------------------- */
    function renderBookmarks() {
        var list = $('bookmarksList');
        if (!list) return;
        list.textContent = '';
        setText($('bookmarksCount'), state.bookmarks.length
            ? toFaDigits(state.bookmarks.length) + ' مورد ذخیرهشده'
            : '');

        if (!state.bookmarks.length) {
            var empty = document.createElement('p');
            empty.className = 'empty-state';
            empty.textContent = 'هنوز چیزی نشان نکردهای — در صفحهٔ درسها روی «ذخیره» بزن.';
            list.appendChild(empty);
            return;
        }

        var ul = document.createElement('ul');
        ul.className = 'bk-list';

        state.bookmarks.forEach(function (bookmark) {
            var item = document.createElement('li');
            item.className = 'bk-item';

            var main = document.createElement('span');
            main.className = 'bk-main';

            var link = document.createElement('a');
            link.className = 'bk-title';
            link.href = buildBookmarkHref(bookmark);
            link.textContent = bookmark.title || bookmark.item_key || 'مطلب نشانشده';
            main.appendChild(link);

            var page = document.createElement('span');
            page.className = 'bk-page';
            var pageLabel = bookmark.page_title || bookmark.page_slug || '';
            var dateLabel = bookmark.created_at ? ' • ذخیره در ' + formatDate(bookmark.created_at) : '';
            page.textContent = 'از صفحهٔ ' + (pageLabel || 'نامشخص') + dateLabel;
            page.title = bookmark.page_slug || '';
            main.appendChild(page);

            var actions = document.createElement('span');
            actions.className = 'bk-actions';

            var remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-danger btn-sm';
            remove.textContent = 'حذف';
            remove.setAttribute('aria-label', 'حذف نشانشدهٔ ' + (bookmark.title || bookmark.item_key || ''));
            on(remove, 'click', function () { removeBookmark(bookmark, remove); });
            actions.appendChild(remove);

            item.appendChild(main);
            item.appendChild(actions);
            ul.appendChild(item);
        });

        list.appendChild(ul);
    }

    function buildBookmarkHref(bookmark) {
        var page = bookmark && bookmark.page_slug ? String(bookmark.page_slug) : '';
        var key = bookmark && bookmark.item_key ? String(bookmark.item_key) : '';
        if (!page) return 'index.html';
        return page + (key ? '#' + key : '');
    }

    function removeBookmark(bookmark, button) {
        if (state.busy) return;
        state.busy = true;
        setBusy(button, true, 'در حال حذف…');
        clearPanelError('bookmarks');
        api.member.removeBookmark(bookmark.page_slug, bookmark.item_key).then(function () {
            refreshMember().then(function () {
                renderBookmarks();
                renderOverview();
                toast('نشانشده حذف شد.', 'success');
            });
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            if (error.code === 'NOT_FOUND') {
                // از قبل حذف شده؛ فهرست را تازه کن
                return refreshMember().then(function () { renderBookmarks(); });
            }
            showPanelError('bookmarks', error.message, function () { removeBookmark(bookmark, button); });
            toastError(error);
        }).then(function () {
            state.busy = false;
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۳) امنیت — نشستهای فعال
       ---------------------------------------------------------- */
    function describeUserAgent(agent) {
        var ua = String(agent || '');
        if (!ua) return 'نامشخص';

        var browser = 'مرورگر ناشناس';
        var patterns = [
            { re: /Edg[A-Z]?\/([\d.]+)/, name: 'Edge' },
            { re: /OPR\/([\d.]+)/, name: 'Opera' },
            { re: /SamsungBrowser\/([\d.]+)/, name: 'Samsung Internet' },
            { re: /Firefox\/([\d.]+)/, name: 'Firefox' },
            { re: /Chrome\/([\d.]+)/, name: 'Chrome' },
            { re: /Version\/([\d.]+).*Safari/, name: 'Safari' },
            { re: /MSIE ([\d.]+)/, name: 'Internet Explorer' }
        ];
        for (var i = 0; i < patterns.length; i++) {
            var match = ua.match(patterns[i].re);
            if (match) {
                browser = patterns[i].name + ' ' + String(match[1]).split('.')[0];
                break;
            }
        }

        var os = '';
        if (/Windows NT/.test(ua)) os = 'ویندوز';
        else if (/Android/.test(ua)) os = 'اندروید';
        else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
        else if (/Mac OS X/.test(ua)) os = 'مک';
        else if (/Linux/.test(ua)) os = 'لینوکس';

        return os ? browser + ' — ' + os : browser;
    }

    function renderSessions() {
        var body = $('sessionsBody');
        if (!body) return;
        body.textContent = '';

        // حالت Supabase: فهرست دستگاه‌ها از سمت سرویس در دسترس نیست؛
        // به‌جایش امکان «خروج از همهٔ دستگاه‌های دیگر» داده می‌شود.
        var caps = (api && api.capabilities) || {};
        if (caps.sessions === false) {
            var noteRow = document.createElement('tr');
            var noteCell = document.createElement('td');
            noteCell.colSpan = 5;
            noteCell.className = 'empty-state';
            noteCell.textContent =
                'در این حالت فهرست دستگاه‌های فعال نمایش داده نمی‌شود. برای بستن نشست‌های دیگر، دکمهٔ زیر را بزن.';
            noteRow.appendChild(noteCell);
            body.appendChild(noteRow);

            var actionRow = document.createElement('tr');
            var actionCell = document.createElement('td');
            actionCell.colSpan = 5;
            var allBtn = document.createElement('button');
            allBtn.type = 'button';
            allBtn.className = 'btn btn-danger btn-sm';
            allBtn.textContent = 'خروج از همهٔ دستگاه‌های دیگر';
            on(allBtn, 'click', function () { revokeAllSessions(allBtn); });
            actionCell.appendChild(allBtn);
            actionRow.appendChild(actionCell);
            body.appendChild(actionRow);
            return;
        }

        if (!state.sessions.length) {
            var row = document.createElement('tr');
            var cell = document.createElement('td');
            cell.colSpan = 5;
            cell.className = 'empty-state';
            cell.textContent = 'نشست فعالی برای این حساب ثبت نشده است.';
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }

        state.sessions.forEach(function (session) {
            var tr = document.createElement('tr');
            tr.className = session.current ? 'row-current' : '';

            var date = document.createElement('td');
            date.textContent = formatDateTime(session.created_at);
            tr.appendChild(date);

            var ip = document.createElement('td');
            ip.textContent = session.ip || 'نامشخص';
            tr.appendChild(ip);

            var agent = document.createElement('td');
            agent.textContent = describeUserAgent(session.user_agent);
            agent.title = session.user_agent || '';
            tr.appendChild(agent);

            var status = document.createElement('td');
            var badge = document.createElement('span');
            if (session.current) {
                badge.className = 'badge badge-active';
                badge.textContent = 'نشست فعلی';
            } else {
                badge.className = 'badge badge-static';
                badge.textContent = 'فعال';
            }
            status.appendChild(badge);
            tr.appendChild(status);

            var actions = document.createElement('td');
            if (session.current) {
                var currentNote = document.createElement('span');
                currentNote.className = 'muted';
                currentNote.textContent = 'همین دستگاه';
                actions.appendChild(currentNote);
            } else {
                var revoke = document.createElement('button');
                revoke.type = 'button';
                revoke.className = 'btn btn-danger btn-sm';
                revoke.textContent = 'خروج از این دستگاه';
                on(revoke, 'click', function () { revokeSession(session, revoke); });
                actions.appendChild(revoke);
            }
            tr.appendChild(actions);

            body.appendChild(tr);
        });
    }

    function revokeAllSessions(button) {
        if (state.busy) return;
        if (!window.confirm('همهٔ دستگاه‌های دیگر از حساب خارج شوند؟ روی این دستگاه همچنان وارد می‌مانی.')) return;
        state.busy = true;
        setBusy(button, true, 'در حال خروج…');
        clearPanelError('security');
        var call = api.member.revokeAllSessions
            ? api.member.revokeAllSessions()
            : Promise.reject(new Error('این امکان در دسترس نیست.'));
        call.then(function (res) {
            toast((res && res.message) || 'همهٔ دستگاه‌های دیگر خارج شدند.', 'success');
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            showPanelError('security', error.message, function () { revokeAllSessions(button); });
            toastError(error);
        }).then(function () {
            state.busy = false;
            setBusy(button, false);
        });
    }

    function revokeSession(session, button) {
        if (state.busy) return;
        var label = describeUserAgent(session.user_agent);
        var confirmed = window.confirm('نشست «' + label + '» بسته شود؟ برای ورود دوباره به رمز عبور نیاز داری.');
        if (!confirmed) return;

        state.busy = true;
        setBusy(button, true, 'در حال خروج…');
        clearPanelError('security');
        api.member.revokeSession(session.id).then(function () {
            return refreshMember();
        }).then(function () {
            renderSessions();
            toast('آن دستگاه از حساب خارج شد.', 'success');
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            showPanelError('security', error.message, function () { revokeSession(session, button); });
            toastError(error);
        }).then(function () {
            state.busy = false;
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۴) حذف حساب کاربری (مودال)
       ---------------------------------------------------------- */
    var deleteModal = null;

    function openDeleteModal() {
        deleteModal = $('deleteModal');
        if (!deleteModal) return;
        state.lastFocused = document.activeElement;
        hideFormAlert('deleteError');
        clearFields([{ input: 'deletePassword', error: 'errDeletePassword' }]);
        var password = $('deletePassword');
        var check = $('deleteConfirmCheck');
        if (password) password.value = '';
        if (check) check.checked = false;
        show(deleteModal, true);
        document.body.style.overflow = 'hidden';
        document.addEventListener('keydown', onModalKeydown);
        if (password) {
            try { password.focus(); } catch (e) { /* ignore */ }
        }
    }

    function closeDeleteModal() {
        var modal = $('deleteModal');
        if (!modal) return;
        show(modal, false);
        document.body.style.overflow = '';
        document.removeEventListener('keydown', onModalKeydown);
        if (state.lastFocused && state.lastFocused.focus) {
            try { state.lastFocused.focus(); } catch (e) { /* ignore */ }
        }
        state.lastFocused = null;
    }

    function onModalKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeDeleteModal();
            return;
        }
        if (event.key !== 'Tab') return;
        var modal = $('deleteModal');
        if (!modal) return;
        var focusables = modal.querySelectorAll('button, input, [href], select, textarea');
        var list = [];
        for (var i = 0; i < focusables.length; i++) {
            if (!focusables[i].disabled) list.push(focusables[i]);
        }
        if (!list.length) return;
        var first = list[0];
        var last = list[list.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    function confirmDeleteAccount() {
        if (state.busy) return;
        var password = $('deletePassword');
        var check = $('deleteConfirmCheck');
        var value = password ? password.value : '';
        clearFields([{ input: 'deletePassword', error: 'errDeletePassword' }]);
        hideFormAlert('deleteError');

        if (!value) {
            setFieldError(password, 'errDeletePassword', 'برای حذف حساب، رمز عبورت را وارد کن.');
            if (password) password.focus();
            return;
        }
        if (!check || !check.checked) {
            showFormAlert('deleteError', 'برای ادامه باید کادر تأیید را علامت بزنی.');
            return;
        }

        var button = $('deleteConfirmBtn');
        state.busy = true;
        setBusy(button, true, 'در حال حذف…');
        api.member.deleteAccount(value).then(function () {
            state.busy = false;
            closeDeleteModal();
            toast('حساب کاربریات حذف شد. هر وقت خواستی میتوانی دوباره عضو شوی.', 'success');
            state.user = null;
            state.bookmarks = [];
            state.sessions = [];
            state.loaded = false;
            if (window.location.hash && window.location.hash !== '#overview') {
                window.location.hash = 'overview';
            }
            showGate('guest');
            window.scrollTo(0, 0);
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            state.busy = false;
            if (isUnauthenticated(error)) {
                closeDeleteModal();
                goGuest();
                return;
            }
            var map = {
                password: { input: 'deletePassword', error: 'errDeletePassword' }
            };
            if (!applyServerFields('profile', error.fields, map)) {
                showFormAlert('deleteError', error.message);
            }
            toastError(error);
        }).then(function () {
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۵) بارگذاری دادهها
       ---------------------------------------------------------- */
    var api = null;

    function refreshMember() {
        return api.member.profile().then(function (data) {
            if (data && data.user) state.user = data.user;
            state.bookmarks = (data && data.bookmarks) || [];
            state.sessions = (data && data.sessions) || [];
            state.loaded = true;
        });
    }

    function renderAll() {
        setChrome(true);
        renderOverview();
        selectTab(viewFromHash(), false);
    }

    function goGuest() {
        state.user = null;
        state.bookmarks = [];
        state.sessions = [];
        state.loaded = false;
        clearAllPanelErrors();
        setChrome(false);
        showGate('guest');
    }

    function loadInitial() {
        if (!window.CharcotAPI) {
            showGate('library');
            return;
        }
        api = window.CharcotAPI;
        showLoading();
        api.member.profile().then(function (data) {
            if (!data || !data.user) { goGuest(); return; }
            state.user = data.user;
            state.bookmarks = data.bookmarks || [];
            state.sessions = data.sessions || [];
            state.loaded = true;
            renderAll();
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            if (isUnauthenticated(error)) { goGuest(); return; }
            showGate('error', error.message);
        });
    }

    /* ----------------------------------------------------------
       ۱۶) خروج از حساب
       ---------------------------------------------------------- */
    function logout() {
        var confirmed = window.confirm('از حساب کاربری خارج میشوی؟');
        if (!confirmed) return;
        var button = $('logoutBtn');
        setBusy(button, true, 'در حال خروج…');
        api.auth.logout().then(function () {
            toast('از حساب کاربری خارج شدی. به امید دیدار!', 'info');
            goGuest();
            if (window.location.hash && window.location.hash !== '#overview') {
                window.location.hash = 'overview';
            }
        }).catch(function (rawError) {
            var error = normalizeError(rawError);
            toastError(error);
        }).then(function () {
            setBusy(button, false);
        });
    }

    /* ----------------------------------------------------------
       ۱۷) اعلان اختیاری سایت
       ---------------------------------------------------------- */
    function syncAnnouncement() {
        var box = $('siteAnnounce');
        if (!box) return;
        if (!state.announcement) {
            show(box, false);
            return;
        }
        box.textContent = '📣 ' + state.announcement;
        box.className = 'site-announce' + (state.announcementWarn ? ' warn' : '');
        show(box, true);
    }

    function loadAnnouncement() {
        if (!api) return;
        api.get('/api/site').then(function (data) {
            var settings = (data && data.settings) || {};
            var message = settings.announcement || settings.announce || settings.notice || '';
            if (!message) return;
            state.announcement = String(message);
            state.announcementWarn = settings.announcement_type === 'warn';
            syncAnnouncement();
        }).catch(function () {
            // اعلان اختیاری است؛ خطای آن به کاربر نشان داده نمیشود
        });
    }

    /* ----------------------------------------------------------
       ۱۸) راهاندازی
       ---------------------------------------------------------- */
    function initForms() {
        on($('profileForm'), 'submit', submitProfile);
        on($('profileReset'), 'click', function () {
            hideFormAlert('profileError');
            hideFormAlert('profileSuccess');
            renderProfile();
        });
        on($('passwordForm'), 'submit', submitPassword);
        on($('passwordClear'), 'click', function () {
            clearPasswordForm();
            clearPanelError('password');
        });

        on($('deleteAccountBtn'), 'click', openDeleteModal);
        on($('deleteModalClose'), 'click', closeDeleteModal);
        on($('deleteCancel'), 'click', closeDeleteModal);
        on($('deleteConfirmBtn'), 'click', confirmDeleteAccount);
        var backdrop = $('deleteModal');
        on(backdrop, 'click', function (event) {
            if (event.target === backdrop) closeDeleteModal();
        });

        // پاک کردن خطای هر فیلد بهمحض اصلاح توسط کاربر
        var watched = ['pfFullname', 'pfUsername', 'pfPhone', 'pfUniversity', 'pwCurrent', 'pwNew', 'pwRepeat', 'deletePassword'];
        for (var i = 0; i < watched.length; i++) {
            (function (id) {
                var input = $(id);
                on(input, 'input', function () {
                    if (!input) return;
                    input.removeAttribute('aria-invalid');
                    var error = input.parentNode ? input.parentNode.querySelector('.field-error') : null;
                    if (error) {
                        setText(error, '');
                        show(error, false);
                    }
                });
            })(watched[i]);
        }

        on($('retryBtn'), 'click', function () {
            window.location.reload();
        });
        on($('logoutBtn'), 'click', logout);
    }

    function init() {
        if (!window.CharcotAPI) {
            showGate('library');
            return;
        }
        api = window.CharcotAPI;
        initTabs();
        initForms();
        loadInitial();
        loadAnnouncement();

        // همگامسازی با وضعیت احراز هویت (ورود/خروج در تبهای دیگر)
        if (typeof api.onUserChange === 'function') {
            api.onUserChange(function (user) {
                if (!user) {
                    if (state.user) goGuest();
                    return;
                }
                if (state.user && state.user.id === user.id && state.loaded) return;
                loadInitial();
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
