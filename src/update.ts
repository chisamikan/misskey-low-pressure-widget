// 気圧予報を取得・判定して、トークンの持ち主の Misskey ページを更新する（GitHub Actions から毎時実行）。
//
// Open-Meteo は GitHub Actions のランナー IP によって 503 を返すことがあり、同じジョブ内で
// 再試行しても IP が変わらないため回復しない。そこで毎時実行し、取得に失敗しても
// ページのデータがまだ新しければ正常終了する。古くなっているときだけ失敗させ、
// GitHub の失敗通知メールで気づけるようにする。
import { readPageText, upsertPage } from './misskey.ts';
import { fetchPressures } from './openmeteo.ts';
import { buildPayload, readWidgetVersion } from './payload.ts';
import { readFileSync } from 'node:fs';

const STALE_FAIL_HOURS = 6;

const { MISSKEY_URL: url, MISSKEY_TOKEN: token } = process.env;
if (!url || !token) throw new Error('環境変数 MISSKEY_URL と MISSKEY_TOKEN を設定してください');
const cfg = { url, token };
const pageName = process.env.PAGE_NAME || 'low-pressure-data';
const reportTo = process.env.REPORT_TO || null;
// GitHub Actions が実行中のリポジトリを教えてくれるので、フォーク版なら自動でフォーク先の URL になる
const { GITHUB_SERVER_URL: ghServer, GITHUB_REPOSITORY: ghRepo } = process.env;
const sourceUrl = ghServer && ghRepo ? `${ghServer}/${ghRepo}` : null;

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
let widgetVersion: string | null = null;
try {
	widgetVersion = readWidgetVersion(readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8'));
} catch (e) {
	console.warn(`::warning::widget/widget.is を読めませんでした（更新案内は出ません）: ${e}`);
}

const payload = buildPayload(series, Date.now(), reportTo, widgetVersion, sourceUrl);
const pageUrl = await upsertPage(cfg, pageName, JSON.stringify(payload));
console.log(`更新しました: ${pageUrl}（${payload.generatedLabel} 生成）`);

async function currentDataAgeHours(): Promise<number | null> {
	try {
		const text = await readPageText(cfg, pageName);
		const generatedAt = text ? (JSON.parse(text) as { generatedAt?: unknown }).generatedAt : null;
		return typeof generatedAt === 'number' ? (Date.now() - generatedAt) / 3_600_000 : null;
	} catch {
		return null;
	}
}
