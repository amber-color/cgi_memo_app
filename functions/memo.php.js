import { userFromToken, jstNow } from '../lib/auth.js';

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

export async function onRequestPost({ request, env }) {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || '';
    const form = await request.formData();

    const h = { 'Content-Type': 'application/json; charset=UTF-8' };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: h });

    const user = await userFromToken(env, form.get('token') || '');
    if (!user) return json({ error: 'unauthorized' }, 401);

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

        if (id === 'new') {
            const result = await env.DB.prepare(
                'INSERT INTO memos (user, title, body, updated_at) VALUES (?, ?, ?, ?)'
            ).bind(user, title, body, updated_at).run();
            return json({ id: result.meta.last_row_id, updated_at });
        }

        const memoId = parseInt(id);
        const result = await env.DB.prepare(
            'UPDATE memos SET title = ?, body = ?, updated_at = ? WHERE id = ? AND user = ?'
        ).bind(title, body, updated_at, memoId, user).run();
        if (!result.meta.changes) return json({ error: 'not found' }, 404);
        return json({ id: memoId, updated_at });
    }

    if (action === 'delete') {
        const id = parseInt(url.searchParams.get('id') || form.get('id') || '0');
        await env.DB.prepare('DELETE FROM memos WHERE id = ? AND user = ?').bind(id, user).run();
        return json({ status: 'deleted' });
    }

    return json({ error: 'unknown action' }, 400);
}
