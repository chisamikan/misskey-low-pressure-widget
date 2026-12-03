// 気圧予報を取得・判定して、設定した各サーバーで、トークンの持ち主の Misskey ページを更新する（GitHub Actions から毎時実行）。
// 設定は src/servers.ts を参照（2台目以降は MISSKEY_URL_2 のように番号を付ける）。
//
// Open-Meteo は GitHub Actions のランナー IP によって 503 を返すことがあり、同じジョブ内で
// 再試行しても IP が変わらないため回復しない。そこで毎時実行し、取得に失敗しても
// ページのデータがまだ新しければ正常終了する。古くなっているときだけ失敗させ、
// GitHub の失敗通知メールで気づけるようにする。
//
// 予報は1回だけ取得して全サーバーに書き込む。一部のサーバーで失敗しても残りは更新を続け、
// 最後にまとめて失敗にする。
import { readPageText, upsertPage } from './misskey.ts';
import { fetchPressures } from './openmeteo.ts';
import { buildPayload, readWidgetVersion, type Series } from './payload.ts';
import { customizeWidget, distOwners, distUrls, indexReadme, serverReadme, UPSTREAM_REPO } from './dist.ts';
import { readServers, type Server } from './servers.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STALE_FAIL_HOURS = 6;

// GitHub Actions では、Secrets と Variables を toJSON でまとめて渡す（番号付きの設定を上限なしで読むため）。
// 手元で実行するときは、ふつうの環境変数で渡せる
const env: Record<string, string | undefined> = {
	...process.env,
	...parseJsonEnv('VARS_JSON'),
	...parseJsonEnv('SECRETS_JSON'),
};
const servers = readServers(env);
if (servers.length === 0) throw new Error('環境変数 MISSKEY_URL と MISSKEY_TOKEN を設定してください');

// GitHub Actions が実行中のリポジトリを教えてくれるので、フォーク版なら自動でフォーク先の URL になる
const { GITHUB_SERVER_URL: ghServer, GITHUB_REPOSITORY: ghRepo } = process.env;
const sourceUrl = ghServer && ghRepo ? `${ghServer}/${ghRepo}` : null;
const isUpstream = ghRepo === UPSTREAM_REPO;
// 配布用ファイル（サーバーごとに設定済みの widget.is と README）を DIST_DIR に書き出す（ワークフローが widget ブランチに置く）。
// DIST_DIR には、前回の widget ブランチの中身が入っていることがある（更新に失敗したサーバーのフォルダはそれを残す）
const distDir = process.env.DIST_DIR && sourceUrl ? process.env.DIST_DIR : null;
const owners = distDir ? distOwners(servers, isUpstream) : new Map<string, number>();

// ウィジェットの更新案内用に、リポジトリにある最新の widget.is のバージョンを載せる
let widgetSource: string | null = null;
try {
	widgetSource = readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8');
} catch (e) {
	console.warn(`::warning::widget/widget.is を読めませんでした（更新案内は出ません）: ${e}`);
}
const widgetVersion = widgetSource == null ? null : readWidgetVersion(widgetSource);

let series: Series[] | null = null;
let fetchError: unknown = null;
try {
	series = await fetchPressures();
} catch (e) {
	fetchError = e;
}

const failures: string[] = [];
/** 更新できたサーバーの番号 → データのページを置いているアカウントのユーザー名 */
const usernames = new Map<number, string>();

for (const s of servers) {
	try {
		if (s.error) throw new Error(s.error);
		if (series) {
			usernames.set(s.index, await updateServer(s, series));
		} else {
			const age = await currentDataAgeHours(s);
			const ageText = age == null ? '（既存データなし）' : `（既存データは ${age.toFixed(1)} 時間前）`;
			if (age == null || age >= STALE_FAIL_HOURS) {
				throw new Error(`予報を取得できず、データが ${STALE_FAIL_HOURS} 時間以上更新されていません${ageText}: ${fetchError}`);
			}
			console.warn(`::warning::${s.label}: 予報を取得できませんでしたが、既存データがまだ新しいためスキップします${ageText}: ${fetchError}`);
		}
	} catch (e) {
		failures.push(`${s.label}: ${e instanceof Error ? e.message : e}`);
		console.error(`::error::${s.label}: ${e instanceof Error ? e.message : e}`);
	}
}

