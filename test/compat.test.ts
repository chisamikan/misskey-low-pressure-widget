import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECK_FAILED_HOURS, checkCompat, diffUsed, extractUsed, USED, type CompatDeps, type CompatIssue } from '../src/compat.ts';
import type { CompatRecord } from '../src/status.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 12, 11);

test('USED に、ウィジェットと更新スクリプトが呼んでいる API がちょうど並んでいる（呼ぶ API を変えたら USED も直す）', () => {
	const widget = readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8');
	const script = readFileSync(new URL('../src/misskey.ts', import.meta.url), 'utf8');
	const widgetApis = [...widget.matchAll(/Mk:api\(\s*"([^"]+)"/g)].map(m => m[1]);
	const scriptApis = [...script.matchAll(/\bapi(?:<[^>]*>)?\(\s*cfg\s*,\s*'([^']+)'/g)].map(m => m[1]);
	assert.ok(widgetApis.length > 0 && scriptApis.length > 0, 'API の呼び出しを拾えていません（テストの正規表現を直してください）');
	assert.deepEqual([...new Set([...widgetApis, ...scriptApis])].sort(), Object.keys(USED).sort());
	// 両方で呼んでいる API は、ウィジェット側として書く（Issue の本文で「ウィジェットが使っている」と伝えるため）
	for (const name of new Set(widgetApis)) assert.equal(USED[name].by, 'widget', name);
	for (const name of new Set(scriptApis)) if (!widgetApis.includes(name)) assert.equal(USED[name].by, 'update', name);
});

/** 本物の api.json と同じ書き方（$ref・anyOf・oneOf・allOf・if/then・examples）をした、小さな仕様書 */
function spec() {
	const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
	return {
		paths: {
			'/i': { post: { responses: { 200: json({ $ref: '#/components/schemas/MeDetailed' }) } } },
			'/pages/show': {
				post: {
					requestBody: json({
						anyOf: [
							{ type: 'object', properties: { pageId: { type: 'string' } }, required: ['pageId'] },
							{ type: 'object', properties: { name: { type: 'string' }, username: { type: 'string' } }, required: ['name', 'username'] },
						],
					}),
					responses: {
						200: json({ $ref: '#/components/schemas/Page' }),
						400: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' }, examples: { NO_SUCH_PAGE: { value: {} } } } } },
					},
				},
			},
			'/users/show': {
				post: {
					requestBody: json({
						allOf: [
							{ anyOf: [{ type: 'object', properties: { username: { type: 'string' } }, required: ['username'] }] },
							{ type: 'object', properties: { host: { type: ['string', 'null'], description: 'ローカルは null' } } },
						],
					}),
					responses: { 200: json({ oneOf: [{ $ref: '#/components/schemas/UserLite' }, { type: 'array', items: { $ref: '#/components/schemas/UserLite' } }] }) },
				},
			},
			'/notes/create': {
				post: {
					requestBody: json({
						type: 'object',
						properties: {
							visibility: { type: 'string', enum: ['public', 'home', 'followers', 'specified'] },
							visibleUserIds: { type: 'array', items: { type: 'string' } },
							text: { type: ['string', 'null'], maxLength: 3000 },
						},
						if: { properties: { renoteId: { type: 'null' } } },
						then: { anyOf: [{ required: ['text'] }, { required: ['fileIds'] }] },
					}),
				},
			},
			'/pages/create': {
				post: {
					requestBody: json({
						type: 'object',
						properties: Object.fromEntries(['name', 'title', 'summary', 'content', 'variables', 'script'].map(k => [k, { type: 'string' }])),
						required: ['title', 'name', 'content', 'variables', 'script'],
					}),
				},
			},
			'/pages/update': {
				post: {
					requestBody: json({
						type: 'object',
						properties: Object.fromEntries(['pageId', 'title', 'summary', 'content'].map(k => [k, { type: 'string' }])),
						required: ['pageId'],
					}),
				},
			},
		},
		components: {
			schemas: {
				UserLite: { type: 'object', properties: { id: { type: 'string' }, username: { type: 'string' } } },
				MeDetailed: { type: 'object', allOf: [{ $ref: '#/components/schemas/UserLite' }] },
				Page: { type: 'object', properties: { id: { type: 'string' }, content: { type: 'array', items: { $ref: '#/components/schemas/PageBlock' } } } },
				PageBlock: {
					type: 'object',
					oneOf: [
						{ type: 'object', properties: { type: { type: 'string', enum: ['text'] }, text: { type: 'string' } } },
						{ type: 'object', properties: { type: { type: 'string', enum: ['section'] }, title: { type: 'string' } } },
					],
				},
				Error: { type: 'object' },
			},
		},
	} as any;
}

test('extractUsed: $ref や anyOf などをたどって、使っている部分だけを抜き出す', () => {
	const used = extractUsed(spec());
	assert.equal(used['pages/show'], 'あり');
	assert.equal(used['pages/show 必須の値'], 'name, pageId, username');
	assert.equal(used['pages/show 送る name'], 'string');
	assert.equal(used['pages/show 読む content[].type=text'], '使える');
	assert.equal(used['pages/show 読む content[].text'], 'string');
	assert.equal(used['pages/show エラー NO_SUCH_PAGE'], 'あり');
	assert.equal(used['users/show 送る host'], 'null|string');
	assert.equal(used['users/show 読む id'], 'string');
	assert.equal(used['notes/create 送る text'], 'null|string');
	assert.equal(used['notes/create 送る visibility=specified'], '使える');
	assert.equal(used['notes/create 必須の値'], 'fileIds, text'); // if/then の中も見る
	assert.equal(used['i 読む username'], 'string');
	assert.equal(used['pages/update 必須の値'], 'pageId');
});

test('extractUsed: 説明文や、使っていない値が変わっても結果は変わらない', () => {
	const before = extractUsed(spec());
	const s = spec();
	s.paths['/users/show'].post.requestBody.content['application/json'].schema.allOf[1].properties.host.description = '別の説明';
	s.paths['/notes/create'].post.requestBody.content['application/json'].schema.properties.cw = { type: 'string' };
	s.paths['/notes/create'].post.requestBody.content['application/json'].schema.properties.text.maxLength = 10000;
	s.components.schemas.PageBlock.oneOf.push({ type: 'object', properties: { type: { type: 'string', enum: ['image'] } } });
	s.paths['/drive/files'] = { post: {} };
	assert.deepEqual(extractUsed(s), before);
});

test('extractUsed: 使っている部分が変わったら、その項目が変わる', () => {
	const s = spec();
	delete s.paths['/users/show'];
	s.components.schemas.PageBlock.oneOf[0].properties.text = { type: 'object' };
	s.paths['/notes/create'].post.requestBody.content['application/json'].schema.properties.visibility.enum = ['public', 'home'];
	s.paths['/pages/update'].post.requestBody.content['application/json'].schema.required.push('visibility');
	delete s.paths['/pages/show'].post.responses[400];
	const used = extractUsed(s);
	assert.equal(used['users/show'], 'なし');
	assert.equal(used['users/show 読む id'], undefined); // API ごと無ければ、中身の項目は並べない
	assert.equal(used['pages/show 読む content[].text'], 'object');
	assert.equal(used['notes/create 送る visibility=specified'], '使えない');
	assert.equal(used['pages/update 必須の値'], 'pageId, visibility');
	assert.equal(used['pages/show エラー NO_SUCH_PAGE'], 'なし');
});

test('diffUsed: 両方にある項目だけを比べる（USED を書き換えて増減した項目は知らせない）', () => {
	assert.deepEqual(diffUsed({ a: 'string', b: 'あり', old: 'x' }, { a: 'null|string', b: 'あり', added: 'y' }), [{ key: 'a', before: 'string', after: 'null|string' }]);
});

// ----- checkCompat -----

const server = { name: 'MISSKEY_URL_2', host: 'b.example', url: 'https://b.example', label: 'MISSKEY_URL_2（b.example）' };

function fakeDeps(o: { version?: string | Error; spec?: unknown; notifyOk?: boolean } = {}) {
	const calls = { spec: 0, issues: [] as CompatIssue[] };
	const deps: CompatDeps = {
		fetchVersion: async () => {
			if (o.version instanceof Error) throw o.version;
			return o.version ?? 'misskey 2026.7.0';
		},
		fetchSpec: async () => {
			calls.spec++;
			return o.spec ?? spec();
		},
		notify: async issue => {
			calls.issues.push(issue);
			return o.notifyOk ?? true;
		},
		log: () => {},
		warn: () => {},
	};
	return { deps, calls };
}

const record = (over: Partial<CompatRecord> = {}): CompatRecord => ({
	name: server.name, host: server.host, version: 'misskey 2026.7.0', apis: extractUsed(spec()), failedSince: null, error: '', notified: false, ...over,
});

test('checkCompat: 初めてのサーバーは記録するだけで、Issue は立てない', async () => {
	const { deps, calls } = fakeDeps();
	const [rec] = await checkCompat([server], [], T0, deps);
	assert.equal(rec.version, 'misskey 2026.7.0');
	assert.deepEqual(rec.apis, extractUsed(spec()));
	assert.equal(calls.issues.length, 0);
});

test('checkCompat: バージョンが同じなら api.json を取りに行かない', async () => {
	const { deps, calls } = fakeDeps();
	const prev = record();
	const [rec] = await checkCompat([server], [prev], T0, deps);
	assert.deepEqual(rec, prev);
	assert.equal(calls.spec, 0);
});

test('checkCompat: バージョンが変わっても、使っている部分が同じなら Issue は立てない', async () => {
	const { deps, calls } = fakeDeps({ version: 'misskey 2026.8.0' });
	const [rec] = await checkCompat([server], [record()], T0, deps);
	assert.equal(calls.spec, 1);
	assert.equal(calls.issues.length, 0);
	assert.equal(rec.version, 'misskey 2026.8.0');
});

test('checkCompat: 使っている部分が変わったら Issue を立て、変わった後を新しい基準にする', async () => {
	const s = spec();
	delete s.paths['/users/show'];
	const { deps, calls } = fakeDeps({ version: 'misskey 2026.8.0', spec: s });
	const [rec] = await checkCompat([server], [record()], T0, deps);
	assert.equal(calls.issues.length, 1);
	assert.equal(calls.issues[0].title, 'b.example でウィジェットが使っている API が変わりました');
	assert.match(calls.issues[0].body, /`misskey 2026\.7\.0` → `misskey 2026\.8\.0`/);
	assert.match(calls.issues[0].body, /\| `users\/show` \| `あり` \| `なし` \|/);
	assert.match(calls.issues[0].body, /ウィジェット（`widget\/widget\.is`）が使っている/);
	assert.equal(rec.version, 'misskey 2026.8.0');
	assert.equal(rec.apis!['users/show'], 'なし');

	// 次の実行では同じ変更で知らせ直さない
	const again = fakeDeps({ version: 'misskey 2026.8.0', spec: s });
	await checkCompat([server], [rec], T0 + HOUR, again.deps);
	assert.equal(again.calls.issues.length, 0);
});

test('checkCompat: Issue を立てられなかったら記録を進めず、次の実行でやり直す', async () => {
	const s = spec();
	delete s.paths['/users/show'];
	const prev = record();
	const { deps } = fakeDeps({ version: 'misskey 2026.8.0', spec: s, notifyOk: false });
	const [rec] = await checkCompat([server], [prev], T0, deps);
	assert.deepEqual(rec, prev);
});

test(`checkCompat: 確かめられない状態が ${CHECK_FAILED_HOURS} 時間続いたら Issue を1回だけ立て、直ったら記録を戻す`, async () => {
	const prev = record();
	const down = fakeDeps({ version: new Error('HTTP 503') });
	let [rec] = await checkCompat([server], [prev], T0, down.deps);
	assert.equal(rec.failedSince, T0);
	assert.equal(rec.version, prev.version); // バージョンは書き換えない
	[rec] = await checkCompat([server], [rec], T0 + (CHECK_FAILED_HOURS - 1) * HOUR, down.deps);
	assert.equal(down.calls.issues.length, 0);
	[rec] = await checkCompat([server], [rec], T0 + CHECK_FAILED_HOURS * HOUR, down.deps);
	assert.equal(down.calls.issues.length, 1);
	assert.equal(down.calls.issues[0].title, 'b.example の API の仕様を確かめられません');
	assert.match(down.calls.issues[0].body, /HTTP 503/);
	assert.equal(rec.notified, true);
	[rec] = await checkCompat([server], [rec], T0 + 48 * HOUR, down.deps);
	assert.equal(down.calls.issues.length, 1);

	const up = fakeDeps();
	[rec] = await checkCompat([server], [rec], T0 + 49 * HOUR, up.deps);
	assert.deepEqual(rec, prev);
});

test('checkCompat: api.json だけ取れないときも、バージョンを書き換えず次の実行で取り直す', async () => {
	const prev = record();
	const { deps } = fakeDeps({ version: 'misskey 2026.8.0' });
	deps.fetchSpec = async () => { throw new Error('HTTP 404'); };
	const [rec] = await checkCompat([server], [prev], T0, deps);
	assert.equal(rec.version, 'misskey 2026.7.0');
	assert.equal(rec.failedSince, T0);
});

test('checkCompat: 設定から消したサーバーと、ホストが変わったサーバーの記録は消える', async () => {
	const { deps } = fakeDeps();
	const out = await checkCompat([server], [record({ name: 'MISSKEY_URL_3', host: 'c.example' }), record({ host: 'old.example' })], T0, deps);
	assert.deepEqual(out.map(r => [r.name, r.host]), [['MISSKEY_URL_2', 'b.example']]);
});
