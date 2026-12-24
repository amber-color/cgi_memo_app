import { sha256, newToken, jstNow, checkLogin } from '../lib/auth.js';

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

    // 自分専用のため新規登録は受け付けない
    if (mode === 'register') return res('新規登録は受け付けていません。');

    if (mode === 'login') {
        const r = await checkLogin(env, id, pw);
        if (!r.ok) {
            return res(r.locked ? 'ログインの失敗が続いたため、15分ほど待ってからもう一度お試しください。' : 'IDまたはパスワードが間違っています。');
        }
        const token = newToken();
        await env.DB.prepare('INSERT INTO sessions (token_hash, user, created_at) VALUES (?, ?, ?)')
            .bind(await sha256(token), id, jstNow()).run();
        return res(`ログイン成功：${id}`, { 'X-Session-Token': token });
    }

    return res('不正なアクセスです。');
}
