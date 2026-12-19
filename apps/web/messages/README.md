# 画面の文言（翻訳）

`ja.json`（日本語。基準）と `en.json`（英語）に、同じキーで画面の文言を書きます。[Paraglide](https://inlang.com/m/gerre34r/library-inlang-paraglideJs) が `src/lib/paraglide/` の関数に変換し、画面では `m.<キー>()` で使います。

```svelte
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
</script>

<span>{m.nav_unread({ count })}</span>
```

- キーは `<画面や部品>_<内容>` の snake_case にします（`nav_my_issues`・`account_language_title` など）。
- 差し込みは `{count}` のように書きます。どの言語でも同じ差し込みを使います（`src/lib/messages.test.ts` が確かめます）。
- 文言はモジュールの最上位で呼ばず、描くときに呼びます（サーバーではリクエストごとに言語が変わるため）。
- 表示言語は Cookie の `locale` で決まります（`paraglide.config.ts`・`src/lib/locale.ts`）。D1 には保存しません。

## 用語

英語の訳は次の対応に揃えます。

| 日本語                           | English                       |
| -------------------------------- | ----------------------------- |
| 課題                             | issue                         |
| 起票する                         | create an issue               |
| 子課題・親課題                   | subtask・parent issue         |
| 担当者                           | assignee                      |
| 登録者                           | reporter                      |
| ステータス                       | status                        |
| 種別                             | issue type                    |
| 優先度                           | priority                      |
| カテゴリー                       | category                      |
| マイルストーン                   | milestone                     |
| 完了理由                         | resolution                    |
| 期限日・開始日                   | due date・start date          |
| 予定時間・実績時間               | estimated hours・actual hours |
| カスタム属性                     | custom field                  |
| ウォッチ                         | watch                         |
| メンション                       | mention                       |
| リアクション                     | reaction                      |
| カンバン（ボード）               | board                         |
| タイムライン                     | timeline                      |
| 管理者・メンバー・ゲスト・閲覧者 | admin・member・guest・viewer  |
| チーム                           | team                          |
| 参加プロジェクト                 | your projects                 |
| 招待                             | invitation                    |
