# 設計メモ

Misskey の AiScript App ウィジェットで、直近72時間の「気圧が乱高下する時間帯」を表示する。

## 全体構成

```
Open-Meteo (jma_seamless)
   │  1時間ごと (GitHub Actions cron)
   ▼
更新スクリプト (TypeScript / Node.js) ── 判定・集計 ──▶ 自分のアカウントのページ（固定 name）を上書き
                                                            │  pages/show（認証不要）
                                                            ▼
                                                   AiScript App ウィジェット
```

AiScript からは任意の外部 HTTP を呼べず、`Mk:apiExternal` も本家で無効化されているため、自サーバー上のページにデータを置き、ウィジェットは `Mk:api('pages/show')` で読む。

Bot アカウントは使わない（Misskey.io での Bot 凍結を避けるため）。ページは本人のアカウントに置き、トークン権限は `read:account` と `write:pages` のみ。ページ更新はノートを作らないのでタイムラインに出ない。

## 決定事項

| 項目 | 決定 |
|---|---|
| データ置き場 | トークンの持ち主のページ（既定 name: `low-pressure-data`）。無ければ作成 |
| 実行環境 | GitHub Actions。各実行の最後に自分自身を workflow_dispatch(wait=true) で呼び直して連鎖させ、Environment `hourly-wait` の待機タイマー55分で毎時にする（GitHub の schedule が起動しなかったため。`23 * * * *` は予備）。Open-Meteo がランナー IP により 503 を返すため、取得失敗は既存データが6時間以内なら正常終了、超えたら失敗（GitHub の失敗メール） |
| 60日停止対策 | 毎月1日の実行時に `gh api -X PUT .../workflows/update.yml/enable` |
| 地点 | 47都道府県の県庁所在地（JIS コード 01〜47） |
| 気圧 | `surface_pressure`（地上気圧）。Open-Meteo `models=jma_seamless` |
| 判定 | 3時間前との差 Δ。\|Δ\| ≥ 4hPa 警戒 / ≥ 2hPa 注意 / それ未満 安定。向きは ↑↓。ウィジェットの設定「気圧の下降だけ表示する」（`Mk:save` の `fallingOnly`）がオンなら ↑ を安定として表示（データは変えない） |
| 表示範囲 | 現在時刻から72時間 |
| 表示 | 現在の天気・状態＋要注意時間帯リスト＋日ごとの3時間刻み帯（8マス）。アイコンは ■ で統一（🟩🟨🟥⬜） |
| プライバシー | 地域名は既定で非表示。地点選択は ⚙ 設定パネル内。設定は `Mk:save` |
| 異常表示 | 取得失敗（再読み込み）／形式不正／12時間以上古い を区別 |
| エラー報告 | ウィジェット: リンク列の「不具合・要望」（常設の操作は ⚙ 🔄 ❓ ℹ️ 不具合・要望 の MFM clickable リンク。Ui:C:buttons は1個あたり最低幅 100px で狭い列だと折り返すため） → 自由記述＋現在の状態を確認後にDM（地点は含めない）。更新失敗: GitHub 標準の失敗メール |
| 報告先 | 環境変数 `REPORT_TO`（必須。未設定ならそのサーバーの更新が失敗する。2台目以降は `REPORT_TO_2` などで個別に設定でき、無ければ `REPORT_TO`）→ ページのデータに埋め込み。ウィジェット冒頭に予備設定 |
| 他サーバー | 1つのリポジトリで複数サーバーを更新できる（1台目は `MISSKEY_URL` など、2台目以降は `MISSKEY_URL_2` のように番号付き。`src/servers.ts`）。予報は1回だけ取得し、全サーバーに書き込む。一部が失敗しても残りは更新を続け、最後にまとめて失敗にする。更新スクリプトがサーバーごとに設定済みの widget.is と README を作り、ワークフローが `widget` ブランチ（履歴なしの1コミット。`<ホスト名>/` のフォルダとサーバー一覧の README）に置く。本家の1台目（misskey.io）は main で配るので作らない。同じホストが複数あれば番号の小さいほうだけ作る。更新に失敗したサーバーのフォルダは前回のものを残す。main は書き換えない。設定はワークフローで名前を1つずつ渡すので、1台目と `_2`〜`_10` の計10台まで |
| 更新停止の通知 | 失敗しているサーバーの「失敗し始めた日時」を `widget` ブランチの `status.json` に記録する（失敗し始めたときと直ったときだけ書くので、毎時のコミットは増えない。`src/status.ts`）。失敗が24時間続いたら、`widget` ブランチの一覧とそのサーバーの README に「停止中」と表示し、Issue を1件だけ立てる。別のサーバーも止まったらコメントで追記し、全部直ったら閉じる。Issues がオフなら警告だけ。連鎖で起動した実行は失敗メールが届かないことがあるため |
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
  "points": { "01": "<96文字>", ..., "47": "<96文字>" },
  "weather": { "01": "<96文字>", ..., "47": "<96文字>" },  // 後から追加した任意項目
  "widgetVersion": "1.9.0",           // 後から追加した任意項目。null 可
  "sourceUrl": "https://github.com/chisamikan/misskey-low-pressure-widget",  // 後から追加した任意項目。null 可
  "readmeUrl": "https://github.com/you/fork/blob/widget/misskey.example/README.md",          // 後から追加した任意項目。null 可
  "widgetUrl": "https://github.com/you/fork/blob/widget/misskey.example/widget/widget.is"    // 後から追加した任意項目。null 可
}
```

`sourceUrl` は format 1 に後から追加した任意項目。更新スクリプトが GitHub Actions の `GITHUB_SERVER_URL` と `GITHUB_REPOSITORY` から作るので、フォーク版では自動でフォーク先の URL になる。ウィジェットは ℹ️ の「ソースコード」に使い、無ければ widget.is の `SOURCE_URL` を使う。

`readmeUrl` と `widgetUrl` は format 1 に後から追加した任意項目。`widget` ブランチにそのサーバーのフォルダがあるとき（`DIST_DIR` が設定されていて、本家の1台目のサーバーではないとき）だけ、そのフォルダの README と設定済み widget.is を指す。同じホストの2つ目以降のサーバーも、番号の小さいほうのフォルダを指す。ウィジェットは ❓ ヘルプの README へのリンクと、新しいバージョンの案内にある widget.is へのリンクに使い、無ければ `<sourceUrl>/blob/HEAD/README.md` と `<sourceUrl>/blob/HEAD/widget/widget.is` を使う。

`widgetVersion` は format 1 に後から追加した任意項目。更新スクリプトがリポジトリの `widget/widget.is` から `WIDGET_VERSION` を読んで載せる。ウィジェットは自分のバージョンがこれより古いと、更新を案内する。

`weather` は format 1 に後から追加した任意項目。無いデータでもウィジェットは天気を出さずに動く。各文字は WMO 天気コードのカテゴリ：

| 文字 | 意味 | WMO コード | 絵文字 |
|---|---|---|---|
| `c` | 快晴 | 0 | ☀️ |
| `p` | 晴れ・晴れ時々曇り | 1, 2 | 🌤️ |
| `o` | 曇り | 3 | ☁️ |
| `f` | 霧 | 45, 48 | 🌫️ |
| `r` | 雨・霧雨・にわか雨 | 51–67, 80–82 | 🌧️ |
| `s` | 雪 | 71–77, 85, 86 | 🌨️ |
| `t` | 雷雨 | 95–99 | ⛈️ |
| `-` | 不明 | | |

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
