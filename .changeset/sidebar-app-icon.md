---
"web": minor
---

管理者が「管理 → 設定」で、サイドバーの左上のアイコンを好きな画像に変えられるようにしました（PNG・JPEG・GIF・WebP、1MB 以下。「Tact のロゴに戻す」で元に戻せます）。

更新するときは、デプロイの前に DB マイグレーション（`pnpm db:migrate:remote`。`instance_setting` 表に `app_icon_id` 列を足す）が必要です。
