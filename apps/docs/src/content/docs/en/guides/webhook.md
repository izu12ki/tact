---
title: Webhooks
description: Send issue activity as JSON to an external URL
---

Sends issue creation, updates, comments, and deletion as JSON to a URL you specify. Receive them with Zapier, Make, n8n, Google Apps Script, your own server, and so on, and use them to post to a channel or record them in a spreadsheet.

## Set up

Create webhooks in the **Webhooks** card in project settings. Only admins can set them up ([Permissions](/en/reference/permissions/)).

- **Name**: A name to tell webhooks apart in the list (up to 50 characters).
- **URL**: Where to send. Only URLs that start with `https://` are allowed (`http://` works only for `localhost` and `127.0.0.1`, for development).
- **Events to send**: Choose from Created, Updated, Commented, and Deleted (all by default).

You can create up to 5 per project. After you create one, you can change its name, URL, and events to send.

Click **Send test** to send a `ping` right away and see the result (the HTTP status on success, or the reason on failure). When a delivery fails, the list shows the date and details of the last failure. They go away after the next successful delivery.

## Events

| `event` | When | Option | Backlog type |
|---|---|---|---|
| `issue_created` | An issue is created (one at a time, on screen or with the API) | Created | 1 (Issue Created) |
| `issue_updated` | Saving an issue changes something, or the status changes on the board | Updated | 2 (Issue Updated) |
| `issue_commented` | A comment is posted (on screen or with the API) | Commented | 3 (Issue Commented) |
| `issue_deleted` | An issue is deleted | Deleted | 4 (Issue Deleted) |
| `issues_bulk_created` | The bulk create API. One delivery per call | Created | None |
| `issues_bulk_updated` | The bulk update API (one delivery per call), and **Bulk edit** on the issue list (one delivery per 25 issues) | Updated (when **Bulk edit** adds a comment, Updated or Commented) | 14 (Issue Multi Updated) |
| `ping` | Send test | (Always sent) | None |

Nothing is sent for the following:

- Importing from Backlog
- Editing or deleting comments
- Operations that only add or remove attachments
- Reordering within the same column on the board, and saves that change nothing
- Subtasks losing their parent because the parent issue was deleted
- Watching, and changes to project settings

## Payload

Deliveries are `POST` requests with a JSON body (`Content-Type: application/json; charset=utf-8`). The issue (`issue`) has the same shape as in the REST API's get issue endpoint (`GET /api/v1/projects/{key}/issues/{number}`). For what each field means, see [`skills/tact/reference.md`](https://github.com/izu12ki/tact/blob/main/skills/tact/reference.md).

Example of an issue update (`issue_updated`):

```json
{
  "event": "issue_updated",
  "id": "019abc12-3456-7def-8901-23456789abcd",
  "createdAt": "2026-11-29T05:00:00.000Z",
  "project": { "key": "PROJ", "name": "Customer portal", "url": "https://.../projects/PROJ" },
  "actor": { "id": "u1", "name": "Sato" },
  "issue": {
    "key": "PROJ-12",
    "number": 12,
    "title": "Login screen",
    "typeId": "t1",
    "status": "in_progress",
    "resolution": null,
    "priority": "high",
    "assignees": [{ "id": "u1", "name": "Sato" }],
    "parentNumber": null,
    "startDate": "2026-11-01",
    "dueDate": "2026-11-10",
    "estimatedHours": 3,
    "actualHours": null,
    "categoryIds": [],
    "milestoneId": null,
    "customFields": { "f1": "i1" },
    "url": "https://.../projects/PROJ/issues/12",
    "updatedAt": "2026-11-29T05:00:00.000Z",
    "description": "Build the login screen"
  },
  "changes": [{ "field": "status", "from": "未着手", "to": "進行中" }]
}
```

- `id` is an ID for each event. When the same event is sent to more than one webhook, they all get the same value. Receivers can use it to avoid handling the same event twice.
- `actor` is the person who did the operation.
- `changes` (updates only) is the same as the issue's change history. `field` is one of `title`, `description`, `type`, `status`, `resolution`, `priority`, `assignee`, `parent`, `category`, `milestone`, `startDate`, `dueDate`, `estimatedHours`, `actualHours`, and `customField`. `from` and `to` are the names shown on screen, not IDs (status names, assignee names, and so on; estimated and actual hours look like `2.5 時間`, "2.5 hours"). They're sent as recorded in the change history, so priorities, resolutions, hours, and default status and issue type names are in Japanese whatever the display language. `customField` also has `customFieldId` (the field's ID) and `label` (the field's name at the time), and `from` and `to` are the values as text (option names for choices, joined with `、` when there are several). The issue's `customFields` holds only the values of the fields shown for that issue (field ID → value). For the description (`description`), `from` and `to` are the full text before and after the change.
- For issue deletion (`issue_deleted`) too, `issue` holds the issue as it was when it was deleted.

