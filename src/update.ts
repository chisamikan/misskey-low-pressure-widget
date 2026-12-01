// 気圧予報を取得・判定して、トークンの持ち主の Misskey ページを更新する（GitHub Actions から3時間ごとに実行）。
import { configFromEnv, upsertPage } from './misskey.ts';
import { fetchPressures } from './openmeteo.ts';
import { buildPayload } from './payload.ts';

const cfg = configFromEnv();
const pageName = process.env.PAGE_NAME || 'low-pressure-data';
const reportTo = process.env.REPORT_TO || null;

const payload = buildPayload(await fetchPressures(), Date.now(), reportTo);
const url = await upsertPage(cfg, pageName, JSON.stringify(payload));
console.log(`更新しました: ${url}（${payload.generatedLabel} 生成）`);
