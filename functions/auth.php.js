export async function onRequestPost({ request, env }) {
    const form = await request.formData();
    const mode = form.get('mode') || '';
    const id = (form.get('id') || '').trim();
    const pw = form.get('pw') || '';

    const h = { 'Content-Type': 'text/plain; charset=UTF-8' };
    const res = (text) => new Response(text, { headers: h });

    if (!id || !pw) return res('IDとパスワードを入力してください。');

    if (mode === 'register') {
        const existing = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
        if (existing) return res('そのIDは使われています。');
        await env.DB.prepare('INSERT INTO users (id, password) VALUES (?, ?)').bind(id, pw).run();
        return res('登録完了しました。ログインしてください。');
    }

    if (mode === 'login') {
        const user = await env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(id).first();
        if (!user) return res('IDが存在しません。');
        if (pw !== user.password) return res('パスワードが間違っています。');
        return res(`ログイン成功：${id}`);
    }

    return res('不正なアクセスです。');
}
