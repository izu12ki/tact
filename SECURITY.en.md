# Security policy

[日本語](SECURITY.md) | English

## Supported versions

Fixes go only into the latest release (the newest `web@x.y.z` in [GitHub Releases](https://github.com/izu12ki/tact/releases)). Older releases don't get backports. If you self-host, update to the latest release by following the [update steps](https://tact-docs.hirano-i.workers.dev/en/guides/update/).

Releases with fixes are announced in the release notes and in [Security Advisories](https://github.com/izu12ki/tact/security/advisories). To get notified, set the repository's Watch to "Custom" and choose "Releases" and "Security alerts".

## Reporting a vulnerability

**Don't write about it in public issues, pull requests or comments.**

Use GitHub's private reporting.

1. Open the repository's [Security tab](https://github.com/izu12ki/tact/security)
2. Click "Report a vulnerability" ([open it directly](https://github.com/izu12ki/tact/security/advisories/new))
3. Send a report with the following

- Affected versions (a release tag or a commit)
- Steps to reproduce (example requests, and the user permissions or role needed)
- Impact: who can do what (for example, a guest can read issues in a project they don't belong to)
- The cause or a possible fix, if you know

Reports and investigation stay private. The advisory is published after the fix is released. If you like, your name is credited as the reporter in the advisory.

## How reports are handled

1. When a report arrives, I reply on the advisory to confirm receipt.
2. I reproduce it, check the impact and decide the severity.
3. I fix it and ship a patch release right away. Vulnerabilities in dependencies are handled the same way: the update to a fixed version ships as a patch release.
4. I publish the advisory.

This project is maintained by one person, so I can't promise how many days a fix takes. Progress is posted on the advisory.

## Scope

The code in this repository is in scope.

- The app (`apps/web`)
- The Skill for AI agents (`skills/`)
- Documentation (`apps/docs`) that recommends insecure settings, such as in the deploy steps

The following are out of scope. Report them to their providers.

- Vulnerabilities in external services themselves, such as Cloudflare, Turso and Slack
- Vulnerabilities in dependencies (such as Better Auth). Problems with how this app uses them are in scope
- Misconfiguration of individual deployments (such as leaked secrets)

## When you test

Check vulnerabilities on an instance you deployed yourself or in a local development environment ([Local development](https://tact-docs.hirano-i.workers.dev/en/contributing/local-dev/)). Don't attack instances that other people run, send large numbers of requests, create large numbers of accounts, or view or change other people's data.
