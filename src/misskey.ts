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

/** "@user" / "@user@host" / "user@host" → { username, host } */
export function parseAcct(acct: string): { username: string; host: string | null } {
	const [username, host] = acct.replace(/^@/, '').split('@');
	if (!username) throw new Error(`アカウント指定が不正です: ${acct}`);
	return { username, host: host || null };
}

/** Bot 自身のページ（name 指定）を本文ごと上書きする。無ければ作る */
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

/** 指定アカウントだけに見える指名投稿を送る */
export async function sendDirect(cfg: Config, acct: string, body: string): Promise<void> {
	const target = parseAcct(acct);
	const user = await api<{ id: string }>(cfg, 'users/show', target);
	const mention = target.host ? `@${target.username}@${target.host}` : `@${target.username}`;
	await api(cfg, 'notes/create', { text: `${mention}\n${body}`, visibility: 'specified', visibleUserIds: [user.id] });
}

export function configFromEnv(): Config {
	const url = process.env.MISSKEY_URL;
	const token = process.env.MISSKEY_TOKEN;
	if (!url || !token) throw new Error('環境変数 MISSKEY_URL と MISSKEY_TOKEN を設定してください');
	return { url, token };
}
