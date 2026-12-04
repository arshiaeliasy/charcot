/* بررسی تطابق شناسه‌های panel.js با panel.html و admin.js با admin.html */
import fs from 'node:fs';

function idsInHtml(file) {
    const html = fs.readFileSync(file, 'utf8');
    const ids = new Set();
    for (const m of html.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
    return ids;
}

function idsInJs(file) {
    const js = fs.readFileSync(file, 'utf8');
    const ids = new Set();
    for (const m of js.matchAll(/(?:\$\(|getElementById\()\s*'([^']+)'/g)) ids.add(m[1]);
    for (const m of js.matchAll(/querySelector\(\s*'#([A-Za-z0-9_-]+)'/g)) ids.add(m[1]);
    return ids;
}

/* شناسه‌هایی که در جاوااسکریپت به‌صورت پویا ساخته می‌شوند (مثل 'view' + Name) */
const DYNAMIC_PREFIXES = ['view', 'tab'];
/* شناسه‌هایی که در زمان اجرا ساخته می‌شوند و در HTML قالبی نیستند */
const DYNAMIC_IDS = new Set(['rvExamTimer']);
/* فیلدهای فرم مودال‌های ویرایشگر که در زمان اجرا ساخته می‌شوند
   (مثل eqOpt0، ecFront، etEn) */
const DYNAMIC_ID_RE = /^(eq|ec|et)([A-Z0-9]|$)/;

let problems = 0;
for (const [html, js] of [['panel.html', 'js/panel.js'], ['admin.html', 'js/admin.js']]) {
    const have = idsInHtml(html);
    const want = idsInJs(js);
    const missing = [...want].filter(
        (id) => !have.has(id) && !DYNAMIC_PREFIXES.includes(id) && !DYNAMIC_ID_RE.test(id) && !DYNAMIC_IDS.has(id)
    );
    console.log(`${js} → ${html}: شناسه‌های ارجاع‌شده=${want.size} موجود=${have.size} گم‌شده=${missing.length}`);
    if (missing.length) {
        problems += missing.length;
        console.log('   گم‌شده:', missing.join(', '));
    }
}

// کلاس‌های CSS استفاده‌شده در HTML داشبوردها که در panel.css تعریف نشده‌اند
const css =
    fs.readFileSync('css/panel.css', 'utf8') +
    fs.readFileSync('css/style.css', 'utf8') +
    fs.readFileSync('css/study.css', 'utf8');
for (const html of ['panel.html', 'admin.html']) {
    const text = fs.readFileSync(html, 'utf8');
    const classes = new Set();
    for (const m of text.matchAll(/class="([^"]+)"/g)) {
        for (const cls of m[1].split(/\s+/)) if (cls) classes.add(cls);
    }
    const unstyled = [...classes].filter((cls) => !new RegExp('\\.' + cls.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&') + '(?![A-Za-z0-9_-])').test(css));
    console.log(`${html}: کلاس‌ها=${classes.size} بدون استایل=${unstyled.length}${unstyled.length ? ' → ' + unstyled.join(', ') : ''}`);
}

process.exit(problems ? 1 : 0);
