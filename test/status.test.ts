import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mdCode, nextFailures, parseStatus, planIssue, serializeStatus, type Failure, type Status } from '../src/status.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 12, 11); // 12/1 21:11（日本時間）

const fail = (name: string, host: string | null, since: number, notified = false): Failure => ({ name, host, since, error: 'HTTP 401', notified });

test('nextFailures: 失敗し始めた日時とエラーは最初のまま。直ったサーバーと設定を消したサーバーは消える', () => {
	const prev = [fail('MISSKEY_URL', 'a.example', T0), fail('MISSKEY_URL_2', 'b.example', T0), fail('MISSKEY_URL_3', 'c.example', T0)];
	const now = T0 + 5 * HOUR;
	const out = nextFailures(prev, [
		{ name: 'MISSKEY_URL', host: 'a.example', error: '別のエラー' }, // 失敗が続いている
		{ name: 'MISSKEY_URL_2', host: 'b.example', error: null }, // 直った
		// MISSKEY_URL_3 は設定を消した
		{ name: 'MISSKEY_URL_4', host: 'd.example', error: 'x'.repeat(400) }, // 新しく失敗した
	], now);
	assert.deepEqual(out.map(f => [f.name, f.since, f.error.length]), [
		['MISSKEY_URL', T0, 'HTTP 401'.length],
		['MISSKEY_URL_4', now, 301], // 長いエラーは切り詰める
	]);
});

test('nextFailures: 同じ設定名でもホストが変わったら、別のサーバーとして記録し直す', () => {
	const out = nextFailures([fail('MISSKEY_URL_2', 'old.example', T0)], [{ name: 'MISSKEY_URL_2', host: 'new.example', error: 'e' }], T0 + HOUR);
	assert.equal(out[0].since, T0 + HOUR);
});

test('parseStatus / serializeStatus: 往復でき、記録が無ければファイルを置かない', () => {
	const status: Status = {
		failures: [fail('MISSKEY_URL_2', 'b.example', T0, true)],
		issue: { number: 3, listed: ['MISSKEY_URL_2 b.example'] },
		compat: [{ name: 'MISSKEY_URL', host: 'a.example', version: 'misskey 2026.7.0', apis: { 'pages/show': 'あり' }, failedSince: null, error: '', notified: false }],
	};
	assert.deepEqual(parseStatus(serializeStatus(status)), status);
	const empty = { failures: [], issue: null, compat: [] };
	assert.equal(serializeStatus(empty), null);
	assert.deepEqual(parseStatus(null), empty);
	assert.deepEqual(parseStatus('壊れた JSON'), empty);
	// compat の無い、前の形の status.json も読める
	assert.deepEqual(parseStatus('{"failures":[],"issue":null}'), empty);
});

test('planIssue: 24時間たつまでは何もしない。たったら停止中のサーバーを並べた Issue を立てる', () => {
	const status: Status = { failures: [fail('MISSKEY_URL_2', 'b.example', T0), fail('MISSKEY_URL_3', 'c.example', T0 + 10 * HOUR)], issue: null, compat: [] };
	assert.deepEqual(planIssue(status, T0 + 23 * HOUR, null), { action: null, listed: [] });

	const { action, listed } = planIssue(status, T0 + 24 * HOUR, 'https://github.com/me/repo/actions/workflows/update.yml');
	assert.equal(action?.kind, 'create');
	assert.deepEqual(listed, ['MISSKEY_URL_2 b.example']);
	assert.match(action!.kind === 'create' ? action.body : '', /\| b\.example（MISSKEY_URL_2） \| 12\/1 21:11 \| `HTTP 401` \|/);
	assert.doesNotMatch(action!.kind === 'create' ? action.body : '', /c\.example/);
});

test('planIssue: 開いている Issue に、新しく止まったサーバーはコメントで知らせ、一部だけ直ったら本文だけ書き換える', () => {
	const issue = { number: 7, listed: ['MISSKEY_URL_2 b.example'] };
	const now = T0 + 48 * HOUR;
	// 変化なし
	assert.equal(planIssue({ failures: [fail('MISSKEY_URL_2', 'b.example', T0, true)], issue }, now, null).action, null);
	// 新しく止まった
	const added = planIssue({ failures: [fail('MISSKEY_URL_2', 'b.example', T0, true), fail('MISSKEY_URL_3', 'c.example', T0)], issue }, now, null);
	assert.equal(added.action?.kind, 'comment');
	assert.match(added.action!.kind === 'comment' ? added.action.comment : '', /c\.example/);
	assert.deepEqual(added.listed, ['MISSKEY_URL_2 b.example', 'MISSKEY_URL_3 c.example']);
	// 一部だけ直った
	const issue2 = { number: 7, listed: added.listed };
	const recovered = planIssue({ failures: [fail('MISSKEY_URL_3', 'c.example', T0, true)], issue: issue2 }, now, null);
	assert.equal(recovered.action?.kind, 'update');
	// 直ったあと、24時間たたないうちにまた失敗し始めた場合も、本文からは外す
	const again = planIssue({ failures: [fail('MISSKEY_URL_2', 'b.example', now - HOUR), fail('MISSKEY_URL_3', 'c.example', T0, true)], issue: issue2 }, now, null);
	assert.equal(again.action?.kind, 'update');
	assert.deepEqual(again.listed, ['MISSKEY_URL_3 c.example']);
});

test('planIssue: 全部直ったら閉じる', () => {
	const { action } = planIssue({ failures: [], issue: { number: 7, listed: ['MISSKEY_URL_2 b.example'] } }, T0, null);
	assert.equal(action?.kind, 'close');
});

test('planIssue: 手で閉じられた Issue に並んでいたサーバーは知らせ直さず、新しく止まったサーバーがあれば立て直す', () => {
	const now = T0 + 48 * HOUR;
	assert.equal(planIssue({ failures: [fail('MISSKEY_URL_2', 'b.example', T0, true)], issue: null }, now, null).action, null);
	const { action, listed } = planIssue({ failures: [fail('MISSKEY_URL_2', 'b.example', T0, true), fail('MISSKEY_URL_3', 'c.example', T0)], issue: null }, now, null);
	assert.equal(action?.kind, 'create');
	assert.deepEqual(listed, ['MISSKEY_URL_2 b.example', 'MISSKEY_URL_3 c.example']);
});

test('mdCode: サーバーから来た文字列を、メンションやリンクとして読まれないコード表示にする', () => {
	assert.equal(mdCode('HTTP 503 @someone [x](https://evil.example)'), '`HTTP 503 @someone [x](https://evil.example)`');
	assert.equal(mdCode('a`@b`c'), "`a'@b'c`"); // ` でコード表示を抜け出せない
	assert.equal(mdCode('a |\n b'), '`a \\| b`'); // 表を壊さない
	assert.equal(mdCode('  '), '-');
});
