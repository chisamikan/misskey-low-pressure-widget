import { classify, weatherChar } from './classify.ts';

export const FORMAT_VERSION = 1;
/** ページに載せる時間数（t0 = 生成日の JST 0:00 から4日分） */
export const SERIES_HOURS = 96;

const HOUR = 3_600_000;
const JST_OFFSET = 9 * HOUR;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export type Series = {
	code: string;
	times: readonly number[];
	pressures: readonly (number | null)[];
	weatherCodes: readonly (number | null)[];
};

export type Payload = {
	format: number;
	generatedAt: number;
	generatedLabel: string;
	t0: number;
	days: string[];
	reportTo: string | null;
	points: Record<string, string>;
	/** format 1 に後から追加した任意項目。points と同じ並びの天気カテゴリ */
	weather: Record<string, string>;
	/** format 1 に後から追加した任意項目。リポジトリの widget/widget.is の WIDGET_VERSION（ウィジェットの更新案内に使う） */
	widgetVersion: string | null;
};

/** 指定時刻を含む JST の日の 0:00 (epoch ms) */
export function jstMidnight(ms: number): number {
	return Math.floor((ms + JST_OFFSET) / (24 * HOUR)) * 24 * HOUR - JST_OFFSET;
}

/** JST の暦情報。Date の UTC getter に +9h した値を読むことで実行環境の TZ に依存しない */
function jst(ms: number) {
	const d = new Date(ms + JST_OFFSET);
	return { month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

/** widget.is のソースから WIDGET_VERSION を取り出す。見つからなければ null */
export function readWidgetVersion(source: string): string | null {
	return source.match(/^let WIDGET_VERSION = "(\d+(?:\.\d+)*)"/m)?.[1] ?? null;
}

export function buildPayload(series: readonly Series[], now: number, reportTo: string | null, widgetVersion: string | null = null): Payload {
	const t0 = jstMidnight(now);
	const points: Record<string, string> = {};
	const weather: Record<string, string> = {};
	for (const s of series) {
		// times は epoch ms。分類は過去分も含めた全系列で行い、t0 から切り出す
		const start = s.times.indexOf(t0);
		if (start < 0) throw new Error(`地点 ${s.code}: 系列に JST 0:00 (${new Date(t0).toISOString()}) が含まれていません`);
		const cut = (str: string) => str.slice(start, start + SERIES_HOURS).padEnd(SERIES_HOURS, '-');
		points[s.code] = cut(classify(s.pressures));
		weather[s.code] = cut(s.weatherCodes.map(weatherChar).join(''));
	}

	const days: string[] = [];
	for (let i = 0; i < SERIES_HOURS / 24; i++) {
		const d = jst(t0 + i * 24 * HOUR);
		days.push(`${d.month}/${d.day}(${WEEKDAYS[d.weekday]})`);
	}
	const g = jst(now);

	return {
		format: FORMAT_VERSION,
		generatedAt: now,
		generatedLabel: `${g.month}/${g.day} ${String(g.hour).padStart(2, '0')}:${String(g.minute).padStart(2, '0')}`,
		t0,
		days,
		reportTo,
		points,
		weather,
		widgetVersion,
	};
}
