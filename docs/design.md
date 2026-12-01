# 設計メモ

Misskey の AiScript App ウィジェットで、直近72時間の「気圧が乱高下する時間帯」を表示する。

## 全体構成

```
Open-Meteo (jma_seamless)
   │  3時間ごと (GitHub Actions cron)
   ▼
Bot (TypeScript / Node.js)  ── 判定・集計 ──▶  Misskey のページ（固定 name）を上書き
                                                   │  pages/show（認証不要）
                                                   ▼
                                          AiScript App ウィジェット
```

AiScript からは任意の外部 HTTP を呼べないため、Bot が Misskey のページにデータを置き、ウィジェットは `Mk:api('pages/show')` で読む。

## 決定事項

| 項目 | 決定 |
|---|---|
| データ置き場 | Bot アカウントのページ（既定 name: `low-pressure-data`）。無ければ Bot が作成 |
| 実行環境 | GitHub Actions。`5 */3 * * *` ＋ 手動実行 |
| 60日停止対策 | 毎月1日の実行時に `gh api -X PUT .../workflows/update.yml/enable` |
| 地点 | 47都道府県の県庁所在地（JIS コード 01〜47） |
| 気圧 | `surface_pressure`（地上気圧）。Open-Meteo `models=jma_seamless` |
| 判定 | 3時間前との差 Δ。\|Δ\| ≥ 4hPa 警戒 / ≥ 2hPa 注意 / それ未満 安定。向きは ↑↓ |
| 表示範囲 | 現在時刻から72時間 |
| 表示 | 現在の状態＋要注意時間帯リスト＋日ごとの3時間刻み帯（8マス） |
| プライバシー | 地域名は既定で非表示。地点選択は ⚙ 設定パネル内。設定は `Mk:save` |
| 異常表示 | 取得失敗（再読み込み）／形式不正／12時間以上古い を区別 |
| エラー報告 | ウィジェット: 確認後、報告先へ指名投稿（地点は含めない）。Bot: Actions 失敗時に DM |
| 報告先 | Bot の環境変数 `REPORT_TO` → ページのデータに埋め込み。ウィジェット冒頭に予備設定 |
| 他サーバー | リポジトリをフォークして Secrets を設定 |
| ライセンス | MIT。Open-Meteo (CC BY 4.0・非商用) のクレジットを表示 |

## データ形式（format 1）

ページの content の最初の text ブロックに JSON を1つ入れる。

```jsonc
{
  "format": 1,
  "generatedAt": 1796000000000,       // 生成時刻 (epoch ms)
  "generatedLabel": "12/1 18:05",     // JST 表示用
  "t0": 1795996800000,                // 系列の先頭 = 生成日の JST 0:00 (epoch ms)
  "days": ["12/1(火)", "12/2(水)", "12/3(木)", "12/4(金)"],
  "reportTo": "@someone@misskey.io",  // null 可
  "points": { "01": "<96文字>", ..., "47": "<96文字>" }
}
```

`points` の各文字は t0 からの1時間ごとの状態。

| 文字 | 意味 |
|---|---|
| `0` | 安定 |
| `1` | 注意 ↑ |
| `2` | 注意 ↓ |
| `3` | 警戒 ↑ |
| `4` | 警戒 ↓ |
| `-` | データなし |

ウィジェットは `floor((now - t0) / 1h)` から72文字を使う。時刻ラベルは `days[floor(i/24)]` と `i % 24` から作るので、閲覧者のタイムゾーンに依存しない。
