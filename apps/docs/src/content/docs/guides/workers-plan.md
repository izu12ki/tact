---
title: Workers のプランとサーバー費用
description: Workers の無料プランで使える人数と、Workers Paid プランにしたときのサーバー費用の目安
---

Tact は Cloudflare の Workers と D1 で動きます。小規模なチームなら無料プランで使えます。大勢で使うときは、Workers Paid プラン（月 5 ドル〜）にしてください。

## 無料プランの上限

| 上限 | 無料プラン |
|---|---|
| リクエスト数 | 1 日 10 万回 |
| 1 リクエストの CPU 時間 | 10ms |
| D1 の容量 | 1 つの DB で 500MB |
| D1 の読み書き | 1 日に読み取り 500 万行、書き込み 10 万行（アカウントのすべての DB の合計） |

2026-11 時点の値です。最新の値は Cloudflare の [Workers](https://developers.cloudflare.com/workers/platform/limits/)・[D1](https://developers.cloudflare.com/d1/platform/limits/) の上限のページで確認してください。画面や操作ごとにどのくらい使うかは、[CPU 時間と D1 の読み取り](/reference/cpu-and-d1/)にまとめています。

## Workers の無料プランでホスティングできる限界（推定）

1 つのプロジェクトの参加者が 10〜30 人で、1 人が 7〜8 つのプロジェクトに参加している使い方なら、**ユーザーが約 120 人のとき、D1 の容量（500MB）に届くまでの約 1 年間は無料で使える**と見積もっています。詳しい条件と内訳は[利用人数と費用の見積もり](/reference/capacity-estimate/)にあります。

人数が多いほど、容量に早く届きます。課題の多いプロジェクトで絞り込みやタイムラインをよく使うと、D1 の読み取りが増えて、1 日の上限に先に届くこともあります。

## Workers Paid プランにする目安

次のどれかに当てはまるなら、Workers Paid プランにしてください。使った量は Cloudflare のダッシュボードで確認できます。

- D1 の容量が 500MB に近い
- D1 の読み取りが 1 日 500 万行に近い
- 1 日のリクエスト数が 10 万回に近い
- 「Worker exceeded resource limits」（1102 エラー）が出る

D1 の 1 日の上限を超えると、その日の 9:00（日本時間）まで、ログインを含めて DB を使う操作がすべてエラーになります。Workers Paid プランでは、1 リクエストの CPU 時間の上限が 10ms ではなくなり、1 つの DB で 10GB まで使えます。

## Workers Paid プランの料金の目安（推定）

上と同じ使い方なら、**約 910〜970 人までは月 5 ドルで 1 年使えます**。人数がそれより多いと、超えた分の料金がかかります。

| ユーザー数 | 1 年使ったときの月額 |
|---|---|
| 約 910 人まで | 5 ドル |
| 2,000 人 | 約 9〜10 ドル |
| 5,000 人 | 約 26〜29 ドル |

- 料金は 2026-12 時点の値です。最新の値は Cloudflare の [Workers](https://developers.cloudflare.com/workers/platform/pricing/)・[D1](https://developers.cloudflare.com/d1/platform/pricing/) の料金のページで確認してください。
- 1 つの DB は 10GB までです。1,000 人なら 2 年ほどで届きます。
- メールの送信料は別にかかります。1 人が 1 日に 5 通受け取るとすると、1,000 人で月 15 万通になり、Cloudflare Email Sending では月約 51 ドルです（[メール送信の設定](/guides/mail/)）。メールを受け取るかどうかは、ユーザーがアカウント設定で選べます。
