// Claude 用コネクタ（MCP）の OAuth 2.1（認可コード + PKCE、動的クライアント登録）
import { sha256, newToken } from './auth.js';

export const ACCESS_TTL = 3600;              // アクセストークン: 1時間
export const REFRESH_TTL = 90 * 86400;       // リフレッシュトークン: 90日
export const CODE_TTL = 300;                 // 認可コード: 5分

// 許可する戻り先：claude.ai / claude.com のコネクタと、PC上の Claude Code（localhost）だけ
export function isAllowedRedirect(uri) {
    let u;
    try { u = new URL(uri); } catch { return false; }
    if (u.protocol === 'https:' && (u.hostname === 'claude.ai' || u.hostname === 'claude.com') && u.pathname === '/api/mcp/auth_callback') return true;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
    return false;
}

export const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};

export function json(obj, status = 200, extra = {}) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'Cache-Control': 'no-store', ...CORS, ...extra },
    });
}

export const preflight = () => new Response(null, { status: 204, headers: CORS });

export function authServerMetadata(origin) {
    return {
        issuer: origin,
        authorization_endpoint: origin + '/oauth/authorize',
        token_endpoint: origin + '/oauth/token',
        registration_endpoint: origin + '/oauth/register',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['memos'],
    };
}

export function resourceMetadata(origin) {
    return {
        resource: origin + '/mcp',
        authorization_servers: [origin],
        bearer_methods_supported: ['header'],
        scopes_supported: ['memos'],
        resource_name: 'amemo',
    };
}

export async function getClient(env, clientId) {
    if (!clientId) return null;
    const row = await env.DB.prepare('SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ?').bind(clientId).first();
    if (!row) return null;
    return { ...row, redirect_uris: JSON.parse(row.redirect_uris) };
}

const nowSec = () => Math.floor(Date.now() / 1000);

export async function issueTokens(env, user, clientId) {
    const access = newToken();
    const refresh = newToken();
    const now = nowSec();
    await env.DB.batch([
        env.DB.prepare('INSERT INTO oauth_tokens (token_hash, kind, user, client_id, expires_at) VALUES (?, ?, ?, ?, ?)')
            .bind(await sha256(access), 'access', user, clientId, now + ACCESS_TTL),
        env.DB.prepare('INSERT INTO oauth_tokens (token_hash, kind, user, client_id, expires_at) VALUES (?, ?, ?, ?, ?)')
            .bind(await sha256(refresh), 'refresh', user, clientId, now + REFRESH_TTL),
        env.DB.prepare('DELETE FROM oauth_tokens WHERE expires_at < ?').bind(now),
    ]);
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: 'memos' };
}

export async function userFromAccessToken(env, request) {
    const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i);
    if (!m) return null;
    const row = await env.DB.prepare("SELECT user FROM oauth_tokens WHERE token_hash = ? AND kind = 'access' AND expires_at > ?")
        .bind(await sha256(m[1]), nowSec()).first();
    return row ? row.user : null;
}

export async function pkceS256(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export { nowSec };
