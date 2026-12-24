// ゴミ箱に入れてから30日たったメモを完全に削除する
export async function purgeOldTrash(env, user) {
    const limit = new Date(Date.now() + 9 * 3600 * 1000 - 30 * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    await env.DB.prepare('DELETE FROM memos WHERE user = ? AND deleted_at IS NOT NULL AND deleted_at < ?').bind(user, limit).run();
}
