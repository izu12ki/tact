# Tact ドキュメントサイト

Astro Starlight で作った利用者・開発者向けドキュメント（日本語と英語）。Cloudflare Workers の静的アセットとして公開します。

- 開発サーバー: リポジトリルートで `pnpm docs:dev`
- ビルド: リポジトリルートで `pnpm docs:build`（出力は `apps/docs/dist`）
- デプロイ: リリース（`web@x.y.z` のタグ作成）のたびに Release ワークフロー（`.github/workflows/release.yml`）が行う。リリースを待たずに出すときは Actions から Release ワークフローを手動実行する（main のドキュメントだけをデプロイする）
  - 手元から出すとき: `pnpm --filter docs run deploy`（事前に `pnpm exec wrangler login` が必要）
- ページは `src/content/docs/` 配下の Markdown / MDX、サイドバーは `astro.config.mjs` で管理
- 日本語がルート（`/guides/…`）、英語は `src/content/docs/en/` に同じパスで置く（`/en/guides/…`）。ページを足したり直したりしたら英語のページも合わせ、サイドバーの項目には `translations: { en: '…' }` を付ける。英語のページから別のページへのリンクは `/en/` から書く
- 英語の画面の名前（ボタン・項目など）は、アプリの `apps/web/messages/en/*.json` の文言と揃える
- リンクを共有したときの画像（og:image）は `public/og-ja.png`（日本語のページ）と `public/og-en.png`（英語のページ）。`src/routeData.ts` がページの言語で選ぶ。作り直すときは `apps/web` で `node scripts/social-preview/render.ts`（本番のデモのボードを撮って `apps/web/scripts/social-preview/template.html` に入れる）。`og-ja.png` は GitHub のソーシャルプレビュー（Settings → General → Social preview）にも使っているので、作り直したらそちらも差し替える
