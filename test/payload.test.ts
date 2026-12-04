import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, weatherChar } from '../src/classify.ts';
import { readFileSync } from 'node:fs';
import { buildPayload, jstMidnight, readWidgetVersion, SERIES_HOURS } from '../src/payload.ts';

test('classify: 3時間差でレベルと向きを判定する', () => {
	//          0     1     2     3(+0)  4(+2)  5(+4)  6(±0)  7(-4.1)
	const p = [1000, 1000, 1000, 1000, 1002, 1004, 1000, 997.9];
	assert.equal(classify(p), '---01304');
	assert.equal(classify([1000, 0, 0, 997.5]), '---2');
});

test('classify: 浮動小数の誤差でしきい値を割らない', () => {
	assert.equal(classify([1013.1, 0, 0, 1015.1]), '---1');
});

test('classify: 欠損は "-"', () => {
	assert.equal(classify([1000, null, 1000, 1000, 1000]), '---0-');
});

test('jstMidnight: JST の日付境界', () => {
	// 2026-12-01 18:05 JST = 09:05Z → 2026-12-01 00:00 JST = 2026-11-30 15:00Z
	assert.equal(jstMidnight(Date.parse('2026-12-01T09:05:00Z')), Date.parse('2026-11-30T15:00:00Z'));
	// 2026-12-02 00:30 JST = 12-01 15:30Z → 12-02 00:00 JST
	assert.equal(jstMidnight(Date.parse('2026-12-01T15:30:00Z')), Date.parse('2026-12-01T15:00:00Z'));
});

test('buildPayload: t0 から96時間を切り出し、日付ラベルを作る', () => {
	const now = Date.parse('2026-12-01T09:05:00Z'); // 12/1(火) 18:05 JST
	const start = Date.parse('2026-11-29T15:00:00Z'); // 前日 0:00 JST
	const times = Array.from({ length: 120 }, (_, i) => start + i * 3_600_000);
	const pressures = times.map((_, i) => (i === 24 ? 1010 : 1013)); // 当日0時だけ急降下
	const weatherCodes = times.map((_, i) => (i === 24 ? 61 : 0)); // 当日0時だけ雨
	const p = buildPayload([{ code: '13', times, pressures, weatherCodes }], now, { reportTo: '@me@example.com', widgetVersion: null, sourceUrl: null, readmeUrl: null, widgetUrl: null });

	assert.equal(p.t0, Date.parse('2026-11-30T15:00:00Z'));
	assert.deepEqual(p.days, ['12/1(火)', '12/2(水)', '12/3(木)', '12/4(金)']);
	assert.equal(p.generatedLabel, '12/1 18:05');
	assert.equal(p.points['13'].length, SERIES_HOURS);
	assert.equal(p.points['13'].slice(0, 4), '2001'); // 0時 -3 → 注意↓、3時 +3 → 注意↑
	assert.equal(p.reportTo, '@me@example.com');
	assert.equal(p.weather['13'].length, SERIES_HOURS);
	assert.equal(p.weather['13'].slice(0, 3), 'rcc');
});

test('readWidgetVersion: widget.is から WIDGET_VERSION を取り出す', () => {
	assert.equal(readWidgetVersion('// x\nlet WIDGET_VERSION = "1.8.0"\nlet A = 1'), '1.8.0');
	assert.equal(readWidgetVersion('let OTHER = "1.0"'), null);
	// リポジトリの実ファイルからも読める
	assert.match(readWidgetVersion(readFileSync(new URL('../widget/widget.is', import.meta.url), 'utf8')) ?? '', /^\d+\.\d+\.\d+$/);
});

test('buildPayload: widgetVersion と各 URL を載せる', () => {
	const now = Date.parse('2026-12-01T09:05:00Z');
	const start = Date.parse('2026-11-29T15:00:00Z');
	const times = Array.from({ length: 120 }, (_, i) => start + i * 3_600_000);
	const s = [{ code: '13', times, pressures: times.map(() => 1013), weatherCodes: times.map(() => 0) }];
	const p = buildPayload(s, now, { reportTo: null, widgetVersion: '1.8.0', sourceUrl: 'https://s', readmeUrl: 'https://r', widgetUrl: 'https://w' });
	assert.equal(p.widgetVersion, '1.8.0');
	assert.equal(p.sourceUrl, 'https://s');
	assert.equal(p.readmeUrl, 'https://r');
	assert.equal(p.widgetUrl, 'https://w');
});

test('buildPayload: generatedLabel と days は、ウィジェットが受け付ける文字だけでできている', () => {
	// ウィジェットの LABEL_CHARS と同じ。Node の日付の書き方が変わってここが落ちたら、データを書き込む前に気づける
	const allowed = /^[0-9/:() 日月火水木金土]+$/;
	const start = Date.parse('2026-11-29T15:00:00Z');
	const times = Array.from({ length: 24 * 14 }, (_, i) => start + i * 3_600_000);
	const s = [{ code: '13', times, pressures: times.map(() => 1013), weatherCodes: times.map(() => 0) }];
	const meta = { reportTo: null, widgetVersion: null, sourceUrl: null, readmeUrl: null, widgetUrl: null };
	for (let d = 1; d <= 7; d++) { // 曜日をひと回り
		const p = buildPayload(s, Date.parse(`2026-12-0${d}T09:05:00Z`), meta);
		for (const label of [p.generatedLabel, ...p.days]) assert.match(label, allowed);
	}
});

test('weatherChar: WMO コードのカテゴリ分け', () => {
	const codes = [0, 1, 2, 3, 45, 51, 61, 80, 71, 85, 95, 99, null];
	assert.equal(codes.map(weatherChar).join(''), 'cppofrrrsstt-');
});
