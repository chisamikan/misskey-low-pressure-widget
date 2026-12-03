import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { customizeWidget, distUrls, serverReadme } from '../src/dist.ts';
import { readWidgetVersion } from '../src/payload.ts';

const settings = { host: 'misskey.example', username: 'op', pageName: 'my-data', reportTo: '@op@misskey.example' };
const widget = readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('distUrls: widget ブランチの README と widget.is を指す', () => {
	assert.deepEqual(distUrls('https://github.com/me/repo'), {
		readmeUrl: 'https://github.com/me/repo/blob/widget/README.md',
		widgetUrl: 'https://github.com/me/repo/blob/widget/widget/widget.is',
	});
});

test('customizeWidget: 実際の widget.is の設定3行だけを書き換える', () => {
	const out = customizeWidget(widget, settings);
	assert.match(out, /^let PAGE_USERNAME = "op"$/m);
	assert.match(out, /^let PAGE_NAME = "my-data"$/m);
	assert.match(out, /^let FALLBACK_REPORT_TO = "@op@misskey.example"$/m);
	assert.match(out, /^\/\/ ===== 設定（misskey.example 用に自動で設定済み。書き換え不要） =====$/m);
	assert.equal(readWidgetVersion(out), readWidgetVersion(widget));
	// 書き換えたのは4行だけ
	const a = widget.split('\n'), b = out.split('\n');
	assert.equal(a.length, b.length);
	assert.equal(a.filter((l, i) => l !== b[i]).length, 4);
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
