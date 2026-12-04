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
//
// 失敗が続いているサーバーは widget ブランチの status.json に記録し、24時間続いたら
// widget ブランチの README に「停止中」と表示して、Issue で運用者に知らせる（src/status.ts）。
// 連鎖で起動した実行は失敗メールが届かないことがあるため。
//
// あわせて、各サーバーでウィジェットが使っている API の仕様が変わっていないかを見張り、変わったら Issue で知らせる（src/compat.ts）。
import { readPageText, upsertPage } from './misskey.ts';
import { fetchPressures } from './openmeteo.ts';
import { buildPayload, readWidgetVersion, type Series } from './payload.ts';
import { currentServerNames, customizeWidget, distOwners, distUrls, indexReadme, safeServerName, serverReadme, setServerList, setStoppedNotice, UPSTREAM_REPO } from './dist.ts';
import { readServers, type Server } from './servers.ts';
import { failureKey, formatTime, isStopped, nextFailures, parseStatus, planIssue, serializeStatus, STATUS_FILE, type Status } from './status.ts';
import { commentIssue, createIssue, GitHubError, hasIssues, issueIsOpen, readFile, updateIssue, writeFile, type Repo } from './github.ts';
import { checkCompat, fetchNodeName, fetchSpec, fetchVersion, type CompatIssue } from './compat.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STALE_FAIL_HOURS = 6;

const servers = readServers(process.env);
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
/** 更新に失敗したサーバーの番号 → エラー */
const serverErrors = new Map<number, string>();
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
		const message = e instanceof Error ? e.message : String(e);
		serverErrors.set(s.index, message);
		failures.push(`${s.label}: ${message}`);
		console.error(`::error::${s.label}: ${message}`);
	}
}

