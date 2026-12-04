import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { customizeWidget, distOwners, distUrls, indexReadme, serverReadme, setStoppedNotice } from '../src/dist.ts';
import { readWidgetVersion } from '../src/payload.ts';

const settings = { host: 'misskey.example', username: 'op', pageName: 'my-data', reportTo: '@op@misskey.example', sourceUrl: 'https://github.com/op/fork' };
const widget = readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('distUrls: widget ブランチの、そのサーバーのフォルダの README と widget.is を指す', () => {
	assert.deepEqual(distUrls('https://github.com/me/repo', 'misskey.example'), {
		readmeUrl: 'https://github.com/me/repo/blob/widget/misskey.example/README.md',
		widgetUrl: 'https://github.com/me/repo/blob/widget/misskey.example/widget/widget.is',
	});
});

test('distOwners: フォーク版は1台目から全部、本家は1台目のホストを除く', () => {
	const servers = [
		{ index: 1, host: 'misskey.io' },
		{ index: 3, host: 'c.example' },
		{ index: 2, host: 'b.example' },
	];
	assert.deepEqual([...distOwners(servers, false)], [['misskey.io', 1], ['b.example', 2], ['c.example', 3]]);
	assert.deepEqual([...distOwners(servers, true)], [['b.example', 2], ['c.example', 3]]);
});

test('distOwners: 同じホストは番号の小さいほうだけが受け持つ', () => {
	const servers = [
		{ index: 5, host: 'b.example' },
		{ index: 2, host: 'b.example' },
		{ index: 1, host: 'misskey.io' },
		{ index: 3, host: 'misskey.io' }, // 本家の1台目と同じホストは、本家ではフォルダを作らない
		{ index: 4, host: null }, // URL の設定が壊れている
	];
	assert.deepEqual([...distOwners(servers, false)], [['misskey.io', 1], ['b.example', 2]]);
	assert.deepEqual([...distOwners(servers, true)], [['b.example', 2]]);
});

test('indexReadme: サーバーのフォルダへのリンクを並べる', () => {
	const out = indexReadme(['b.example', 'a.example:3000'], false);
	assert.match(out, /- \[a\.example:3000\]\(\.\/a\.example:3000\/\)\n- \[b\.example\]\(\.\/b\.example\/\)/);
	assert.doesNotMatch(out, /misskey\.io のアカウントの方/);
	assert.match(indexReadme(['b.example'], true), /misskey\.io のアカウントの方/);
});

test('indexReadme: 更新が止まっているサーバーには、止まり始めた日時を添える', () => {
	const out = indexReadme(['a.example', 'b.example'], false, new Map([['b.example', '12/1 21:11']]));
	assert.match(out, /- \[a\.example\]\(\.\/a\.example\/\)\n/);
	assert.match(out, /- \[b\.example\]\(\.\/b\.example\/\)（⚠️ 12\/1 21:11 から更新が止まっています）\n/);
});

test('setStoppedNotice: 見出しの下に表示し、消すと元に戻る', () => {
	const base = serverReadme(readme, settings);
	const stopped = setStoppedNotice(base, '12/1 21:11');
	assert.match(stopped, /^# 気圧変動つらあじウィジェット\n\n<!-- stopped -->\n> \[!WARNING\]\n> \*\*このサーバーのデータの更新が、12\/1 21:11 から止まっています。/);
	assert.equal(setStoppedNotice(stopped, '12/1 21:11'), stopped); // 何度書いても1つだけ
	assert.equal(setStoppedNotice(stopped, null), base);
	assert.equal(setStoppedNotice(base, null), base);
});

test('customizeWidget: 実際の widget.is の設定4行だけを書き換える', () => {
	const out = customizeWidget(widget, settings);
	assert.match(out, /^let PAGE_USERNAME = "op"$/m);
	assert.match(out, /^let PAGE_NAME = "my-data"$/m);
	assert.match(out, /^let FALLBACK_REPORT_TO = "@op@misskey.example"$/m);
	assert.match(out, /^let SOURCE_URL = "https:\/\/github.com\/op\/fork"$/m);
	assert.match(out, /^\/\/ ===== 設定（misskey.example 用に自動で設定済み。書き換え不要） =====$/m);
	assert.equal(readWidgetVersion(out), readWidgetVersion(widget));
	// 書き換えたのは見出しと設定4行の5行だけ
	const a = widget.split('\n'), b = out.split('\n');
	assert.equal(a.length, b.length);
	assert.equal(a.filter((l, i) => l !== b[i]).length, 5);
});

test('customizeWidget: 文字列を壊す値や、設定の行が無いときは失敗する', () => {
	assert.throws(() => customizeWidget(widget, { ...settings, username: 'a"b' }));
	assert.throws(() => customizeWidget('let OTHER = 1', settings));
});

test('serverReadme: 実際の README の差し替え部分をそのサーバー用にする', () => {
	const out = serverReadme(readme, settings);
	assert.doesNotMatch(out, /fork:/);
	assert.doesNotMatch(out, /docs\/self-hosting\.md/);
	assert.match(out, /misskey\.example のアカウント用です/);
	assert.match(out, /@op@misskey\.example/);
	assert.match(out, /\(widget\/widget\.is\)/);
	// 差し替え以外の部分（表示の見かたなど）は残す
	assert.match(out, /### 表示の見かた/);
	assert.match(out, /## ライセンス・クレジット/);
});

test('serverReadme: 印が無いときは失敗する', () => {
	assert.throws(() => serverReadme('# README', settings));
});
