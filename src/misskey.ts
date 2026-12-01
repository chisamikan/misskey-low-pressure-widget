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

/** トークンの持ち主のページ（name 指定）の最初の text ブロック。ページが無ければ null */
export async function readPageText(cfg: Config, name: string): Promise<string | null> {
	const me = await api<{ username: string }>(cfg, 'i');
	try {
		const page = await api<{ content: { type: string; text?: string }[] }>(cfg, 'pages/show', { username: me.username, name });
		return page.content.find(b => b.type === 'text')?.text ?? null;
	} catch (e) {
		if (String(e).includes('NO_SUCH_PAGE')) return null;
		throw e;
	}
}

/** トークンの持ち主のページ（name 指定）を本文ごと上書きする。無ければ作る。
 *  必要な権限は read:account と write:pages のみ（ノートは一切作らない） */
export async function upsertPage(cfg: Config, name: string, text: string): Promise<string> {
	const me = await api<{ username: string }>(cfg, 'i');
	const fields = {
		title: '低気圧予報ウィジェット用データ',
		summary: 'AiScript ウィジェットが読み込むデータです。気象データ: Open-Meteo.com (CC BY 4.0)',
		content: [{ id: 'data', type: 'text', text }],
	};

	let pageId: string | null = null;
	try {
		pageId = (await api<{ id: string }>(cfg, 'pages/show', { username: me.username, name })).id;
	} catch (e) {
		if (!String(e).includes('NO_SUCH_PAGE')) throw e;
	}

	if (pageId) {
		await api(cfg, 'pages/update', { pageId, ...fields });
	} else {
		pageId = (await api<{ id: string }>(cfg, 'pages/create', { name, variables: [], script: '', ...fields })).id;
	}
	return `${cfg.url.replace(/\/$/, '')}/@${me.username}/pages/${name}`;
}

export function configFromEnv(): Config {
	const url = process.env.MISSKEY_URL;
	const token = process.env.MISSKEY_TOKEN;
	if (!url || !token) throw new Error('環境変数 MISSKEY_URL と MISSKEY_TOKEN を設定してください');
	return { url, token };
}