Comments (`issue_commented`) have `comment` in addition to `issue`.

```json
{
  "event": "issue_commented",
  "comment": {
    "id": "019abc12-...",
    "author": { "id": "u1", "name": "Sato" },
    "body": "Please take a look",
    "createdAt": "2026-11-29T05:00:00.000Z",
    "url": "https://.../projects/PROJ/issues/12#comment-019abc12-..."
  }
}
```

The bulk APIs send one delivery per call, not one per issue. To keep the body from getting too large, issues don't include `description`, and for the description in `changes`, `from` and `to` are `null` (it only tells you that the description changed; get the full text with the API).

```json
{
  "event": "issues_bulk_updated",
  "items": [
    {
      "issue": { "key": "PROJ-12", "...": "..." },
      "changes": [
        { "field": "description", "from": null, "to": null },
        { "field": "dueDate", "from": "2026-11-10", "to": "2026-11-20" }
      ]
    }
  ]
}
```

When **Bulk edit** on the issue list adds a comment, the same comment added to every issue appears once in `comment` (`author`, `body`, `createdAt`), and each issue's comment ID and URL go in `items[].comment`. Issues that only got the comment, with no field changes, are also in `items`, with an empty `changes` array. This event is also sent to webhooks that selected only Commented.

```json
{
  "event": "issues_bulk_updated",
  "comment": {
    "author": { "id": "...", "name": "Yamada" },
    "body": "Released in v1.2",
    "createdAt": "2026-11-30T05:00:00.000Z"
  },
  "items": [
    {
      "issue": { "key": "PROJ-12", "...": "..." },
      "changes": [{ "field": "status", "from": "処理中", "to": "完了" }],
      "comment": { "id": "...", "url": "https://.../projects/PROJ/issues/12#comment-..." }
    }
  ]
}
```

Bulk creation (`issues_bulk_created`) has `issues` (an array of issues) instead of `items`. The test (`ping`) has only `project` and `actor`.

## Headers

| Header | Content |
|---|---|
| `X-PM-Event` | The event (`issue_updated` and so on) |
| `X-PM-Delivery` | Same as `id` in the body |
| `X-PM-Signature-256` | `sha256=` followed by the HMAC-SHA256 of the body (keyed with the secret) in hex |
| `User-Agent` | `project-manager-webhook` |

## Verify the signature

Each webhook has a secret. You can show and copy it from **Secret** on the webhook in project settings. If it leaks, replace it with **Regenerate** (you also need to update your receiver).

On the receiving end, compute the HMAC-SHA256 of the received body (the string before you parse it as JSON) with the secret, and compare it with `X-PM-Signature-256`. Example in Node.js:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

/** rawBody: the received body, exactly as the string it arrived as */
function verify(rawBody, signature, secret) {
	const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
	const a = Buffer.from(expected);
	const b = Buffer.from(signature ?? '');
	return a.length === b.length && timingSafeEqual(a, b);
}
```

### Receive with Google Apps Script

A Google Apps Script web app (`doPost`) can't read headers, so it can't verify the signature. Instead, add a token of your own to the URL (`https://script.google.com/macros/s/.../exec?token=a-long-random-string`) and compare it in `doPost`.

```js
function doPost(e) {
	const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
	if (e.parameter.token !== token) return;
	const body = JSON.parse(e.postData.contents);
	// use body.event, body.issue, and so on
}
```

## Delivery rules

- The receiver has 10 seconds to respond. After that, the delivery counts as failed.
- An HTTP status from 200 to 399 counts as success. Redirects (3xx) aren't followed, because Google Apps Script web apps return 302 after receiving.
- Failed deliveries aren't retried. To fill in events you didn't receive, get the issues with the REST API.
- Deliveries are sent after the result of the operation has been returned to the screen. A slow receiver doesn't slow down the operation, and a failed delivery never makes the operation fail.

## On the Workers Free plan

On the Workers Free plan, one request can make at most 50 calls to outside services. Webhook deliveries share this count with Slack DMs and notification emails. If one operation sends to all 5 webhooks while also sending Slack DMs or emails to many people, anything over the limit isn't sent.

In projects with webhooks, every issue write reads the webhook settings (up to 5), and after returning the result of the operation, reads the issues to send again ([CPU time and D1 reads](/en/reference/cpu-and-d1/#d1-reads)).
