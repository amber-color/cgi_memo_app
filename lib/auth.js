const PBKDF2_ITERATIONS = 10000;

function toHex(buf) {
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
    return new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
}

async function pbkdf2(pw, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
    return toHex(bits);
}

export async function hashPassword(pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${await pbkdf2(pw, salt, PBKDF2_ITERATIONS)}`;
}

export function isHashed(stored) {
    return stored.startsWith('pbkdf2$');
}

export async function verifyPassword(pw, stored) {
    if (!isHashed(stored)) return pw === stored;
    const [, iter, saltHex, hash] = stored.split('$');
    return (await pbkdf2(pw, fromHex(saltHex), parseInt(iter))) === hash;
}

export async function sha256(text) {
    return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function newToken() {
    return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export function jstNow() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

// ===== ログイン失敗の回数制限（15分で10回まで） =====
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MAX_FAILURES = 10;

export async function isLockedOut(env, id) {
    const row = await env.DB.prepare('SELECT failures, window_start FROM login_attempts WHERE key = ?').bind('login:' + id).first();
    return !!row && Date.now() - row.window_start < LOCK_WINDOW_MS && row.failures >= LOCK_MAX_FAILURES;
}

export async function recordLoginFailure(env, id) {
    const now = Date.now();
    const row = await env.DB.prepare('SELECT failures, window_start FROM login_attempts WHERE key = ?').bind('login:' + id).first();
    if (!row || now - row.window_start >= LOCK_WINDOW_MS) {
        await env.DB.prepare('INSERT OR REPLACE INTO login_attempts (key, failures, window_start) VALUES (?, 1, ?)').bind('login:' + id, now).run();
    } else {
        await env.DB.prepare('UPDATE login_attempts SET failures = failures + 1 WHERE key = ?').bind('login:' + id).run();
    }
}

export async function clearLoginFailures(env, id) {
    await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind('login:' + id).run();
}

// ID とパスワードを確かめる。成功ならユーザーID、失敗なら null（回数制限つき）
export async function checkLogin(env, id, pw) {
    if (!id || !pw || (await isLockedOut(env, id))) return { ok: false, locked: await isLockedOut(env, id) };
    const user = await env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(id).first();
    if (!user || !(await verifyPassword(pw, user.password))) {
        await recordLoginFailure(env, id);
        return { ok: false, locked: false };
    }
    if (!isHashed(user.password)) {
        await env.DB.prepare('UPDATE users SET password = ? WHERE id = ?').bind(await hashPassword(pw), id).run();
    }
    await clearLoginFailures(env, id);
    return { ok: true };
}

export async function userFromToken(env, token) {
    if (!token) return null;
    const row = await env.DB.prepare('SELECT user FROM sessions WHERE token_hash = ?').bind(await sha256(token)).first();
    return row ? row.user : null;
}
