# misskey-low-pressure-widget

Misskey の **AiScript App ウィジェット**で、直近72時間の「気圧が乱高下する時間帯」を表示します。

```
いま：🟡 注意↑
── 要注意の時間帯 ──
🟡↑ 12/1(火) 20時〜24時
🔴↓ 12/3(木) 11時〜18時
3時間ごと（0時〜21時）
12/1(火) ⬜⬜⬜⬜⬜⬜🟡🟡
12/2(水) 🟢🟢🟡🟡🟡🟢🟢🟢
12/3(木) 🟢🟢🟢🟡🔴🔴🟡🟡
12/4(金) 🟡🔴🔴🟡🟢🟢🟢⬜
更新: 12/1 20:01　気象データ: Open-Meteo.com (CC BY 4.0)
[⚙ 設定] [🔄]
```

- 地点は47都道府県の県庁所在地から ⚙ 設定で選びます（位置情報は使いません）
- 地域名は**既定で非表示**です（設定で表示に切り替えられます）
- 判定は「3時間前との地上気圧の差」：🟡 ±2hPa 以上 / 🔴 ±4hPa 以上

> 体調管理の目安です。医療上の判断には使わないでください。

## 仕組み

AiScript からは外部の気象 API を直接呼べないため、GitHub Actions 上の Bot が3時間ごとに [Open-Meteo](https://open-meteo.com/)（気象庁モデル）から予報を取得・判定し、Bot アカウントの **Misskey ページ**に書き込みます。ウィジェットはそのページを読んで表示します。詳細は [docs/design.md](docs/design.md) を参照してください。

## ウィジェットを使う

1. Misskey のウィジェット追加から **AiScript App** を選ぶ
2. ウィジェットの設定を開き、[widget/widget.is](widget/widget.is) の中身を貼り付ける
3. 冒頭の設定を、データを配信している Bot に合わせて書き換える

```
let PAGE_USERNAME = "low_pressure_bot"   // Bot のユーザー名（@ なし）
let PAGE_NAME = "low-pressure-data"      // Bot の PAGE_NAME
let FALLBACK_REPORT_TO = ""              // ページが読めないときの報告先
```

4. 初回は設定パネルが開くので、地点を選ぶ

ウィジェットと Bot は**同じ Misskey サーバー**にある必要があります。

## 自分のサーバー用に Bot を動かす（フォーク）

1. Misskey サーバーに Bot 用アカウントを作り、プロフィール設定で「Botアカウント」にする
2. 設定 → API → アクセストークンを発行する。必要な権限：
   - アカウントの情報を見る（`read:account`）
   - ページを操作する（`write:pages`）
   - ノートを作成・削除する（`write:notes`）… 失敗通知を送るため
3. このリポジトリをフォークし、Settings → Secrets and variables → Actions で設定する

   | 種類 | 名前 | 値 | 必須 |
   |---|---|---|---|
   | Secret | `MISSKEY_URL` | 例: `https://misskey.io` | ✅ |
   | Secret | `MISSKEY_TOKEN` | 手順2のトークン | ✅ |
   | Variable | `REPORT_TO` | エラー報告先。例: `@you@misskey.io` | 推奨 |
   | Variable | `PAGE_NAME` | ページの name（既定 `low-pressure-data`） | |

4. フォーク先の Actions タブでワークフローを有効にし、**Update pressure forecast** を手動実行（Run workflow）する。成功すると Bot のページ `https://<サーバー>/@<bot>/pages/low-pressure-data` が作られる
5. ウィジェットの `PAGE_USERNAME` を Bot のユーザー名に書き換える

### 運用メモ

- 更新は3時間ごと（`5 */3 * * *`）。GitHub の都合で数十分遅れることがあります
- 公開リポジトリのスケジュール実行は60日間活動がないと止まるため、毎月1日に API で自動再有効化しています
- 実行に失敗すると、Bot から `REPORT_TO` へ指名投稿で通知します
- ウィジェットの「作者に報告」は、ページのデータに入っている `REPORT_TO` に送られます。フォークした人自身の設定が使われます

## 開発

```sh
npm test                 # 判定ロジックのテスト（Node.js 24 以上、依存パッケージなし）
MISSKEY_URL=... MISSKEY_TOKEN=... npm run update   # 手元から1回更新
```

## ライセンス・クレジット

- コード: [MIT License](LICENSE)
- 気象データ: [Open-Meteo.com](https://open-meteo.com/)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。Open-Meteo の無料 API は**非商用利用に限られます**。
