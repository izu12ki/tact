---
title: Requirements
description: Accounts to prepare before deploying, and tools to install on the computer you deploy from
---

## Accounts

| Service | Required | Used for | Cost |
|---|---|---|---|
| [Cloudflare](https://dash.cloudflare.com/sign-up) | **Required** | Runtime for the app (Workers) and database (D1) | Runs on the free plan ([Workers plans and server costs](/en/guides/workers-plan/)) |
| Cloudflare R2 | **Required** | Storing attachments | Free up to 10GB. The first time, start using it from **R2** in the dashboard |
| One of [SMTP2GO](https://www.smtp2go.com), [Resend](https://resend.com), or Cloudflare Email Sending | Optional | Sending invitation, password reset, and notification emails | SMTP2GO and Resend have free tiers. Email Sending works if the DNS of the sender domain is managed on Cloudflare. On the Workers Free plan, it can only send to addresses verified in your Cloudflare account (to send to anyone, you need the Workers Paid plan, which includes 3,000 emails a month) ([Email setup](/en/guides/mail/)) |

:::note
You need to create a Cloudflare account. Tact runs only on Cloudflare Workers.
:::

## Computer you deploy from

- [mise](https://mise.jdx.dev) (to install matching versions of Node.js and pnpm)
- Git
