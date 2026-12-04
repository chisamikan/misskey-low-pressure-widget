// 更新が止まっているサーバーの記録と、運用者に知らせる Issue の計画を作る。
// 記録は widget ブランチの一番上の status.json に置く（前回の中身は DIST_DIR に入っている）。
// 記録するのは「失敗し始めた日時」で、失敗し始めたときと直ったときにしか変わらないので、毎時のコミットは増えない。
// 失敗が STOPPED_HOURS 続いたら「停止中」として、widget ブランチの README に表示し、Issue を1件だけ立てる。
// ウィジェットが使っている API の見張り（src/compat.ts）の記録も、同じ status.json の compat に置く。

export const STATUS_FILE = 'status.json';
/** 失敗がこの時間続いたら「停止中」として表示し、Issue で知らせる */
export const STOPPED_HOURS = 24;
const HOUR = 3_600_000;
const ERROR_MAX_LENGTH = 300;

export const ISSUE_TITLE = '更新が止まっている Misskey サーバーがあります';

export type Failure = {
	/** 設定の名前（例: MISSKEY_URL_2） */
	name: string;
	host: string | null;
	/** 失敗し始めた日時（epoch ms） */
	since: number;
	/** 失敗し始めたときのエラー */
	error: string;
	/** Issue で知らせたか（手で閉じられた Issue でも、知らせたものは知らせ直さない） */
	notified: boolean;
};

/** ウィジェットが使っている API の見張りの、サーバーごとの記録（src/compat.ts）。バージョンアップのときと、確かめられなくなったとき・直ったときにしか変わらない */
export type CompatRecord = {
	/** 設定の名前（例: MISSKEY_URL_2） */
	name: string;
	host: string | null;
	/** 最後に API の仕様を確かめたときのソフト名とバージョン（例: misskey 2026.7.0-io.3j） */
	version: string | null;
	/** そのときの、使っている部分の仕様（項目 → 値）。まだ確かめていなければ null */
	apis: Record<string, string> | null;
	/** 仕様を確かめられなくなった日時（epoch ms）。確かめられていれば null */
	failedSince: number | null;
	/** 確かめられなくなったときのエラー */
	error: string;
	/** 確かめられないことを Issue で知らせたか */
	notified: boolean;
};

export type Status = {
	failures: Failure[];
	/** 開いている通知用の Issue と、その本文に並べているサーバー */
	issue: { number: number; listed: string[] } | null;
	compat: CompatRecord[];
};

export type Result = { name: string; host: string | null; error: string | null };

export const failureKey = (f: { name: string; host: string | null }) => `${f.name} ${f.host ?? ''}`;
export const isStopped = (f: Failure, now: number) => now - f.since >= STOPPED_HOURS * HOUR;
export const failureLabel = (f: { name: string; host: string | null }) => (f.host ? `${f.host}（${f.name}）` : f.name);

const timeLabel = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const formatTime = (ms: number) => timeLabel.format(ms);

/**
 * Issue の本文に、サーバーから返ってきた文字列（エラーやバージョンなど）を入れるときに使う。
 * コード表示にして、@メンション（通知が飛ぶ）やリンクとして読まれないようにする。表のセルにも使える
 */
