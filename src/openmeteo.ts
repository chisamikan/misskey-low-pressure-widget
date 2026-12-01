import { PREFECTURES } from './prefectures.ts';
import type { Series } from './payload.ts';

// 前日 0:00〜4日後 24:00 (JST) の地上気圧を全地点まとめて取得する。
// 前日分は「当日 0:00 時点の3時間差」を計算するためだけに使う。
export async function fetchPressures(): Promise<Series[]> {
	const params = new URLSearchParams({
		latitude: PREFECTURES.map(p => p.lat).join(','),
		longitude: PREFECTURES.map(p => p.lon).join(','),
		hourly: 'surface_pressure,weather_code',
		models: 'jma_seamless',
		timezone: 'Asia/Tokyo',
		past_days: '1',
		forecast_days: '4',
		timeformat: 'unixtime',
	});
	const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
	if (!res.ok) throw new Error(`Open-Meteo: HTTP ${res.status} ${await res.text()}`);

	const body = await res.json() as { hourly: { time: number[]; surface_pressure: (number | null)[]; weather_code: (number | null)[] } }[];
	if (!Array.isArray(body) || body.length !== PREFECTURES.length) {
		throw new Error(`Open-Meteo: 想定外のレスポンス（${PREFECTURES.length}地点分の配列ではありません）`);
	}
	return body.map((loc, i) => ({
		code: PREFECTURES[i].code,
		times: loc.hourly.time.map(t => t * 1000),
		pressures: loc.hourly.surface_pressure,
		weatherCodes: loc.hourly.weather_code,
	}));
}
