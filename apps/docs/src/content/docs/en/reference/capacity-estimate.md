---
title: Capacity and cost estimates
description: Assumptions and breakdown behind the estimates of how many people can use the Workers Free plan and what the Workers Paid plan costs
---

This page shows the assumptions and breakdown behind the numbers of people and costs in [Workers plans and server costs](/en/guides/workers-plan/). Per-operation values were measured locally ([CPU time and D1 reads](/en/reference/cpu-and-d1/)).

## Assumed usage

The estimates assume you start from an empty state and keep using Tact for a year.

- Each project has 10–30 members, and each person is in 7–8 projects (the number of projects is about 40% of the number of people)
- Each person creates 1 issue a day, so each project builds up about 1,000 issues in a year
- Each person does the following every day
  - Opens screens 100 times (issue page 40 times, issue list 25 times, board and **My issues** 10 times each, timeline, home, and notifications 5 times each), all by navigating within the app
  - Enters a project 30 times (20 times going back from home, **My issues**, or notifications, and 10 times switching to another project)
  - Creates 1 issue (with someone else as the assignee), saves issues 10 times, and comments 5 times (comments are sent together with a save from the box at the bottom of the issue page)
- Each save and comment notifies 2 people, and each new issue notifies 1 person (the assignee)
- Notifications are deleted 30 days after they're created (the default of `NOTIFICATION_RETENTION_DAYS`; [Environment variables](/en/reference/env/))

## Free plan

**About 120 people can keep using Tact for a year.** D1 storage (500MB) is the limit reached first.

| Limit | Usage per person | Free plan limit | People supported |
|---|---|---|---|
| D1 storage | About 4MB a year | 500MB | About 120 |
| D1 reads | About 12,000 rows a day | 5 million rows a day | About 410 |
| Requests | About 230 a day | 100,000 a day | About 440 |
| D1 writes | About 215 rows a day | 100,000 rows a day | About 460 |

- The daily limits alone allow up to about 410 people, but with that many people, storage reaches 500MB in a little over 3 months.
- If comments are sent separately from saves (saving in the **Fields** card on the right and sending comments on their own), about 100 people can keep using Tact for a year. Of the daily limits, writes are reached first, at about 340 people.

## Workers Paid plan

**About 960–1,000 people can use Tact for a year for $5 a month.** CPU time is the limit reached first.

| Item | Usage per person | Included in $5 a month | People covered |
|---|---|---|---|
| CPU time | About 29,000 ms a month | 30 million ms a month | About 1,000 |
| D1 storage | About 4MB a year | 5GB | About 1,200 |
| Requests | About 6,800 a month | 10 million a month | About 1,400 |
| D1 writes | About 6,400 rows a month | 50 million rows a month | About 7,700 |
| D1 reads | About 360,000 rows a month | 25 billion rows a month | About 69,000 |

- CPU time is estimated at 1.4 times the local measurements (about 4.3ms per request on average). In production it can be about 3 times as much on some days, and the cost goes up by that much.
- Usage over the included amounts costs $0.30 per million requests, $0.02 per million ms of CPU time, $1 per million D1 rows written, and $0.75 per GB of storage a month. After a year of use, the monthly cost is about $9–10 for 2,000 people and about $26–29 for 5,000 people, mostly from storage and requests.
- If comments are sent separately from saves, CPU time goes up, and $5 a month covers about 960 people.
- A database can hold up to 10GB. It fills up in 2–2.5 years with 1,000 people and in about a year with 2,000 people.
- Emails are sent when someone is made an assignee or mentioned. Assuming 1 email for each new issue, 2 emails from adding an assignee in 2 of the 10 saves, and 2 emails from mentioning one person in 2 of the 5 comments, each person receives 5 emails a day, or 150 a month. For 1,000 people, that's 150,000 emails a month, which costs about $51 a month with Cloudflare Email Sending (3,000 emails a month included, then $0.35 per 1,000 emails).

## Per-operation values

The number of requests to the Worker and of D1 rows read and written when a person who is in 8 projects works in a project with 1,000 issues.

| Operation | Requests | Rows read | Rows written |
|---|---|---|---|
| Open a screen (navigating within the app) | 1–2 | About 25–180 | None |
| Open a screen (reload, etc.) | 1–3 | About 25–230 | None |
| Enter a project | +1 | +about 25 | None |
| Create an issue | 6 | About 250 | About 14 + 3 per person |
| Save an issue | 1 | About 70–100 | About 7 + 3 per person |
| Comment | 1–2 | About 90 | About 4 + 3 per person |
| Save with a comment | 1 | About 130 | About 8 + 3 per person |

- "Reload, etc." means opening a screen from a link, a bookmark, or a reload. "Save with a comment" means sending a comment and field changes together from the box at the bottom of the issue page.
- Values for opening a screen include refetching the unread counts in the sidebar. Opening an issue with unread updates writes a few rows to mark them as read.
- Entering a project takes 1 request and about 25 rows read on top of opening the screen (for the issue list, this is fetched together with the screen's data, so there's no extra request).
- Requests for creating an issue are counted until the new issue opens. Rows read for a save depend on which fields you change.
- "+ 3 per person" in rows written is the rows for each person who receives a notification.

For storage, an issue (1,000-character description) takes about 4.5KB, a comment (200 characters) about 0.9KB, a change history entry about 0.3KB (about 2.2KB for a description edit), and a notification about 0.25KB. Notifications level off at 30 days' worth. Attachments are stored in R2 (free up to 10GB), so they don't count toward D1 storage.

## Usage that changes the estimates

- If people mainly use projects with many issues, each screen they open reads more rows. For example, filtering the issue list by **Overdue** in a project with 3,000 issues reads about 2,200 rows.
- The more projects a person is in, the slightly more rows they read. A person in 8 projects reads about 1,200 more rows a day than a person in only 1.
- Raising `NOTIFICATION_RETENTION_DAYS` keeps more notifications and uses more storage by that much.
- The estimates don't include CSV export, bulk edit, scripts that call the REST API repeatedly, or adding many members at once. These read or write many rows at once ([CPU time and D1 reads](/en/reference/cpu-and-d1/#operations-that-read-or-write-many-rows-at-once)).
