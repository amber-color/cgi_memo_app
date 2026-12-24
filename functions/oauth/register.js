// 動的クライアント登録（RFC 7591）。claude.ai がコネクタ追加時に自動で呼ぶ
import { json, preflight, isAllowedRedirect } from '../../lib/oauth.js';
import { newToken, jstNow } from '../../lib/auth.js';

export async function onRequestPost({ request, env }) {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'invalid_client_metadata', error_description: 'JSON が読めません' }, 400); }
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === 'string') : [];
    if (!uris.length || uris.length > 10) {
        return json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris が必要です' }, 400);
    }
    if (!uris.every(isAllowedRedirect)) {
        return json({ error: 'invalid_redirect_uri', error_description: 'この戻り先は許可されていません（Claude からの接続のみ受け付けます）' }, 400);
    }
    const clientId = 'amemo-' + newToken().slice(0, 32);
    const name = String(body.client_name || '').slice(0, 100);
    await env.DB.prepare('INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)')
        .bind(clientId, name, JSON.stringify(uris), jstNow()).run();
    return json({
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
    }, 201);
}

export const onRequestOptions = preflight;
