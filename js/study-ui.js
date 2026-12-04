/* ============================================================
   شارکوت | Charcot — رابط کاربری «بستهٔ یادگیری»
   js/study-ui.js
   ------------------------------------------------------------
   در همهٔ صفحه‌های محتوایی بارگذاری می‌شود و این‌ها را اضافه می‌کند:

     • نوار ابزار بالای صفحه: درصد پیشرفت، آزمون، فلش‌کارت،
       واژه‌نامه، چاپ/PDF و «ادامهٔ مطالعه»
     • روی هر مطلب: دکمهٔ «خواندم»، «یادداشت» و «کپی لینک»
     • هایلایت متن با انتخاب جمله → ساخت یادداشت از همان جمله
     • پایین صفحه: «قدم بعدی» مسیر یادگیری + «مطالب مرتبط»
     • ثبت آمار بازدید صفحه (بدون هیچ دادهٔ شخصی)

   همهٔ قابلیت‌ها اختیاری‌اند: اگر جدول‌های نسخهٔ ۲ در Supabase
   ساخته نشده باشند یا کاربر وارد نشده باشد، صفحه دقیقاً مثل قبل
   کار می‌کند و هیچ خطایی به کاربر نشان داده نمی‌شود.
   ============================================================ */
(function () {
    'use strict';

    var api = window.CharcotAPI;
    if (!api || !api.capabilities || !api.capabilities.study) return;

    /* ---------- پیکربندی ---------- */
    var LEARNING_ORDER = [
        'pathophysiology.html',
        'basic-sciences.html',
        'pre-internship.html',
        'externship.html',
        'internship.html',
        'clinical-cases.html',
        'clinical-notes.html',
    ];

    var PAGE_TITLES = {
        'index.html': 'صفحهٔ اصلی',
        'about-us.html': 'دربارهٔ پلتفرم',
        'pathophysiology.html': 'فیزیوپاتولوژی',
        'basic-sciences.html': 'علوم پایه',
        'pre-internship.html': 'پره‌انترنی',
        'externship.html': 'استاجری',
        'internship.html': 'اینترنی',
        'clinical-cases.html': 'کیس‌های بالینی',
        'clinical-notes.html': 'یادداشت‌های بالینی',
    };

    var STOPWORDS = (
        'و در به از که این آن را با برای بر است بود شد شده می های ها یک تا هم یا اگر هر همه ' +
        'نیز پس بین کند کنند شود شوند دارد دارند داشت داشتند بود بودن خود ما شما او آنها وی ' +
        'روی دو سه چند چه چرا کجا چگونه وقتی بعد قبل پیش زیر بالا داخل خارج بدون همراه مورد ' +
        'طور طریق اساس اساسا بایست باید بتوان توان می‌شود می‌کند جزء نوع انواع درباره'
    ).split(/\s+/);

    /* ---------- وضعیت ---------- */
    var PAGE = currentPage();
    var S = {
        read: Object.create(null),
        user: null,
        notes: [],
        modal: null,
        quiz: null,
        quizCache: Object.create(null),
        cardCache: Object.create(null),
        glossary: null,
        ratings: Object.create(null),
        myRatings: Object.create(null),
        summaries: Object.create(null),
        settings: { progress: true, quiz: true, flashcards: true, glossary: true, notes: true },
        broken: Object.create(null),
    };

    /* ---------- کمک‌های کوچک ---------- */
    function currentPage() {
        var file = (window.location.pathname || '').split('/').pop();
        return file && file.indexOf('.html') !== -1 ? file : 'index.html';
    }

    function $(selector, scope) {
        return (scope || document).querySelector(selector);
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function toast(message, type) {
        if (typeof window.showToast === 'function') window.showToast(message, type || 'info');
    }

    function isGuest() {
        return !S.user;
    }

    function goLogin() {
        window.location.href = 'index.html#auth';
    }

    function normalize(text) {
        return String(text || '')
            .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
            .replace(/[أإآٱ]/g, 'ا')
            .replace(/[يى]/g, 'ی')
            .replace(/ك/g, 'ک')
            .replace(/[ۀهٔ]/g, 'ه')
            .replace(/[\u200c\u200f\u200e]/g, ' ')
            .replace(/[^\p{L}\p{N}\s]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    function pageTitle(slug) {
        return PAGE_TITLES[slug] || slug.replace('.html', '');
    }

    function safeCall(fn, fallback) {
        try {
            var value = fn();
            return value && typeof value.catch === 'function'
                ? value.catch(function () {
                      return fallback;
                  })
                : value;
        } catch (e) {
            return Promise.resolve(fallback);
        }
    }

    function mainEl() {
        return $('main');
    }

    function itemsOnPage() {
        var main = mainEl();
        if (!main) return [];
        return Array.prototype.slice.call(main.querySelectorAll('.accordion-item[id]'));
    }

    function itemTitle(item) {
        var header = item.querySelector('.accordion-header');
        var span = header && header.querySelector('span');
        return span ? span.textContent.trim() : item.id;
    }

    /* ---------- آمار بازدید ---------- */
    var viewStartedAt = Date.now();

    function trackView() {
        try {
            var key = 'charcot-viewed:' + PAGE;
            if (window.sessionStorage && sessionStorage.getItem(key)) return;
            if (window.sessionStorage) sessionStorage.setItem(key, '1');
            safeCall(function () {
                return api.study.views.track(PAGE);
            });
        } catch (e) {
            /* بی‌اهمیت */
        }
    }

    /** زمان ماندن در صفحه (ثانیه) — یک‌بار در هر نشست، بدون دادهٔ شخصی */
    function trackDwell() {
        try {
            var key = 'charcot-dwell:' + PAGE;
            if (window.sessionStorage && sessionStorage.getItem(key)) return;
            var seconds = Math.round((Date.now() - viewStartedAt) / 1000);
            if (seconds < 3) return;
            if (window.sessionStorage) sessionStorage.setItem(key, '1');
            safeCall(function () {
                return api.study.views.trackTime(PAGE, seconds);
            });
        } catch (e) {
            /* بی‌اهمیت */
        }
    }

    function initDwellTracking() {
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') trackDwell();
        });
        window.addEventListener('pagehide', trackDwell);
    }

    /* ---------- تنظیمات قابلیت‌ها ---------- */
    function loadSettings() {
        return safeCall(function () {
            return api.site.settings();
        }).then(function (res) {
            var study = res && res.settings && res.settings.study;
            if (study && typeof study === 'object') {
                S.settings = {
                    progress: study.progress !== false,
                    quiz: study.quiz !== false,
                    flashcards: study.flashcards !== false,
                    glossary: study.glossary !== false,
                    notes: study.notes !== false,
                };
            }
            return S.settings;
        });
    }

    /* ---------- نشانه‌گذاری مطالب ---------- */
    function paintItems() {
        var items = itemsOnPage();
        items.forEach(function (item) {
            var header = item.querySelector('.accordion-header');
            var content = item.querySelector('.accordion-content');
            if (!header || !content) return;

            if (S.settings.progress && !header.querySelector('.st-read-dot')) {
                var dot = el('span', 'st-read-dot', '✓');
                dot.setAttribute('aria-hidden', 'true');
                dot.setAttribute('data-key', item.id);
                header.appendChild(dot);
            }

            if (!content.querySelector('.st-item-actions')) {
                var actions = el('div', 'st-item-actions');

                if (S.settings.progress) {
                    var readBtn = el('button', 'st-chip st-read-btn');
                    readBtn.type = 'button';
                    readBtn.setAttribute('data-key', item.id);
                    readBtn.textContent = '✅ خواندم';
                    readBtn.addEventListener('click', function (event) {
                        event.preventDefault();
                        toggleRead(item.id, readBtn);
                    });
                    actions.appendChild(readBtn);
                }

                if (S.settings.notes) {
                    var noteBtn = el('button', 'st-chip', '📝 یادداشت');
                    noteBtn.type = 'button';
                    noteBtn.addEventListener('click', function (event) {
                        event.preventDefault();
                        openNotes(item.id, '', itemTitle(item));
                    });
                    actions.appendChild(noteBtn);
                }

                if (engageReady()) {
                    actions.appendChild(rateChip(item));

                    var askBtn = el('button', 'st-chip', '❓ پرسش');
                    askBtn.type = 'button';
                    askBtn.addEventListener('click', function (event) {
                        event.preventDefault();
                        openQna(item.id, itemTitle(item));
                    });
                    actions.appendChild(askBtn);

                    var reportBtn = el('button', 'st-chip', '🚩 گزارش خطا');
                    reportBtn.type = 'button';
                    reportBtn.addEventListener('click', function (event) {
                        event.preventDefault();
                        openReport(item.id, itemTitle(item));
                    });
                    actions.appendChild(reportBtn);
                }

                var shareBtn = el('button', 'st-chip', '📤 اشتراک');
                shareBtn.type = 'button';
                shareBtn.addEventListener('click', function (event) {
                    event.preventDefault();
                    openShare(item.id, itemTitle(item));
                });
                actions.appendChild(shareBtn);

                var linkBtn = el('button', 'st-chip', '🔗 کپی لینک');
                linkBtn.type = 'button';
                linkBtn.addEventListener('click', function (event) {
                    event.preventDefault();
                    copyLink(item.id);
                });
                actions.appendChild(linkBtn);

                content.insertBefore(actions, content.firstChild);
            }
        });
        paintReadState();
        renderProgress();
        paintSummaries();
    }

    function paintReadState() {
        document.querySelectorAll('.st-read-dot').forEach(function (dot) {
            var key = dot.getAttribute('data-key');
            var read = !!S.read[key];
            dot.classList.toggle('is-read', read);
            dot.textContent = read ? '✓' : '';
        });
        document.querySelectorAll('.st-read-btn').forEach(function (btn) {
            var key = btn.getAttribute('data-key');
            var read = !!S.read[key];
            btn.classList.toggle('is-on', read);
            btn.textContent = read ? '✅ خوانده شد' : '✅ خواندم';
            btn.title = read ? 'برداشتن علامت خوانده‌شدن' : 'این مطلب را خواندم';
        });
    }

    function copyLink(itemKey) {
        var url = window.location.origin + window.location.pathname + '#' + itemKey;
        var done = function () {
            toast('لینک این بخش کپی شد.', 'success');
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(done).catch(fallbackCopy);
        } else {
            fallbackCopy();
        }
        function fallbackCopy() {
            try {
                var input = document.createElement('textarea');
                input.value = url;
                input.setAttribute('readonly', 'readonly');
                input.style.position = 'fixed';
                input.style.opacity = '0';
                document.body.appendChild(input);
                input.select();
                document.execCommand('copy');
                document.body.removeChild(input);
                done();
            } catch (e) {
                window.prompt('این لینک را کپی کن:', url);
            }
        }
    }

    /* ---------- پیشرفت ---------- */
    function toggleRead(itemKey, btn) {
        if (isGuest()) {
            toast('برای ذخیرهٔ پیشرفت، اول وارد حساب خود شو.', 'info');
            goLogin();
            return;
        }
        var wasRead = !!S.read[itemKey];
        if (btn) btn.disabled = true;
        var action = wasRead ? api.study.progress.unmark(PAGE, itemKey) : api.study.progress.mark(PAGE, itemKey);
        safeCall(function () {
            return action;
        })
            .then(function () {
                if (wasRead) delete S.read[itemKey];
                else S.read[itemKey] = true;
                paintReadState();
                renderProgress();
                if (!wasRead && typeof api.member !== 'undefined') {
                    // به‌روزرسانی «آخرین مطلب خوانده‌شده» برای ادامهٔ مطالعه
                    rememberSeen(PAGE, itemKey);
                }
            })
            .catch(function (error) {
                toast((error && error.message) || 'ذخیره نشد؛ دوباره تلاش کن.', 'error');
            })
            .then(function () {
                if (btn) btn.disabled = false;
            });
    }

    function rememberSeen(page, itemKey) {
        try {
            localStorage.setItem('charcot-last-seen', JSON.stringify({ page: page, item: itemKey, at: Date.now() }));
        } catch (e) {
            /* بی‌اهمیت */
        }
    }

    function loadProgress() {
        if (isGuest() || !S.settings.progress) return Promise.resolve();
        return safeCall(function () {
            return api.study.progress.list(PAGE);
        }).then(function (rows) {
            S.read = Object.create(null);
            (rows || []).forEach(function (row) {
                S.read[row.item_key] = true;
            });
            paintReadState();
            renderProgress();
        });
    }

    /* ---------- نوار ابزار ---------- */
    function ensureToolbar() {
        var main = mainEl();
        if (!main || $('#stToolbar')) return;
        var toolbar = el('div', 'st-toolbar');
        toolbar.id = 'stToolbar';

        var progress = el('div', 'st-toolbar-progress');
        var label = el('div', 'st-progress-label');
        label.id = 'stProgressLabel';
        label.innerHTML = '<strong>۰٪</strong><span>پیشرفت این بخش</span>';
        var bar = el('div', 'st-bar');
        var fill = el('span');
        fill.id = 'stProgressFill';
        bar.appendChild(fill);
        progress.appendChild(label);
        progress.appendChild(bar);

        var actions = el('div', 'st-toolbar-actions');

        if (S.settings.quiz) {
            var quizBtn = el('button', 'st-chip', '🧠 آزمون این بخش');
            quizBtn.type = 'button';
            quizBtn.addEventListener('click', function () {
                openQuiz();
            });
            actions.appendChild(quizBtn);
        }

        if (S.settings.flashcards) {
            var cardBtn = el('button', 'st-chip', '🃏 فلش‌کارت');
            cardBtn.type = 'button';
            cardBtn.addEventListener('click', function () {
                openCards();
            });
            actions.appendChild(cardBtn);
        }

        if (S.settings.glossary) {
            var glossaryBtn = el('button', 'st-chip', '📖 واژه‌نامه');
            glossaryBtn.type = 'button';
            glossaryBtn.addEventListener('click', function () {
                openGlossary();
            });
            actions.appendChild(glossaryBtn);
        }

        var printBtn = el('button', 'st-chip', '🖨️ چاپ / PDF');
        printBtn.type = 'button';
        printBtn.addEventListener('click', function () {
            window.print();
        });
        actions.appendChild(printBtn);

        var reviewLink = el('a', 'st-chip', '🎯 مرور امروز');
        reviewLink.href = 'panel.html#review';
        reviewLink.title = 'کارت‌ها و مطلب‌های سررسیده برای مرور امروز';
        actions.appendChild(reviewLink);

        var lastSeen = lastSeenElsewhere();
        if (lastSeen) {
            var back = el('button', 'st-chip', '↩️ ادامهٔ مطالعه: ' + pageTitle(lastSeen.page));
            back.type = 'button';
            back.addEventListener('click', function () {
                window.location.href = lastSeen.page + (lastSeen.item ? '#' + lastSeen.item : '');
            });
            actions.appendChild(back);
        }

        toolbar.appendChild(progress);
        toolbar.appendChild(actions);

        var anchor = main.querySelector('.page-desc') || main.querySelector('.page-title') || main.querySelector('h1');
        if (anchor && anchor.parentNode) {
            anchor.parentNode.insertBefore(toolbar, anchor.nextSibling);
        } else {
            main.insertBefore(toolbar, main.firstChild);
        }
    }

    function lastSeenElsewhere() {
        try {
            var raw = localStorage.getItem('charcot-last-seen');
            if (!raw) return null;
            var data = JSON.parse(raw);
            if (!data || !data.page || data.page === PAGE) return null;
            if (Date.now() - Number(data.at || 0) > 1000 * 60 * 60 * 24 * 30) return null;
            return data;
        } catch (e) {
            return null;
        }
    }

    function renderProgress() {
        if (!S.settings.progress) {
            var existing = $('#stToolbar');
            if (existing) existing.remove();
            return;
        }
        var keys = itemsOnPage().map(function (item) {
            return item.id;
        });
        var total = keys.length;
        var read = keys.filter(function (key) {
            return !!S.read[key];
        }).length;
        var percent = total ? Math.round((read / total) * 100) : 0;

        var label = $('#stProgressLabel');
        var fill = $('#stProgressFill');
        if (label) {
            label.innerHTML = '';
            var strong = el('strong', null, read + ' از ' + total);
            var span = el('span', null, total ? 'مطلب خوانده شده (' + percent + '٪)' : 'پیشرفت این بخش');
            label.appendChild(strong);
            label.appendChild(span);
        }
        if (fill) fill.style.width = percent + '%';
        var bar = fill && fill.parentNode;
        if (bar) bar.setAttribute('aria-valuenow', String(percent));
    }

    /* ---------- مودال ---------- */
    function closeModal() {
        if (!S.modal) return;
        var modal = S.modal;
        S.modal = null;
        document.removeEventListener('keydown', modal.onKey);
        if (modal.overlay && modal.overlay.parentNode) modal.overlay.parentNode.removeChild(modal.overlay);
        document.body.classList.remove('st-modal-open');
        if (modal.previous && typeof modal.previous.focus === 'function') {
            try {
                modal.previous.focus();
            } catch (e) {
                /* بی‌اهمیت */
            }
        }
        if (typeof modal.onClose === 'function') modal.onClose();
    }

    function openModal(options) {
        closeModal();
        var overlay = el('div', 'st-modal is-open');
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');

        var card = el('div', 'st-modal-card');
        var head = el('div', 'st-modal-head');
        var title = el('h3', null, options.title || '');
        title.id = 'stModalTitle';
        overlay.setAttribute('aria-labelledby', 'stModalTitle');
        var close = el('button', 'st-modal-close', '✕');
        close.type = 'button';
        close.setAttribute('aria-label', 'بستن');
        head.appendChild(title);
        head.appendChild(close);

        var body = el('div', 'st-modal-body');
        if (options.body) body.appendChild(options.body);

        var foot = el('div', 'st-modal-foot');

        card.appendChild(head);
        card.appendChild(body);
        card.appendChild(foot);
        overlay.appendChild(card);

        close.addEventListener('click', closeModal);
        overlay.addEventListener('click', function (event) {
            if (event.target === overlay) closeModal();
        });

        var onKey = function (event) {
            if (event.key === 'Escape') closeModal();
        };
        document.addEventListener('keydown', onKey);

        document.body.appendChild(overlay);
        document.body.classList.add('st-modal-open');

        S.modal = {
            overlay: overlay,
            card: card,
            title: title,
            body: body,
            foot: foot,
            onKey: onKey,
            previous: document.activeElement,
            onClose: options.onClose,
        };

        window.requestAnimationFrame(function () {
            var focusable = overlay.querySelector('.st-modal-close');
            if (focusable) focusable.focus();
        });

        return S.modal;
    }

    function clear(node) {
        while (node.firstChild) node.removeChild(node.firstChild);
    }

    function button(label, className, onClick) {
        var btn = el('button', className || 'st-btn-ghost', label);
        btn.type = 'button';
        btn.addEventListener('click', onClick);
        return btn;
    }

    /* ---------- یادداشت‌ها ---------- */
    function openNotes(itemKey, quote, title) {
        if (!S.settings.notes) return;
        var wrapper = el('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.gap = '14px';

        var list = el('ul', 'st-note-list');
        var empty = el('div', 'st-empty', 'هنوز یادداشتی برای این مطلب ننوشته‌ای.');
        wrapper.appendChild(list);
        wrapper.appendChild(empty);

        var field = el('div', 'st-field');
        var label = el('label', null, quote ? 'یادداشت روی این جمله' : 'یادداشت تو');
        var quoteBox = null;
        if (quote) {
            quoteBox = el('blockquote', null, quote);
            quoteBox.style.margin = '0';
            quoteBox.style.padding = '8px 10px';
            quoteBox.style.borderInlineStart = '3px solid var(--accent-teal)';
            quoteBox.style.fontSize = '0.84rem';
            quoteBox.style.color = 'var(--text-muted)';
            wrapper.appendChild(quoteBox);
            field.appendChild(label);
            field.appendChild(quoteBox);
        } else {
            field.appendChild(label);
        }
        var textarea = el('textarea');
        textarea.rows = 4;
        textarea.placeholder = 'مثلاً: این بخش را با هاریسون فصل ۲ مقایسه کن…';
        field.appendChild(textarea);
        wrapper.appendChild(field);

        var modal = openModal({ title: title ? 'یادداشت — ' + title : 'یادداشت من', body: wrapper });

        if (isGuest()) {
            empty.textContent = 'برای نوشتن یادداشت باید عضو شوی (رایگان است).';
            textarea.disabled = true;
            modal.foot.appendChild(button('ورود / ثبت‌نام', 'st-btn-solid', goLogin));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            return;
        }

        var saveBtn = button('💾 ذخیرهٔ یادداشت', 'st-btn-solid', function () {
            var body = textarea.value.trim();
            if (!body) {
                toast('متن یادداشت خالی است.', 'info');
                textarea.focus();
                return;
            }
            saveBtn.disabled = true;
            safeCall(function () {
                return api.study.notes.save({ page_slug: PAGE, item_key: itemKey, quote: quote, body: body });
            })
                .then(function (res) {
                    toast((res && res.message) || 'ذخیره شد.', 'success');
                    textarea.value = '';
                    if (quoteBox && quoteBox.parentNode) quoteBox.parentNode.removeChild(quoteBox);
                    return refreshNotes(itemKey, list, empty);
                })
                .catch(function (error) {
                    toast((error && error.message) || 'ذخیره نشد.', 'error');
                })
                .then(function () {
                    saveBtn.disabled = false;
                });
        });

        modal.foot.appendChild(saveBtn);
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));

        refreshNotes(itemKey, list, empty);
    }

    function refreshNotes(itemKey, list, empty) {
        return safeCall(function () {
            return api.study.notes.list(PAGE);
        })
            .then(function (rows) {
                var mine = (rows || []).filter(function (row) {
                    return String(row.item_key || '') === String(itemKey || '');
                });
                clear(list);
                if (!mine.length) {
                    empty.style.display = 'block';
                    return;
                }
                empty.style.display = 'none';
                mine.forEach(function (row) {
                    var item = el('li', 'st-note-item');
                    if (row.quote) item.appendChild(el('blockquote', null, row.quote));
                    item.appendChild(el('p', null, row.body));
                    var footer = el('footer');
                    var when = el('span', null, formatDate(row.created_at));
                    footer.appendChild(when);
                    footer.appendChild(
                        button('🗑 حذف', 'st-chip', function () {
                            safeCall(function () {
                                return api.study.notes.remove(row.id);
                            }).then(function () {
                                toast('یادداشت حذف شد.', 'success');
                                refreshNotes(itemKey, list, empty);
                            });
                        })
                    );
                    item.appendChild(footer);
                    list.appendChild(item);
                });
            })
            .catch(function () {
                empty.textContent = 'خواندن یادداشت‌ها ممکن نشد.';
            });
    }

    function formatDate(value) {
        if (!value) return '';
        try {
            var date = new Date(value);
            if (isNaN(date.getTime())) return '';
            return date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
        } catch (e) {
            return '';
        }
    }

    /* ---------- امتیاز، پرسش و پاسخ، گزارش خطا، اشتراک‌گذاری ---------- */
    function engageReady() {
        return !!(api.engage && api.capabilities && api.capabilities.engage !== false);
    }

    function rateChip(item) {
        var wrap = el('span', 'st-rate');
        wrap.setAttribute('data-key', item.id);
        for (var value = 1; value <= 5; value += 1) {
            (function (score) {
                var star = el('button', 'st-star', '☆');
                star.type = 'button';
                star.setAttribute('data-value', String(score));
                star.setAttribute('aria-label', 'امتیاز ' + score + ' از ۵');
                star.title = 'امتیاز ' + score + ' از ۵';
                star.addEventListener('click', function (event) {
                    event.preventDefault();
                    sendRating(item.id, score, wrap);
                });
                wrap.appendChild(star);
            })(value);
        }
        var label = el('span', 'st-rate-label', '');
        label.setAttribute('data-role', 'avg');
        wrap.appendChild(label);
        return wrap;
    }

    function sendRating(itemKey, value, wrap) {
        if (isGuest()) {
            toast('برای امتیاز دادن، اول وارد حساب خود شو.', 'info');
            goLogin();
            return;
        }
        wrap.querySelectorAll('.st-star').forEach(function (star) {
            star.disabled = true;
        });
        safeCall(function () {
            return api.engage.rate(PAGE, itemKey, value);
        })
            .then(function (res) {
                toast((res && res.message) || 'امتیازت ثبت شد.', 'success');
                S.myRatings[itemKey] = value;
                return loadRatings();
            })
            .catch(function (error) {
                toast((error && error.message) || 'ثبت امتیاز ممکن نشد.', 'error');
            })
            .then(function () {
                wrap.querySelectorAll('.st-star').forEach(function (star) {
                    star.disabled = false;
                });
            });
    }

    function loadRatings() {
        if (!engageReady()) return Promise.resolve();
        return safeCall(function () {
            return api.engage.ratings(PAGE);
        }).then(function (rows) {
            S.ratings = Object.create(null);
            (rows || []).forEach(function (row) {
                S.ratings[row.item_key] = row;
            });
            paintRatings();
        });
    }

    function loadMyRatings() {
        if (isGuest() || !engageReady()) {
            S.myRatings = Object.create(null);
            paintRatings();
            return Promise.resolve();
        }
        return safeCall(function () {
            return api.engage.myRatings(PAGE);
        }).then(function (rows) {
            S.myRatings = Object.create(null);
            (rows || []).forEach(function (row) {
                S.myRatings[row.item_key] = Number(row.rating) || 0;
            });
            paintRatings();
        });
    }

    function paintRatings() {
        document.querySelectorAll('.st-rate').forEach(function (wrap) {
            var key = wrap.getAttribute('data-key');
            var mine = Number(S.myRatings[key] || 0);
            wrap.querySelectorAll('.st-star').forEach(function (star) {
                var score = Number(star.getAttribute('data-value'));
                var on = score <= mine;
                star.classList.toggle('is-on', on);
                star.textContent = on ? '★' : '☆';
            });
            var label = wrap.querySelector('[data-role="avg"]');
            if (!label) return;
            var stats = S.ratings[key];
            if (stats && stats.votes) {
                label.textContent = 'میانگین ' + stats.average + ' از ۵ (' + stats.votes + ' رأی)';
            } else {
                label.textContent = mine ? 'امتیاز تو: ' + mine : '';
            }
        });
    }

    function openQna(itemKey, title) {
        if (!engageReady()) return;
        var wrapper = el('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.gap = '14px';

        var list = el('div', 'st-qna-list');
        var empty = el('div', 'st-empty', 'هنوز پرسشی برای این مطلب ثبت نشده است.');
        wrapper.appendChild(list);
        wrapper.appendChild(empty);

        var field = el('div', 'st-field');
        field.appendChild(el('label', null, 'پرسش تو'));
        var textarea = el('textarea');
        textarea.rows = 3;
        textarea.placeholder = 'مثلاً: در این بخش منظور از «پاسخ جبرانی» چیست؟';
        field.appendChild(textarea);
        wrapper.appendChild(field);
        wrapper.appendChild(
            el('p', 'st-hint', 'پرسش بعد از پاسخ مدیر در همین صفحه برای همهٔ کاربران نمایش داده می‌شود.')
        );

        var modal = openModal({ title: title ? 'پرسش و پاسخ — ' + title : 'پرسش و پاسخ', body: wrapper });

        function render(rows) {
            clear(list);
            if (!rows.length) {
                empty.style.display = 'block';
                return;
            }
            empty.style.display = 'none';
            rows.forEach(function (row) {
                var box = el('div', 'st-note-item');
                var head = el('div', 'st-qna-head');
                head.appendChild(el('strong', null, (row.author_label || 'کاربر') + ' پرسید:'));
                head.appendChild(el('span', null, formatDate(row.created_at)));
                box.appendChild(head);
                box.appendChild(el('p', null, row.question));
                if (row.status === 'approved' && row.answer) {
                    var answer = el('div', 'st-qna-answer');
                    answer.appendChild(el('strong', null, 'پاسخ مدیر:'));
                    answer.appendChild(el('p', null, row.answer));
                    box.appendChild(answer);
                } else {
                    box.appendChild(el('div', 'st-qna-pending', '⏳ در انتظار تأیید مدیر'));
                }
                list.appendChild(box);
            });
        }

        function refresh() {
            return safeCall(function () {
                return api.engage.questions(PAGE, itemKey);
            }).then(render);
        }

        if (isGuest()) {
            textarea.disabled = true;
            modal.foot.appendChild(button('ورود / ثبت‌نام برای پرسیدن', 'st-btn-solid', goLogin));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            refresh();
            return;
        }

        var send = button('📨 ثبت پرسش', 'st-btn-solid', function () {
            var value = textarea.value.trim();
            if (value.length < 5) {
                toast('سؤالت را کامل‌تر بنویس.', 'info');
                textarea.focus();
                return;
            }
            send.disabled = true;
            safeCall(function () {
                return api.engage.ask({ page_slug: PAGE, item_key: itemKey, question: value });
            })
                .then(function (res) {
                    toast((res && res.message) || 'پرسشت ثبت شد.', 'success');
                    textarea.value = '';
                    return refresh();
                })
                .catch(function (error) {
                    toast((error && error.message) || 'ثبت پرسش ممکن نشد.', 'error');
                })
                .then(function () {
                    send.disabled = false;
                });
        });
        modal.foot.appendChild(send);
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
        refresh();
    }

    function openReport(itemKey, title) {
        if (!engageReady()) return;
        var wrapper = el('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.gap = '12px';

        var kindField = el('div', 'st-field');
        kindField.appendChild(el('label', null, 'نوع گزارش'));
        var select = el('select');
        [
            ['error', '❌ مطلب علمی اشتباه است'],
            ['typo', '✏️ غلط تایپی یا نگارشی'],
            ['suggestion', '💡 پیشنهاد بهبود'],
            ['other', '📮 موضوع دیگر'],
        ].forEach(function (pair) {
            var option = el('option', null, pair[1]);
            option.value = pair[0];
            select.appendChild(option);
        });
        kindField.appendChild(select);
        wrapper.appendChild(kindField);

        var messageField = el('div', 'st-field');
        messageField.appendChild(el('label', null, 'توضیح'));
        var textarea = el('textarea');
        textarea.rows = 4;
        textarea.placeholder = 'کدام قسمت و چه چیزی اشتباه است؟ اگر منبع داری بنویس.';
        messageField.appendChild(textarea);
        wrapper.appendChild(messageField);

        var contactField = el('div', 'st-field');
        contactField.appendChild(el('label', null, 'راه ارتباطی (اختیاری)'));
        var contact = el('input');
        contact.type = 'text';
        contact.placeholder = 'ایمیل یا آیدی تلگرام، اگر می‌خواهی جواب بگیری';
        contactField.appendChild(contact);
        wrapper.appendChild(contactField);

        var modal = openModal({ title: title ? 'گزارش مشکل — ' + title : 'گزارش مشکل', body: wrapper });

        if (isGuest()) {
            textarea.disabled = true;
            contact.disabled = true;
            modal.foot.appendChild(button('ورود / ثبت‌نام برای گزارش', 'st-btn-solid', goLogin));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            return;
        }

        var send = button('📨 ارسال گزارش', 'st-btn-solid', function () {
            var value = textarea.value.trim();
            if (value.length < 5) {
                toast('توضیح را کامل‌تر بنویس.', 'info');
                textarea.focus();
                return;
            }
            send.disabled = true;
            safeCall(function () {
                return api.engage.report({
                    page_slug: PAGE,
                    item_key: itemKey,
                    item_title: title || '',
                    kind: select.value,
                    message: value,
                    contact: contact.value.trim(),
                });
            })
                .then(function (res) {
                    toast((res && res.message) || 'گزارشت ثبت شد.', 'success');
                    closeModal();
                })
                .catch(function (error) {
                    toast((error && error.message) || 'ثبت گزارش ممکن نشد.', 'error');
                })
                .then(function () {
                    send.disabled = false;
                });
        });
        modal.foot.appendChild(send);
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
    }

    function openShare(itemKey, title) {
        var url = window.location.origin + window.location.pathname + '#' + itemKey;
        var text = (title ? title + ' — ' : '') + 'شارکوت';
        var wrapper = el('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.gap = '12px';

        var links = el('div', 'st-share-row');
        [
            ['📨 تلگرام', 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text)],
            ['💬 واتساپ', 'https://wa.me/?text=' + encodeURIComponent(text + '\n' + url)],
            ['🐦 توییتر', 'https://twitter.com/intent/tweet?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text)],
        ].forEach(function (pair) {
            var link = el('a', 'st-chip', pair[0]);
            link.href = pair[1];
            link.target = '_blank';
            link.rel = 'noopener';
            links.appendChild(link);
        });
        var copyBtn = el('button', 'st-chip', '🔗 کپی لینک');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', function () {
            copyLink(itemKey);
        });
        links.appendChild(copyBtn);
        wrapper.appendChild(links);

        var pageUrl = window.location.origin + window.location.pathname;
        var qrBox = el('div', 'st-qr');
        var qr = el('img');
        qr.alt = 'کد QR این صفحه';
        qr.loading = 'lazy';
        qr.src = 'img/qr/' + String(PAGE).replace('.html', '') + '.png';
        qr.addEventListener('error', function () {
            qrBox.hidden = true;
        });
        qrBox.appendChild(qr);
        qrBox.appendChild(el('span', 'st-hint', 'این کد را در کلاس یا گروه به اشتراک بگذار'));
        wrapper.appendChild(qrBox);
        wrapper.appendChild(el('p', 'st-hint', 'نشانی: ' + pageUrl));

        var extras = el('div', 'st-share-row');
        var booklet = el('a', 'st-chip', '🖨️ جزوهٔ چاپی کیس‌ها');
        booklet.href = 'print-cases.html';
        booklet.target = '_blank';
        booklet.rel = 'noopener';
        extras.appendChild(booklet);
        var whatsNew = el('a', 'st-chip', '🆕 تازه‌ها');
        whatsNew.href = 'whats-new.html';
        extras.appendChild(whatsNew);
        wrapper.appendChild(extras);

        var modal = openModal({ title: 'اشتراک‌گذاری', body: wrapper });
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
    }

    /* ---------- راحتی مطالعه: تمرکز، فونت، مرور سریع، خواندن صوتی، میان‌برها ---------- */
    var READ_KEY = 'charcot-reading';
    var speechState = { playing: false, utterance: null };

    function readPrefs() {
        try {
            return JSON.parse(localStorage.getItem(READ_KEY) || '{}') || {};
        } catch (e) {
            return {};
        }
    }

    function writePrefs(patch) {
        var prefs = readPrefs();
        Object.keys(patch).forEach(function (key) {
            prefs[key] = patch[key];
        });
        try {
            localStorage.setItem(READ_KEY, JSON.stringify(prefs));
        } catch (e) {
            /* بی‌اهمیت */
        }
        return prefs;
    }

    function applyReadingPrefs() {
        var prefs = readPrefs();
        var scale = Number(prefs.fontScale);
        if (!scale || scale < 0.8 || scale > 1.6) scale = 1;
        document.documentElement.style.setProperty('--st-font-scale', String(scale));
        if (document.body) {
            document.body.classList.toggle('st-focus', !!prefs.focus);
            document.body.classList.toggle('st-review', !!prefs.review);
        }
        syncReadTools();
    }

    function syncReadTools() {
        var prefs = readPrefs();
        var focusBtn = document.querySelector('[data-act="focus"]');
        if (focusBtn) focusBtn.classList.toggle('is-on', !!prefs.focus);
        var reviewBtn = document.querySelector('[data-act="review"]');
        if (reviewBtn) reviewBtn.classList.toggle('is-on', !!prefs.review);
        var speakBtn = document.querySelector('[data-act="speak"]');
        if (speakBtn) {
            speakBtn.classList.toggle('is-on', speechState.playing);
            speakBtn.textContent = speechState.playing ? '⏹ توقف خواندن' : '🔊 خواندن';
        }
    }

    function ensureReadTools() {
        var main = mainEl();
        if (!main) return;
        if (document.getElementById('stReadTools')) {
            syncReadTools();
            return;
        }
        var bar = el('div', 'st-read-tools');
        bar.id = 'stReadTools';

        var focusBtn = el('button', 'st-chip', '🎯 تمرکز');
        focusBtn.type = 'button';
        focusBtn.setAttribute('data-act', 'focus');
        focusBtn.title = 'پنهان‌کردن منو و فوتر برای مطالعهٔ متمرکز (کلید F)';
        focusBtn.addEventListener('click', toggleFocus);
        bar.appendChild(focusBtn);

        var minusBtn = el('button', 'st-chip', 'A−');
        minusBtn.type = 'button';
        minusBtn.title = 'کوچک‌کردن متن';
        minusBtn.addEventListener('click', function () {
            scaleFont(-0.1);
        });
        bar.appendChild(minusBtn);

        var plusBtn = el('button', 'st-chip', 'A+');
        plusBtn.type = 'button';
        plusBtn.title = 'بزرگ‌کردن متن';
        plusBtn.addEventListener('click', function () {
            scaleFont(0.1);
        });
        bar.appendChild(plusBtn);

        var reviewBtn = el('button', 'st-chip', '📝 مرور سریع');
        reviewBtn.type = 'button';
        reviewBtn.setAttribute('data-act', 'review');
        reviewBtn.title = 'نمایش فقط خلاصهٔ مطلب‌ها (کلید S)';
        reviewBtn.addEventListener('click', toggleReview);
        bar.appendChild(reviewBtn);

        var speakBtn = el('button', 'st-chip', '🔊 خواندن');
        speakBtn.type = 'button';
        speakBtn.setAttribute('data-act', 'speak');
        speakBtn.title = 'خواندن این صفحه با صدای بلند';
        speakBtn.addEventListener('click', toggleSpeak);
        bar.appendChild(speakBtn);

        var keysBtn = el('button', 'st-chip', '⌨️');
        keysBtn.type = 'button';
        keysBtn.title = 'میان‌برهای صفحه‌کلید (کلید ?)';
        keysBtn.setAttribute('aria-label', 'میان‌برهای صفحه‌کلید');
        keysBtn.addEventListener('click', openShortcuts);
        bar.appendChild(keysBtn);

        var installBtn = el('button', 'st-chip', '📲 نصب');
        installBtn.type = 'button';
        installBtn.title = 'افزودن شارکوت به صفحهٔ اصلی گوشی';
        installBtn.setAttribute('aria-label', 'نصب روی صفحهٔ اصلی گوشی');
        installBtn.addEventListener('click', openInstallGuide);
        bar.appendChild(installBtn);

        var toolbar = document.getElementById('stToolbar');
        if (toolbar && toolbar.parentNode) toolbar.parentNode.insertBefore(bar, toolbar.nextSibling);
        else main.insertBefore(bar, main.firstChild);

        syncReadTools();
    }

    function toggleFocus() {
        var prefs = readPrefs();
        var next = !prefs.focus;
        writePrefs({ focus: next });
        if (document.body) document.body.classList.toggle('st-focus', next);
        syncReadTools();
        toast(next ? 'حالت تمرکز روشن شد (F برای خروج).' : 'حالت تمرکز خاموش شد.', 'info');
    }

    function toggleReview() {
        var prefs = readPrefs();
        var next = !prefs.review;
        writePrefs({ review: next });
        if (document.body) document.body.classList.toggle('st-review', next);
        if (next) paintSummaries();
        syncReadTools();
        toast(next ? 'حالت مرور سریع: فقط خلاصه‌ها دیده می‌شوند.' : 'حالت مرور سریع خاموش شد.', 'info');
    }

    function scaleFont(delta) {
        var prefs = readPrefs();
        var scale = Number(prefs.fontScale) || 1;
        scale = Math.round((scale + delta) * 100) / 100;
        scale = Math.max(0.85, Math.min(1.5, scale));
        writePrefs({ fontScale: scale });
        document.documentElement.style.setProperty('--st-font-scale', String(scale));
        toast('اندازهٔ متن: ' + Math.round(scale * 100) + '٪', 'info');
    }

    /* ---------- خواندن با صدای بلند ---------- */
    function speechSupported() {
        return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
    }

    function collectSpeakText() {
        var parts = [];
        var reviewing = document.body && document.body.classList.contains('st-review');
        itemsOnPage().forEach(function (item) {
            var title = itemTitle(item);
            if (title) parts.push(title + '.');
            var content = item.querySelector('.accordion-content');
            if (!content || reviewing) return;
            var text = String(content.textContent || '').replace(/\s+/g, ' ').trim();
            if (text) parts.push(text.slice(0, 900));
        });
        return parts.join(' ');
    }

    function toggleSpeak() {
        if (!speechSupported()) {
            toast('مرورگر تو از خواندن صوتی پشتیبانی نمی‌کند.', 'info');
            return;
        }
        if (speechState.playing) {
            window.speechSynthesis.cancel();
            speechState.playing = false;
            syncReadTools();
            return;
        }
        var text = collectSpeakText();
        if (!text) {
            toast('متنی برای خواندن پیدا نشد.', 'info');
            return;
        }
        var utterance = new window.SpeechSynthesisUtterance(text.slice(0, 6000));
        utterance.lang = 'fa-IR';
        utterance.rate = 0.95;
        utterance.onend = function () {
            speechState.playing = false;
            syncReadTools();
        };
        utterance.onerror = function () {
            speechState.playing = false;
            syncReadTools();
        };
        speechState.utterance = utterance;
        speechState.playing = true;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
        syncReadTools();
        toast('خواندن شروع شد؛ دوباره بزن تا متوقف شود.', 'info');
    }

    /* ---------- نصب روی صفحهٔ اصلی گوشی ---------- */
    function openInstallGuide() {
        var ua = String((window.navigator && window.navigator.userAgent) || '');
        var isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));
        var isAndroid = /Android/.test(ua);
        var steps = isIOS
            ? [
                  'مرورگر Safari را باز کن و سایت را ببین.',
                  'دکمهٔ اشتراک‌گذاری (مربع با فلش رو به بالا) را بزن.',
                  'گزینهٔ «Add to Home Screen» / «افزودن به صفحهٔ اصلی» را انتخاب کن.',
                  'نام «شارکوت» بگذار و Add را بزن.',
              ]
            : isAndroid
              ? [
                    'مرورگر Chrome را باز کن و سایت را ببین.',
                    'منوی سه‌نقطهٔ بالا سمت راست را باز کن.',
                    'گزینهٔ «Add to Home screen» / «افزودن به صفحهٔ اصلی» را بزن.',
                    'تأیید کن تا آیکون شارکوت روی صفحهٔ گوشی بیاید.',
                ]
              : [
                    'در کامپیوتر، از منوی مرورگر «Install» یا «نصب برنامه» را بزن (کروم/اج).',
                    'در اندروید: منوی سه‌نقطه → «افزودن به صفحهٔ اصلی».',
                    'در آیفون: Safari → دکمهٔ اشتراک‌گذاری → «افزودن به صفحهٔ اصلی».',
                ];
        var wrapper = el('div');
        var list = el('ol', 'st-keys');
        list.style.gridTemplateColumns = '1fr';
        steps.forEach(function (step) {
            list.appendChild(el('li', null, step));
        });
        wrapper.appendChild(list);
        wrapper.appendChild(
            el('p', 'st-hint', 'بعد از نصب، آیکون شارکوت مثل یک برنامه باز می‌شود و لازم نیست هر بار آدرس را تایپ کنی.')
        );
        var modal = openModal({ title: '📲 نصب شارکوت روی صفحهٔ اصلی', body: wrapper });
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
    }

    /* ---------- میان‌برهای صفحه‌کلید ---------- */
    function currentItem() {
        var items = itemsOnPage();
        if (!items.length) return null;
        var best = items[0];
        var bestDistance = Infinity;
        var middle = window.innerHeight / 2;
        items.forEach(function (item) {
            var rect = item.getBoundingClientRect();
            var distance = Math.abs(rect.top + rect.height / 2 - middle);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = item;
            }
        });
        return best;
    }

    function jumpItem(step) {
        var items = itemsOnPage();
        if (!items.length) return;
        var current = currentItem();
        var index = items.indexOf(current);
        var target = items[Math.max(0, Math.min(items.length - 1, (index === -1 ? 0 : index) + step))];
        if (!target) return;
        var header = target.querySelector('.accordion-header');
        if (header && header.getAttribute('aria-expanded') !== 'true') {
            try {
                header.click();
            } catch (e) {
                /* بی‌اهمیت */
            }
        }
        try {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (e) {
            target.scrollIntoView();
        }
    }

    function initShortcuts() {
        document.addEventListener('keydown', function (event) {
            var target = event.target;
            var tag = (target && target.tagName) || '';
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (target && target.isContentEditable)) return;
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            var key = String(event.key || '').toLowerCase();
            if (key === 'j' || key === 'k') {
                event.preventDefault();
                jumpItem(key === 'j' ? 1 : -1);
            } else if (key === 'r') {
                event.preventDefault();
                var item = currentItem();
                if (item) toggleRead(item.id, null);
            } else if (key === 'f') {
                event.preventDefault();
                toggleFocus();
            } else if (key === 's') {
                event.preventDefault();
                toggleReview();
            } else if (key === '/') {
                event.preventDefault();
                var searchBtn = document.getElementById('searchBtn');
                if (searchBtn) searchBtn.click();
            } else if (key === '?') {
                event.preventDefault();
                openShortcuts();
            } else if (key === 'escape' && S.modal) {
                closeModal();
            }
        });
    }

    function openShortcuts() {
        var list = el('ul', 'st-keys');
        [
            ['J / K', 'مطلب بعدی / قبلی'],
            ['R', 'علامت «خواندم» برای مطلب جاری'],
            ['F', 'روشن/خاموش حالت تمرکز'],
            ['S', 'حالت مرور سریع (فقط خلاصه‌ها)'],
            ['/', 'جست‌وجو'],
            ['Ctrl + K', 'جست‌وجو (هر جا)'],
            ['Esc', 'بستن پنجره'],
            ['?', 'همین راهنما'],
        ].forEach(function (pair) {
            var item = el('li');
            item.appendChild(el('kbd', null, pair[0]));
            item.appendChild(el('span', null, pair[1]));
            list.appendChild(item);
        });
        var wrapper = el('div');
        wrapper.appendChild(list);
        wrapper.appendChild(
            el('p', 'st-hint', 'میان‌برها وقتی کار می‌کنند که داخل کادر متن یا جست‌وجو نباشی.')
        );
        var modal = openModal({ title: '⌨️ میان‌برهای صفحه‌کلید', body: wrapper });
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
    }

    /* ---------- خلاصهٔ یک‌خطی هر مطلب ---------- */
    function deriveSummary(item) {
        var known = S.summaries[item.id];
        if (known) return known;
        var content = item.querySelector('.accordion-content');
        var text = content ? String(content.textContent || '').replace(/\s+/g, ' ').trim() : '';
        if (!text) return '';
        var match = text.match(/^(.{20,180}?[.!؟…])\s/);
        return (match ? match[1] : text.slice(0, 160)).trim();
    }

    function paintSummaries() {
        itemsOnPage().forEach(function (item) {
            var header = item.querySelector('.accordion-header');
            if (!header) return;
            var summary = item.querySelector('.st-item-summary');
            if (!summary) {
                summary = el('p', 'st-item-summary');
                if (header.nextSibling) header.parentNode.insertBefore(summary, header.nextSibling);
                else header.parentNode.appendChild(summary);
            }
            summary.textContent = deriveSummary(item);
        });
    }

    function loadSummaries() {
        return safeCall(function () {
            return api.site.content(PAGE);
        }).then(function (data) {
            var items = (data && data.items) || [];
            items.forEach(function (row) {
                if (row && row.summary) S.summaries[row.item_key] = row.summary;
            });
            paintSummaries();
        });
    }

    /* ---------- هایلایت متن ---------- */
    function initSelectionHelper() {
        var button = el('button', 'st-select-btn', '📌 یادداشت روی این جمله');
        button.type = 'button';
        document.body.appendChild(button);
        var currentQuote = '';

        function hide() {
            button.classList.remove('is-open');
        }

        function show() {
            var selection = window.getSelection && window.getSelection();
            if (!selection || selection.isCollapsed) return hide();
            var text = String(selection.toString() || '').trim();
            if (text.length < 12) return hide();
            var main = mainEl();
            if (!main) return hide();
            var anchorNode = selection.anchorNode;
            if (!anchorNode || !main.contains(anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentNode)) return hide();
            var item = closestItem(anchorNode);
            if (!item) return hide();

            var range = selection.getRangeAt(0);
            var rect = range.getBoundingClientRect();
            currentQuote = text.slice(0, 700);
            button.setAttribute('data-key', item.id);
            button.style.top = window.scrollY + rect.bottom + 8 + 'px';
            button.style.left = window.scrollX + Math.max(8, rect.left) + 'px';
            button.classList.add('is-open');
        }

        function closestItem(node) {
            var node2 = node && node.nodeType === 1 ? node : node && node.parentNode;
            while (node2 && node2 !== document.body) {
                if (node2.classList && node2.classList.contains('accordion-item') && node2.id) return node2;
                node2 = node2.parentNode;
            }
            return null;
        }

        document.addEventListener('selectionchange', function () {
            window.setTimeout(function () {
                var selection = window.getSelection && window.getSelection();
                if (!selection || selection.isCollapsed) hide();
                else show();
            }, 60);
        });

        document.addEventListener('mousedown', function (event) {
            if (event.target !== button) hide();
        });

        button.addEventListener('click', function (event) {
            event.preventDefault();
            var key = button.getAttribute('data-key');
            hide();
            var item = document.getElementById(key);
            openNotes(key, currentQuote, item ? itemTitle(item) : '');
        });

        window.addEventListener('scroll', hide, { passive: true });
    }

    /* ---------- آزمون ---------- */
    function loadQuestions() {
        if (S.quizCache[PAGE]) return Promise.resolve(S.quizCache[PAGE]);
        return safeCall(function () {
            return api.study.quiz.questions(PAGE);
        }).then(function (rows) {
            S.quizCache[PAGE] = rows || [];
            return S.quizCache[PAGE];
        });
    }

    function openQuiz() {
        if (!S.settings.quiz) return;
        if (isGuest()) {
            var box = el('div');
            box.appendChild(el('p', 'st-hint', 'برای شرکت در آزمون و ذخیرهٔ کارنامه، اول وارد حساب خود شو. شرکت در آزمون رایگان است.'));
            var modal = openModal({ title: '🧠 آزمون این بخش', body: box });
            modal.foot.appendChild(button('ورود / ثبت‌نام', 'st-btn-solid', goLogin));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            return;
        }

        var loading = el('div', 'st-empty', 'در حال بارگذاری سؤال‌ها…');
        var modal = openModal({ title: '🧠 آزمون این بخش', body: loading });

        loadQuestions()
            .then(function (questions) {
                if (!questions.length) {
                    clear(loading);
                    loading.appendChild(el('p', 'st-hint', 'برای این بخش هنوز سؤالی ثبت نشده است. از پنل ادمین می‌توانی سؤال اضافه کنی.'));
                    return;
                }
                startQuiz(modal, questions);
            })
            .catch(function () {
                clear(loading);
                loading.appendChild(el('p', 'st-hint', 'بارگذاری سؤال‌ها ممکن نشد.'));
            });
    }

    function startQuiz(modal, questions) {
        var state = { index: 0, answers: [], chosen: null, questions: questions };
        renderQuiz();

        function renderQuiz() {
            clear(modal.body);
            clear(modal.foot);
            var question = state.questions[state.index];
            state.chosen = null;

            var meta = el('div', 'st-quiz-meta');
            meta.appendChild(el('span', null, 'سؤال ' + (state.index + 1) + ' از ' + state.questions.length));
            if (question.difficulty) meta.appendChild(el('span', null, 'سطح: ' + question.difficulty));
            modal.body.appendChild(meta);

            modal.body.appendChild(el('p', 'st-quiz-stem', question.stem));

            var options = el('div', 'st-options');
            (question.options || []).forEach(function (option, index) {
                var btn = el('button', 'st-option');
                btn.type = 'button';
                var num = el('span', 'st-option-num', String(index + 1));
                btn.appendChild(num);
                btn.appendChild(el('span', null, option));
                btn.addEventListener('click', function () {
                    if (btn.disabled) return;
                    options.querySelectorAll('.st-option').forEach(function (other) {
                        other.classList.remove('is-selected');
                    });
                    btn.classList.add('is-selected');
                    state.chosen = index;
                    submit.disabled = false;
                });
                options.appendChild(btn);
            });
            modal.body.appendChild(options);

            var feedback = el('div');
            modal.body.appendChild(feedback);

            var submit = button('ثبت پاسخ', 'st-btn-solid', function () {
                if (state.chosen === null) return;
                submit.disabled = true;
                var questionId = question.id;
                safeCall(function () {
                    return api.study.quiz.submit(questionId, state.chosen);
                })
                    .then(function (result) {
                        state.answers.push({ correct: result.correct, chosen: state.chosen, answer: result.answer_index });
                        showFeedback(result);
                        clear(modal.foot);
                        var last = state.index === state.questions.length - 1;
                        modal.foot.appendChild(
                            button(last ? 'پایان و کارنامه' : 'سؤال بعدی ←', 'st-btn-solid', function () {
                                if (last) renderSummary();
                                else {
                                    state.index += 1;
                                    renderQuiz();
                                }
                            })
                        );
                    })
                    .catch(function (error) {
                        submit.disabled = false;
                        feedback.innerHTML = '';
                        feedback.appendChild(
                            el('p', 'st-hint', (error && error.message) || 'ثبت پاسخ ممکن نشد.')
                        );
                    });
            });
            submit.disabled = true;
            modal.foot.appendChild(submit);
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));

            function showFeedback(result) {
                options.querySelectorAll('.st-option').forEach(function (option, index) {
                    option.disabled = true;
                    if (index === result.answer_index) option.classList.add('is-correct');
                    else if (index === state.chosen) option.classList.add('is-wrong');
                });
                clear(feedback);
                var box = el('div', 'st-feedback ' + (result.correct ? 'is-ok' : 'is-bad'));
                box.appendChild(el('strong', null, result.correct ? '✅ درست بود!' : '❌ پاسخ درست گزینهٔ ' + (result.answer_index + 1) + ' است.'));
                if (result.explanation) box.appendChild(el('span', null, result.explanation));
                feedback.appendChild(box);
            }

            function renderSummary() {
                clear(modal.body);
                clear(modal.foot);
                var correct = state.answers.filter(function (row) {
                    return row.correct;
                }).length;
                var percent = Math.round((correct / state.questions.length) * 100);
                modal.body.appendChild(el('h4', null, 'کارنامهٔ این آزمون'));
                modal.body.appendChild(
                    el('p', 'st-quiz-stem', correct + ' پاسخ درست از ' + state.questions.length + ' سؤال (' + percent + '٪)')
                );
                var hint = el('p', 'st-hint', 'نتیجه‌ها در پنل کاربری‌ات ذخیره شد. با دکمهٔ «آزمون مجدد» می‌توانی دوباره شرکت کنی.');
                modal.body.appendChild(hint);
                modal.foot.appendChild(
                    button('🔄 آزمون مجدد', 'st-btn-solid', function () {
                        state = { index: 0, answers: [], chosen: null, questions: state.questions };
                        renderQuiz();
                    })
                );
                modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            }
        }
    }

    /* ---------- فلش‌کارت ---------- */
    function loadDeck() {
        if (S.cardCache[PAGE]) return Promise.resolve(S.cardCache[PAGE]);
        return safeCall(function () {
            return api.study.cards.deck(PAGE);
        }).then(function (cards) {
            var deck = (cards || []).filter(function (card) {
                return card.front;
            });
            S.cardCache[PAGE] = deck;
            return deck;
        });
    }

    function openCards() {
        if (!S.settings.flashcards) return;
        var loading = el('div', 'st-empty', 'در حال بارگذاری فلش‌کارت‌ها…');
        var modal = openModal({ title: '🃏 فلش‌کارت این بخش', body: loading });

        loadDeck()
            .then(function (deck) {
                if (!deck.length) {
                    clear(loading);
                    loading.appendChild(
                        el('p', 'st-hint', 'برای این بخش هنوز فلش‌کارتی ساخته نشده است. از پنل ادمین می‌توانی کارت اضافه کنی.')
                    );
                    return;
                }
                renderDeck(modal, deck);
            })
            .catch(function () {
                clear(loading);
                loading.appendChild(el('p', 'st-hint', 'بارگذاری فلش‌کارت‌ها ممکن نشد.'));
            });
    }

    function renderDeck(modal, deck) {
        if (isGuest()) {
            clear(modal.body);
            clear(modal.foot);
            modal.body.appendChild(
                el('p', 'st-hint', 'برای استفاده از تکرار فاصله‌دار و ذخیرهٔ جعبهٔ مرور، اول وارد حساب خود شو.')
            );
            modal.body.appendChild(el('div', 'st-flash', deck[0].front));
            modal.foot.appendChild(button('ورود / ثبت‌نام', 'st-btn-solid', goLogin));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            return;
        }

        // کارت‌های سررسیده اول، بعد کارت‌های جدید، بعد بقیه
        var ordered = deck.slice().sort(function (a, b) {
            var scoreA = a.due ? (a.seen ? 0 : 1) : 2;
            var scoreB = b.due ? (b.seen ? 0 : 1) : 2;
            return scoreA - scoreB;
        });
        var queue = ordered.filter(function (card) {
            return card.due;
        });
        if (!queue.length) queue = ordered.slice(0, 10);

        var state = { index: 0, flipped: false, done: 0, again: 0 };

        function render() {
            clear(modal.body);
            clear(modal.foot);
            if (state.index >= queue.length) return summary();
            var card = queue[state.index];
            state.flipped = false;

            var meta = el('div', 'st-quiz-meta');
            meta.appendChild(el('span', null, 'کارت ' + (state.index + 1) + ' از ' + queue.length));
            meta.appendChild(el('span', null, 'جعبه: ' + (card.box || '—')));
            modal.body.appendChild(meta);

            var flash = el('div', 'st-flash', card.front);
            flash.setAttribute('role', 'button');
            flash.setAttribute('tabindex', '0');
            flash.setAttribute('aria-label', 'نمایش پاسخ');
            modal.body.appendChild(flash);

            var hint = el('div', 'st-flash-hint', 'برای دیدن پاسخ، روی کارت بزن.');
            modal.body.appendChild(hint);

            function flip() {
                if (state.flipped) return;
                state.flipped = true;
                flash.classList.add('is-back');
                flash.textContent = card.back || '(پاسخی ثبت نشده)';
                hint.textContent = card.hint ? '💡 ' + card.hint : 'چقدر خوب یادت بود؟';
                clear(modal.foot);
                var grades = el('div', 'st-grades');
                [
                    ['again', '❌ فراموش کردم'],
                    ['good', '🙂 یادم بود'],
                    ['easy', '🚀 خیلی راحت'],
                ].forEach(function (pair) {
                    var chip = button(pair[1], 'st-chip', function () {
                        grade(card.id, pair[0]);
                    });
                    chip.setAttribute('data-grade', pair[0]);
                    grades.appendChild(chip);
                });
                modal.foot.appendChild(grades);
                modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
            }

            flash.addEventListener('click', flip);
            flash.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    flip();
                }
            });

            clear(modal.foot);
            modal.foot.appendChild(button('نمایش پاسخ', 'st-btn-solid', flip));
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
        }

        function grade(cardId, value) {
            safeCall(function () {
                return api.study.cards.review(cardId, value);
            })
                .then(function () {
                    state.done += 1;
                    if (value === 'again') state.again += 1;
                    state.index += 1;
                    render();
                })
                .catch(function (error) {
                    toast((error && error.message) || 'ثبت مرور ممکن نشد.', 'error');
                });
        }

        function summary() {
            clear(modal.body);
            clear(modal.foot);
            modal.body.appendChild(el('h4', null, 'مرور این بخش تمام شد'));
            modal.body.appendChild(
                el('p', 'st-quiz-stem', state.done + ' کارت مرور شد؛ ' + state.again + ' کارت به جعبهٔ یک برگشت.')
            );
            modal.body.appendChild(
                el('p', 'st-hint', 'کارت‌ها بر اساس تکرار فاصله‌دار (لایتنر) زمان‌بندی شدند؛ کارت‌های سخت زودتر و کارت‌های آسان دیرتر برمی‌گردند.')
            );
            modal.foot.appendChild(
                button('🔄 مرور دوباره', 'st-btn-solid', function () {
                    state = { index: 0, flipped: false, done: 0, again: 0 };
                    S.cardCache = Object.create(null);
                    loadDeck().then(function (fresh) {
                        queue = fresh.length ? fresh : queue;
                        render();
                    });
                })
            );
            modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));
        }

        render();
    }

    /* ---------- واژه‌نامه ---------- */
    function openGlossary() {
        if (!S.settings.glossary) return;
        var wrapper = el('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.gap = '12px';

        var field = el('div', 'st-field');
        var input = el('input');
        input.type = 'search';
        input.placeholder = 'جست‌وجوی اصطلاح (فارسی یا انگلیسی)…';
        input.setAttribute('aria-label', 'جست‌وجوی واژه‌نامه');
        field.appendChild(input);
        wrapper.appendChild(field);

        var list = el('ul', 'st-glossary-list');
        var empty = el('div', 'st-empty', 'در حال بارگذاری…');
        wrapper.appendChild(list);
        wrapper.appendChild(empty);

        var modal = openModal({ title: '📖 واژه‌نامهٔ پزشکی', body: wrapper });
        modal.foot.appendChild(button('بستن', 'st-btn-ghost', closeModal));

        function render(rows) {
            clear(list);
            if (!rows.length) {
                empty.style.display = 'block';
                empty.textContent = 'واژه‌ای پیدا نشد.';
                return;
            }
            empty.style.display = 'none';
            rows.forEach(function (row) {
                var item = el('li', 'st-glossary-item');
                item.appendChild(el('b', null, row.term_en));
                if (row.term_fa) item.appendChild(el('span', 'st-term-fa', row.term_fa));
                if (row.definition) item.appendChild(el('p', null, row.definition));
                list.appendChild(item);
            });
        }

        var timer = null;
        input.addEventListener('input', function () {
            if (timer) window.clearTimeout(timer);
            timer = window.setTimeout(function () {
                var term = input.value.trim();
                safeCall(function () {
                    return api.study.glossary.search(term);
                }).then(render);
            }, 180);
        });

        safeCall(function () {
            return api.study.glossary.all();
        })
            .then(function (rows) {
                S.glossary = rows || [];
                if (!S.glossary.length) {
                    empty.textContent = 'هنوز واژه‌ای ثبت نشده است.';
                    return;
                }
                render(S.glossary.slice(0, 80));
                window.setTimeout(function () {
                    input.focus();
                }, 60);
            })
            .catch(function () {
                empty.textContent = 'بارگذاری واژه‌نامه ممکن نشد.';
            });
    }

    /* ---------- قدم بعدی و مطالب مرتبط ---------- */
    function addNextStep() {
        var main = mainEl();
        if (!main || $('#stNext')) return;
        var index = LEARNING_ORDER.indexOf(PAGE);
        if (index === -1) return;
        var next = LEARNING_ORDER[index + 1];
        var previous = index > 0 ? LEARNING_ORDER[index - 1] : '';

        var box = el('div', 'st-next');
        box.id = 'stNext';
        var text = el('div', 'st-next-text');
        if (next) {
            text.appendChild(el('span', null, 'قدم بعدی مسیر یادگیری'));
            text.appendChild(el('strong', null, pageTitle(next)));
        } else {
            text.appendChild(el('span', null, 'این آخرین ایستگاه مسیر است'));
            text.appendChild(el('strong', null, 'حالا سراغ کیس‌های بالینی و یادداشت‌ها برو'));
        }
        box.appendChild(text);

        var actions = el('div');
        actions.style.display = 'flex';
        actions.style.gap = '8px';
        actions.style.flexWrap = 'wrap';

        if (next) {
            actions.appendChild(
                button('ادامه: ' + pageTitle(next) + ' ←', 'st-btn-solid', function () {
                    window.location.href = next;
                })
            );
        }
        if (previous) {
            actions.appendChild(
                button('بازگشت به ' + pageTitle(previous), 'st-btn-ghost', function () {
                    window.location.href = previous;
                })
            );
        }
        box.appendChild(actions);

        var related = $('#stRelated');
        if (related && related.parentNode === main) main.insertBefore(box, related);
        else main.appendChild(box);
    }

    function addRelated() {
        var main = mainEl();
        if (!main || $('#stRelated')) return;
        fetch('js/search-index.json', { cache: 'force-cache' })
            .then(function (res) {
                return res.ok ? res.json() : null;
            })
            .then(function (data) {
                var pages = (data && data.pages) || {};
                var mine = pages[PAGE];
                if (!mine) return;
                var suggestions = relatedPages(mine, pages, PAGE);
                if (!suggestions.length) return;
                var box = el('section', 'st-related');
                box.id = 'stRelated';
                box.appendChild(el('h2', null, 'مطالب مرتبط'));
                var list = el('ul', 'st-related-list');
                suggestions.forEach(function (row) {
                    var link = el('a');
                    link.href = row.page + (row.id ? '#' + row.id : '');
                    link.appendChild(el('b', null, row.title));
                    link.appendChild(el('span', null, pageTitle(row.page) + (row.section ? ' • ' + row.section : '')));
                    var li = el('li');
                    li.appendChild(link);
                    list.appendChild(li);
                });
                box.appendChild(list);
                main.appendChild(box);
                addNextStep();
            })
            .catch(function () {
                /* بی‌اهمیت */
            });
    }

    function relatedPages(mine, pages, skip) {
        var keywords = topKeywords(mine);
        if (!keywords.length) return [];
        var results = [];

        Object.keys(pages).forEach(function (slug) {
            if (slug === skip || slug === 'index.html') return;
            var page = pages[slug];
            var best = { score: 0, section: '', id: '' };
            (page.sections || []).forEach(function (section) {
                var text = normalize((section.title || '') + ' ' + (section.text || ''));
                var score = 0;
                keywords.forEach(function (word) {
                    if (text.indexOf(word) !== -1) score += 1;
                });
                if (score > best.score) best = { score: score, section: section.title || '', id: section.id || '' };
            });
            if (best.score > 0) {
                results.push({
                    page: slug,
                    title: page.title || pageTitle(slug),
                    score: best.score,
                    section: best.section,
                    id: best.id,
                });
            }
        });

        return results
            .sort(function (a, b) {
                return b.score - a.score;
            })
            .slice(0, 3);
    }

    function topKeywords(page) {
        var counts = Object.create(null);
        (page.sections || []).forEach(function (section) {
            var words = normalize((section.title || '') + ' ' + (section.text || '')).split(' ');
            words.forEach(function (word) {
                if (word.length < 4) return;
                if (STOPWORDS.indexOf(word) !== -1) return;
                counts[word] = (counts[word] || 0) + 1;
            });
        });
        return Object.keys(counts)
            .sort(function (a, b) {
                return counts[b] - counts[a];
            })
            .slice(0, 14);
    }

    /* ---------- رصد تغییر DOM (بعد از اعمال محتوای Supabase) ---------- */
    function observe() {
        var main = mainEl();
        if (!main || !window.MutationObserver) return;
        var queued = false;
        var observer = new MutationObserver(function () {
            if (queued) return;
            queued = true;
            window.setTimeout(function () {
                queued = false;
                paintItems();
                addNextStep();
            }, 120);
        });
        observer.observe(main, { childList: true, subtree: true });
        if (window.charcotRefreshUI && typeof window.charcotRefreshUI === 'function') {
            var original = window.charcotRefreshUI;
            window.charcotRefreshUI = function () {
                var result = original.apply(this, arguments);
                window.setTimeout(function () {
                    paintItems();
                    addNextStep();
                }, 60);
                return result;
            };
        }
    }

    /* ---------- کاربر ---------- */
    function onUser(user) {
        S.user = user || null;
        if (!S.user) {
            S.read = Object.create(null);
            S.notes = [];
            S.myRatings = Object.create(null);
            paintReadState();
            renderProgress();
            paintRatings();
            return;
        }
        loadProgress().then(function () {
            paintReadState();
            renderProgress();
        });
        loadMyRatings();
    }

    /* ---------- شروع ---------- */
    function start() {
        var main = mainEl();
        if (!main) return;
        // صفحه‌های پنل و ادمین به این رابط نیازی ندارند
        if (document.body && /panel-page|admin-page/.test(document.body.className)) return;

        ensureToolbar();
        paintItems();
        observe();
        initSelectionHelper();
        addRelated();
        applyReadingPrefs();
        ensureReadTools();
        initShortcuts();
        loadSummaries();

        loadSettings().then(function () {
            ensureToolbar();
            renderProgress();
        });

        loadRatings();
        trackView();
        initDwellTracking();

        if (typeof api.onUserChange === 'function') api.onUserChange(onUser);
        else onUser(api.user);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();