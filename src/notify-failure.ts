// ワークフロー失敗時に REPORT_TO へ指名投稿で知らせる。
import { configFromEnv, sendDirect } from './misskey.ts';

const reportTo = process.env.REPORT_TO;
if (!reportTo) {
	console.log('REPORT_TO が未設定のため通知しません');
} else {
	const runUrl = process.env.RUN_URL ?? '(不明)';
	await sendDirect(configFromEnv(), reportTo, `⚠ 低気圧予報 Bot の更新に失敗しました。\nログ: ${runUrl}`);
	console.log(`${reportTo} に通知しました`);
}
