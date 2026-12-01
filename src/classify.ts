// 気圧系列 → 1時間ごとの状態コード文字列。
// 各時刻の状態は「3時間前との差 Δ」で決める（docs/design.md 参照）。

export const WINDOW_HOURS = 3;
export const CAUTION_HPA = 2;
export const ALERT_HPA = 4;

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
