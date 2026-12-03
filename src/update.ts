// 気圧予報を取得・判定して、トークンの持ち主の Misskey ページを更新する（GitHub Actions から毎時実行）。
//
// Open-Meteo は GitHub Actions のランナー IP によって 503 を返すことがあり、同じジョブ内で
// 再試行しても IP が変わらないため回復しない。そこで毎時実行し、取得に失敗しても
// ページのデータがまだ新しければ正常終了する。古くなっているときだけ失敗させ、
// GitHub の失敗通知メールで気づけるようにする。
import { readPageText, upsertPage } from './misskey.ts';
import { fetchPressures } from './openmeteo.ts';
import { buildPayload, readWidgetVersion } from './payload.ts';
import { customizeWidget, distUrls, serverReadme, UPSTREAM_REPO } from './dist.ts';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const STALE_FAIL_HOURS = 6;

const { MISSKEY_URL: url, MISSKEY_TOKEN: token, REPORT_TO: reportTo } = process.env;
if (!url || !token) throw new Error('環境変数 MISSKEY_URL と MISSKEY_TOKEN を設定してください');
// 未設定だとウィジェットの予備の報告先（本家の作者）へ報告が届いてしまうため必須にする
if (!reportTo) throw new Error('環境変数 REPORT_TO（ウィジェットからの報告先。例: @you@misskey.io）を設定してください');
const cfg = { url, token };
const pageName = process.env.PAGE_NAME || 'low-pressure-data';
// GitHub Actions が実行中のリポジトリを教えてくれるので、フォーク版なら自動でフォーク先の URL になる
const { GITHUB_SERVER_URL: ghServer, GITHUB_REPOSITORY: ghRepo } = process.env;
const sourceUrl = ghServer && ghRepo ? `${ghServer}/${ghRepo}` : null;
// フォーク版では、そのサーバー用に設定済みの widget.is と README を DIST_DIR に書き出す（ワークフローが widget ブランチに置く）
const distDir = process.env.DIST_DIR || null;
const distSourceUrl = distDir && ghRepo !== UPSTREAM_REPO ? sourceUrl : null;

let series;
try {
	series = await fetchPressures();
} catch (e) {
	const age = await currentDataAgeHours();
	const ageText = age == null ? '（既存データなし）' : `（既存データは ${age.toFixed(1)} 時間前）`;
	if (age != null && age < STALE_FAIL_HOURS) {
		console.warn(`::warning::予報を取得できませんでしたが、既存データがまだ新しいためスキップします${ageText}: ${e}`);
		process.exit(0);
	}
	throw new Error(`予報を取得できず、データが ${STALE_FAIL_HOURS} 時間以上更新されていません${ageText}: ${e}`);
}

// ウィジェットの更新案内用に、リポジトリにある最新の widget.is のバージョンを載せる
const widgetFile = new URL('../widget/widget.is', import.meta.url);
let widgetSource: string | null = null;
try {
	widgetSource = readFileSync(widgetFile, 'utf8');
} catch (e) {
	console.warn(`::warning::widget/widget.is を読めませんでした（更新案内は出ません）: ${e}`);
}
const widgetVersion = widgetSource == null ? null : readWidgetVersion(widgetSource);

const urls = distSourceUrl ? distUrls(distSourceUrl) : { readmeUrl: null, widgetUrl: null };
const payload = buildPayload(series, Date.now(), { reportTo, widgetVersion, sourceUrl, ...urls });
const { pageUrl, username } = await upsertPage(cfg, pageName, JSON.stringify(payload));
console.log(`更新しました: ${pageUrl}（${payload.generatedLabel} 生成）`);

if (distDir && distSourceUrl) {
	if (widgetSource == null) throw new Error('widget/widget.is を読めないため、配布用ファイルを作れません');
	const settings = { host: new URL(url).host, username, pageName, reportTo };
	const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
	mkdirSync(`${distDir}/widget`, { recursive: true });
	writeFileSync(`${distDir}/widget/widget.is`, customizeWidget(widgetSource, settings));
	writeFileSync(`${distDir}/README.md`, serverReadme(readme, settings));
	copyFileSync(new URL('../LICENSE', import.meta.url), `${distDir}/LICENSE`);
	console.log(`配布用ファイルを作りました: ${distDir}`);
}

async function currentDataAgeHours(): Promise<number | null> {
	try {
		const text = await readPageText(cfg, pageName);
		const generatedAt = text ? (JSON.parse(text) as { generatedAt?: unknown }).generatedAt : null;
		return typeof generatedAt === 'number' ? (Date.now() - generatedAt) / 3_600_000 : null;
	} catch {
		return null;
	}
}