// 予報を取得できなかったときも、失敗の記録と「停止中」の表示のために配布用ファイルを作り直す
// （更新できなかったサーバーのフォルダは前回のものを残す）
if (distDir) {
	try {
		const now = Date.now();
		const status = readStatus(distDir);
		status.failures = nextFailures(
			status.failures,
			servers.map(s => ({ name: s.name, host: s.host, error: serverErrors.get(s.index) ?? null })),
			now,
		);
		await notifyByIssue(status, now);
		// 見張りに失敗しても、データの更新は失敗にしない（checkCompat は例外を投げない）
		status.compat = await checkCompat(servers, status.compat, now, {
			fetchVersion,
			fetchSpec,
			notify: notifyCompat,
			log: m => console.log(m),
			warn: m => console.warn(`::warning::${m}`),
		});
		const listed = writeDist(distDir, status, now, await issuesUrl());
		if (isUpstream) await updateServerList(listed);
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

function readStatus(dir: string): Status {
	const path = join(dir, STATUS_FILE);
	return parseStatus(existsSync(path) ? readFileSync(path, 'utf8') : null);
}

function issueRepo(): Repo | null {
	const { GH_TOKEN: token, GITHUB_API_URL: api = 'https://api.github.com' } = process.env;
	return token && ghRepo ? { api, repo: ghRepo, token } : null;
}

/** 停止中のサーバーを Issue で知らせる。失敗しても更新は失敗にせず、警告だけ出す（次の実行でやり直す） */
async function notifyByIssue(status: Status, now: number) {
	const repo = issueRepo();
	if (!repo) return;
	try {
		// 手で閉じられていたら、閉じた Issue に並んでいたサーバーについては知らせ直さない
		if (status.issue && !(await issueIsOpen(repo, status.issue.number))) status.issue = null;
		const { action, listed } = planIssue(status, now, sourceUrl && `${sourceUrl}/actions/workflows/update.yml`);
		if (!action) return;
		let number = status.issue?.number ?? 0;
		if (action.kind === 'create') {
			number = await createIssue(repo, action.title, action.body);
		} else if (action.kind === 'comment') {
			await commentIssue(repo, number, action.comment);
			await updateIssue(repo, number, { body: action.body });
		} else if (action.kind === 'update') {
			await updateIssue(repo, number, { body: action.body });
		} else {
			await commentIssue(repo, number, action.comment);
			await updateIssue(repo, number, { state: 'closed' });
		}
		status.issue = action.kind === 'close' ? null : { number, listed };
		for (const f of status.failures) if (listed.includes(failureKey(f))) f.notified = true;
		const done = { create: '作りました', comment: '更新しました（コメントで通知）', update: '更新しました', close: '閉じました' }[action.kind];
		console.log(`Issue #${number} を${done}`);
	} catch (e) {
		if (e instanceof GitHubError && e.issuesDisabled) {
			console.warn('::warning::更新が止まっているサーバーがありますが、このリポジトリは Issues がオフのため Issue で知らせられません（Settings → General → Features → Issues でオンにできます）');
		} else {
			console.warn(`::warning::更新が止まっていることを Issue で知らせられませんでした: ${e}`);
		}
	}
}

/**
 * API の見張りの結果を Issue で知らせる。知らせられたか、Issues がオフなどで知らせようがなければ true。
 * 一時的に失敗したら false（記録を進めず、次の実行でやり直す）
 */
async function notifyCompat(issue: CompatIssue): Promise<boolean> {
	const repo = issueRepo();
	if (!repo) {
		console.warn(`::warning::${issue.title}（GH_TOKEN が無いため Issue で知らせられません）`);
		return true;
	}
	try {
		const number = await createIssue(repo, issue.title, issue.body);
		console.log(`Issue #${number} を作りました: ${issue.title}`);
		return true;
	} catch (e) {
		if (e instanceof GitHubError && e.issuesDisabled) {
			console.warn(`::warning::${issue.title}（このリポジトリは Issues がオフのため Issue で知らせられません。Settings → General → Features → Issues でオンにできます）`);
			return true;
		}
		console.warn(`::warning::${issue.title}（Issue を作れませんでした。次の実行でやり直します）: ${e}`);
		return false;
	}
}

/**
 * DIST_DIR を、配布用ファイルと status.json だけが入った状態にする。
 * どちらも無ければ空にする（ワークフローが widget ブランチを消す）
 */
/** サーバー用の README で「不具合・要望」の代わりに案内する、このリポジトリの Issue の URL。Issues がオフか、確かめられなければ null */
async function issuesUrl(): Promise<string | null> {
	const repo = issueRepo();
	if (!repo || !sourceUrl) return null;
	try {
		return (await hasIssues(repo)) ? `${sourceUrl}/issues` : null;
	} catch (e) {
		console.warn(`::warning::Issues がオンか確かめられませんでした（README に Issue の案内を載せません）: ${e}`);
		return null;
	}
}

function writeDist(dir: string, status: Status, now: number, issues: string | null) {
	const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
	const license = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
	const files: [string, string][] = [];
	const keep = new Set<string>();
	const listed: string[] = [];
	/** 更新が止まっているサーバーのホスト → 止まり始めた日時 */
	const stopped = new Map<string, string>();
	for (const [host, index] of owners) {
		const s = servers.find(x => x.index === index)!;
		const failure = status.failures.find(f => f.name === s.name && f.host === host);
		if (failure && isStopped(failure, now)) stopped.set(host, formatTime(failure.since));
		const username = usernames.get(index);
		if (username != null) {
			if (widgetSource == null) throw new Error('widget/widget.is を読めないため、配布用ファイルを作れません');
			const settings = { host, username, pageName: s.pageName, reportTo: s.reportTo, sourceUrl: sourceUrl!, issuesUrl: issues };
			files.push(
				[`${host}/widget/widget.is`, customizeWidget(widgetSource, settings)],
				[`${host}/README.md`, serverReadme(readme, settings)],
				[`${host}/LICENSE`, license],
			);
			listed.push(host);
		} else if (existsSync(join(dir, host, 'widget', 'widget.is'))) {
			// 更新できなかったサーバーは、前回作ったものを残す（利用者に案内した URL が消えないように）。
			// README の「停止中」の表示だけ書き直す
			if (failure) console.warn(`::warning::${s.label}: 更新に失敗したため、配布用ファイルは前回のものを残します`);
			keep.add(host);
			listed.push(host);
			const readmePath = join(dir, host, 'README.md');
			if (existsSync(readmePath)) {
				files.push([`${host}/README.md`, setStoppedNotice(readFileSync(readmePath, 'utf8'), stopped.get(host) ?? null)]);
			}
		}
	}
	if (listed.length > 0) files.push(['README.md', indexReadme(listed, isUpstream, stopped)], ['LICENSE', license]);
	const statusText = serializeStatus(status);
	if (statusText != null) files.push([STATUS_FILE, statusText]);

	mkdirSync(dir, { recursive: true });
	for (const entry of readdirSync(dir)) {
		if (!keep.has(entry)) rmSync(join(dir, entry), { recursive: true, force: true });
	}
	for (const [path, content] of files) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	console.log(listed.length > 0 ? `配布用ファイルを作りました（${listed.join(', ')}）: ${dir}` : '配布するサーバーはありません');
	if (stopped.size > 0) console.warn(`::warning::更新が止まっているサーバー: ${[...stopped].map(([h, t]) => `${h}（${t} から）`).join(', ')}`);
	return listed;
}

/**
 * 本家の README の「セットアップ」に並べるサーバーの一覧を作り直し、変わっていれば main の README.md を
 * GitHub の API で書き換える（ワークフローのファイルを変えずに済むように。GITHUB_TOKEN のコミットはワークフローを起こさない）。1台目（misskey.io）は main の widget.is、ほかは widget ブランチのものを指す。
 * 並びは設定の番号順。名前は各サーバーの nodeinfo から取り、取れなければ前回の名前（それも無ければホスト名）を使う。
 * 失敗しても、データの更新は失敗にしない
 */
async function updateServerList(listed: readonly string[]) {
	const repo = issueRepo();
	if (!repo || process.env.GITHUB_REF_NAME !== 'main') return;
	try {
		// 手元のファイルでなく main の今の README を下地にする（チェックアウトの後に main が進んでいても上書きしないように）
		const { sha, text: readme } = await readFile(repo, 'README.md', 'main');
		const previous = currentServerNames(readme);
		const first = servers.find(s => s.index === 1);
		const targets = [
			...(first?.host ? [{ host: first.host, serverUrl: first.url, url: 'widget/widget.is' }] : []),
			...listed.map(host => ({ host, serverUrl: servers.find(s => s.host === host)!.url, url: distUrls(sourceUrl!, host).widgetUrl })),
		];
		const items = await Promise.all(targets.map(async t => {
			let name: string | null = null;
			try {
				name = await fetchNodeName(t.serverUrl);
			} catch (e) {
				console.warn(`::warning::${t.host} のサーバー名を取れませんでした（前回の名前を使います）: ${e}`);
			}
			name = name == null ? null : safeServerName(name);
			return { name: name || previous.get(t.url) || t.host, url: t.url };
		}));
		const next = setServerList(readme, items);
		if (next === readme) return;
		await writeFile(repo, 'README.md', 'main', next, sha, 'README のサーバー一覧を自動で更新');
		console.log(`main の README のサーバー一覧を書き換えました: ${items.map(i => i.name).join(', ')}`);
	} catch (e) {
		console.warn(`::warning::README のサーバー一覧を作れませんでした: ${e}`);
	}
}

