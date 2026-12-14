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

export async function userFromToken(env, token) {
    if (!token) return null;
    const row = await env.DB.prepare('SELECT user FROM sessions WHERE token_hash = ?').bind(await sha256(token)).first();
    return row ? row.user : null;
}
