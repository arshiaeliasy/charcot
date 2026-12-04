/* ============================================================
   شارکوت | Charcot — هش و بررسی رمز عبور (scrypt، بدون وابستگی)
   ------------------------------------------------------------
   قالب ذخیره: scrypt$N$r$p$saltB64$hashB64
   مقایسه با timingSafeEqual انجام می‌شود تا زمان پاسخ لو ندهد.
   ============================================================ */

import crypto from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

function scrypt(password, salt, params) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(
            String(password),
            salt,
            params.keylen,
            { N: params.N, r: params.r, p: params.p, maxmem: 128 * params.N * params.r * 2 },
            (err, derived) => (err ? reject(err) : resolve(derived))
        );
    });
}

/** ساخت هش رمز عبور */
export async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = await scrypt(password, salt, PARAMS);
    return [
        'scrypt',
        PARAMS.N,
        PARAMS.r,
        PARAMS.p,
        salt.toString('base64'),
        derived.toString('base64'),
    ].join('$');
}

/** بررسی رمز عبور در برابر هش ذخیره‌شده */
export async function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const params = {
        N: parseInt(parts[1], 10),
        r: parseInt(parts[2], 10),
        p: parseInt(parts[3], 10),
        keylen: 64,
    };
    if (!Number.isFinite(params.N) || !Number.isFinite(params.r) || !Number.isFinite(params.p)) return false;
    let salt;
    let expected;
    try {
        salt = Buffer.from(parts[4], 'base64');
        expected = Buffer.from(parts[5], 'base64');
    } catch {
        return false;
    }
    let derived;
    try {
        derived = await scrypt(password, salt, params);
    } catch {
        return false;
    }
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
}

/** پسوردهای بسیار رایج که هرگز پذیرفته نمی‌شوند */
const WEAK_LIST = new Set([
    'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
    'qwerty123', 'qwertyui', 'iloveyou', 'admin123', 'administrator', 'charcot123',
    'letmein1', 'welcome1', 'football', 'monkey123', 'abc12345', '1q2w3e4r',
]);

/**
 * سنجش قدرت رمز عبور.
 * @returns {{ok: boolean, message?: string, score: number}}
 */
export function checkPasswordStrength(password, { min = 8, label = 'رمز عبور' } = {}) {
    const value = String(password ?? '');
    if (value.length < min) {
        return { ok: false, score: 0, message: `${label} باید حداقل ${min} کاراکتر باشد.` };
    }
    if (value.length > 200) {
        return { ok: false, score: 0, message: `${label} بیش از حد بلند است (حداکثر ۲۰۰ کاراکتر).` };
    }
    if (WEAK_LIST.has(value.toLowerCase())) {
        return { ok: false, score: 1, message: `${label} بسیار حدس‌زدنی است؛ رمز دیگری انتخاب کن.` };
    }
    if (/^(.)\1+$/.test(value) || /^[0-9]+$/.test(value)) {
        return { ok: false, score: 1, message: `${label} باید شامل حرف و رقم باشد، نه فقط یک الگوی ساده.` };
    }
    let score = 0;
    if (/[a-z]/.test(value)) score += 1;
    if (/[A-Z]/.test(value)) score += 1;
    if (/[0-9]/.test(value)) score += 1;
    if (/[^A-Za-z0-9]/.test(value)) score += 1;
    if (value.length >= 12) score += 1;
    // رمزهای فقط‌حرفی با طول کم، ضعیف شمرده می‌شوند (مثلاً «mypassword»)
    if (score <= 1 && value.length < 14) {
        return {
            ok: false,
            score,
            message: `${label} ضعیف است؛ ترکیبی از حرف بزرگ و کوچک، رقم و علامت بگذار.`,
        };
    }
    return { ok: true, score };
}

/** تولید رمز تصادفی خوانا (برای ادمین و رمز موقت) */
export function generatePassword(length = 18) {
    const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%*?';
    let out = '';
    while (out.length < length) {
        const bytes = crypto.randomBytes(length * 2);
        for (const byte of bytes) {
            if (out.length >= length) break;
            // جلوگیری از سوگیری با حذف باقی‌مانده
            if (byte >= Math.floor(256 / alphabet.length) * alphabet.length) continue;
            out += alphabet[byte % alphabet.length];
        }
    }
    return out;
}

/** تولید توکن یک‌بارمصرف (برای بازیابی رمز) + هش آن */
export function generateToken(bytes = 32) {
    return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}
