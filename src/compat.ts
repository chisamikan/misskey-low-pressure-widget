// ウィジェットと更新スクリプトが使っている Misskey API の仕様が、サーバーのバージョンアップで変わっていないかを見張る。
//
// 毎時の更新で、各サーバーの nodeinfo からソフト名とバージョンを取る（軽い）。
// 前回と違うときだけ /api.json（API の仕様書。1MB 以上ある）を取り、USED に書いた「使っている部分」だけを抜き出して前回と比べる。
// 変わっていたら、そのサーバーについて Issue を1件立てる。バージョンの数字が変わっただけでは知らせない。
// 確かめられない状態（nodeinfo や api.json が取れない）が CHECK_FAILED_HOURS 続いたら、そのことを Issue で1回だけ知らせる。
// どちらの Issue も自動では閉じない（作者が動作を確かめてから手で閉じる）。見張りに失敗しても、データの更新は失敗にしない。
// 記録は widget ブランチの status.json の compat に置く（src/status.ts）。
//
// ★ ウィジェット（widget/widget.is）や更新スクリプト（src/misskey.ts）で、呼ぶ API・送る値・読む返り値・頼っているエラーを
//    変えたら、USED も合わせて直すこと。呼んでいる API の名前だけは test/compat.test.ts が突き合わせるが、
//    送る値と読む返り値はテストで拾えない。

import { mdCode, type CompatRecord } from './status.ts';

/**
 * 使っている部分。API の名前 → 使い方。
 * - sends: 送っている値。`名前=値` と書くと、その値を送れるか（enum に入っているか）も見る
 * - reads: 読んでいる返り値。`a.b` は入れ子、`a[]` は配列の中身。`名前=値` は sends と同じ
 * - errors: 頼っているエラーコード（返ってくることを前提に処理を分けているもの）
 */
export const USED: Record<string, { by: 'widget' | 'update'; sends?: string[]; reads?: string[]; errors?: string[] }> = {
	// ウィジェット（widget/widget.is）
	'pages/show': { by: 'widget', sends: ['username', 'name'], reads: ['content[].type=text', 'content[].text', 'id'], errors: ['NO_SUCH_PAGE'] },
	'users/show': { by: 'widget', sends: ['username', 'host'], reads: ['id'] },
	'notes/create': { by: 'widget', sends: ['text', 'visibility=specified', 'visibleUserIds'] },
	// 更新スクリプト（src/misskey.ts）。pages/show は上と同じ
	i: { by: 'update', reads: ['username'] },
	'pages/create': { by: 'update', sends: ['name', 'title', 'summary', 'content', 'variables', 'script'] },
	'pages/update': { by: 'update', sends: ['pageId', 'title', 'summary', 'content'] },
};

/** 確かめられない状態がこの時間続いたら、Issue で知らせる */
export const CHECK_FAILED_HOURS = 24;
const HOUR = 3_600_000;
const ERROR_MAX_LENGTH = 300;
const TIMEOUT_MS = 30_000;

// ----- api.json から使っている部分を抜き出す -----

type Schema = Record<string, any>;

/**
 * api.json から、USED に書いた部分の仕様を「項目 → 値」で抜き出す。
 * 値は型（`string|null` など）、`使える`/`使えない`、`あり`/`なし` のどれか。
 * 説明文や、使っていない値は含めないので、それらが変わっても結果は変わらない
 */
