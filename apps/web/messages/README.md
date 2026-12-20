# 画面の文言（翻訳）

`messages/<言語>/<まとまり>.json` に、画面の文言を同じキーで書きます（`ja` が基準、`en` が英語）。[Paraglide](https://github.com/generaltranslation/paraglide-js) が `src/lib/paraglide/` の関数に変換し、画面では `m.<キー>()` で使います。

```svelte
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
</script>

<span>{m.nav_unread({ count })}</span>
```

| ファイル       | 画面                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `common.json`  | サイドバー・パンくずなどの枠、共通の部品、ステータス・優先度・ロールなどの名前（`src/lib/labels.ts`）  |
| `issue.json`   | 課題の詳細・起票・コメント・エディタ・添付                                                             |
| `project.json` | 課題一覧・絞り込み・まとめて操作・CSV 出力・ボード・タイムライン・自分の課題・ウォッチ中・通知・ホーム |
| `admin.json`   | プロジェクトの設定・管理（ユーザー・チーム・設定・プロジェクト作成）・Backlog からの取り込み           |
| `account.json` | ログイン・初期セットアップ・パスワード再設定・招待・アカウント・カスタム絵文字                         |
| `notify.json`  | 通知の一覧の文面・通知のメールと Slack の DM・Slack 連携                                               |

ファイルを足すときは `project.inlang/settings.json` の `pathPattern` にも足します。

## 書き方

- キーは `<画面や部品>_<内容>` の snake_case にします（`nav_my_issues`・`issue_comment_post` など）。キーはファイルをまたいで重ねません。
- 差し込みは `{count}` のように書き、どの言語でも同じ差し込みを使います。
- 日本語の文言は、元のコードの文字列とまったく同じにします（E2E は日本語の画面で動きます）。
- 文言はモジュールの最上位で呼ばず、描くときに呼びます（サーバーではリクエストごとに言語が変わるため）。定数の表は `() => string` の関数を持たせます（`labels.ts` の `STATUS_MESSAGE` など）。
- サーバーのエラー（`AppError`・`fail`・`error`）も、投げるときに `m.<キー>()` で書きます。valibot の文言は関数で渡します（`v.email(() => m.error_email_format())`）。どのまとまりにも入らないものは `common.json` の `error_*` に置きます。
- 文の途中にリンクや `<strong>` があるときは、要素の前後で文言を分けるか、要素の中身を差し込みにします。`{@html}` は使いません。
- ステータス・種別・優先度・完了理由・ロール・色・課題の項目の名前は `labels.ts` の `statusName`・`statusLabel`・`issueTypeLabel`・`priorityLabel`・`resolutionLabel`・`roleLabel`・`colorLabel`・`fieldLabel` を使います。大文字の `*_LABEL` は日本語のデータの名前（Backlog の CSV の値・取り込みの照合・保存する既定の名前）で、画面には使いません。
- 訳さないもの: コメント、Backlog の CSV の列名と値（`backlog-*.ts`）、日本の祝日の名前、ユーザーが入れた名前（プロジェクト・名前を変えたステータスや種別など）、D1 に保存する文字（変更履歴の値など）、外部 API（`/api/v1`）の応答と Webhook の本文、ログ。

### 数で形を変える

英語で単数と複数の形が変わるものは、その言語のファイルだけ次の形で書きます（日本語は `"{count} 件"` のままでよい）。

```json
"issue_count": [
	{
		"declarations": ["input count", "local countPlural = count: plural"],
		"selectors": ["countPlural"],
		"match": {
			"countPlural=one": "{count} issue",
			"countPlural=other": "{count} issues"
		}
	}
]
```

## 英語の書き方

- 米国の英語で、短く書きます。ボタン・見出し・ラベルは文頭だけ大文字（`New issue`・`Save changes`）にし、末尾に `.` を付けません。説明の文は `.` で終えます。
- エラーは何ができなかったかを書きます（`Couldn't save the issue.`）。トーストも文なので `.` で終えます。

## 表示言語

表示言語は Cookie の `locale`（アカウントで選んだ言語）、無ければブラウザの言語で決まります（`paraglide.config.ts`・`src/lib/locale.ts`）。ブラウザの言語が日本語・英語のどちらでもなければ英語です。画面では `app.html` のインラインスクリプトが決めて `<html lang>` に入れ、サーバーでは `hooks.server.ts` が `Accept-Language` で同じ決め方をします。

- サーバーの `m.<キー>()` は、リクエストの言語で書きます（`hooks.server.ts` が `locals.locale` に入れる）。外部 API（`/api/v1`）は Cookie やブラウザの言語によらず日本語です。
- アカウント設定で言語を変えると、`user.locale` にも保存します。初期セットアップと招待の受諾でユーザーを作るときと、`user.locale` の無い人がログインしたときは、その画面の言語を保存します（閲覧者は保存しない）。通知のメール・Slack の DM は受け取る人の `user.locale`（未設定は日本語）で書くので、`m.<キー>(inputs, { locale })` と言語を渡します。ログインしたときは `user.locale` を Cookie に戻します。
- 既定のステータス・種別（プロジェクトを作ると入る「未着手」「タスク」など）は日本語の名前で保存し、名前を変えていなければ見る人の言語で出します（`statusLabel`・`issueTypeLabel`）。CSV・外部 API・Webhook・Backlog からの取り込みの照合は保存した名前のままです。設定で英語の既定の名前（`Todo` など）を入れて保存すると、日本語の既定の名前で保存します。
- 招待とパスワード再設定のメールは、受け取る人の言語がわからないので日英を併記します（`mailer/templates.ts`）。
- 変更履歴の値は変更時点の日本語の名前で保存しています。優先度・完了理由・時間と既定の名前のステータス・種別だけ、表示するときに言語に合わせます（`labels.ts` の `changeValueLabel`）。

## 用語

英語の訳は次の対応に揃えます。

| 日本語                           | English                                   |
| -------------------------------- | ----------------------------------------- |
| 課題                             | issue                                     |
| 起票する                         | create an issue                           |
| 子課題・親課題                   | subtask・parent issue                     |
| 担当者                           | assignee                                  |
| 登録者                           | reporter                                  |
| ステータス                       | status                                    |
| 種別                             | issue type                                |
| 優先度                           | priority                                  |
| カテゴリー                       | category                                  |
| マイルストーン                   | milestone                                 |
| 完了理由                         | resolution                                |
| 期限日・開始日                   | due date・start date                      |
| 予定時間・実績時間               | estimated hours・actual hours             |
| カスタム属性                     | custom field                              |
| ウォッチ                         | watch                                     |
| メンション                       | mention                                   |
| リアクション                     | reaction                                  |
| カンバン（ボード）               | board                                     |
| タイムライン                     | timeline                                  |
| 管理者・メンバー・ゲスト・閲覧者 | admin・member・guest・viewer              |
| チーム                           | team                                      |
| 参加プロジェクト                 | your projects                             |
| 招待                             | invitation                                |
| 属性（課題の詳細の項目）         | field（属性の変更 → Change fields）       |
| 未設定・未割当                   | Not set・Unassigned                       |
| 完了以外                         | Not done（絞り込み）・open issues（文中） |
| まとめて操作                     | Bulk edit                                 |
| CSV 出力                         | Export CSV                                |
| 完全に削除                       | Delete permanently                        |
| 削除した課題                     | Deleted issues                            |
| 絞り込む・詳細な条件             | Filter・More filters                      |
| 登録日・更新日                   | Created・Updated                          |
| 子課題を追加                     | Add subtask                               |
| 私が担当                         | Assign to me                              |
| 引用                             | Quote                                     |
| 復元する・破棄する               | Restore・Discard                          |
| ウォッチをやめる                 | Unwatch                                   |
| ログイン・ログアウト             | log in・log out                           |
| 初期セットアップ                 | initial setup                             |
| パスワードの再設定               | reset password                            |
| 表示名                           | display name                              |
| ふりがな（アルファベット）       | name in Latin letters                     |
| アイコン写真                     | profile photo                             |
| 文字の大きさ（標準・大・特大）   | text size (Default・Large・Extra large)   |
| 閲覧専用                         | view-only                                 |
| 無効化（API キー）               | revoke                                    |
| 名前の区切り「、」               | ", "                                      |
