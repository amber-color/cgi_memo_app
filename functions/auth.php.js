import { hashPassword, isHashed, verifyPassword, sha256, newToken, jstNow } from '../lib/auth.js';

export async function onRequestPost({ request, env }) {
    const form = await request.formData();
    const mode = form.get('mode') || '';
    const id = (form.get('id') || '').trim();
    const pw = form.get('pw') || '';

    const h = { 'Content-Type': 'text/plain; charset=UTF-8' };
    const res = (text, extra = {}) => new Response(text, { headers: { ...h, ...extra } });

    if (mode === 'logout') {
        const token = form.get('token') || '';
        if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
        return res('ログアウトしました。');
    }

    if (!id || !pw) return res('IDとパスワードを入力してください。');

    if (mode === 'register') {
        const existing = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
        if (existing) return res('そのIDは使われています。');
        await env.DB.prepare('INSERT INTO users (id, password) VALUES (?, ?)').bind(id, await hashPassword(pw)).run();
        return res('登録完了しました。ログインしてください。');
    }

    if (mode === 'login') {
        const user = await env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(id).first();
        if (!user || !(await verifyPassword(pw, user.password))) {
            return res('IDまたはパスワードが間違っています。');
        }
        if (!isHashed(user.password)) {
            await env.DB.prepare('UPDATE users SET password = ? WHERE id = ?').bind(await hashPassword(pw), id).run();
        }
        const token = newToken();
        await env.DB.prepare('INSERT INTO sessions (token_hash, user, created_at) VALUES (?, ?, ?)')
            .bind(await sha256(token), id, jstNow()).run();
        return res(`ログイン成功：${id}`, { 'X-Session-Token': token });
    }

    return res('不正なアクセスです。');
}
