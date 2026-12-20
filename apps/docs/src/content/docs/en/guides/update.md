---
title: Update
description: How to update to a new version
---

New versions are published on [GitHub Releases](https://github.com/izu12ki/tact/releases). Before you update, read the release notes and check whether anything else is needed, such as DB migrations or creating new resources.

Get the latest release tag, run the migrations, and then deploy. Migrations and deploys use the Cloudflare CLI (`cf`). If you aren't logged in, first run `pnpm exec cf auth login` in `apps/web`.

```bash
git fetch --tags
git checkout "$(git tag --list 'web@*' --sort=-version:refname | head -n 1)"
mise install
pnpm install
cd apps/web
pnpm db:migrate:remote
pnpm deploy
```

:::caution
Always run the migrations before you deploy. The new code reads new columns, so doing it the other way around causes errors.
:::

## Update holidays

Holidays on the timeline are calculated from rules in the app. If an amendment to Japan's National Holidays Act adds or changes holidays, update to a version that includes the change.

:::note[For developers]
Japan's Cabinet Office publishes the next year's holidays around February each year. In `apps/web`, run `pnpm holidays:fetch` to update `src/lib/testdata/syukujitsu.csv`, then run `pnpm test:unit` to check that it matches the calculated holidays. If it doesn't, fix `RULES` in `src/lib/holidays.ts`.
:::
