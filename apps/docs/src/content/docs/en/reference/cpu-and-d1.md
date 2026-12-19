---
title: CPU time and D1 reads
description: CPU time and D1 rows read for each screen and operation, and what happens when you go over the Free plan limits
---

This page gives rough figures for how much Tact's screens and operations use of two Workers Free plan limits: CPU time per request (10ms) and D1 reads (5 million rows a day). To choose a plan, see [Workers plans and server costs](/en/guides/workers-plan/).

"Measured locally" means the value was measured by running the same runtime as production (workerd) on a development computer. D1 rows read are counted the same way as in production. CPU time varies more in production ([Local development](/en/contributing/local-dev/#measure-cpu-time)).

## CPU time

Cloudflare's static asset serving returns the HTML of each screen, so the Worker runs only to fetch the screen's data. So that CPU time doesn't keep growing in projects with thousands of issues, the issue list, **My issues**, and the board load 25 issues at a time, and the timeline shows up to 300 rows.

### Opening screens

These are the median CPU times of the one request that fetches the data, measured in production (Free plan). Values differ by about 2x depending on the day they were measured, so they're shown as "value on a low day–value on a high day".

| Screen | Project with 100 / 3,000 issues |
|---|---|
| Issue list | 2–4 / 2–4ms |
| Issue page | 2–4 / 2–5ms |
| Board | 4–5 / 3–6ms |
| Timeline | 2–3 / 8–11ms |
| My issues (3,100 assigned issues) | 3–4ms |

- When you open a screen from a link, a bookmark, or a reload, the first request also reads the sidebar and the project information, which adds up to about 1ms.
- Values vary even for the same request, and are sometimes 40–80ms.

### Operations

| Operation | CPU time per request |
|---|---|
| Saving and creating issues | Saving 9–10ms, creating about 6ms (production; project with 3,000 issues and one webhook; includes sending the webhook) |
| Bulk edit in the issue list | 7–8ms (measured locally; issues are sent 25 at a time, so it doesn't grow with the number of issues) |
| CSV export from the issue list | Around 5ms (measured locally; the data is fetched a little at a time and assembled in the browser, so it doesn't grow with the number of issues) |

### Operations over 10ms

| Operation | CPU time |
|---|---|
| Importing from Backlog | Tens of ms ([Migrate from Backlog](/en/guides/backlog-import/)) |
| Bulk create and bulk update APIs | Over 10ms with many issues (measured locally, about 20ms for a bulk update of 100 issues) |
| The first few requests to a Worker that has just started | About tens of ms to 100ms |
| Timeline of a project with thousands of issues | 8–11ms with 3,000 issues. Over 10ms on some days |

### Going over the limit

Cloudflare allows requests over 10ms to some extent, but if requests keep going over, it may stop them (error 1102, "Worker exceeded resource limits"). In a check on a Free plan account that ran every operation in the E2E tests and about 2,700 screen opens, no 1102 errors occurred.

## D1 reads

D1 counts the rows that SQL reads (not the number of items shown on screen). The limit of 5 million rows a day is the total across all databases in the account. If you go over it, every operation that uses the database, including logging in, fails until 9:00 JST (0:00 UTC) that day. You can check the rows used on the D1 page of the Cloudflare dashboard.

### Opening screens

Values when a person who is in 8 projects opens screens of a project with 1,000 issues by navigating within the app (measured locally; includes refetching the unread counts in the sidebar).

| Screen | Rows read each time | Grows with |
|---|---|---|
| Issue list | About 60 | With filters, the number of issues in the project ([table below](#filtering-the-issue-list)) |
| Issue page | About 75 | The number of comments and of change history entries once each goes over 21 (about 800 rows with 300 of each) |
| Board | About 160 | The number of cards shown (about 1 row per card) |
| Timeline | About 180 | The number of issues in the displayed period |
| My issues | About 180 | The number of issues assigned to you (or reported by you) |
| Home | About 25 | The number of projects you're in |
| Notifications | About 140 | Doesn't grow (reads 25 at a time, newest first) |

The values hardly depend on the number of project members.

### Filtering the issue list

Values for opening the first page in a project with 3,000 issues (1,500 of them done) (measured locally). Filtering by anything other than status counts the matching issues, so reads grow with the number of issues.

| Filter | Rows read each time |
|---|---|
| Status only | About the same as without filters |
| Overdue | About 2,200 |
| Due date range (**This month**, **Date range**) | About 2,200 (about 4,200 when combined with status **All**) |
| Assignee, reporter | Grows with the number of the selected person's issues (about 7,800–10,900 for a person who is the assignee and reporter of all 3,000 issues) |

### Operations that read or write many rows at once

| Operation | Rows read or written |
|---|---|
| CSV export from the issue list | About 100,000 rows with 3,000 issues and 10,000 comments |
| Bulk edit in the issue list | Reads a few hundred rows per 25 issues. Changing 500 issues writes several thousand rows |
| Adding many members at once (invitations, adding several people at once on the **Members** screen, importing from Backlog, adding a team) | Proportional to the square of the number of people added. Adding to a project that starts with 0 members: about 2,000 rows for 30 people, about 20,000 rows for 100 people, and about 180,000 rows for 300 people |
| Permanently deleting projects and issues | Proportional to the number of rows deleted. With 1,000 issues, 3,000 comments, and 3,000 change history entries, about 10,000 rows written. Reads are about 40,000 rows plus one pass over the notifications table (as many rows as there are notifications) |

Admins can limit which roles can use CSV export, bulk edit, and API keys ([Permissions](/en/reference/permissions/)).
