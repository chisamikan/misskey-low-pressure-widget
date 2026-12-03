// Misskey API の最小クライアント。

export type Config = { url: string; token: string };

export async function api<T = unknown>(cfg: Config, endpoint: string, params: Record<string, unknown> = {}): Promise<T> {
	const res = await fetch(new URL(`/api/${endpoint}`, cfg.url), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
		body: JSON.stringify(params),
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`Misskey ${endpoint}: HTTP ${res.status} ${text}`);
	return (text ? JSON.parse(text) : null) as T;
}

/** トークンの持ち主のページ（name 指定）。無ければ null */
async function showPage(cfg: Config, name: string) {
	const me = await api<{ username: string }>(cfg, 'i');
	try {
		const page = await api<{ id: string; content: { type: string; text?: string }[] }>(cfg, 'pages/show', { username: me.username, name });
		return { username: me.username, page };
	} catch (e) {
		if (String(e).includes('NO_SUCH_PAGE')) return { username: me.username, page: null };
		throw e;
	}
}

/** トークンの持ち主のページ（name 指定）の最初の text ブロック。ページが無ければ null */
export async function readPageText(cfg: Config, name: string): Promise<string | null> {
	const { page } = await showPage(cfg, name);
	return page?.content.find(b => b.type === 'text')?.text ?? null;
}

/** トークンの持ち主のページ（name 指定）を本文ごと上書きする。無ければ作る。
 *  必要な権限は read:account と write:pages のみ（ノートは一切作らない） */
export async function upsertPage(cfg: Config, name: string, text: string): Promise<{ pageUrl: string; username: string }> {
	const { username, page } = await showPage(cfg, name);
	const fields = {
		title: '気圧変動つらあじウィジェット用データ',
		summary: 'AiScript ウィジェットが読み込むデータです。気象データ: Open-Meteo.com (CC BY 4.0)',
		content: [{ id: 'data', type: 'text', text }],
	};
	if (page) await api(cfg, 'pages/update', { pageId: page.id, ...fields });
	else await api(cfg, 'pages/create', { name, variables: [], script: '', ...fields });
	return { pageUrl: `${cfg.url.replace(/\/$/, '')}/@${username}/pages/${name}`, username };
}
