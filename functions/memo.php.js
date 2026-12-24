import { userFromToken, jstNow } from '../lib/auth.js';
import { purgeOldTrash } from '../lib/memos.js';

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
            'SELECT id, title, body, updated_at FROM memos WHERE user = ? AND deleted_at IS NULL ORDER BY updated_at DESC'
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
            'UPDATE memos SET title = ?, body = ?, updated_at = ? WHERE id = ? AND user = ? AND deleted_at IS NULL'
        ).bind(title, body, updated_at, memoId, user).run();
        if (!result.meta.changes) return json({ error: 'not found' }, 404);
        return json({ id: memoId, updated_at });
    }

    // 削除はゴミ箱へ移すだけ（30日たったものは自動で完全に削除）
    if (action === 'delete') {
        const id = parseInt(url.searchParams.get('id') || form.get('id') || '0');
        await env.DB.prepare('UPDATE memos SET deleted_at = ? WHERE id = ? AND user = ? AND deleted_at IS NULL')
            .bind(jstNow(), id, user).run();
        return json({ status: 'deleted' });
    }

    if (action === 'trash') {
        await purgeOldTrash(env, user);
        const { results } = await env.DB.prepare(
            'SELECT id, title, body, updated_at, deleted_at FROM memos WHERE user = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC'
        ).bind(user).all();
        return json(results);
    }

    if (action === 'restore') {
        const id = parseInt(form.get('id') || '0');
        const r = await env.DB.prepare('UPDATE memos SET deleted_at = NULL WHERE id = ? AND user = ? AND deleted_at IS NOT NULL')
            .bind(id, user).run();
        if (!r.meta.changes) return json({ error: 'not found' }, 404);
        return json({ status: 'restored' });
    }

    // 完全に削除（id を省略するとゴミ箱を空にする）
    if (action === 'purge') {
        const id = form.get('id');
        if (id) {
            await env.DB.prepare('DELETE FROM memos WHERE id = ? AND user = ? AND deleted_at IS NOT NULL').bind(parseInt(id), user).run();
        } else {
            await env.DB.prepare('DELETE FROM memos WHERE user = ? AND deleted_at IS NOT NULL').bind(user).run();
        }
        return json({ status: 'purged' });
    }

    return json({ error: 'unknown action' }, 400);
}
