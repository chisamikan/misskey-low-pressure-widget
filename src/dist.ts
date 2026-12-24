// 配布用ファイル（サーバーごとに設定済みの widget.is と README）を作る。
// 更新スクリプトが DIST_DIR に書き出し、ワークフローが widget ブランチに置く。
// widget ブランチの中身:
//   README.md                       … サーバーの一覧
//   <ホスト名>/README.md             … そのサーバー用の README
//   <ホスト名>/widget/widget.is      … そのサーバー用に設定済みのウィジェット
//   status.json                     … 更新が止まっているサーバーと、API の見張り（src/compat.ts）の記録（src/status.ts。記録が無ければ置かない）
// main は書き換えないので、フォーク元の更新の取り込みとはぶつからない。

/** 本家のリポジトリ。本家の1台目（misskey.io）は main の widget.is と README で配るので、配布用ファイルを作らない */
export const UPSTREAM_REPO = 'chisamikan/misskey-low-pressure-widget';
/** 配布用ファイルを置くブランチ */
export const DIST_BRANCH = 'widget';

export type DistSettings = {
	/** Misskey サーバーのホスト名（例: misskey.example） */
	host: string;
	/** データのページを置いているアカウントのユーザー名（@ なし） */
	username: string;
	pageName: string;
	reportTo: string;
	/** 配布しているリポジトリの URL（例: https://github.com/you/fork）。ウィジェットはこの下を指す URL だけをリンクにする */
	sourceUrl: string;
	/** 運用者のリポジトリの Issue の URL。Issues がオフなら null（README に Issue の案内を載せない） */
	issuesUrl?: string | null;
};

export function distUrls(sourceUrl: string, host: string) {
	return {
		readmeUrl: `${sourceUrl}/blob/${DIST_BRANCH}/${host}/README.md`,
		widgetUrl: `${sourceUrl}/blob/${DIST_BRANCH}/${host}/widget/widget.is`,
	};
}

/**
 * 配布用フォルダを作るホスト → そのフォルダを受け持つサーバーの番号。
 * 同じホストが複数あれば番号の小さいほうだけが受け持つ（アカウントの引っ越し中に、古いページも更新し続けるため）。
 * 本家では1台目のホストを除く（main で配っているため）。
 */
export function distOwners(servers: readonly { index: number; host: string | null }[], isUpstream: boolean): Map<string, number> {
	const sorted = [...servers].sort((a, b) => a.index - b.index);
	const excluded = new Set(isUpstream ? sorted.filter(s => s.index === 1).map(s => s.host) : []);
	const owners = new Map<string, number>();
	for (const s of sorted) {
		if (s.host && !excluded.has(s.host) && !owners.has(s.host)) owners.set(s.host, s.index);
	}
	return owners;
}

