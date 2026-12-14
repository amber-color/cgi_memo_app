function b64d(str) {
    try {
        const bytes = atob(str);
        const arr = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
        return new TextDecoder().decode(arr);
    } catch {
        return '';
    }
}

function jstNow() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

export async function onRequestPost({ request, env }) {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || '';

    const form = await request.formData();
    const user = form.get('user') || '';

    const h = { 'Content-Type': 'application/json; charset=UTF-8' };
    const json = (obj) => new Response(JSON.stringify(obj), { headers: h });

    const pw = form.get('pw') || '';
    const account = user && pw
        ? await env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(user).first()
        : null;
    if (!account || account.password !== pw) {
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: h });
    }

    if (action === 'read') {
        const { results } = await env.DB.prepare(
            'SELECT id, title, body, updated_at FROM memos WHERE user = ? ORDER BY updated_at DESC'
        ).bind(user).all();
        return json(results);
    }

    if (action === 'save') {
        const id = form.get('id') || 'new';
        const title = b64d(form.get('title') || '');
        const body = b64d(form.get('body') || '');
        const updated_at = jstNow();

        let newId;
        if (id === 'new') {
            const result = await env.DB.prepare(
                'INSERT INTO memos (user, title, body, updated_at) VALUES (?, ?, ?, ?)'
            ).bind(user, title, body, updated_at).run();
            newId = result.meta.last_row_id;
        } else {
            await env.DB.prepare(
                'UPDATE memos SET title = ?, body = ?, updated_at = ? WHERE id = ? AND user = ?'
            ).bind(title, body, updated_at, parseInt(id), user).run();
            newId = parseInt(id);
        }

        return json({ id: newId });
    }

    if (action === 'delete') {
        const id = parseInt(url.searchParams.get('id') || form.get('id') || '0');
        await env.DB.prepare('DELETE FROM memos WHERE id = ? AND user = ?').bind(id, user).run();
        return json({ status: 'deleted' });
    }

    return json({ error: 'unknown action' });
}
