// 認可画面：claude.ai でコネクタを追加したときに開く。amemo の ID・パスワードで許可する
import { getClient, isAllowedRedirect, CODE_TTL, nowSec } from '../../lib/oauth.js';
import { checkLogin, newToken, sha256 } from '../../lib/auth.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const PAGE_HEADERS = {
    'Content-Type': 'text/html; charset=UTF-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
};

function page(title, body, status = 200) {
    return new Response(`<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - amemo</title>
<style>
:root { color-scheme: light dark; --bg:#FAFAFA; --card:#FFF; --fg:#222; --sub:#666; --line:#DDD; --accent:#3B82F6; --err:#C0392B; }
@media (prefers-color-scheme: dark) { :root { --bg:#1E1E1E; --card:#2A2A2A; --fg:#EEE; --sub:#AAA; --line:#444; --err:#FF7A6B; } }
* { box-sizing: border-box; }
body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px;
  background:var(--bg); color:var(--fg); font-family:-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", sans-serif; }
.card { width:100%; max-width:380px; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:24px; }
h1 { font-size:20px; margin:0 0 12px; }
p { line-height:1.6; margin:0 0 12px; font-size:15px; }
.sub { color:var(--sub); font-size:13px; }
ul { margin:0 0 16px; padding-left:20px; font-size:14px; line-height:1.7; }
label { display:block; font-size:13px; color:var(--sub); margin:12px 0 4px; }
input[type=text], input[type=password] { width:100%; padding:10px 12px; font-size:16px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--fg); }
.row { display:flex; gap:8px; margin-top:20px; }
button { flex:1; padding:11px; font-size:15px; border-radius:8px; border:1px solid var(--line); background:none; color:var(--fg); cursor:pointer; }
button.primary { background:var(--accent); border-color:var(--accent); color:#FFF; font-weight:600; }
.err { color:var(--err); font-size:14px; }
</style></head>
<body><main class="card">${body}</main></body></html>`, { status, headers: PAGE_HEADERS });
}

const errorPage = (msg) => page('接続できません', `<h1>接続できません</h1><p class="err">${esc(msg)}</p>`, 400);

// 必須パラメータとクライアント・戻り先を確かめる
async function validate(env, p) {
    const client = await getClient(env, p.client_id);
    if (!client) return { error: '不明なクライアントです。Claude でコネクタを追加し直してください。' };
    if (!p.redirect_uri || !client.redirect_uris.includes(p.redirect_uri) || !isAllowedRedirect(p.redirect_uri)) {
        return { error: '戻り先が登録されたものと一致しません。' };
    }
    if (p.response_type !== 'code') return { error: 'response_type は code のみ対応しています。' };
    if (!p.code_challenge || p.code_challenge_method !== 'S256') return { error: 'PKCE（S256）が必要です。' };
    return { client };
}

function redirectWith(uri, params) {
    const u = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { Location: u.toString(), 'Cache-Control': 'no-store' } });
}

const FIELDS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

function form(p, client, error = '', id = '') {
    const hidden = FIELDS.map((k) => `<input type="hidden" name="${k}" value="${esc(p[k] || '')}">`).join('');
    const who = client.client_name ? esc(client.client_name) : 'Claude';
    return page('接続の許可', `
<h1>amemo への接続</h1>
<p><strong>${who}</strong> が amemo に接続しようとしています。許可すると次のことができるようになります。</p>
<ul><li>メモの一覧・検索・読み取り</li><li>メモの作成・書き換え・追記</li><li>メモをゴミ箱へ移す・ゴミ箱から戻す</li></ul>
<p class="sub">接続先: ${esc(new URL(p.redirect_uri).host)}</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="/oauth/authorize">
${hidden}
<label for="id">ID</label><input type="text" id="id" name="id" value="${esc(id)}" autocomplete="username" autocapitalize="off" required>
<label for="pw">パスワード</label><input type="password" id="pw" name="pw" autocomplete="current-password" required>
<div class="row"><button type="submit" name="decision" value="deny" formnovalidate>拒否</button><button type="submit" name="decision" value="allow" class="primary">許可</button></div>
</form>`, error ? 401 : 200);
}

export async function onRequestGet({ request, env }) {
    const p = Object.fromEntries(new URL(request.url).searchParams);
    const v = await validate(env, p);
    if (v.error) return errorPage(v.error);
    return form(p, v.client);
}

export async function onRequestPost({ request, env }) {
    const p = Object.fromEntries(await request.formData());
    const v = await validate(env, p);
    if (v.error) return errorPage(v.error);

    if (p.decision !== 'allow') return redirectWith(p.redirect_uri, { error: 'access_denied', state: p.state });

    const id = String(p.id || '').trim();
    const r = await checkLogin(env, id, String(p.pw || ''));
    if (!r.ok) {
        return form(p, v.client, r.locked ? 'ログインの失敗が続いたため、15分ほど待ってからもう一度お試しください。' : 'IDまたはパスワードが間違っています。', id);
    }

    const code = newToken();
    await env.DB.prepare('INSERT INTO oauth_codes (code_hash, client_id, user, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(await sha256(code), v.client.client_id, id, p.redirect_uri, p.code_challenge, nowSec() + CODE_TTL).run();
    return redirectWith(p.redirect_uri, { code, state: p.state, iss: new URL(request.url).origin });
}
