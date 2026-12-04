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
            paintReadState();
            renderProgress();
            return;
        }
        loadProgress().then(function () {
            paintReadState();
            renderProgress();
        });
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

        loadSettings().then(function () {
            ensureToolbar();
            renderProgress();
        });

        trackView();

        if (typeof api.onUserChange === 'function') api.onUserChange(onUser);
        else onUser(api.user);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();