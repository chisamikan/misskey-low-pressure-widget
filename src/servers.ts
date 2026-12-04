// 更新するサーバーの設定を環境変数から読む。
// 1台目は MISSKEY_URL / MISSKEY_TOKEN / REPORT_TO / PAGE_NAME、2台目以降は末尾に _2, _3 … を付ける（番号は飛んでもよい）。
// GitHub Actions から渡しているのは _10 まで（.github/workflows/update.yml）。
// PAGE_NAME_n は省略でき、省略したら1台目の値を使う。
// REPORT_TO_n（ウィジェットからの報告先）は、そのサーバーのアカウント（@ユーザー名@そのサーバーのホスト）でなければならない。
// misskey.io などはスパム対策で他サーバーのアカウントからのメンションを制限しており、
// フォロワーの少ないアカウントからのDMはエラーも出ずに届かないことがあるため。
// 省略したら REPORT_TO を使うが、それも同じサーバーのアカウントでなければエラーにする。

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
		else if (!reportTo) error = `REPORT_TO${sfx}（ウィジェットからの報告先。例: @you@${host}）を設定してください`;
		else error = checkReportTo(reportTo, host, sfx, !get(`REPORT_TO${sfx}`));
		return { index, name, label, url, host, token, reportTo, pageName, error };
	});
}

/** 報告先が、そのサーバーのアカウント（@ユーザー名@ホスト）になっているか確かめる。問題なければ null */
function checkReportTo(reportTo: string, host: string, sfx: string, fromDefault: boolean): string | null {
	const m = reportTo.match(/^@[A-Za-z0-9_]+@([^@\s]+)$/);
	const example = `@you@${host}`;
	const from = fromDefault ? 'REPORT_TO' : `REPORT_TO${sfx}`;
	if (!m) return `${from} は @ユーザー名@${host} の形で書いてください（いまは ${reportTo}。例: ${example}）`;
	if (m[1].toLowerCase() === host.toLowerCase()) return null;
	const why = 'misskey.io などは他サーバーのアカウントからのメンションを制限していて、報告のDMが届かないことがあります';
	if (fromDefault) return `REPORT_TO${sfx} に ${host} のアカウントを設定してください（例: ${example}）。REPORT_TO の ${reportTo} は別のサーバーのアカウントです。${why}`;
	return `REPORT_TO${sfx} は ${host} のアカウントにしてください（いまは ${reportTo}。例: ${example}）。${why}`;
}
