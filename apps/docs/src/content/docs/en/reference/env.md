---
title: Environment variables
description: The secrets and environment variables to set on the Worker
---

In production, set them with `pnpm exec cf workers secrets update <name> --worker tact --type secret_text`. Locally, set them in `apps/web/.dev.vars`. Values that aren't secret (such as `NOTIFICATION_RETENTION_DAYS`) can also be set by writing them with `bindings.text()` in `env` in `apps/web/cloudflare.config.ts`. The database (D1) and the attachment storage (R2) aren't environment variables. They're connected through bindings in `apps/web/cloudflare.config.ts`.

| Name | Required | Description |
|---|---|---|
| `BETTER_AUTH_SECRET` | Yes | A random value of 32 characters or more (`openssl rand -base64 32`) |
| `BETTER_AUTH_URL` | Yes | The public URL (e.g. `https://pm.example.com`) |
| `MAIL_PROVIDER` | No | `cloudflare` / `smtp2go` / `resend` / `console`. If not set, `console` (only writes to the log). [Email setup](/en/guides/mail/) |
| `MAIL_API_KEY` | Yes, if `MAIL_PROVIDER` is `smtp2go` / `resend` | Not needed for `cloudflare` |
| `MAIL_FROM` | Yes, if `MAIL_PROVIDER` isn't `console` | e.g. `Tact <noreply@example.com>` |
| `SLACK_BOT_TOKEN` | No | The Slack bot token (`xoxb-...`). If not set, Slack notifications aren't available. [Slack integration](/en/guides/slack/) |
| `NOTIFICATION_RETENTION_DAYS` | No | Notifications older than this many days after they're created are deleted. If not set, 30. `0` keeps them. More days use more D1 storage ([Capacity and cost estimates](/en/reference/capacity-estimate/)) |
