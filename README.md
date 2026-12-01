# misskey-low-pressure-widget

Misskey の **AiScript App ウィジェット**で、直近72時間の「気圧が乱高下する時間帯」を表示します。

```
いま：🌤️　🟨 注意↑
── 要注意の時間帯 ──
🟨↑ 12/1(火) 21時〜12/2(水) 07時
🟥↓ 12/3(木) 08時〜20時
3時間ごと（0時〜21時）
12/1(火) ⬜⬜⬜⬜⬜⬜⬜🟨
12/2(水) 🟨🟨🟨🟩🟩🟩🟩🟩
12/3(木) 🟩🟨🟨🟥🟥🟥🟨🟨
12/4(金) 🟨🟨🟨🟨🟩🟩🟩⬜
更新: 12/1 21:11　気象データ: Open-Meteo.com (CC BY 4.0)
[⚙ 設定] [🔄 更新] [✉️ 不具合・要望] [ℹ️ 使い方]
```

- 地点は47都道府県の県庁所在地から ⚙ 設定で選びます（位置情報は使いません）
- 地域名は**既定で非表示**です（設定で表示に切り替えられます）
- 判定は「3時間前との地上気圧の差」：🟩 安定 / 🟨 注意（±2hPa 以上）/ 🟥 警戒（±4hPa 以上）。↑ は上昇、↓ は下降
- 「いま：」の横に現在の天気（☀️ 快晴 / 🌤️ 晴れ / ☁️ 曇り / 🌫️ 霧 / 🌧️ 雨 / 🌨️ 雪 / ⛈️ 雷雨）を表示します
- ⬜ は表示範囲外（過去や72時間より先）です

> 体調管理の目安です。医療上の判断には使わないでください。

## 仕組み

AiScript からは外部の気象 API を直接呼べないため、GitHub Actions が3時間ごとに [Open-Meteo](https://open-meteo.com/)（気象庁モデル）から予報を取得・判定し、自分のアカウントの **Misskey ページ**に書き込みます。ウィジェットはそのページを読んで表示します。

**Bot アカウントは不要です。** ページの更新だけなのでノートは投稿されず、タイムラインにも何も流れません。詳細は [docs/design.md](docs/design.md) を参照してください。

## ウィジェットを使う

1. Misskey のウィジェット追加から **AiScript App** を選ぶ
2. ウィジェットの設定を開き、[widget/widget.is](widget/widget.is) の中身を貼り付ける
3. 冒頭の設定を、データのページを置いているアカウントに合わせて書き換える

```
let PAGE_USERNAME = "chisamikan"         // ページを置いているアカウントのユーザー名（@ なし）
let PAGE_NAME = "low-pressure-data"      // ページの name
let FALLBACK_REPORT_TO = ""              // ページが読めないときの報告先
```

4. 初回は設定パネルが開くので、地点を選ぶ

ウィジェットとデータのページは**同じ Misskey サーバー**にある必要があります（AiScript は他サーバーの API を呼べないため）。

## 自分のサーバー用にデータを更新する（フォーク）

1. 自分の Misskey アカウントで、設定 → API → アクセストークンを発行する。権限は**次の2つだけ**にしてください：
   - アカウントの情報を見る（`read:account`）
   - ページを操作する（`write:pages`）

   ノートの投稿権限は不要です。万一トークンが漏れても、投稿や削除には使えません。
2. このリポジトリをフォークし、Settings → Secrets and variables → Actions で設定する

   | 種類 | 名前 | 値 | 必須 |
   |---|---|---|---|
   | Secret | `MISSKEY_URL` | 例: `https://misskey.io` | ✅ |
   | Secret | `MISSKEY_TOKEN` | 手順1のトークン | ✅ |
   | Variable | `REPORT_TO` | ウィジェットからのエラー報告先。例: `@you@misskey.io` | 推奨 |
   | Variable | `PAGE_NAME` | ページの name（既定 `low-pressure-data`） | |

3. フォーク先の Actions タブでワークフローを有効にし、**Update pressure forecast** を手動実行（Run workflow）する。成功すると自分のページ `https://<サーバー>/@<自分>/pages/low-pressure-data` が作られる
4. ウィジェットの `PAGE_USERNAME` を自分のユーザー名に書き換える

### 運用メモ

- 更新は3時間ごと（`5 */3 * * *`、1日8回）。GitHub の都合で数十分遅れることがあります
- 公開リポジトリのスケジュール実行は60日間活動がないと止まるため、毎月1日に API で自動再有効化しています
- 更新に失敗すると、GitHub から失敗通知メールが届きます（GitHub の通知設定で Actions のメールを有効にしておいてください）
- ウィジェットの「不具合・要望」は、ページのデータに入っている `REPORT_TO`（読めないときはウィジェット冒頭の `FALLBACK_REPORT_TO`）へ指名投稿で送られます。送信するのは利用者自身のアカウントで、エラー中ならエラー情報が自動で添えられます（地点情報は送りません）
- 定期的な API 利用になるため、念のため各サーバーの利用規約を確認してください

## 開発

```sh
npm test                 # 判定ロジックのテスト（Node.js 24 以上、依存パッケージなし）
MISSKEY_URL=... MISSKEY_TOKEN=... npm run update   # 手元から1回更新
```

## ライセンス・クレジット

- コード: [MIT License](LICENSE)
- 気象データ: [Open-Meteo.com](https://open-meteo.com/)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。Open-Meteo の無料 API は**非商用利用に限られます**。
