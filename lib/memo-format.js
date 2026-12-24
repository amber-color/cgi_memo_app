// メモ本文（エディタ Quill が保存する HTML）と、Claude が読み書きする Markdown の相互変換。
//
// Markdown は「1行 = エディタの1行」の行単位の書式にしている（空行もそのまま1行の空行）。
// こうすると Claude が読んで→そのまま書き戻したときに、元のメモと同じ形に戻る。
//
//  # / ## / ###        見出し
//  > 引用               引用
//  - [ ] / - [x]        チェックリスト（行頭のスペース2つごとに1段字下げ）
//  - / 1.               箇条書き / 番号付き
//  ``` 〜 ```           コードブロック
//  ---                  水平線
//  | a | b |            表（2行目に | --- | --- | の区切り行）
//  ![画像1](amemo-image:1)  メモ内の画像（読んだときの表記のまま残せば画像も残る）
//  **太字** *斜体* ~~打消し~~ `コード` [リンク](https://...)
//  <u>下線</u> <span style="color: ...; background-color: ...">文字色・背景色</span>
//  記号そのものを書くときは \* のようにバックスラッシュを付ける

// ===== 最小限の HTML パーサー（Quill が書き出す整った HTML 向け） =====
const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'wbr', 'col']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };

function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : m;
        }
        return ENTITIES[e.toLowerCase()] ?? m;
    });
}

export function parseHtml(html) {
    const root = { tag: '#root', attrs: {}, children: [] };
    const stack = [root];
    const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g;
    let m;
    while ((m = re.exec(html))) {
        const top = stack[stack.length - 1];
        if (m[1]) {
            const tag = m[1].toLowerCase();
            for (let i = stack.length - 1; i > 0; i--) {
                if (stack[i].tag === tag) { stack.length = i; break; }
            }
        } else if (m[2]) {
            const tag = m[2].toLowerCase();
            const attrs = {};
            const are = /([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
            let a;
            while ((a = are.exec(m[3] || ''))) {
                attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
            }
            const node = { tag, attrs, children: [] };
            top.children.push(node);
            if (!VOID.has(tag) && !m[4]) stack.push(node);
        } else if (m[5] !== undefined) {
            top.children.push({ tag: '#text', text: decodeEntities(m[5]) });
        }
    }
    return root;
}

const hasClass = (n, c) => (' ' + (n.attrs.class || '') + ' ').includes(' ' + c + ' ');
const textOf = (n) => n.tag === '#text' ? n.text : (n.tag === 'br' ? '\n' : (n.children || []).map(textOf).join(''));

// ===== HTML → Markdown =====
// 本文中の文字が書式記号と誤解されないようにする
function escInline(s) {
    return s.replace(/[\\*~`\[\]<]/g, '\\$&');
}
function escLineStart(line) {
    // 「1. 」「1) 」は数字の後ろの記号をエスケープ（\1. だと数字が残らないため）
    if (/^\d+[.)] /.test(line)) return line.replace(/^(\d+)([.)])/, '$1\\$2');
    if (/^(#{1,3} |> |[-+] |\||```|---\s*$)/.test(line)) return '\\' + line;
    return line;
}

const SAFE_STYLE = /^(color|background-color)\s*:\s*(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\))$/i;
function safeStyle(style) {
    return (style || '').split(';').map((s) => s.trim()).filter((s) => SAFE_STYLE.test(s)).join('; ');
}

function inlineMd(nodes, ctx) {
    let out = '';
    for (const n of nodes) {
        if (n.tag === '#text') { out += escInline(n.text); continue; }
        // 太字やリンクの要素そのものに色が付いていることがある → 外側を色の span で包む
        const st = n.tag !== 'span' ? safeStyle(n.attrs.style) : '';
        if (st) {
            out += '<span style="' + st + '">' + inlineMd([{ ...n, attrs: { ...n.attrs, style: '' } }], ctx) + '</span>';
            continue;
        }
        const inner = () => inlineMd(n.children, ctx);
        switch (n.tag) {
            case 'strong': case 'b': out += wrap('**', inner()); break;
            case 'em': case 'i': out += wrap('*', inner()); break;
            case 's': case 'del': case 'strike': out += wrap('~~', inner()); break;
            case 'u': out += '<u>' + inner() + '</u>'; break;
            case 'code': {
                const t = textOf(n);
                const fence = t.includes('`') ? '`` ' : '`';
                out += fence + t + fence.split('').reverse().join('');
                break;
            }
            case 'a': {
                const href = n.attrs.href || '';
                out += /^(https?:|mailto:)/i.test(href) ? '[' + inner() + '](' + href.replace(/[()\s]/g, encodeURIComponent) + ')' : inner();
                break;
            }
            case 'span': {
                if (hasClass(n, 'ql-ui')) break;
                const st = safeStyle(n.attrs.style);
                out += st ? '<span style="' + st + '">' + inner() + '</span>' : inner();
                break;
            }
            case 'img': {
                const src = n.attrs.src || '';
                if (/^https?:/i.test(src)) {
                    out += '![](' + src + ')';
                } else if (src) {
                    ctx.images.push(src);
                    out += '![画像' + ctx.images.length + '](amemo-image:' + ctx.images.length + ')';
                }
                break;
            }
            case 'br': break; // Quill の空行は <p><br></p>
            default: out += inner();
        }
    }
    return out;
}
// 前後の空白は記号の外へ出す（"** 太字**" のような崩れを防ぐ）
function wrap(mark, s) {
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return m[2] ? m[1] + mark + m[2] + mark + m[3] : s;
}

function tableMd(table) {
    const rows = [];
    (function walk(n) {
        for (const c of n.children || []) {
            if (c.tag === 'tr') rows.push(c.children.filter((x) => x.tag === 'td' || x.tag === 'th'));
            else walk(c);
        }
    })(table);
    if (!rows.length) return [];
    const cell = (c) => textOf(c).trim().replace(/\|/g, '\\|').replace(/\n/g, '<br>');
    const cols = Math.max(...rows.map((r) => r.length));
    const line = (r) => '| ' + Array.from({ length: cols }, (_, i) => (r[i] ? cell(r[i]) : '')).join(' | ') + ' |';
    return [line(rows[0]), '| ' + Array(cols).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)];
}