/** widget.is 冒頭の設定を、そのサーバー用の値に書き換える */
export function customizeWidget(source: string, s: DistSettings): string {
	let out = source.replace(/^\/\/ ===== 設定.*$/m, () => `// ===== 設定（${s.host} 用に自動で設定済み。書き換え不要） =====`);
	const set = (name: string, value: string) => {
		if (/["\\\r\n]/.test(value)) throw new Error(`${name} に使えない文字が含まれています: ${value}`);
		const re = new RegExp(`^let ${name} = ".*"$`, 'm');
		if (!re.test(out)) throw new Error(`widget.is に let ${name} = "..." の行が見つかりません`);
		out = out.replace(re, () => `let ${name} = "${value}"`);
	};
	set('PAGE_USERNAME', s.username);
	set('PAGE_NAME', s.pageName);
	set('FALLBACK_REPORT_TO', s.reportTo);
	set('SOURCE_URL', s.sourceUrl);
	return out;
}

// ----- 本家の README の「セットアップ」に並べるサーバーの一覧 -----
// <!-- servers --> 〜 <!-- /servers --> の間を、毎時の更新で作り直す（本家だけ。src/update.ts）

const SERVERS_RE = /(<!-- servers -->\n)([\s\S]*?)(\n[ \t]*<!-- \/servers -->)/;
const SERVER_LINE_RE = /^([ \t]*)- \[(.*)\]\((\S+)\)$/;

export type ServerListItem = { name: string; url: string };

/** サーバーの名前を、リンクの文字として安全な形にする（サーバーの管理者が付けた名前なので、Markdown や HTML として読まれる文字を除く） */
export function safeServerName(name: string): string {
	return name.replace(/[\[\]()<>*_`!|\\#~\r\n]/g, '').trim().slice(0, 50);
}

/** README の一覧に今並んでいる、URL → 名前（サーバー名を取れなかったときに前回の名前を使う） */
export function currentServerNames(readme: string): Map<string, string> {
	const names = new Map<string, string>();
	const block = SERVERS_RE.exec(readme)?.[2] ?? '';
	for (const line of block.split('\n')) {
		const m = SERVER_LINE_RE.exec(line);
		if (m) names.set(m[3], m[2]);
	}
	return names;
}

// 「使い方」の冒頭に箇条書きで並べるサーバーの名前（<!-- server-names --> 〜 <!-- /server-names -->）
const SERVER_NAMES_RE = /(<!-- server-names -->\n)[\s\S]*?(\n<!-- \/server-names -->)/;

/** README の一覧と、文の中のサーバーの名前を items に書き換える。印が無ければ失敗する */
export function setServerList(readme: string, items: readonly ServerListItem[]): string {
	const m = SERVERS_RE.exec(readme);
	if (!m) throw new Error('README.md に <!-- servers --> 〜 <!-- /servers --> が見つかりません');
	if (!SERVER_NAMES_RE.test(readme)) throw new Error('README.md に <!-- server-names --> 〜 <!-- /server-names --> が見つかりません');
	// 印と同じだけ字下げする（番号付きの手順の中に置いているため）
	const indent = /^[ \t]*/.exec(m[3].slice(1))![0];
	const lines = items.map(i => `${indent}- [${safeServerName(i.name)}](${i.url})`);
	const names = items.map(i => `- ${safeServerName(i.name)}`).join('\n');
	return readme
		.replace(SERVERS_RE, (_, open, _old, close) => `${open}${lines.join('\n')}${close}`)
		.replace(SERVER_NAMES_RE, (_, open, close) => `${open}${names}${close}`);
}

/** "@user@host" → プロフィールへのリンク。形が違えばそのまま返す */
export function acctLink(acct: string): string {
	const m = /^@([A-Za-z0-9_]+)@([A-Za-z0-9.-]+)$/.exec(acct);
	return m ? `[${acct}](https://${m[2]}/@${m[1]})` : acct;
}

/** README.md の <!-- fork:ID --> 〜 <!-- /fork:ID --> の部分を、そのサーバー用の文章に差し替える */
export function serverReadme(readme: string, s: DistSettings): string {
	const operator = `@${s.username}@${s.host}`;
	const blocks: Record<string, string> = {
		setup: `### セットアップ
**${s.host} のアカウント用です。コピーして貼り付けるだけで使えます。**
このページは、[気圧変動つらあじウィジェット](https://github.com/${UPSTREAM_REPO}) を ${operator} が ${s.host} 向けに用意したものです。

1. [widget/widget.is](widget/widget.is) を開き、右上のコピーボタン（スマートフォンの場合は「…」ボタンから「Copy」をタップ）で中身をまるごとコピーする
2. Misskey でウィジェットの追加から **AiScript App** を選ぶ
3. 追加されたウィジェットの設定を開き、コピーした内容を貼り付けて保存する
4. 最初に設定画面が出るので、住んでいる地域（都道府県）を選ぶ

これで完了です。気象データは約1時間ごとに更新され、画面を開いたままでもウィジェットが自動で読み直します。`,
		// 本家の Issue ではなく、運用者のリポジトリの Issue に案内する（Issues がオフなら案内しない）
		// 直接DMする先は、ウィジェットの報告先と同じ運用者のアカウント
		'report-limit': `- **「不具合・要望」が送れない**：いたずらや連投を防ぐため、送れる文字数や回数には制限があります。${
			s.issuesUrl
				? `GitHub のアカウントをお持ちの方は、[Issue](${s.issuesUrl}) から送ることもできます。どちらも使えない場合は、`
				: '送れない場合は、'
		}${s.host} 版の運用者の Misskey アカウント ${acctLink(s.reportTo)} に直接DMしてください`,
		report: `- **不具合や要望を送りたい**：ウィジェットの「不具合・要望」を押すと、${s.host} 版の運用者（${s.reportTo}）宛にDMが送れます。ウィジェットのバージョンやデータの更新日等は自動で本文に含まれます。`,
	};
	let out = readme;
	for (const [id, text] of Object.entries(blocks)) {
		const re = new RegExp(`<!-- fork:${id} -->[\\s\\S]*?<!-- /fork:${id} -->`);
		if (!re.test(out)) throw new Error(`README.md に <!-- fork:${id} --> 〜 <!-- /fork:${id} --> が見つかりません`);
		out = out.replace(re, () => text);
	}
	return out;
}

const STOPPED_RE = /<!-- stopped -->[\s\S]*?<!-- \/stopped -->\n\n/;

/**
 * そのサーバー用の README の1行目（見出し）の下に、更新が止まっていることを書く。
 * since が null なら消す（前回の README を残すときにも、書き直すために使う）
 */
export function setStoppedNotice(readme: string, since: string | null): string {
	const out = readme.replace(STOPPED_RE, '');
	if (since == null) return out;
	const notice = `<!-- stopped -->\n> [!WARNING]\n> **このサーバーのデータの更新が、${since} から止まっています。** 直るまで、ウィジェットには古いデータが表示されるか、エラーになります。直り次第、この表示は自動で消えます。\n<!-- /stopped -->\n\n`;
	const i = out.indexOf('\n');
	return i < 0 ? `${out}\n\n${notice}` : `${out.slice(0, i + 1)}\n${notice}${out.slice(i + 1).replace(/^\n/, '')}`;
}

/**
 * widget ブランチの一番上に置く、サーバーの一覧。
 * stopped は、更新が止まっているサーバーのホスト → 止まり始めた日時
 */
export function indexReadme(hosts: readonly string[], isUpstream: boolean, stopped: ReadonlyMap<string, string> = new Map()): string {
	const upstreamUrl = `https://github.com/${UPSTREAM_REPO}`;
	const lines = [
		'# 気圧変動つらあじウィジェット（サーバー別）',
		'',
		`[気圧変動つらあじウィジェット](${upstreamUrl}) を、次の Misskey サーバー向けに設定済みの状態で配布しています。`,
		'自分のアカウントがあるサーバーを選び、開いたページの「セットアップ」のとおりに追加してください。',
		'',
		// ホスト名にポート番号（: を含む）があってもリンクとして読まれるよう ./ を付ける
		...[...hosts].sort().map(h => `- [${h}](./${h}/)${stopped.has(h) ? `（⚠️ ${stopped.get(h)} から更新が止まっています）` : ''}`),
		'',
	];
	if (isUpstream) lines.push(`misskey.io のアカウントの方は、[こちらの README](${upstreamUrl}#readme) のとおりに追加してください。`, '');
	lines.push(
		`一覧にないサーバーでは、このページのウィジェットは使えません。そのサーバー用のものを用意している人がいれば、その人から案内された URL のものを使ってください。自分で用意する方法は [self-hosting.md](${upstreamUrl}/blob/main/docs/self-hosting.md) にまとめています。`,
		'',
		'> このブランチは、データの更新のたびに自動で作り直されます。手で書き換えないでください。',
		'',
	);
	return lines.join('\n');
}
