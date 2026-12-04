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
    var VIEWS = ['overview', 'progress', 'review', 'quiz', 'cards', 'notes', 'profile', 'password', 'bookmarks', 'security'];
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
        if (view === 'progress') renderProgress();
        if (view === 'review') renderReview();
        if (view === 'quiz') renderQuiz();
        if (view === 'cards') renderCards();
        if (view === 'notes') renderNotes();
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

    /* ----------------------------------------------------------
       ۱۳) بستهٔ یادگیری: پیشرفت، آزمون، فلش‌کارت، یادداشت
       ---------------------------------------------------------- */
    var PAGE_LABELS = {
        'index.html': '🏠 صفحهٔ اصلی',
        'about-us.html': 'ℹ️ دربارهٔ پلتفرم',
        'pathophysiology.html': '🔬 فیزیوپاتولوژی',
        'basic-sciences.html': '🧬 علوم پایه',
        'pre-internship.html': '📝 پره‌انترنی',
        'externship.html': '🏥 استاجری',
        'internship.html': '🩺 اینترنی',
        'clinical-cases.html': '🧠 بانک کیس‌های بالینی',
        'clinical-notes.html': '📝 یادداشت‌های بالینی',
        'case-stroke.html': '🧠 کیس ۱ — سکتهٔ مغزی',
        'case-acs.html': '🧠 کیس ۲ — سندرم کرونری حاد',
        'case-sepsis.html': '🧠 کیس ۳ — سپسیس'
    };

    function studyApi() {
        if (!api || !api.study) return null;
        if (api.capabilities && api.capabilities.study === false) return null;
        return api.study;
    }

    function toFa(value) {
        var n = Number(value);
        if (isNaN(n)) return String(value === undefined || value === null ? '' : value);
        try {
            return n.toLocaleString('fa-IR');
        } catch (e) {
            return String(n);
        }
    }

    function formatDay(value) {
        if (!value) return '—';
        try {
            var date = new Date(value);
            if (isNaN(date.getTime())) return '—';
            return date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
        } catch (e) {
            return '—';
        }
    }

    function dayKey(date) {
        return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
    }

    function computeStreak(rows) {
        var days = {};
        (rows || []).forEach(function (row) {
            var date = new Date(row.read_at);
            if (isNaN(date.getTime())) return;
            days[dayKey(date)] = true;
        });
        var cursor = new Date();
        cursor.setHours(12, 0, 0, 0);
        if (!days[dayKey(cursor)]) {
            cursor.setDate(cursor.getDate() - 1);
            if (!days[dayKey(cursor)]) return 0;
        }
        var streak = 0;
        while (days[dayKey(cursor)]) {
            streak += 1;
            cursor.setDate(cursor.getDate() - 1);
        }
        return streak;
    }

    function blockError(id, error) {
        var el = $(id);
        if (!el) return;
        setText(el, '');
        show(el, false);
        if (!error) return;
        var message = error && error.suppress ? '' : (error && error.message) || 'خطایی رخ داد.';
        if (!message) return;
        setText(el, message);
        show(el, true);
    }

    function textNode(tag, className, value) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (value !== undefined) node.textContent = String(value);
        return node;
    }

    function trimText(value, max) {
        var text = String(value || '').replace(/\s+/g, ' ').trim();
        return text.length > max ? text.slice(0, max - 1) + '…' : text;
    }

    function noteBox(message) {
        var box = textNode('div', 'empty-state', message);
        return box;
    }

    /* ---------- پیشرفت مطالعه ---------- */
    function renderProgress() {
        var s = studyApi();
        blockError('progressError', null);
        var pagesBox = $('prPages');
        var empty = $('prEmpty');
        if (!s) {
            blockError('progressError', { message: 'بستهٔ یادگیری در این نسخهٔ سایت فعال نیست. (ابتدا فایل supabase/schema-study.sql را اجرا کن.)' });
            return;
        }
        if (pagesBox) pagesBox.textContent = '';

        s.progress
            .summary()
            .then(function (rows) {
                var total = 0;
                var read = 0;
                (rows || []).forEach(function (row) {
                    total += row.total_items;
                    read += row.read_items;
                });
                setText($('prOverall'), toFa(total ? Math.round((read / total) * 100) : 0) + '٪');
                setText($('prRead'), toFa(read) + ' / ' + toFa(total));
                if (pagesBox) {
                    var any = false;
                    (rows || []).forEach(function (row) {
                        if (!row.total_items) return;
                        any = true;
                        pagesBox.appendChild(progressRow(row));
                    });
                    show(empty, !any);
                }
            })
            .catch(function (error) {
                blockError('progressError', error);
            });

        s.progress
            .list()
            .then(function (rows) {
                setText($('prStreak'), toFa(computeStreak(rows)));
                renderContinue(rows);
            })
            .catch(function () {
                /* بی‌اهمیت */
            });
    }

    function progressRow(row) {
        var percent = row.total_items ? Math.round((row.read_items / row.total_items) * 100) : 0;
        var wrap = textNode('div', 'st-page-row');
        var label = textNode('div', 'st-progress-label');
        var link = document.createElement('a');
        link.href = row.page_slug;
        link.textContent = PAGE_LABELS[row.page_slug] || row.page_slug;
        label.appendChild(link);
        label.appendChild(
            textNode('strong', null, toFa(percent) + '٪ (' + toFa(row.read_items) + ' از ' + toFa(row.total_items) + ')')
        );
        var bar = textNode('div', 'st-bar');
        var fill = document.createElement('span');
        fill.style.width = percent + '%';
        bar.appendChild(fill);
        wrap.appendChild(label);
        wrap.appendChild(bar);
        return wrap;
    }

    function renderContinue(rows) {
        var box = $('prContinue');
        if (!box) return;
        box.textContent = '';
        var latest = null;
        (rows || []).forEach(function (row) {
            if (!latest || String(row.read_at) > String(latest.read_at)) latest = row;
        });
        if (!latest) return;
        var card = textNode('div', 'st-next');
        var text = textNode('div', 'st-next-text');
        text.appendChild(textNode('span', null, 'ادامه از جایی که رها کردی'));
        text.appendChild(textNode('strong', null, PAGE_LABELS[latest.page_slug] || latest.page_slug));
        var link = document.createElement('a');
        link.className = 'st-btn-solid';
        link.href = latest.page_slug + '#' + latest.item_key;
        link.textContent = '↩️ ادامهٔ مطالعه';
        card.appendChild(text);
        card.appendChild(link);
        box.appendChild(card);
    }

    /* ---------- آزمون‌ها ---------- */
    function renderQuiz() {
        var s = studyApi();
        blockError('quizError', null);
        var wrap = $('qzTableWrap');
        var body = $('qzTableBody');
        var empty = $('qzEmpty');
        if (!s) {
            blockError('quizError', { message: 'بستهٔ یادگیری در این نسخهٔ سایت فعال نیست.' });
            return;
        }

        s.quiz
            .stats()
            .then(function (stats) {
                setText($('qzPercent'), toFa(stats.percent) + '٪');
                setText($('qzCorrect'), toFa(stats.correct));
                setText($('qzAttempted'), toFa(stats.attempted));
            })
            .catch(function (error) {
                blockError('quizError', error);
            });

        Promise.all([s.quiz.history(30), s.quiz.questions()])
            .then(function (results) {
                var attempts = results[0] || [];
                var questions = results[1] || [];
                var byId = {};
                questions.forEach(function (question) {
                    byId[question.id] = question;
                });
                if (body) body.textContent = '';
                if (!attempts.length) {
                    show(wrap, false);
                    show(empty, true);
                    return;
                }
                show(empty, false);
                show(wrap, true);
                attempts.forEach(function (attempt) {
                    var tr = document.createElement('tr');
                    tr.appendChild(textNode('td', null, formatDay(attempt.created_at)));
                    var question = byId[attempt.question_id];
                    tr.appendChild(textNode('td', null, question ? trimText(question.stem, 80) : 'سؤال حذف‌شده'));
                    tr.appendChild(
                        textNode(
                            'td',
                            attempt.is_correct ? 'is-ok-cell' : 'is-bad-cell',
                            attempt.is_correct ? '✅ درست' : '❌ نادرست'
                        )
                    );
                    if (body) body.appendChild(tr);
                });
            })
            .catch(function (error) {
                blockError('quizError', error);
            });
    }

    /* ---------- فلش‌کارت‌ها ---------- */
    function renderCards() {
        var s = studyApi();
        blockError('cardsError', null);
        var box = $('cardsReview');
        if (!s) {
            blockError('cardsError', { message: 'بستهٔ یادگیری در این نسخهٔ سایت فعال نیست.' });
            return;
        }

        s.cards
            .deck()
            .then(function (deck) {
                var total = deck.length;
                var due = deck.filter(function (card) {
                    return card.due;
                }).length;
                var fresh = deck.filter(function (card) {
                    return !card.seen;
                }).length;
                setText($('cdTotal'), toFa(total));
                setText($('cdDue'), toFa(due));
                setText($('cdNew'), toFa(fresh));
                if (!box) return;
                box.textContent = '';
                if (!total) {
                    box.appendChild(noteBox('هنوز فلش‌کارتی ثبت نشده است. از پنل ادمین یا بستهٔ اولیه اضافه کن.'));
                    return;
                }
                var queue = deck.filter(function (card) {
                    return card.due;
                });
                if (!queue.length) {
                    box.appendChild(noteBox('✅ مرور امروز تمام شد. فردا سر بزن تا کارت‌های بعدی برگردند.'));
                    return;
                }
                startCardReview(box, queue, s);
            })
            .catch(function (error) {
                blockError('cardsError', error);
            });
    }

    function startCardReview(box, queue, s) {
        var index = 0;

        function render() {
            box.textContent = '';
            if (index >= queue.length) {
                box.appendChild(noteBox('🎉 همهٔ کارت‌های امروز مرور شد.'));
                renderCards();
                return;
            }
            var card = queue[index];
            var meta = textNode('div', 'st-quiz-meta');
            meta.appendChild(textNode('span', null, 'کارت ' + toFa(index + 1) + ' از ' + toFa(queue.length)));
            meta.appendChild(textNode('span', null, 'جعبه: ' + (card.box ? toFa(card.box) : '—')));
            box.appendChild(meta);

            var flash = textNode('div', 'st-flash', card.front);
            flash.tabIndex = 0;
            flash.setAttribute('role', 'button');
            flash.setAttribute('aria-label', 'نمایش پاسخ');
            box.appendChild(flash);

            var hint = textNode('div', 'st-flash-hint', 'برای دیدن پاسخ، روی کارت بزن.');
            box.appendChild(hint);

            var flipped = false;
            var grades = textNode('div', 'st-grades');
            grades.hidden = true;

            function flip() {
                if (flipped) return;
                flipped = true;
                flash.classList.add('is-back');
                flash.textContent = card.back || '(پاسخی ثبت نشده)';
                hint.textContent = card.hint ? '💡 ' + card.hint : 'چقدر خوب یادت بود؟';
                grades.hidden = false;
                showBtn.hidden = true;
            }

            [
                ['again', '❌ فراموش کردم'],
                ['good', '🙂 یادم بود'],
                ['easy', '🚀 خیلی راحت']
            ].forEach(function (pair) {
                var btn = textNode('button', 'st-chip', pair[1]);
                btn.type = 'button';
                btn.addEventListener('click', function () {
                    btn.disabled = true;
                    s.cards
                        .review(card.id, pair[0])
                        .then(function () {
                            index += 1;
                            render();
                        })
                        .catch(function (error) {
                            btn.disabled = false;
                            toast((error && error.message) || 'ثبت مرور ممکن نشد.', 'error');
                        });
                });
                grades.appendChild(btn);
            });

            box.appendChild(grades);

            var showBtn = textNode('button', 'st-btn-solid', 'نمایش پاسخ');
            showBtn.type = 'button';
            showBtn.addEventListener('click', flip);
            box.appendChild(showBtn);

            flash.addEventListener('click', flip);
            flash.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    flip();
                }
            });
        }

        render();
    }

    /* ---------- یادداشت‌ها ---------- */
    function renderNotes() {
        var s = studyApi();
        blockError('notesError', null);
        var box = $('notesList');
        var empty = $('notesEmpty');
        if (!s) {
            blockError('notesError', { message: 'بستهٔ یادگیری در این نسخهٔ سایت فعال نیست.' });
            return;
        }
        s.notes
            .list()
            .then(function (rows) {
                if (!box) return;
                box.textContent = '';
                if (!rows.length) {
                    show(empty, true);
                    return;
                }
                show(empty, false);
                rows.forEach(function (row) {
                    box.appendChild(noteRow(row, s));
                });
            })
            .catch(function (error) {
                blockError('notesError', error);
            });
    }

    function noteRow(row, s) {
        var item = textNode('div', 'st-note-item');
        if (row.quote) item.appendChild(textNode('blockquote', null, row.quote));
        var body = textNode('p', null, row.body);
        item.appendChild(body);

        var foot = document.createElement('footer');
        foot.appendChild(textNode('span', null, formatDay(row.created_at)));

        var link = document.createElement('a');
        link.className = 'st-chip';
        link.href = row.page_slug + (row.item_key ? '#' + row.item_key : '');
        link.textContent = '↗ رفتن به مطلب';
        foot.appendChild(link);

        var editBtn = textNode('button', 'st-chip', '✏️ ویرایش');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () {
            var area = document.createElement('textarea');
            area.rows = 3;
            area.className = 'st-note-edit';
            area.value = row.body;
            body.replaceWith(area);
            editBtn.hidden = true;

            var saveBtn = textNode('button', 'st-chip st-btn-solid', '💾 ذخیره');
            saveBtn.type = 'button';
            saveBtn.addEventListener('click', function () {
                var value = area.value.trim();
                if (!value) {
                    toast('متن یادداشت خالی است.', 'info');
                    return;
                }
                saveBtn.disabled = true;
                s.notes
                    .save({ id: row.id, page_slug: row.page_slug, item_key: row.item_key, quote: row.quote, body: value })
                    .then(function () {
                        toast('یادداشت ذخیره شد.', 'success');
                        renderNotes();
                    })
                    .catch(function (error) {
                        saveBtn.disabled = false;
                        toast((error && error.message) || 'ذخیره نشد.', 'error');
                    });
            });
            foot.insertBefore(saveBtn, editBtn);
            area.focus();
        });
        foot.appendChild(editBtn);

        var delBtn = textNode('button', 'st-chip', '🗑 حذف');
        delBtn.type = 'button';
        delBtn.addEventListener('click', function () {
            if (!window.confirm('این یادداشت حذف شود؟')) return;
            s.notes
                .remove(row.id)
                .then(function () {
                    toast('یادداشت حذف شد.', 'success');
                    renderNotes();
                })
                .catch(function (error) {
                    toast((error && error.message) || 'حذف نشد.', 'error');
                });
        });
        foot.appendChild(delBtn);

        item.appendChild(foot);
        return item;
    }

    /* ----------------------------------------------------------
       ۱۴) مرور امروز: بانک اشتباه‌ها، مرور مطالب، تقویم، نقاط ضعف، آزمون
       ---------------------------------------------------------- */
    var reviewState = { cards: [], content: [], mistakes: [], queue: [], index: 0, exam: null, timer: null };

    var EXAM_PAGES = [
        ['pathophysiology.html', 'فیزیوپاتولوژی'],
        ['basic-sciences.html', 'علوم پایه'],
        ['pre-internship.html', 'پره‌انترنی'],
        ['externship.html', 'استاجری'],
        ['internship.html', 'اینترنی'],
        ['clinical-cases.html', 'کیس‌های بالینی'],
        ['clinical-notes.html', 'یادداشت‌های بالینی'],
        ['case-stroke.html', 'کیس سکتهٔ مغزی'],
        ['case-acs.html', 'کیس سندرم کرونری'],
        ['case-sepsis.html', 'کیس سپسیس']
    ];

    function renderReview() {
        var s = studyApi();
        blockError('reviewError', null);
        var session = $('rvSession');
        if (session) session.textContent = '';
        clearExam();
        if (!s || !s.review) {
            blockError('reviewError', { message: 'بستهٔ مرور هوشمند فعال نیست. ابتدا فایل supabase/schema-review.sql را در Supabase اجرا کن.' });
            return;
        }
        fillExamPages();
        loadReviewData();
        renderCalendar();
        renderWeakPages();
    }

    function fillExamPages() {
        var select = $('rvExamPages');
        if (!select || select.dataset.ready) return;
        select.innerHTML =
            '<option value="">همهٔ بخش‌ها</option>' +
            EXAM_PAGES.map(function (pair) {
                return '<option value="' + pair[0] + '">' + pair[1] + '</option>';
            }).join('');
        select.dataset.ready = '1';
    }

    function clearExam() {
        if (reviewState.timer) {
            window.clearInterval(reviewState.timer);
            reviewState.timer = null;
        }
        reviewState.exam = null;
        var area = $('rvExamArea');
        if (area) area.textContent = '';
    }

    function loadReviewData() {
        var s = studyApi();
        if (!s || !s.review) return;
        s.cards
            .deck()
            .then(function (deck) {
                reviewState.cards = deck.filter(function (card) {
                    return card.due;
                });
                setText($('rvCards'), toFa(reviewState.cards.length));
            })
            .catch(function () {});
        s.review
            .dueContent(100)
            .then(function (rows) {
                reviewState.content = rows;
                setText($('rvContent'), toFa(rows.length));
            })
            .catch(function () {});
        s.review
            .mistakes(100)
            .then(function (rows) {
                reviewState.mistakes = rows;
                setText($('rvMistakes'), toFa(rows.length));
            })
            .catch(function () {});
    }

    /* ---------- مرور ترکیبی ---------- */
    function startMixedReview() {
        var queue = [];
        reviewState.cards.forEach(function (card) {
            queue.push({ kind: 'card', data: card });
        });
        reviewState.content.forEach(function (row) {
            queue.push({ kind: 'content', data: row });
        });
        reviewState.mistakes.forEach(function (row) {
            queue.push({ kind: 'quiz', data: row });
        });
        if (!queue.length) {
            toast('امروز چیزی برای مرور نداری. چند مطلب بخوان یا آزمون بده تا این بخش پر شود.', 'info');
            return;
        }
        reviewState.queue = queue;
        reviewState.index = 0;
        clearExam();
        renderMixedStep();
    }

    function renderMixedStep() {
        var box = $('rvSession');
        if (!box) return;
        box.textContent = '';
        var queue = reviewState.queue;
        if (reviewState.index >= queue.length) {
            var done = noteBox('🎉 مرور امروز تمام شد. فردا سر بزن تا موارد بعدی برگردند.');
            box.appendChild(done);
            loadReviewData();
            renderCalendar();
            return;
        }
        var item = queue[reviewState.index];
        var meta = textNode('div', 'st-quiz-meta');
        meta.appendChild(textNode('span', null, 'مورد ' + toFa(reviewState.index + 1) + ' از ' + toFa(queue.length)));
        meta.appendChild(
            textNode(
                'span',
                null,
                item.kind === 'card' ? '🃏 فلش‌کارت' : item.kind === 'content' ? '📖 مرور مطلب' : '❌ سؤال اشتباه'
            )
        );
        box.appendChild(meta);

        if (item.kind === 'content') {
            var row = item.data;
            box.appendChild(textNode('p', 'st-quiz-stem', row.title || row.item_key));
            var link = document.createElement('a');
            link.className = 'st-chip';
            link.href = row.page_slug + '#' + row.item_key;
            link.textContent = '↗ خواندن دوباره در سایت';
            box.appendChild(link);
            box.appendChild(
                textNode('p', 'st-hint', 'مطلب را در سایت باز کن و بخوان؛ بعد بگو چقدر یادت بود.')
            );
            box.appendChild(
                gradeRow(function (grade) {
                    studyApi()
                        .review.saveContent(row.page_slug, row.item_key, grade)
                        .then(function () {
                            reviewState.index += 1;
                            renderMixedStep();
                        })
                        .catch(function (error) {
                            toast((error && error.message) || 'ثبت مرور ممکن نشد.', 'error');
                        });
                }, true)
            );
            return;
        }

        if (item.kind === 'card') {
            var card = item.data;
            var flash = textNode('div', 'st-flash', card.front);
            flash.tabIndex = 0;
            flash.setAttribute('role', 'button');
            box.appendChild(flash);
            var hint = textNode('div', 'st-flash-hint', 'برای دیدن پاسخ، روی کارت بزن.');
            box.appendChild(hint);
            var grades = gradeRow(function (grade) {
                studyApi()
                    .cards.review(card.id, grade)
                    .then(function () {
                        reviewState.index += 1;
                        renderMixedStep();
                    })
                    .catch(function (error) {
                        toast((error && error.message) || 'ثبت مرور ممکن نشد.', 'error');
                    });
            });
            grades.hidden = true;
            var flip = function () {
                flash.classList.add('is-back');
                flash.textContent = card.back || '(پاسخی ثبت نشده)';
                hint.textContent = card.hint ? '💡 ' + card.hint : 'چقدر خوب یادت بود؟';
                grades.hidden = false;
                showBtn.hidden = true;
            };
            var showBtn = textNode('button', 'st-btn-solid', 'نمایش پاسخ');
            showBtn.type = 'button';
            showBtn.addEventListener('click', flip);
            flash.addEventListener('click', flip);
            box.appendChild(showBtn);
            box.appendChild(grades);
            return;
        }

        // سؤال اشتباه
        var question = item.data;
        box.appendChild(textNode('p', 'st-quiz-stem', question.stem));
        var options = textNode('div', 'st-options');
        var feedback = textNode('div');
        (question.options || []).forEach(function (option, index) {
            var btn = textNode('button', 'st-option');
            btn.type = 'button';
            btn.appendChild(textNode('span', 'st-option-num', toFa(index + 1)));
            btn.appendChild(textNode('span', null, option));
            btn.addEventListener('click', function () {
                options.querySelectorAll('.st-option').forEach(function (other) {
                    other.classList.add('is-disabled');
                    other.disabled = true;
                });
                studyApi()
                    .quiz.submit(question.id, index)
                    .then(function (result) {
                        options.querySelectorAll('.st-option').forEach(function (other, i) {
                            if (i === result.answer_index) other.classList.add('is-correct');
                            else if (i === index && !result.correct) other.classList.add('is-wrong');
                        });
                        var report = textNode('div', 'st-feedback ' + (result.correct ? 'is-ok' : 'is-bad'));
                        report.appendChild(
                            textNode(
                                'strong',
                                null,
                                result.correct ? '✅ این بار درست بود!' : '❌ پاسخ درست گزینهٔ ' + toFa(result.answer_index + 1)
                            )
                        );
                        if (result.explanation) report.appendChild(textNode('span', null, result.explanation));
                        feedback.textContent = '';
                        feedback.appendChild(report);
                        var next = textNode('button', 'st-btn-solid', 'مورد بعدی ←');
                        next.type = 'button';
                        next.addEventListener('click', function () {
                            reviewState.index += 1;
                            renderMixedStep();
                        });
                        feedback.appendChild(next);
                        loadReviewData();
                    })
                    .catch(function (error) {
                        toast((error && error.message) || 'ثبت پاسخ ممکن نشد.', 'error');
                    });
            });
            options.appendChild(btn);
        });
        box.appendChild(options);
        box.appendChild(feedback);
    }

    function gradeRow(onGrade, withForgot) {
        var row = textNode('div', 'st-grades');
        var grades = withForgot
            ? [
                  ['again', '❌ فراموش کردم'],
                  ['good', '🙂 یادم بود'],
                  ['easy', '🚀 خیلی راحت']
              ]
            : [
                  ['again', '❌ فراموش کردم'],
                  ['good', '🙂 یادم بود'],
                  ['easy', '🚀 خیلی راحت']
              ];
        grades.forEach(function (pair) {
            var btn = textNode('button', 'st-chip', pair[1]);
            btn.type = 'button';
            btn.setAttribute('data-grade', pair[0]);
            btn.addEventListener('click', function () {
                row.querySelectorAll('.st-chip').forEach(function (other) {
                    other.disabled = true;
                });
                onGrade(pair[0]);
            });
            row.appendChild(btn);
        });
        return row;
    }

    /* ---------- آزمون زمان‌دار ---------- */
    function startTimedExam() {
        var s = studyApi();
        if (!s || !s.review) return;
        var count = Number($('rvExamCount').value) || 20;
        var minutes = Number($('rvExamMinutes').value) || 10;
        var page = $('rvExamPages').value || '';
        blockError('reviewError', null);
        s.review
            .randomQuiz(count, page ? [page] : null)
            .then(function (questions) {
                if (!questions.length) {
                    toast('هنوز سؤالی برای آزمون ثبت نشده است.', 'info');
                    return;
                }
                reviewState.exam = {
                    questions: questions,
                    answers: {},
                    index: 0,
                    endsAt: Date.now() + minutes * 60000,
                    minutes: minutes,
                    finished: false,
                };
                tickExamTimer();
                renderExamQuestion();
            })
            .catch(function (error) {
                blockError('reviewError', error);
            });
    }

    function tickExamTimer() {
        var exam = reviewState.exam;
        if (!exam || exam.finished) return;
        var area = $('rvExamArea');
        if (!area) return;
        var left = Math.max(0, exam.endsAt - Date.now());
        var mm = Math.floor(left / 60000);
        var ss = Math.floor((left % 60000) / 1000);
        var timer = $('rvExamTimer');
        if (timer) {
            timer.textContent = '⏱️ ' + toFa(mm) + ':' + (ss < 10 ? '۰' : '') + toFa(ss);
            timer.classList.toggle('is-low', left <= 60000);
        }
        if (left <= 0) {
            finishExam(true);
            return;
        }
        if (!reviewState.timer) reviewState.timer = window.setInterval(tickExamTimer, 1000);
    }

    function renderExamQuestion() {
        var exam = reviewState.exam;
        var area = $('rvExamArea');
        if (!exam || !area) return;
        area.textContent = '';
        if (reviewState.timer) {
            window.clearInterval(reviewState.timer);
            reviewState.timer = null;
        }
        if (exam.index < 0) exam.index = 0;
        if (exam.index >= exam.questions.length) {
            finishExam(false);
            return;
        }
        var question = exam.questions[exam.index];

        var head = textNode('div', 'rv-exam-head');
        head.appendChild(
            textNode('span', null, 'سؤال ' + toFa(exam.index + 1) + ' از ' + toFa(exam.questions.length))
        );
        var timer = textNode('span', 'rv-timer', '');
        timer.id = 'rvExamTimer';
        head.appendChild(timer);
        area.appendChild(head);

        area.appendChild(textNode('p', 'st-quiz-stem', question.stem));

        var options = textNode('div', 'st-options');
        (question.options || []).forEach(function (option, index) {
            var btn = textNode('button', 'st-option');
            btn.type = 'button';
            if (exam.answers[question.id] === index) btn.classList.add('is-selected');
            btn.appendChild(textNode('span', 'st-option-num', toFa(index + 1)));
            btn.appendChild(textNode('span', null, option));
            btn.addEventListener('click', function () {
                exam.answers[question.id] = index;
                renderExamQuestion();
            });
            options.appendChild(btn);
        });
        area.appendChild(options);

        var nav = textNode('div', 'form-actions');
        var prev = textNode('button', 'btn btn-ghost', '→ سؤال قبلی');
        prev.type = 'button';
        prev.disabled = exam.index === 0;
        prev.addEventListener('click', function () {
            exam.index -= 1;
            renderExamQuestion();
        });
        nav.appendChild(prev);

        var answered = Object.keys(exam.answers).length;
        if (exam.index < exam.questions.length - 1) {
            var next = textNode('button', 'btn btn-primary', 'سؤال بعدی ←');
            next.type = 'button';
            next.addEventListener('click', function () {
                exam.index += 1;
                renderExamQuestion();
            });
            nav.appendChild(next);
        }
        var finish = textNode('button', 'btn btn-ghost', '🏁 پایان آزمون (' + toFa(answered) + ' پاسخ)');
        finish.type = 'button';
        finish.addEventListener('click', function () {
            finishExam(false);
        });
        nav.appendChild(finish);
        area.appendChild(nav);

        tickExamTimer();
    }

    function finishExam(auto) {
        var exam = reviewState.exam;
        var area = $('rvExamArea');
        if (!exam || !area) return;
        exam.finished = true;
        if (reviewState.timer) {
            window.clearInterval(reviewState.timer);
            reviewState.timer = null;
        }
        var answers = Object.keys(exam.answers).map(function (id) {
            return { id: id, chosen: exam.answers[id] };
        });
        area.textContent = '';
        if (!answers.length) {
            area.appendChild(noteBox('هیچ پاسخی ثبت نشد.'));
            return;
        }
        var loading = noteBox('در حال تصحیح آزمون…');
        area.appendChild(loading);
        studyApi()
            .review.submitExam(answers)
            .then(function (results) {
                area.textContent = '';
                var correct = results.filter(function (row) {
                    return row.correct;
                }).length;
                var percent = Math.round((correct / results.length) * 100);

                var head = textNode('div', 'rv-exam-head');
                head.appendChild(
                    textNode(
                        'strong',
                        null,
                        (auto ? '⏰ زمان تمام شد — ' : '') + 'کارنامه: ' + toFa(correct) + ' از ' + toFa(results.length) + ' (' + toFa(percent) + '٪)'
                    )
                );
                area.appendChild(head);

                var byId = {};
                exam.questions.forEach(function (question) {
                    byId[question.id] = question;
                });

                results
                    .filter(function (row) {
                        return !row.correct;
                    })
                    .forEach(function (row) {
                        var question = byId[row.id] || {};
                        var box = textNode('div', 'st-feedback is-bad');
                        box.appendChild(textNode('strong', null, question.stem || 'سؤال'));
                        box.appendChild(
                            textNode(
                                'span',
                                null,
                                'پاسخ درست: گزینهٔ ' +
                                    toFa(row.answer_index + 1) +
                                    (question.options && question.options[row.answer_index]
                                        ? ' — ' + question.options[row.answer_index]
                                        : '')
                            )
                        );
                        if (row.explanation) box.appendChild(textNode('span', null, row.explanation));
                        area.appendChild(box);
                    });

                var actions = textNode('div', 'form-actions');
                var again = textNode('button', 'btn btn-primary', '🔄 آزمون تازه');
                again.type = 'button';
                again.addEventListener('click', startTimedExam);
                actions.appendChild(again);
                var review = textNode('button', 'btn btn-ghost', '🎯 مرور اشتباه‌ها');
                review.type = 'button';
                review.addEventListener('click', function () {
                    loadReviewData();
                    window.setTimeout(startMixedReview, 300);
                });
                actions.appendChild(review);
                area.appendChild(actions);

                loadReviewData();
                renderCalendar();
                renderWeakPages();
            })
            .catch(function (error) {
                area.textContent = '';
                blockError('reviewError', error);
            });
    }

    /* ---------- تقویم مطالعه ---------- */
    function renderCalendar() {
        var s = studyApi();
        var box = $('rvCalendar');
        if (!s || !s.review || !box) return;
        box.textContent = '';
        s.review
            .calendar(120)
            .then(function (rows) {
                var max = rows.reduce(function (acc, row) {
                    return Math.max(acc, (row.reads || 0) + (row.quiz || 0) + (row.cards || 0));
                }, 0);
                rows.forEach(function (row) {
                    var total = (row.reads || 0) + (row.quiz || 0) + (row.cards || 0);
                    var level = total === 0 ? 0 : total <= 2 ? 1 : total <= 5 ? 2 : 3;
                    var cell = textNode('i', 'rv-cell lv-' + level);
                    cell.title =
                        row.day +
                        ' — ' +
                        toFa(row.reads) +
                        ' مطلب، ' +
                        toFa(row.quiz) +
                        ' پاسخ آزمون، ' +
                        toFa(row.cards) +
                        ' فلش‌کارت';
                    box.appendChild(cell);
                });
                var activeDays = rows.filter(function (row) {
                    return (row.reads || 0) + (row.quiz || 0) + (row.cards || 0) > 0;
                }).length;
                setText(
                    $('rvCalendarNote'),
                    activeDays
                        ? toFa(activeDays) + ' روز فعال در ۱۲۰ روز اخیر داشته‌ای.'
                        : 'هنوز فعالیتی ثبت نشده است؛ با خواندن اولین مطلب شروع کن.'
                );
                void max;
            })
            .catch(function () {
                /* بی‌اهمیت */
            });
    }

    /* ---------- نقاط ضعف ---------- */
    function renderWeakPages() {
        var s = studyApi();
        var body = $('rvWeakBody');
        var wrap = $('rvWeakWrap');
        var empty = $('rvWeakEmpty');
        if (!s || !s.review || !body) return;
        body.textContent = '';
        s.review
            .weakPages()
            .then(function (rows) {
                if (!rows.length) {
                    show(wrap, false);
                    show(empty, true);
                    return;
                }
                show(empty, false);
                show(wrap, true);
                rows.forEach(function (row) {
                    var tr = document.createElement('tr');
                    tr.appendChild(textNode('td', null, PAGE_LABELS[row.page_slug] || row.page_slug));
                    tr.appendChild(textNode('td', null, toFa(row.attempts)));
                    tr.appendChild(textNode('td', null, toFa(row.correct)));
                    tr.appendChild(
                        textNode('td', row.percent >= 70 ? 'is-ok-cell' : 'is-bad-cell', toFa(row.percent) + '٪')
                    );
                    var actions = document.createElement('td');
                    var btn = textNode('button', 'btn btn-ghost btn-xs', '⏱️ تمرین');
                    btn.type = 'button';
                    btn.addEventListener('click', function () {
                        var select = $('rvExamPages');
                        if (select) select.value = row.page_slug;
                        startTimedExam();
                    });
                    actions.appendChild(btn);
                    tr.appendChild(actions);
                    body.appendChild(tr);
                });
            })
            .catch(function () {
                show(wrap, false);
                show(empty, true);
            });
    }

    function bindReview() {
        var start = $('rvStartBtn');
        if (start) start.addEventListener('click', startMixedReview);
        var exam = $('rvExamBtn');
        if (exam) exam.addEventListener('click', startTimedExam);
    }

    function init() {
        if (!window.CharcotAPI) {
            showGate('library');
            return;
        }
        api = window.CharcotAPI;
        initTabs();
        initForms();
        bindReview();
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