export function htmlToMd(html) {
    const ctx = { images: [] };
    const lines = [];
    const block = (n) => {
        if (n.tag === '#text') {
            if (n.text.trim()) lines.push(escLineStart(escInline(n.text)));
            return;
        }
        switch (n.tag) {
            case 'h1': case 'h2': case 'h3':
                lines.push('#'.repeat(+n.tag[1]) + ' ' + inlineMd(n.children, ctx));
                break;
            case 'blockquote':
                lines.push('> ' + inlineMd(n.children, ctx));
                break;
            case 'ol': case 'ul': {
                let num = 0;
                for (const li of n.children.filter((c) => c.tag === 'li')) {
                    const type = li.attrs['data-list'] || (n.tag === 'ol' ? 'ordered' : 'bullet');
                    const indent = +((li.attrs.class || '').match(/ql-indent-(\d+)/) || [0, 0])[1];
                    num = type === 'ordered' ? num + 1 : 0;
                    const mark = type === 'checked' ? '- [x] ' : type === 'unchecked' ? '- [ ] ' : type === 'ordered' ? num + '. ' : '- ';
                    lines.push('  '.repeat(indent) + mark + inlineMd(li.children, ctx));
                }
                break;
            }
            case 'pre':
                lines.push('```', ...textOf(n).replace(/\n$/, '').split('\n'), '```');
                break;
            case 'div':
                if (hasClass(n, 'ql-code-block-container')) {
                    // 空の行は <div class="ql-code-block"><br></div> なので <br> は数えない
                    const lineText = (x) => x.tag === '#text' ? x.text : (x.tag === 'br' ? '' : (x.children || []).map(lineText).join(''));
                    lines.push('```', ...n.children.filter((c) => c.tag === 'div').map(lineText), '```');
                } else if (hasClass(n, 'ql-hr')) {
                    lines.push('---');
                } else if (hasClass(n, 'ql-html-table')) {
                    const t = n.children.find((c) => c.tag === 'table');
                    if (t) lines.push(...tableMd(t));
                } else {
                    n.children.forEach(block);
                }
                break;
            case 'table':
                lines.push(...tableMd(n));
                break;
            case 'p': default: {
                const s = inlineMd(n.children, ctx);
                lines.push(escLineStart(s));
            }
        }
    };
    parseHtml(html || '').children.forEach(block);
    return { markdown: lines.join('\n'), images: ctx.images };
}

