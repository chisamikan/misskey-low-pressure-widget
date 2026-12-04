import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readServers } from '../src/servers.ts';

const pick = (env: Record<string, string>) =>
	readServers(env).map(s => ({ index: s.index, host: s.host, reportTo: s.reportTo, pageName: s.pageName, error: s.error }));

test('readServers: 1台だけなら今までどおりの名前で読む', () => {
	assert.deepEqual(pick({ MISSKEY_URL: 'https://misskey.io', MISSKEY_TOKEN: 't', REPORT_TO: '@me@misskey.io' }), [
		{ index: 1, host: 'misskey.io', reportTo: '@me@misskey.io', pageName: 'low-pressure-data', error: null },
	]);
});

test('readServers: 2台目以降は番号付きで、番号が飛んでもよく、番号順に並ぶ', () => {
	const servers = readServers({
		MISSKEY_URL_10: 'https://misskey.io', MISSKEY_TOKEN_10: 't10',
		MISSKEY_URL: 'https://misskey.io', MISSKEY_TOKEN: 't1', REPORT_TO: '@me@misskey.io', PAGE_NAME: 'p1',
		MISSKEY_URL_3: 'https://c.example', MISSKEY_TOKEN_3: 't3', REPORT_TO_3: '@me@C.Example', PAGE_NAME_3: 'p3',
	});
	assert.deepEqual(servers.map(s => [s.index, s.label, s.token, s.reportTo, s.pageName, s.error]), [
		[1, 'MISSKEY_URL（misskey.io）', 't1', '@me@misskey.io', 'p1', null],
		// ホスト名の大文字・小文字は区別しない
		[3, 'MISSKEY_URL_3（c.example）', 't3', '@me@C.Example', 'p3', null],
		// REPORT_TO_n と PAGE_NAME_n は省略すると1台目の値（同じサーバーなら REPORT_TO のままでよい）
		[10, 'MISSKEY_URL_10（misskey.io）', 't10', '@me@misskey.io', 'p1', null],
	]);
});

test('readServers: 設定の不備はそのサーバーだけのエラーにする', () => {
	const servers = pick({
		MISSKEY_URL: 'https://a.example', MISSKEY_TOKEN: 't',
		MISSKEY_URL_2: 'not a url', MISSKEY_TOKEN_2: 't',
		MISSKEY_URL_3: 'https://c.example',
		MISSKEY_URL_1: 'https://d.example', MISSKEY_TOKEN_1: 't',
		MISSKEY_URL_4: '', // 空は無視
	});
	assert.equal(servers.length, 4);
	assert.match(servers[0].error ?? '', /REPORT_TO/); // 報告先がどこにも無い
	assert.match(servers[1].error ?? '', /番号を付けず/); // _1 は使えない
	assert.match(servers[2].error ?? '', /MISSKEY_URL_2 が URL/);
	assert.match(servers[3].error ?? '', /MISSKEY_TOKEN_3/);
});

test('readServers: 報告先はそのサーバーのアカウントでなければエラー', () => {
	const servers = pick({
		MISSKEY_URL: 'https://misskey.io', MISSKEY_TOKEN: 't', REPORT_TO: '@me@misskey.io',
		MISSKEY_URL_2: 'https://b.example', MISSKEY_TOKEN_2: 't', // REPORT_TO_2 なし → REPORT_TO は別のサーバー
		MISSKEY_URL_3: 'https://c.example', MISSKEY_TOKEN_3: 't', REPORT_TO_3: '@me@misskey.io',
		MISSKEY_URL_4: 'https://d.example', MISSKEY_TOKEN_4: 't', REPORT_TO_4: '@me', // ホストなし
		MISSKEY_URL_5: 'https://e.example', MISSKEY_TOKEN_5: 't', REPORT_TO_5: '@me@e.example.evil',
	});
	assert.equal(servers[0].error, null);
	assert.match(servers[1].error ?? '', /REPORT_TO_2 に b\.example のアカウントを設定/);
	assert.match(servers[2].error ?? '', /REPORT_TO_3 は c\.example のアカウントに/);
	assert.match(servers[3].error ?? '', /REPORT_TO_4 は @ユーザー名@d\.example の形/);
	assert.match(servers[4].error ?? '', /REPORT_TO_5 は e\.example のアカウントに/);
});

test('readServers: 何も設定していなければ空', () => {
	assert.deepEqual(readServers({}), []);
});
