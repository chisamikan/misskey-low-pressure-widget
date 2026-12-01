// 気圧系列 → 1時間ごとの状態コード文字列。
// 各時刻の状態は「3時間前との差 Δ」で決める（docs/design.md 参照）。

export const WINDOW_HOURS = 3;
export const CAUTION_HPA = 2;
export const ALERT_HPA = 4;

/** WMO 天気コード → 1文字の天気カテゴリ。
 *  c 快晴 / p 晴れ時々曇り / o 曇り / f 霧 / r 雨 / s 雪 / t 雷雨 / - 不明 */
export function weatherChar(code: number | null): string {
	if (code == null) return '-';
	if (code === 0) return 'c';
	if (code <= 2) return 'p';
	if (code === 3) return 'o';
	if (code === 45 || code === 48) return 'f';
	if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 's';
	if (code >= 95) return 't';
	if (code >= 51 && code <= 82) return 'r';
	return '-';
}

/** 0 安定 / 1 注意↑ / 2 注意↓ / 3 警戒↑ / 4 警戒↓ / - データなし */
export function classify(pressures: readonly (number | null)[]): string {
	let out = '';
	for (let i = 0; i < pressures.length; i++) {
		const now = pressures[i];
		const before = i >= WINDOW_HOURS ? pressures[i - WINDOW_HOURS] : null;
		if (now == null || before == null) {
			out += '-';
			continue;
		}
		// 浮動小数の誤差で 1.9999… が「安定」になるのを防ぐため 0.1hPa に丸める
		const delta = Math.round((now - before) * 10) / 10;
		const abs = Math.abs(delta);
		if (abs >= ALERT_HPA) out += delta > 0 ? '3' : '4';
		else if (abs >= CAUTION_HPA) out += delta > 0 ? '1' : '2';
		else out += '0';
	}
	return out;
}