// ===== Markdown → HTML（Quill がそのまま読み込める形） =====
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inlineHtml(src, ctx) {
    // バックスラッシュエスケープと `コード` を先に退避してから他の記法を処理する
    const keep = [];
    const stash = (html) => '\u0000' + (keep.push(html) - 1) + '\u0001';
    let s = src
        .replace(/\\([\\*~`\[\]<>#\-+|.)!_])/g, (_, c) => stash(escHtml(c)))
        .replace(/(``?) ?([^`]|[^`][\s\S]*?[^`]) ?\1(?!`)/g, (_, f, code) => stash('<code>' + escHtml(code) + '</code>'))
        .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
            const im = url.match(/^amemo-image:(\d+)$/);
            if (im) {
                const data = ctx.images[+im[1] - 1];
                return data ? stash('<img src="' + escHtml(data) + '">') : '';
            }
            return /^https?:\/\//i.test(url) ? stash('<img src="' + escHtml(url) + '">') : m;
        })
        .replace(/<u>/g, () => stash('<u>')).replace(/<\/u>/g, () => stash('</u>'))
        .replace(/<span style="([^"]*)">/g, (m, st) => {
            const safe = safeStyle(st);
            return safe ? stash('<span style="' + escHtml(safe) + '">') : m;
        })
        .replace(/<\/span>/g, () => stash('</span>'));
    s = escHtml(s)
        .replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/gi, (_, t, url) =>
            '<a href="' + url + '" rel="noopener noreferrer" target="_blank">' + t + '</a>')
        .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>');
    // 開きと閉じの数が合わないタグは閉じておく（壊れた HTML を保存しないため）
    s = s.replace(/\u0000(\d+)\u0001/g, (_, i) => keep[+i]);
    for (const tag of ['u', 'span']) {
        const open = (s.match(new RegExp('<' + tag + '[ >]', 'g')) || []).length;
        const close = (s.match(new RegExp('</' + tag + '>', 'g')) || []).length;
        if (open > close) s += ('</' + tag + '>').repeat(open - close);
        if (close > open) for (let i = 0; i < close - open; i++) s = s.replace('</' + tag + '>', '');
    }
    return s;
}

const LIST_RE = /^((?: {2}|\t)*)(?:([-*+]) \[([ xX])\] |([-*+]) |(\d+)[.)] )([\s\S]*)$/;
const UI = '<span class="ql-ui" contenteditable="false"></span>';

function splitRow(line) {
    const cells = [];
    let cur = '';
    const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    for (let i = 0; i < body.length; i++) {
        if (body[i] === '\\' && body[i + 1] === '|') { cur += '|'; i++; } else if (body[i] === '|') { cells.push(cur.trim()); cur = ''; } else cur += body[i];
    }
    cells.push(cur.trim());
    return cells;
}

// images: 書き換え前のメモにあった画像（amemo-image:N の参照先）
export function mdToHtml(md, images = []) {
    const ctx = { images };
    const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let list = null;
    const closeList = () => { if (list) { out.push('<ol>' + list.join('') + '</ol>'); list = null; } };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // コードブロック
        const fence = line.match(/^\s*```/);
        if (fence) {
            closeList();
            const code = [];
            for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
            if (!code.length) code.push('');
            out.push('<div class="ql-code-block-container" spellcheck="false">' +
                code.map((c) => '<div class="ql-code-block">' + (c ? escHtml(c) : '<br>') + '</div>').join('') + '</div>');
            continue;
        }
        // 表（ヘッダ行 + 区切り行）
        if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i + 1] || '')) {
            closeList();
            const rows = [splitRow(line)];
            for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(splitRow(lines[i]));
            i--;
            const cols = Math.max(...rows.map((r) => r.length));
            const cell = (c) => '<td>' + (c ? c.split('<br>').map((x) => inlineHtml(x, ctx)).join('<br>') : '<br>') + '</td>';
            out.push('<div class="ql-html-table"><table><tbody>' +
                rows.map((r) => '<tr>' + Array.from({ length: cols }, (_, k) => cell(r[k] || '')).join('') + '</tr>').join('') +
                '</tbody></table></div>');
            continue;
        }
        const lm = line.match(LIST_RE);
        if (lm) {
            const indent = Math.min(8, lm[1].replace(/\t/g, '  ').length / 2);
            const type = lm[3] !== undefined ? (lm[3] === ' ' ? 'unchecked' : 'checked') : lm[4] ? 'bullet' : 'ordered';
            (list = list || []).push('<li data-list="' + type + '"' + (indent ? ' class="ql-indent-' + indent + '"' : '') + '>' +
                UI + inlineHtml(lm[6], ctx) + '</li>');
            continue;
        }
        closeList();
        let m;
        if (/^-{3,}\s*$/.test(line) || /^\*{3,}\s*$/.test(line)) {
            out.push('<div class="ql-hr"></div>');
        } else if ((m = line.match(/^(#{1,3}) (.*)$/))) {
            out.push('<h' + m[1].length + '>' + (inlineHtml(m[2], ctx) || '<br>') + '</h' + m[1].length + '>');
        } else if ((m = line.match(/^> ?(.*)$/))) {
            out.push('<blockquote>' + (inlineHtml(m[1], ctx) || '<br>') + '</blockquote>');
        } else {
            out.push('<p>' + (inlineHtml(line, ctx) || '<br>') + '</p>');
        }
    }
    closeList();
    return out.join('');
}

// 一覧・検索用：タグを除いたテキスト（画像のデータは含めない）
export function plainText(html) {
    const parts = [];
    (function walk(n) {
        for (const c of n.children || []) {
            if (c.tag === '#text') parts.push(c.text);
            else if (c.tag === 'span' && hasClass(c, 'ql-ui')) continue;
            else {
                walk(c);
                if (/^(p|h[1-6]|li|blockquote|div|tr)$/.test(c.tag)) parts.push('\n');
            }
        }
    })(parseHtml(html || ''));
    return parts.join('').replace(/\n{2,}/g, '\n').trim();
}
