// 更新するサーバーの設定を環境変数から読む。
// 1台目は MISSKEY_URL / MISSKEY_TOKEN / REPORT_TO / PAGE_NAME、2台目以降は末尾に _2, _3 … を付ける（番号は飛んでもよい）。
// GitHub Actions から渡しているのは _10 まで（.github/workflows/update.yml）。
// REPORT_TO_n と PAGE_NAME_n は省略でき、省略したら1台目の値を使う。

export const DEFAULT_PAGE_NAME = 'low-pressure-data';

export type Server = {
	/** 1 = 1台目（番号なし）、2 以降 = _2, _3 … */
	index: number;
	/** 設定の名前（例: MISSKEY_URL_2）。更新が止まっているサーバーの記録に使う */
	name: string;
	/** ログに出す名前（例: MISSKEY_URL_2（misskey.example）） */
	label: string;
	url: string;
	/** Misskey サーバーのホスト名（例: misskey.example）。配布用フォルダの名前にも使う */
	host: string | null;
	token: string;
	reportTo: string;
	pageName: string;
	/** 設定の不備。あればこのサーバーは更新せず失敗扱いにする */
	error: string | null;
};

type Env = Record<string, string | undefined>;

export function readServers(env: Env): Server[] {
	const get = (name: string) => env[name]?.trim() || '';
	const found: { index: number; sfx: string }[] = [];
	for (const key of Object.keys(env)) {
		const m = key.match(/^MISSKEY_URL(?:_(\d+))?$/);
		if (!m || !get(key)) continue;
		found.push(m[1] == null ? { index: 1, sfx: '' } : { index: Number(m[1]), sfx: `_${m[1]}` });
	}
	found.sort((a, b) => a.index - b.index || a.sfx.length - b.sfx.length);

	return found.map(({ index, sfx }) => {
		const url = get(`MISSKEY_URL${sfx}`);
		let host: string | null = null;
		try {
			host = new URL(url).host || null;
		} catch {}
		const name = `MISSKEY_URL${sfx}`;
		const label = `${name}${host ? `（${host}）` : ''}`;
		const token = get(`MISSKEY_TOKEN${sfx}`);
		const reportTo = get(`REPORT_TO${sfx}`) || get('REPORT_TO');
		const pageName = get(`PAGE_NAME${sfx}`) || get('PAGE_NAME') || DEFAULT_PAGE_NAME;

		let error: string | null = null;
		if (index < 2 && sfx !== '') error = '1台目は末尾に番号を付けず MISSKEY_URL / MISSKEY_TOKEN と書いてください（2台目からが _2 です）';
		else if (!host) error = `MISSKEY_URL${sfx} が URL になっていません（例: https://misskey.example）`;
		else if (!token) error = `MISSKEY_TOKEN${sfx} を設定してください`;
		// 未設定だとウィジェットの予備の報告先（本家の作者）へ報告が届いてしまうため必須にする
		else if (!reportTo) error = `REPORT_TO${sfx} か REPORT_TO（ウィジェットからの報告先。例: @you@misskey.io）を設定してください`;
		return { index, name, label, url, host, token, reportTo, pageName, error };
	});
}
