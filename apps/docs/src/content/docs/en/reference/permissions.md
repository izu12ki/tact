---
title: Permissions
description: What admins, members, guests, and viewers can do
---

Each user has one role for the whole instance. Admins are treated as members of every project. The viewer role is for people you want to show things to without letting them write anything, such as the shared account of a public demo.

| Action | Admin | Member (their projects) | Guest (their projects) | Viewer (their projects) |
|---|---|---|---|---|
| Invite and disable users | Yes | No | No | No |
| Create, edit, and archive projects | Yes | No | No | No |
| Permanently delete projects and issues (a project, all issues in a project, deleted issues) | Yes | No | No | No |
| Add and remove members, invite guests and viewers | Yes | No | No | No |
| Create, change, and delete teams; add teams to and remove them from projects | Yes | No | No | No |
| Set up webhooks (including showing the secret) | Yes | No | No | No |
| Manage custom fields | Yes | No | No | No |
| Set the roles that can run heavy operations and the sidebar icon (**Admin > Settings**) | Yes | No | No | No |
| View projects, issues, and comments | Yes | Yes | Yes | Yes |
| Create issues | Yes | Yes | Yes | No |
| Edit an issue's title, description, priority, due date, and so on | Yes | Yes | Yes | No |
| Change an issue's status (including moving it on the board) | Yes | Yes | Yes | No |
| Change an issue's assignees | Yes | Yes | Yes | No |
| Bulk edit in the issue list (each field needs the edit, status, or assignee permission above; comments need the permission to post comments) \* | Yes | Yes | Yes | No |
| Delete issues | Yes | Yes | No | No |
| CSV export from the issue list \* | Yes | Yes | No | No |
| Post comments and add reactions | Yes | Yes | Yes | No |
| Edit and delete comments | All | Their own | Their own | No |
| Upload attachments | Yes | Yes | Yes | No |
| Delete attachments | All | Their own | Their own | No |
| Add custom emoji | Yes | Yes | No | No |
| Change display name, name in Latin letters, profile photo, password, and Slack notifications | Yes | Yes | Yes | No |
| Change the display language | Yes | Yes | Yes | Yes (this browser only; not saved to the account) |
| Create your own API keys and make calls with them \* | Yes | Yes | Yes | No |
| Revoke your own API keys | Yes | Yes | Yes | No |
| View your notifications and mark them as read | Yes | Yes | Yes | View only (not marked as read) |

\* These are the defaults. In **Admin > Settings**, admins can choose which roles can use these 3 operations: **Admins only**, **Admins and members**, or **Admins, members, and guests** (CSV export can't be extended to guests). These operations read or write many rows at once, so the setting lets you limit who can use them to stay under the daily limits of the Workers Free plan ([CPU time and D1 reads](/en/reference/cpu-and-d1/#operations-that-read-or-write-many-rows-at-once)). Viewers can't use them with any setting. If you limit API keys, keys already created by people in the excluded roles can no longer be used for calls (the keys aren't deleted and can still be revoked; they work again if you change the setting back).

- Only the project's members (including guests and viewers) and admins can be assignees. The same goes for mention suggestions.
- Opening the URL of a project you aren't in shows "Not found".
- Archived projects are read-only.
- Permanently deleted projects and issues can't be restored. Their comments, change history, attachments, and the notifications for those issues are deleted too, and no webhooks are sent. Permanently deleting a project frees its key, so you can create a project with the same key again. After you permanently delete all issues, the next issue starts at number 1. To permanently delete issues one at a time, first delete them so they move to **Deleted issues**.
- A team is a named group of users. When an admin creates a team in **Admin > Teams** and adds it under **Members** in a project's settings, the team's members become members of that project. Adding members to or removing them from a team also changes the members of every project the team is in (including archived ones). Only admins can see teams. The screen and email for the invited person show only project names, not team names.
- People an admin added individually stay in the project even if they leave the team or the team is removed from the project. People who are in a project only through a team stop being members of that project when they leave the team or the team is removed from the project (they stay as long as they're also in through another team). When they leave, just as when someone is removed from a project, the issues they were assigned become unassigned, and unread notifications for issues they can no longer see are marked as read. The confirmation before the action shows who will leave and which projects.
- If you choose teams in an invitation, the invited person joins those teams and the projects the teams are in. When you invite anyone other than an admin, choose projects or teams.
- Attachments can be up to 25MB per file. PNG, JPEG, GIF, and WebP images are shown in the text, and other files are downloaded. Opening an attachment link (opened in a new tab, or a URL pasted into a chat and so on) shows it inside an app screen. Images are shown on that screen, and other files get a download button. Only people who can see the project can open them.
- You get notifications for activity on issues you created, are assigned to, or commented on, and for mentions of you. Your own actions don't notify you.
- Notifications created more than 30 days ago are deleted, even if unread (you can change the number of days with `NOTIFICATION_RETENTION_DAYS` in [Environment variables](/en/reference/env/)).
- An API key acts as the person who created it, with the same permissions as in the table above (up to 10 keys per person). If the owner is disabled or changed to viewer, all of their keys stop working, and they don't work again even if the user is enabled again or their role is changed back (ask them to create new keys).
- When someone is removed from a project, or changes from admin to another role (for projects they aren't in), unread notifications for issues they can no longer see are marked as read, and they stop watching those issues. When an issue is deleted or a project is archived, unread watch updates for those issues are marked as read (the notifications stay). Rejoining a project or unarchiving it doesn't make them unread again.
- Viewers' notifications aren't marked as read when opened. This keeps them unread for the next person who uses the shared account.
- Admins invite viewers from the user management screen (**Admin > Users**) or from **Guests and viewers** in project settings.
