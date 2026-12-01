import { PREFECTURES } from './prefectures.ts';
import type { Series } from './payload.ts';

// Open-Meteo から一時的に 429 / 503 (overloaded) を返されることがあるため、間隔をあけて再試行する。
// ランナー IP 単位で拒否されている場合は同じジョブ内では回復しないので、短めにして次の毎時実行に任せる。
const RETRY_DELAYS_SEC = [10, 30];

export async function fetchWithRetry(url: string, delays = RETRY_DELAYS_SEC): Promise<Response> {
	for (let attempt = 0; ; attempt++) {
		let reason: string;
		try {
			const res = await fetch(url);
			if (res.ok) return res;
			reason = `HTTP ${res.status} ${await res.text()}`;
			if (res.status !== 429 && res.status < 500) throw new Error(`Open-Meteo: ${reason}`);
		} catch (e) {
			if (String(e).includes('Open-Meteo:')) throw e; // 4xx は再試行しない
			reason = String(e);
		}
		if (attempt >= delays.length) throw new Error(`Open-Meteo: ${delays.length + 1}回試行して失敗しました（最後: ${reason}）`);
		console.warn(`Open-Meteo: ${reason} → ${delays[attempt]}秒後に再試行 (${attempt + 1}/${delays.length})`);
		await new Promise(r => setTimeout(r, delays[attempt] * 1000));
	}
}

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
	const res = await fetchWithRetry(`https://api.open-meteo.com/v1/forecast?${params}`);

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
