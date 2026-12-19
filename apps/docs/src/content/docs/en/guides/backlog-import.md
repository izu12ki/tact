---
title: Migrate from Backlog
description: Import the user list and issue list CSVs from Backlog
---

You can load a user list CSV exported from Backlog and invite everyone at once. Invited people join the projects that have the same keys as the projects they belonged to in Backlog.

From an issue list CSV, you can import issues and comments into a project ([Import issues](#import-issues)). Import users first, and import issues after the invited people have accepted.

## Migration steps

1. **Prepare projects**: Create projects with the same keys as in Backlog ([Create projects](#create-projects)). Rename the statuses to match the statuses in Backlog. If you're moving Backlog custom fields, create custom fields with the same names first ([Field mapping](#field-mapping)).
2. **Import users**: Load the Backlog user list CSV to invite people ([Load the user list CSV](#load-the-user-list-csv)), and wait for them to accept. People who haven't accepted can't be matched as issue reporters, assignees, or comment authors.
3. **Export the issue CSV**: In the Backlog issue list, set the status filter to "All" (すべて), then export the CSV ([Load the issue CSV](#load-the-issue-csv)). If there are more than 500 issues or 5,000 comments, split them by filtering, for example by a range of created dates ([Large projects](#large-projects)).
4. **Try an import**: On the confirmation screen, check the numbers the issues will get, the issues that will be adjusted on import, the rows that won't be imported, and how people are matched. Then import, and open a few imported issues to check them.
5. **Redo**: To fix how fields or people are matched, use **Permanently delete all issues** and import again ([Try an import and redo it](#try-an-import-and-redo-it)). The issues get the same numbers again.
6. **Start using it**: Backlog watches and webhooks can't be moved, so set them up again. Attachments can't be moved either, so attach the ones you need again by hand from Backlog. Backlog issue URLs open the imported issues if you replace the domain ("Links" below).

## What can and can't be migrated

| | Details |
|---|---|
| Migrated | Users (by invitation) and their project memberships, issues (subject, description, issue type, category, milestone, status, priority, resolution, assignee, reporter, start date, due date, estimated hours, actual hours, created date, updated date, parent issue), comments, issue numbers (`PROJ-12` becomes #12), custom fields (ones you created with the same names beforehand) |
| Kept as text at the end of the description | Columns whose names don't match, values that don't fit a field (names that aren't among the options, values that can't be read as numbers, and so on), affected versions, the second and later milestones, the number of attachments, estimated and actual hours that can't be read as numbers (such as `3h`). They aren't stored as fields, so you can't filter or total by them |
| Not migrated | Attachments, Wiki and Documents, Files (shared files), Git and pull requests, issue change history, related issues, watches and stars, user icons, milestone start dates, webhooks |

After migrating, these things differ from Backlog.

- **Links**: Backlog issue URLs (`https://xxx.backlog.com/view/PROJ-12`) open the imported issues if you replace the domain with Tact's (`https://<your Tact URL>/view/PROJ-12`). Use this to follow links left in Slack or in documents.
- **Notifications**: There's no "notify users" option (お知らせしたいユーザー) on comments. To let someone know, `@` mention them in a comment. People set as assignees and people who are mentioned also get an email ([Notification emails](/en/guides/mail/#notification-emails)). The reporter, assignees, and people who commented get in-app notifications. As in Backlog, watching doesn't send notifications. Instead, **Watching** in the sidebar shows an unread mark (Backlog watches can't be moved, so watch the issues again).
- **Webhooks**: Backlog webhooks can't be moved, so create them again in the project settings. The JSON sent has a different shape from Backlog's: it's the same as an issue in Tact's REST API ([Webhooks](/en/guides/webhook/)).
- **Keywords**: As in Backlog, the keyword in the issue list finds issues that contain all the words separated by spaces (each word can be in the title, description, or comments). You can't use `OR` to find issues that contain any of the words, or exclude words. You can use up to 10 words at a time.
- **CSV export**: **Export CSV** in the issue list exports the issues that match the current filters, in the current order, with the same columns as Backlog's issue CSV (headings, order, how line breaks in cells are written, and the comment columns). By default, admins and members can use it (admins can change which roles can; see [Permissions](/en/reference/permissions/)). The encoding is Shift_JIS, and you can choose UTF-8 instead. Characters that aren't in Shift_JIS (such as emoji) become "?". Fields that Tact doesn't have (affected version, updated by, shared) are empty, and the ID columns contain Tact's IDs. Descriptions and comments are exported as Markdown. For issues with several assignees, the assignee column has their names separated by `,`. Custom field columns come after the comment columns, with the field names as headings, in the order set in the settings (Multi-select fields join the names with `,`, dates are in the form `2026/12/01`, and fields not shown for that issue are empty). You can export up to 10,000 issues at a time.
- **Custom field columns**: We haven't checked how Backlog's CSV outputs custom field columns. Import assumes that the heading is the field name and that multiple values are separated by `,`, so columns in a different form are kept at the end of the description.
- **Bulk edit**: Like Backlog's "bulk update" (課題をまとめて操作), **Bulk edit** in the issue list changes the issue type, status, resolution, assignees, priority, category, milestone, start date, and due date of the selected issues at once, and can add the same comment to all of them. **Select all N matching issues** selects all issues that match the current filters, across pages. You can select up to 500 issues at a time (Backlog allows 600). Assignees and categories are replaced with the ones you choose (not added or removed). You can't change the title, description, or parent issue, and you can't delete issues in bulk. By default, people who can edit issues (admins, members, and guests) can use it (admins can change which roles can). Issues whose start date would end up after their due date, and issues deleted after you selected them, are left unchanged and listed at the end.
- **Estimated and actual hours**: You can enter them on the issue detail, and they appear in the 「予定時間」 and 「実績時間」 columns of the CSV export. There's no total, so use the CSV export in Excel or a similar tool to add them up.
- **Send shortcut**: When you post or edit a comment, create an issue, or edit an issue, you can also send with ⌘+Enter (Ctrl+Enter on Windows and other systems) in the input field.
- **Comment bar at the bottom**: As in Backlog, the comment bar fixed at the bottom of the issue detail sends a comment together with changes to the status, assignees, and other fields. Changes sent together appear in one entry with the comment.
- **Formatting**: Descriptions and comments are Markdown. Text written in Backlog notation can be converted to Markdown on import ([Backlog notation](#backlog-notation)).

## Create projects

Before you import, create projects with the same keys as in Backlog. A key is 2 to 25 characters, starts with a letter, and can use uppercase letters, digits, and underscores (`_`). Lowercase letters you type become uppercase.

Keys that are in the CSV but that you haven't created yet are listed on the confirmation screen under "Some projects don't exist yet." If you import as is, no one is added to those projects. No one is added to archived projects either.

## Load the user list CSV

Export the user list CSV from the Backlog space settings. You can load it in Shift_JIS as is, so you don't need to change the encoding. The columns used are 「ハンドルネーム」 (nickname), 「メールアドレス」 (email address), 「権限」 (role), 「状態」 (status), and 「参加中のプロジェクトキー（アーカイブ済みを除く）」 (keys of joined projects, excluding archived ones).

As an admin, open the **Users** page (`/admin/users`) and choose the file under **User CSV** in **Invite from a Backlog CSV**. The confirmation screen shows, for each person, the role, **Projects to join**, and **Action** (**Invite**, **Add to projects**, or the reason they're skipped). The checkbox in the header selects or clears everyone who can be imported. Check the contents and press **Import N people**. The invited people get an invitation email.

If you haven't set up email sending ([Email setup](/en/guides/mail/)), invitation emails aren't sent. Use **Reissue link** in the **Pending invitations** list to issue a link for each person, and give it to them.

People are imported in batches of 8. This is because, on the Workers Free plan, one request can query the DB up to 50 times and send up to 50 emails. Invitation emails are sent at intervals, so 8 people take a few seconds.

Also watch your email service's limits. Free tiers and similar plans limit how many emails you can send a day ([Email setup](/en/guides/mail/)). If you have many people, import them over several days. If some invitation emails couldn't be sent, the result after the import shows those people's names and email addresses. Give them links with **Reissue link** too. People whose invitations couldn't be created during the import (such as people who signed up after the confirmation screen appeared) are also shown in the result. Load the CSV again to see how they're handled now.

## Role mapping

| Backlog role (権限) | Role in Tact |
|---|---|
| 管理者 (Administrator) | Admin |
| 一般ユーザー (Normal User), レポーター (Reporter) | Member |
| Others (ゲストレポーター (Guest Reporter), ゲストビューワー (Guest Viewer), and so on) | Guest |

On the confirmation screen, you can choose admin, member, or guest as each invitee's role. People with the admin role are invited even if there are no projects for them to join (admins can see all projects; see [Permissions](/en/reference/permissions/)).

No one is mapped to viewer, and you can't choose it on the confirmation screen. Backlog guest viewers also become guests, so they can create issues and comment. For people who should be viewers, uncheck them on the confirmation screen to leave them out of the import, and invite them as viewers from the user management page or from **Guests and viewers** in the project settings.

## Existing users

Users with the same email address (not case-sensitive) aren't sent an invitation. They're only added to the projects they haven't joined yet, and their role doesn't change. People who only have an expired invitation get a new one.

## People who aren't imported

These people aren't imported. The reason appears under **Action** on the confirmation screen.

- Their status in Backlog isn't 「有効」 (active)
- Their email address is invalid
- Their email address is a duplicate in the CSV (the second and later ones)
- They're already invited (not accepted yet and not expired)
- They're disabled in Tact
- They're already members of all the projects to join (including admins in Tact)
- There are no projects they can join (they're invited if their role is admin)
- You unchecked them on the confirmation screen

## Teams aren't imported

Backlog's user CSV has no team information, so teams aren't imported. After the import, an admin creates teams in **Admin → Teams** and sets their members and projects.

## More than 100 people

You can import up to 100 people at a time (invitations and project additions combined). If there are more, uncheck people on the confirmation screen to get down to 100 or fewer and import them, then load the same CSV again to import the rest. People you invited are skipped as **Invited (not accepted yet)** on the next confirmation screen. You can load up to 1,000 people from one CSV file.

## Names of invited people

The name field on the page for accepting the invitation is filled in with the person's Backlog nickname. They can change it when they sign up.

## Import issues

### Order

Import users first (the steps above), and import issues after the invited people accept. Issue reporters, assignees, and comment authors are matched to Tact users by name. People who haven't accepted their invitation can't be matched and become "Unknown user" (assignees are left empty). You can reassign them to the right user later ("Reassign unknown users" below), but it's less work to wait for them to accept before you import.

### Load the issue CSV

Export a CSV from the Backlog issue list (the issue search page). You can load it in Shift_JIS as is.

Backlog's CSV contains only the issues that match the current filters in the issue list. To move done issues too, set the status filter to "All" (すべて) before you export.

Backlog's issue CSV includes up to 200 comments per issue. Issues with more than 200 comments can't be moved completely.

Backlog's CSV writes line breaks in cells as the two characters `\n`. Import turns `\n` back into line breaks, so if a description or comment contains the text `\n` itself (in program code, for example), it also becomes a line break.

As an admin, open the settings page of the project to import into, and choose the file under **Issue CSV** in **Import issues from a Backlog CSV**. Nothing is written yet. A confirmation screen shows:

- The number of issues and comments to import, and the numbers they'll get
- The format of descriptions and comments (Markdown or Backlog notation; see [Backlog notation](#backlog-notation))
- New statuses, issue types, categories, and milestones to be created
- Release dates for new milestones (input fields. The CSV has no dates, so check the versions and milestones page (バージョン・マイルストーン) in Backlog and enter them. You can import with them empty)
- Columns imported into custom fields (columns that have values and the same names as custom fields you created beforehand)
- Columns kept at the end of the description (columns not in the table below whose values are kept in the description)
- Issues that will be adjusted on import, and what's adjusted (long titles and names shortened, start and due dates not set, long descriptions and comments split up; see the table below)
- Rows that won't be imported, and why (no subject, invalid created date, duplicate key, and so on)
- How people are matched (Backlog name → Tact user)

Names are compared ignoring spaces (full-width and half-width) at the start, at the end, and in between, and a matching user is chosen automatically. If several users have the same name, none is chosen. You can change the match for each person.

Different people with the same name in Backlog (such as people who share a full name) are told apart by the 「担当者ID」 (assignee ID) and 「登録者ID」 (reporter ID) columns in the CSV and shown on separate rows. The keys of the issues they appear in are listed under the name, so use them to choose the match (people with the same name aren't chosen automatically). Comment authors have no ID in the CSV, so they're told apart by name. Comments by a name that several people share are grouped in a row with only the name (where **Appears as** shows only comments). If you choose a user who isn't a member of the project, they're added to the project on import.

Check the contents and press **Import N issues** to write everything at once. If something fails partway, nothing is written. Import doesn't send notifications (in-app, Slack, or email) and doesn't record edit history.

### Try an import and redo it

If you look at the result and want to fix how fields are matched or which custom fields to create first, and then import again, press **Permanently delete all issues** under **Delete permanently** in the project settings. This deletes the issues, including deleted ones, with their comments, change history, and attachments. The project settings, members, and custom fields stay. You can import the same CSV again, and the issues get the same numbers. Statuses, issue types, categories, and milestones created by the import stay, and the next import uses the ones with the same names. To start over including the settings, use **Permanently delete project**, and then create a project with the same key again. Both are for admins only and can't be undone.

To remove issues one at a time, delete the issue, then press **Delete permanently** under **Deleted issues** in the issue list. Issues that are only deleted are treated as already imported, so an issue with the same key can't be imported.

On the Workers Free plan, an import goes over the CPU time limit for one request (10ms) ([CPU time and D1 reads](/en/reference/cpu-and-d1/#operations-over-10ms)). Going over it now and then is allowed, and we've confirmed that you can import 500 issues, the most that one import allows. If it fails with "Worker exceeded resource limits" (error 1102), check in the issue list whether the issues were imported. If they weren't, split the CSV and import again.

### Field mapping

| Backlog | Tact |
|---|---|
| 件名 (subject) | Title. If it's over 200 characters, it's shortened to 200 (the original subject is kept at the end of the description) |
| 詳細 (description) | Description. If it's over 50,000 characters with the migration info added, only what fits goes into the description, and the rest is split into comments (starting with `（詳細の続き 1/2）`, "rest of the description"; dated with the created date) |
| 種別 (issue type) | The issue type with the same name (created if there isn't one). Names of issue types, categories, milestones, and statuses can be up to 50 characters. A longer name is shortened to 50 characters, looked up by that name, and created with that name if there isn't one (the original name is kept at the end of the description) |
| カテゴリー (categories, multiple) | All the categories with the same names (created if there aren't any) |
| マイルストーン (milestone) | The milestone with the same name (created if there isn't one). If there are several, the first one is used. Release dates for new milestones are entered on the confirmation screen (empty means no date; dates of existing milestones don't change). Tact milestones have no start date, so Backlog milestone start dates aren't moved |
| 状態 (status) | The status with the same name. If there isn't one: 未対応 → Todo, 処理中 → In progress, 処理済み → In review, 完了 → Done. For any other status, a status with the same name is created (a project can have up to 16 statuses, and a CSV that would go over that when they're created can't be imported) |
| 優先度 (priority) | 高・中・低 → High, Medium, Low |
| 完了理由 (resolution) | The resolution with the same name |
| 担当者 (assignee) | The matched user |
| 登録者 (reporter), comment authors | The matched user. If there isn't one, "Unknown user" |
| 登録日 (created date), 更新日 (updated date) | Created and updated date and time |
| 開始日 (start date), 期限日 (due date) | Start date, due date. Values that can't be read as dates, and start dates after the due date, aren't set (the original values are kept at the end of the description) |
| 親課題キー (parent issue key) | Parent issue (see below) |
| コメント (comments) | Added oldest first, with the date and time of the Backlog comment. Comments over 20,000 characters are split into several comments starting with `（分けて登録したコメント 1/2）` ("comment split into parts") |

At the end of the description, after a horizontal rule, migration info is kept: the original key (`Backlog から移行: PROJ-12`, "migrated from Backlog"), plus the full original text of shortened titles and names, start and due dates that weren't set, the names of assignees that couldn't be matched, the second and later milestones, affected versions, estimated and actual hours that couldn't be read as numbers, the number of attachments, and so on. Estimated and actual hours go into the issue fields if they're numbers from 0 to 9999.99 with up to 2 decimal places. Columns not in the table above are also kept as "column name: value" if they have a value (except the ID columns, 共有 (shared), and 更新者 (updated by)). However, if a column name (ignoring spaces at the start and end) is the same as the name of a custom field you created beforehand, and that field is shown for the issue's type, the value goes into the issue's field and isn't kept in the description. Multi-select values are read as names separated by `,`, and dates in the form `2026/12/01`. Names that aren't among the options, values that can't be read as numbers (such as `1,000`), and values of fields not shown for the issue type don't go into the field and are kept at the end of the description. Issues of an issue type created by this import get only the fields that have no issue types selected. Import doesn't check that required fields are filled in. The names of these columns appear under **Columns imported into custom fields** and **Columns kept at the end of the description** on the confirmation screen (a column with values that don't fit appears under both). If a reporter or comment author couldn't be matched, the original name is kept at the start of the description (`（Backlog: Taro Yamada）`). The attachments themselves aren't in the CSV, so they can't be moved.

"Unknown user" is a special user that can't log in. It doesn't appear in the user list, in assignee or mention suggestions, or as a notification recipient.

### Reassign unknown users

When the person becomes a user after the import, press **Search** under **Reassign unknown users** in the project settings. A count appears for each original name kept in descriptions (the `（Backlog: Taro Yamada）` at the start, and the `担当者（Backlog）: Taro Yamada` line in the migration info, where 担当者 means assignee). Choose the user to reassign to and press **Reassign**. For that name, the reporter and comment authors, and the assignee of issues whose assignee is still empty, become the chosen user, and the original name at the start of descriptions and comments is removed (the migration info lines stay). Issues whose assignee was chosen after the import keep their assignee. The updated time doesn't change, and no notifications are sent (people watching the issue get an unread mark). Users who aren't members of the project are added to it.

Because it searches by name, if different people with the same name are imported as unknown users, they're grouped into one row and reassigned to the same user. Match people with the same name when you import ([Load the issue CSV](#load-the-issue-csv)).

### Backlog notation

In Backlog projects whose "text formatting rule" (テキスト整形のルール) in the project settings is Backlog notation (Backlog 記法), descriptions and comments are written in Backlog notation. Descriptions in Tact are Markdown, so if you choose **Backlog notation (convert to Markdown)** under **Description and comment format** on the confirmation screen, they're converted to Markdown on import. If the CSV has text that looks like Backlog notation (`''bold''`, `{code}`, `[[label>URL]]`, and so on), **Backlog notation (convert to Markdown)** is selected from the start, and the keys of the issues where it was found are shown. If the project used Markdown in Backlog, choose **Markdown (import as is)** instead.

| Backlog notation | After import |
|---|---|
| `* Heading` (the number of `*` is the level) | Heading |
| `- Item`, `+ Item` (nest with `--`, `++`) | Bulleted list, numbered list |
| `- [ ] Item`, `- [x] Item` | Checklist |
| `''bold''`, `'''italic'''`, `%%strikethrough%%` | Bold, italic, strikethrough |
| `&color(red) { text }` | Only the text (colors aren't supported) |
| `[[label>URL]]`, `[[label:URL]]` | Link |
| `[[PROJ-12]]` | Issue key (becomes a link) |
| `>quote`, `{quote}` … `{/quote}` | Quote |
| `{code}` … `{/code}`, `{code:java}` … `{/code}` | Code block |
| `\|Heading\|Heading\|h`, `\|a\|b\|` | Table. If there's no heading row, the first row becomes the heading |
| `&br;` | Line break (a space in headings and tables) |
| `#contents` | Removed (no table of contents is made) |
| `#image(…)`, `#thumbnail(…)`, `#attach(…)` | Text such as `（画像: <file name>）` (画像 means image), because attachments can't be moved |

Characters that are formatting in Markdown (`*`, `_`, `` ` ``, `~`, and `#` or `1.` at the start of a line) are imported so that they show as plain characters, as in Backlog. Links to Wiki pages (`[[page name]]`) are kept as written.

### Numbers and parent issues

Issues keep the number from their Backlog key (`PROJ-12` becomes #12). Numbers of issues deleted in Backlog are skipped. Only the following issues get numbers that continue from the highest number, in ascending order of their Backlog issue numbers. The confirmation screen shows which issue gets which number.

- An issue with the same number already exists in the project (including issues created before the import and deleted issues; numbers of permanently deleted issues become free)
- The key prefix is different from the project key (when importing from a Backlog project with a different key)

Issues created after the import continue from the highest number. Text such as `PROJ-12` in descriptions and comments isn't rewritten. As in Backlog, issue keys written in descriptions and comments link to the issue (only keys of projects you can see). A link first looks up the original keys of imported issues, in the project of the issue the text is in and in the project whose key is `PROJ`. So a key that points to an issue whose number changed (such as `PROJ-12` becoming #57) still opens that issue. Because of this, a different issue whose key is the same text as the original key (such as a #12 created earlier) doesn't open from that link. If you import into a project with a different key (such as `PROJ2`), the original key (`PROJ-12`) in descriptions in `PROJ2` becomes a link if there's a project with the key `PROJ`, and it opens the issue imported into `PROJ2` (`PROJ-12` in descriptions in `PROJ` opens the issue in `PROJ`). If there's no `PROJ`, it doesn't become a link, but you can open the issue with `/view/<original key>` or with the keyword in the issue list. You can also find imported issues by entering the original key (`PROJ-12`) as the keyword in the issue list.

If the parent issue is in the same CSV or was imported earlier, it becomes the parent. Subtasks in Tact go only one level deep, so if the issue that would be the parent is a subtask of another issue, no parent is set, and the original parent issue key is kept at the end of the description.

### Large projects

One import can have up to 500 issues, 5,000 comments, and a 10MB CSV. If you have more, filter the Backlog issue list, for example by a range of created dates, and split the CSV. Numbers stay as in Backlog, so the order you import in doesn't change them. When you import in parts, issues imported earlier can be parents, but issues imported later can't. So we recommend importing older issues (with smaller numbers) first. The same issue (same key) can't be imported twice.

### Dates and times

Dates and times in the CSV have no time zone, so they're read in the time zone of the browser of the person importing.

Backlog is a registered trademark of Nulab Inc.
