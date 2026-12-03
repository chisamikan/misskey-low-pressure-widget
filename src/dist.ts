// フォーク版の配布用ファイル（そのサーバー用に設定済みの widget.is と README）を作る。
// 更新スクリプトが DIST_DIR に書き出し、ワークフローが widget ブランチに置く。
// main は書き換えないので、フォーク元の更新の取り込みとはぶつからない。

/** フォーク元のリポジトリ。ここ以外で動いていればフォーク版として配布用ファイルを作る */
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
};

export function distUrls(sourceUrl: string) {
	return {
		readmeUrl: `${sourceUrl}/blob/${DIST_BRANCH}/README.md`,
		widgetUrl: `${sourceUrl}/blob/${DIST_BRANCH}/widget/widget.is`,
	};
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
	return out;
}

/** README.md の <!-- fork:ID --> 〜 <!-- /fork:ID --> の部分を、そのサーバー用の文章に差し替える */
export function serverReadme(readme: string, s: DistSettings): string {
	const operator = `@${s.username}@${s.host}`;
	const blocks: Record<string, string> = {
		setup: `### セットアップ
**${s.host} のアカウント用です。コピーして貼り付けるだけで使えます。**
このページは、[気圧変動つらあじウィジェット](https://github.com/${UPSTREAM_REPO}) を ${operator} が ${s.host} 向けに用意したものです。

1. [widget/widget.is](widget/widget.is) を開き、右上のコピーボタン（スマートフォンの場合は…ボタンからCopyをタップ）で中身をまるごとコピーする
2. Misskey でウィジェットの追加から **AiScript App** を選ぶ
3. 追加されたウィジェットの設定を開き、コピーした内容を貼り付けて保存する
4. 最初に設定画面が出るので、住んでいる地域（都道府県）を選ぶ

これで完了です。情報はおよそ1時間ごとに新しくなります。`,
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