// 予報を取得できなかったときは、配布用ファイルは前回のまま（DIST_DIR に触らない）
if (distDir && series) {
	try {
		writeDist(distDir);
	} catch (e) {
		failures.push(`配布用ファイル: ${e instanceof Error ? e.message : e}`);
		console.error(`::error::配布用ファイルを作れませんでした: ${e}`);
	}
}

if (failures.length > 0) {
	console.error(`${servers.length} 台中 ${failures.length} 件で失敗しました:\n${failures.map(f => `- ${f}`).join('\n')}`);
	process.exitCode = 1;
}

async function updateServer(s: Server, series: Series[]): Promise<string> {
	const urls = sourceUrl && s.host && owners.has(s.host) ? distUrls(sourceUrl, s.host) : { readmeUrl: null, widgetUrl: null };
	const payload = buildPayload(series, Date.now(), { reportTo: s.reportTo, widgetVersion, sourceUrl, ...urls });
	const { pageUrl, username } = await upsertPage(s, s.pageName, JSON.stringify(payload));
	console.log(`${s.label}: 更新しました: ${pageUrl}（${payload.generatedLabel} 生成）`);
	return username;
}

async function currentDataAgeHours(s: Server): Promise<number | null> {
	try {
		const text = await readPageText(s, s.pageName);
		const generatedAt = text ? (JSON.parse(text) as { generatedAt?: unknown }).generatedAt : null;
		return typeof generatedAt === 'number' ? (Date.now() - generatedAt) / 3_600_000 : null;
	} catch {
		return null;
	}
}

/** DIST_DIR を、配布用ファイルだけが入った状態にする。配布するサーバーが無ければ空にする（ワークフローが widget ブランチを消す） */
function writeDist(dir: string) {
	const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
	const license = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
	const files: [string, string][] = [];
	const keep = new Set<string>();
	const listed: string[] = [];
	for (const [host, index] of owners) {
		const s = servers.find(x => x.index === index)!;
		const username = usernames.get(index);
		if (username != null) {
			if (widgetSource == null) throw new Error('widget/widget.is を読めないため、配布用ファイルを作れません');
			const settings = { host, username, pageName: s.pageName, reportTo: s.reportTo };
			files.push(
				[`${host}/widget/widget.is`, customizeWidget(widgetSource, settings)],
				[`${host}/README.md`, serverReadme(readme, settings)],
				[`${host}/LICENSE`, license],
			);
			listed.push(host);
		} else if (existsSync(join(dir, host, 'widget', 'widget.is'))) {
			// 更新に失敗したサーバーは、前回作ったものを残す（利用者に案内した URL が消えないように）
			console.warn(`::warning::${s.label}: 更新に失敗したため、配布用ファイルは前回のものを残します`);
			keep.add(host);
			listed.push(host);
		}
	}
	if (listed.length > 0) files.push(['README.md', indexReadme(listed, isUpstream)], ['LICENSE', license]);

	mkdirSync(dir, { recursive: true });
	for (const entry of readdirSync(dir)) {
		if (!keep.has(entry)) rmSync(join(dir, entry), { recursive: true, force: true });
	}
	for (const [path, content] of files) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	console.log(listed.length > 0 ? `配布用ファイルを作りました（${listed.join(', ')}）: ${dir}` : '配布するサーバーはありません');
}

function parseJsonEnv(name: string): Record<string, string> {
	const text = process.env[name];
	if (!text) return {};
	const obj = JSON.parse(text) as Record<string, unknown>;
	return Object.fromEntries(Object.entries(obj).filter((e): e is [string, string] => typeof e[1] === 'string'));
}
