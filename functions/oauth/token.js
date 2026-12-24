// トークン発行（認可コード → トークン、リフレッシュ）
import { json, preflight, getClient, issueTokens, pkceS256, nowSec } from '../../lib/oauth.js';
import { sha256 } from '../../lib/auth.js';

const err = (error, description, status = 400) => json({ error, error_description: description }, status);

export async function onRequestPost({ request, env }) {
    let p;
    const type = request.headers.get('Content-Type') || '';
    if (type.includes('application/json')) {
        try { p = await request.json(); } catch { return err('invalid_request', 'JSON が読めません'); }
    } else {
        p = Object.fromEntries(await request.formData());
    }
    const client = await getClient(env, p.client_id);
    if (!client) return err('invalid_client', '不明なクライアントです', 401);

    if (p.grant_type === 'authorization_code') {
        if (!p.code || !p.code_verifier) return err('invalid_request', 'code と code_verifier が必要です');
        const codeHash = await sha256(p.code);
        const row = await env.DB.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').bind(codeHash).first();
        // 認可コードは1回しか使えない
        await env.DB.prepare('DELETE FROM oauth_codes WHERE code_hash = ? OR expires_at < ?').bind(codeHash, nowSec()).run();
        if (!row || row.expires_at < nowSec() || row.client_id !== client.client_id) return err('invalid_grant', '認可コードが無効か期限切れです');
        if (p.redirect_uri && p.redirect_uri !== row.redirect_uri) return err('invalid_grant', 'redirect_uri が一致しません');
        if ((await pkceS256(p.code_verifier)) !== row.code_challenge) return err('invalid_grant', 'code_verifier が一致しません');
        return json(await issueTokens(env, row.user, client.client_id));
    }

    if (p.grant_type === 'refresh_token') {
        if (!p.refresh_token) return err('invalid_request', 'refresh_token が必要です');
        const h = await sha256(p.refresh_token);
        const row = await env.DB.prepare("SELECT user, client_id, expires_at FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'").bind(h).first();
        if (!row || row.expires_at < nowSec() || row.client_id !== client.client_id) return err('invalid_grant', 'リフレッシュトークンが無効か期限切れです');
        // 使ったリフレッシュトークンは捨てて新しい組を出す（ローテーション）
        await env.DB.prepare('DELETE FROM oauth_tokens WHERE token_hash = ?').bind(h).run();
        return json(await issueTokens(env, row.user, client.client_id));
    }

    return err('unsupported_grant_type', '対応していない grant_type です');
}

export const onRequestOptions = preflight;