export function extractUsed(spec: any): Record<string, string> {
	const components: Record<string, Schema> = spec?.components?.schemas ?? {};
	const out: Record<string, string> = {};

	/** $ref をたどり、allOf / anyOf / oneOf / then / else の中身まで平らに並べる */
	const alternatives = (node: unknown, depth = 0): Schema[] => {
		if (!node || typeof node !== 'object' || depth > 20) return [];
		let n = node as Schema;
		if (typeof n.$ref === 'string') {
			const ref = components[n.$ref.replace(/^#\/components\/schemas\//, '')];
			return alternatives(ref, depth + 1);
		}
		const list = [n];
		for (const key of ['allOf', 'anyOf', 'oneOf']) {
			if (Array.isArray(n[key])) for (const c of n[key]) list.push(...alternatives(c, depth + 1));
		}
		for (const key of ['then', 'else']) list.push(...alternatives(n[key], depth + 1));
		return list;
	};
	/** パス（`content[].text` など）をたどった先のスキーマ */
	const walk = (root: unknown, path: string): Schema[] => {
		let nodes: unknown[] = [root];
		for (const seg of path.split('.')) {
			const m = seg.match(/^(.+?)((?:\[\])*)$/)!;
			nodes = nodes.flatMap(n => alternatives(n).map(a => a.properties?.[m[1]]).filter(Boolean));
			for (let i = 0; i < m[2].length / 2; i++) nodes = nodes.flatMap(n => alternatives(n).map(a => a.items).filter(Boolean));
		}
		return nodes as Schema[];
	};
	const types = (nodes: Schema[]): string => {
		const set = new Set<string>();
		for (const a of nodes.flatMap(n => alternatives(n))) {
			for (const t of [a.type].flat()) if (typeof t === 'string') set.add(t);
			if (a.nullable === true) set.add('null');
		}
		return set.size ? [...set].sort().join('|') : '型の指定なし';
	};
	/** `名前=値` の値を送れる（または返ってくる）か。enum の指定が無いものは何でも使える */
	const accepts = (nodes: Schema[], value: string): string => {
		const alts = nodes.flatMap(n => alternatives(n)).filter(a => !Array.isArray(a.allOf) && !Array.isArray(a.anyOf) && !Array.isArray(a.oneOf));
		return alts.some(a => !Array.isArray(a.enum) || a.enum.includes(value)) ? '使える' : '使えない';
	};
	const describe = (root: unknown, item: string): string => {
		const [path, value] = item.split('=');
		const nodes = walk(root, path);
		if (nodes.length === 0) return 'なし';
		return value == null ? types(nodes) : accepts(nodes, value);
	};

	for (const [endpoint, use] of Object.entries(USED)) {
		const op = spec?.paths?.[`/${endpoint}`]?.post;
		out[endpoint] = op ? 'あり' : 'なし';
		if (!op) continue;
		const request = op.requestBody?.content?.['application/json']?.schema;
		const response = op.responses?.['200']?.content?.['application/json']?.schema;
		if (use.sends?.length) {
			const required = new Set(alternatives(request).flatMap(a => (Array.isArray(a.required) ? a.required : [])));
			out[`${endpoint} 必須の値`] = [...required].sort().join(', ') || 'なし';
			for (const item of use.sends) out[`${endpoint} 送る ${item}`] = describe(request, item);
		}
		for (const item of use.reads ?? []) out[`${endpoint} 読む ${item}`] = describe(response, item);
		for (const code of use.errors ?? []) {
			const found = Object.values(op.responses ?? {}).some((r: any) => r?.content?.['application/json']?.examples?.[code] != null);
			out[`${endpoint} エラー ${code}`] = found ? 'あり' : 'なし';
		}
	}
	return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * 前回と今回で変わった項目。両方にある項目だけを比べる
 * （USED を書き換えて増えた・減った項目は、サーバーの変化ではないので知らせない）
 */
export function diffUsed(prev: Record<string, string>, next: Record<string, string>): { key: string; before: string; after: string }[] {
	return Object.keys(next)
		.filter(key => key in prev && prev[key] !== next[key])
		.map(key => ({ key, before: prev[key], after: next[key] }));
}

// ----- サーバーから取る -----

async function getJson(url: string): Promise<any> {
	const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	return res.json();
}

async function fetchNodeinfo(serverUrl: string): Promise<any> {
	const index = await getJson(new URL('/.well-known/nodeinfo', serverUrl).href);
	const links: { rel?: string; href?: string }[] = Array.isArray(index?.links) ? index.links : [];
	const link = links
		.filter(l => typeof l.href === 'string' && /nodeinfo\.diaspora\.software\/ns\/schema\/2\.\d+$/.test(l.rel ?? ''))
		.sort((a, b) => (b.rel! > a.rel! ? 1 : -1))[0];
	if (!link) throw new Error('nodeinfo の場所がわかりません');
	return getJson(link.href!);
}

/** nodeinfo のソフト名とバージョン（例: misskey 2026.7.0-io.3j-1cd1657d04） */
export async function fetchVersion(serverUrl: string): Promise<string> {
	const info = await fetchNodeinfo(serverUrl);
	const { name, version } = info?.software ?? {};
	if (typeof name !== 'string' || typeof version !== 'string') throw new Error('nodeinfo にソフト名とバージョンがありません');
	return `${name} ${version}`;
}

/** nodeinfo のサーバー名（例: Misskey.io）。無ければ null */
export async function fetchNodeName(serverUrl: string): Promise<string | null> {
	const name = (await fetchNodeinfo(serverUrl))?.metadata?.nodeName;
	return typeof name === 'string' && name.trim() !== '' ? name : null;
}

export async function fetchSpec(serverUrl: string): Promise<unknown> {
	return getJson(new URL('/api.json', serverUrl).href);
}

// ----- サーバーごとに確かめる -----

export type CompatServer = { name: string; host: string | null; url: string; label: string };
export type CompatIssue = { title: string; body: string };
export type CompatDeps = {
	fetchVersion: (url: string) => Promise<string>;
	fetchSpec: (url: string) => Promise<unknown>;
	/**
	 * Issue を立てる。知らせられた（または Issues がオフなどで知らせようがない）なら true。
	 * false なら記録を進めず、次の実行でやり直す
	 */
	notify: (issue: CompatIssue) => Promise<boolean>;
	log: (message: string) => void;
	warn: (message: string) => void;
};

const sameServer = (a: { name: string; host: string | null }, b: { name: string; host: string | null }) => a.name === b.name && a.host === b.host;

/** 設定にある各サーバーを確かめて、次の記録を返す（設定から消したサーバーの記録は消える）。例外は投げない */
export async function checkCompat(servers: readonly CompatServer[], prev: readonly CompatRecord[], now: number, deps: CompatDeps): Promise<CompatRecord[]> {
	const out: CompatRecord[] = [];
	for (const s of servers) {
		if (!s.host) continue;
		const old = prev.find(r => sameServer(r, s));
		out.push(await checkServer(s, old, now, deps));
	}
	return out;
}

async function checkServer(s: CompatServer, old: CompatRecord | undefined, now: number, deps: CompatDeps): Promise<CompatRecord> {
	const base: CompatRecord = old ?? { name: s.name, host: s.host, version: null, apis: null, failedSince: null, error: '', notified: false };
	const ok = { failedSince: null, error: '', notified: false };
	let version: string;
	let apis: Record<string, string>;
	try {
		version = await deps.fetchVersion(s.url);
		if (base.apis && base.version === version) return { ...base, ...ok };
		apis = extractUsed(await deps.fetchSpec(s.url));
	} catch (e) {
		return await failed(s, base, e, now, deps);
	}

	if (!base.apis) {
		deps.log(`${s.label}: API の仕様を記録しました（${version}）`);
		return { ...base, version, apis, ...ok };
	}
	const changes = diffUsed(base.apis, apis);
	if (changes.length === 0) {
		deps.log(`${s.label}: バージョンが変わりましたが、使っている API の仕様は同じです（${base.version} → ${version}）`);
		return { ...base, version, apis, ...ok };
	}
	deps.warn(`${s.label}: 使っている API の仕様が変わりました（${base.version} → ${version}）: ${changes.map(c => c.key).join(', ')}`);
	if (!(await deps.notify(changedIssue(s, base.version, version, changes)))) return base;
	return { ...base, version, apis, ...ok };
}

async function failed(s: CompatServer, base: CompatRecord, e: unknown, now: number, deps: CompatDeps): Promise<CompatRecord> {
	const message = e instanceof Error ? e.message : String(e);
	const error = message.length > ERROR_MAX_LENGTH ? `${message.slice(0, ERROR_MAX_LENGTH)}…` : message;
	// 前回の version と apis は残す（version を書き換えないので、次の実行でまた api.json を取りに行く）
	const rec: CompatRecord = base.failedSince == null ? { ...base, failedSince: now, error, notified: false } : { ...base };
	deps.warn(`${s.label}: API の仕様を確かめられませんでした（データの更新には影響しません）: ${message}`);
	if (!rec.notified && now - rec.failedSince! >= CHECK_FAILED_HOURS * HOUR) {
		if (await deps.notify(failedIssue(s, rec))) rec.notified = true;
	}
	return rec;
}

const FOOTER = '> この Issue は、毎時の更新（`.github/workflows/update.yml`）が自動で作っています（`src/compat.ts`）。';

function changedIssue(s: CompatServer, before: string | null, after: string, changes: ReturnType<typeof diffUsed>): CompatIssue {
	const users = [...new Set(changes.map(c => USED[c.key.split(' ')[0]]?.by))]
		.map(by => (by === 'widget' ? 'ウィジェット（`widget/widget.is`）' : '更新スクリプト（`src/misskey.ts`）'))
		.join('と');
	return {
		title: `${s.host} でウィジェットが使っている API が変わりました`,
		body: [
			`${s.label} がバージョンアップし、${users}が使っている API の仕様が変わりました。`,
			'',
			`- バージョン: ${mdCode(before ?? '?')} → ${mdCode(after)}`,
			'',
			'| 項目 | 前 | 後 |',
			'|---|---|---|',
			...changes.map(c => `| ${mdCode(c.key)} | ${mdCode(c.before)} | ${mdCode(c.after)} |`),
			'',
			'このサーバーでウィジェットが動くか確かめて、必要なら直してください（直し方の決まりは `docs/design.md` の「サーバーごとの違いの吸収」）。',
			'確かめ終わったら、この Issue を手で閉じてください。自動では閉じません。同じ変更について知らせ直すこともありません。',
			'',
			FOOTER,
			'',
		].join('\n'),
	};
}

function failedIssue(s: CompatServer, rec: CompatRecord): CompatIssue {
	const since = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(rec.failedSince!);
	return {
		title: `${s.host} の API の仕様を確かめられません`,
		body: [
			`${s.label} の API の仕様（\`/.well-known/nodeinfo\` と \`/api.json\`）を、${CHECK_FAILED_HOURS} 時間以上取得できていません。`,
			'このサーバーでは、ウィジェットが使っている API の変化を見張れていません。データの更新には影響しません。',
			'',
			`- 確かめられなくなった日時: ${since}`,
			`- そのときのエラー: ${mdCode(rec.error)}`,
			'',
			'サーバーがこれらを公開していない場合は、見張りはできません。この Issue を閉じてかまいません。',
			'この Issue は自動では閉じません。一度確かめられるようになってから、また確かめられなくなったときは、改めて知らせます。',
			'',
			FOOTER,
			'',
		].join('\n'),
	};
}
