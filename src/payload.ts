import { classify, weatherChar } from './classify.ts';

export const FORMAT_VERSION = 1;
/** ページに載せる時間数（t0 = 生成日の JST 0:00 から4日分） */
export const SERIES_HOURS = 96;

const HOUR = 3_600_000;
const JST_OFFSET = 9 * HOUR;
const dayLabel = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short' });
const timeLabel = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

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
	/** format 1 に後から追加した任意項目。データを更新しているリポジトリの URL（フォーク版ならフォーク先。ウィジェットの情報に表示する） */
	sourceUrl: string | null;
	/** format 1 に後から追加した任意項目。❓ ヘルプの README の URL（フォーク版ならそのサーバー用の README） */
	readmeUrl: string | null;
	/** format 1 に後から追加した任意項目。更新案内の widget.is の URL（フォーク版ならそのサーバー用に設定済みのもの） */
	widgetUrl: string | null;
};

/** 予報以外にページに載せる項目 */
export type PayloadMeta = Pick<Payload, 'reportTo' | 'widgetVersion' | 'sourceUrl' | 'readmeUrl' | 'widgetUrl'>;

/** 指定時刻を含む JST の日の 0:00 (epoch ms) */
export function jstMidnight(ms: number): number {
	return Math.floor((ms + JST_OFFSET) / (24 * HOUR)) * 24 * HOUR - JST_OFFSET;
}

/** widget.is のソースから WIDGET_VERSION を取り出す。見つからなければ null */
export function readWidgetVersion(source: string): string | null {
	return source.match(/^let WIDGET_VERSION = "(\d+(?:\.\d+)*)"/m)?.[1] ?? null;
}

export function buildPayload(series: readonly Series[], now: number, meta: PayloadMeta): Payload {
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

	const days = Array.from({ length: SERIES_HOURS / 24 }, (_, i) => dayLabel.format(t0 + i * 24 * HOUR));

	return {
		format: FORMAT_VERSION,
		generatedAt: now,
		generatedLabel: timeLabel.format(now),
		t0,
		days,
		reportTo: meta.reportTo,
		points,
		weather,
		widgetVersion: meta.widgetVersion,
		sourceUrl: meta.sourceUrl,
		readmeUrl: meta.readmeUrl,
		widgetUrl: meta.widgetUrl,
	};
}