export function mdCode(text: string): string {
	const t = text.replace(/`/g, "'").replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
	return t ? `\`${t}\`` : '-';
}

/** status.json を読む。無い・壊れているときは空 */
export function parseStatus(text: string | null): Status {
	const empty: Status = { failures: [], issue: null, compat: [] };
	if (!text) return empty;
	try {
		const raw = JSON.parse(text);
		const failures = Array.isArray(raw?.failures)
			? raw.failures.filter((f: any) => typeof f?.name === 'string' && typeof f?.since === 'number').map((f: any) => ({
					name: f.name,
					host: typeof f.host === 'string' ? f.host : null,
					since: f.since,
					error: String(f.error ?? ''),
					notified: f.notified === true,
				}))
			: [];
		const issue = typeof raw?.issue?.number === 'number' && Array.isArray(raw.issue.listed)
			? { number: raw.issue.number, listed: raw.issue.listed.map(String) }
			: null;
		const compat: CompatRecord[] = Array.isArray(raw?.compat)
			? raw.compat.filter((c: any) => typeof c?.name === 'string').map((c: any) => ({
					name: c.name,
					host: typeof c.host === 'string' ? c.host : null,
					version: typeof c.version === 'string' ? c.version : null,
					apis: c.apis && typeof c.apis === 'object' && !Array.isArray(c.apis)
						? Object.fromEntries(Object.entries(c.apis).filter(([, v]) => typeof v === 'string')) as Record<string, string>
						: null,
					failedSince: typeof c.failedSince === 'number' ? c.failedSince : null,
					error: String(c.error ?? ''),
					notified: c.notified === true,
				}))
			: [];
		return { failures, issue, compat };
	} catch {
		return empty;
	}
}

/** status.json の中身。記録することが無ければ null（ファイルを置かない） */
export function serializeStatus(status: Status): string | null {
	if (status.failures.length === 0 && !status.issue && status.compat.length === 0) return null;
	return `${JSON.stringify(status, null, '\t')}\n`;
}

/**
 * 今回の結果から、失敗しているサーバーの記録を作る。
 * 前から失敗していたサーバーは前の記録（失敗し始めた日時とエラー）のまま。設定を消したサーバーと、直ったサーバーは消す
 */
export function nextFailures(prev: readonly Failure[], results: readonly Result[], now: number): Failure[] {
	return results.flatMap(r => {
		if (r.error == null) return [];
		const old = prev.find(p => failureKey(p) === failureKey(r));
		const error = r.error.length > ERROR_MAX_LENGTH ? `${r.error.slice(0, ERROR_MAX_LENGTH)}…` : r.error;
		return [old ?? { name: r.name, host: r.host, since: now, error, notified: false }];
	});
}

export type IssueAction =
	| { kind: 'create'; title: string; body: string }
	| { kind: 'comment'; comment: string; body: string }
	| { kind: 'update'; body: string }
	| { kind: 'close'; comment: string };

/**
 * 通知用の Issue をどうするか決める。Issue は1件だけで、本文に停止中のサーバーを並べる。
 * - 開いている Issue が無く、まだ知らせていない停止中のサーバーがある → 立てる
 * - 開いている Issue があり、新しく止まったサーバーがある → コメントで知らせ（通知が届く）、本文も書き換える
 * - 一部だけ直った → 本文だけ書き換える（通知しない）
 * - 全部直った → コメントして閉じる
 * listed は、実行後に Issue の本文に並んでいるサーバー
 */
export function planIssue(status: Pick<Status, 'failures' | 'issue'>, now: number, runsUrl: string | null): { action: IssueAction | null; listed: string[] } {
	const stopped = status.failures.filter(f => isStopped(f, now));
	const listed = stopped.map(failureKey);
	const { issue } = status;
	if (!issue) {
		if (!stopped.some(f => !f.notified)) return { action: null, listed: [] };
		return { action: { kind: 'create', title: ISSUE_TITLE, body: issueBody(stopped, runsUrl) }, listed };
	}
	if (stopped.length === 0) {
		return { action: { kind: 'close', comment: 'すべてのサーバーの更新が直りました。この Issue を閉じます。' }, listed };
	}
	const newly = stopped.filter(f => !issue.listed.includes(failureKey(f)));
	if (newly.length > 0) {
		const comment = ['次のサーバーの更新も止まりました。', '', ...newly.map(f => `- ${failureLabel(f)}（${formatTime(f.since)} から）`)].join('\n');
		return { action: { kind: 'comment', comment, body: issueBody(stopped, runsUrl) }, listed };
	}
	const same = listed.length === issue.listed.length && listed.every(k => issue.listed.includes(k));
	return { action: same ? null : { kind: 'update', body: issueBody(stopped, runsUrl) }, listed };
}

function issueBody(stopped: readonly Failure[], runsUrl: string | null): string {
	const cell = (s: string) => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|');
	return [
		`毎時のデータ更新で、次の Misskey サーバーの更新が ${STOPPED_HOURS} 時間以上止まっています。`,
		'',
		'| サーバー | 止まり始めた日時 | 止まり始めたときのエラー |',
		'|---|---|---|',
		...stopped.map(f => `| ${cell(failureLabel(f))} | ${formatTime(f.since)} | ${mdCode(f.error)} |`),
		'',
		runsUrl ? `最新のエラーは [Actions の実行結果](${runsUrl}) で確認できます。` : '最新のエラーは Actions の実行結果で確認できます。',
		'すべてのサーバーの更新が直ると、この Issue は自動で閉じます。直る前にこの Issue を閉じた場合、ここに並んでいるサーバーについては知らせ直しません。',
		'',
		'> この Issue は、毎時の更新（`.github/workflows/update.yml`）が自動で作っています。',
		'',
	].join('\n');
}
