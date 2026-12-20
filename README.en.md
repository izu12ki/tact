# Tact

[日本語](README.md) | English

A self-hosted project management tool where development agencies and their clients (as guests) share issues. You can migrate from Backlog by importing its issues and comments from CSV, and about 120 people can use it for a year on the Cloudflare Workers Free plan (it runs on Workers and D1).

- Issues (keys, statuses, issue types, priorities, multiple assignees, start and due dates, estimated and actual hours, categories, milestones, one level of subtasks, custom fields), filters (multiple choices, reporter, due date) and edit history
- Bulk edit from the issue list (change the status, assignees, milestone and more of up to 500 matching issues at once, and add the same comment to each)
- Export the issue list as CSV (same columns as Backlog's issue CSV; admins and members)
- Board and timeline (a Gantt chart; drag bars to change dates)
- WYSIWYG Markdown editor (tables, pasting files, `@` mentions, automatic links for issue keys like `PROJ-12`) and attachments
- Emoji reactions on comments (custom emoji too)
- Notifications for assignments, status changes, comments and mentions (in the app and as Slack DMs; assignments and mentions also by email)
- Invite clients as guests who see only the projects they belong to. Invite people who only need to look as viewers (no creating, editing or commenting)
- Group users into teams and add a whole team to a project (adding people to or removing them from the team changes the project members; people added individually stay)
- REST API and a Skill for AI agents
- Webhooks per project (sends issue creation, updates, comments and deletion as signed JSON)
- English and Japanese screens (they follow the browser's language, and each person can change it in their account settings)

**You need a Cloudflare account. Tact runs on the Workers Free plan.** The free plan supports about 120 people for a year. Beyond that, the Workers Paid plan covers up to about 960 people for $5 a month ([estimate](https://tact-docs.hirano-i.workers.dev/en/guides/workers-plan/)). See the [documentation](https://tact-docs.hirano-i.workers.dev/en/) for the setup steps (source in `apps/docs`).

![Switching from the issue list to the board and the timeline, then showing the timeline by week](apps/docs/public/screens/overview.gif)

The recordings in this README show the Japanese screens.

## Demo

See the real screens at [https://tact.hirano-i.workers.dev](https://tact.hirano-i.workers.dev). All projects, members and issues are fictional.

- Email: `demo@example.com`
- Password: `pm-demo-2026`

> [!NOTE]
> The demo account is view-only (viewer role). You can't create or edit issues, change statuses, comment or react, attach files, or drag on the board and timeline. See the recordings below for those (described on the [demo page of the documentation](https://tact-docs.hirano-i.workers.dev/en/guides/demo/)).

<details>
<summary>Recordings of operations you can't try in the demo</summary>

**Creating an issue** (client guests can create issues too)

![From New issue, set the issue type to Bug, enter a title, description, priority and assignee, and create the issue](apps/docs/public/screens/create-issue.gif)

**Markdown editor** (WYSIWYG: typing `##` or `**` turns into a heading or bold on the spot, and you can also edit the Markdown source)

![Writing a heading, bold text, a list, code and a mention in a comment, switching to the Markdown source view, then posting](apps/docs/public/screens/editor.gif)

**Changing the status on the board**

![Dragging a card from the In progress column to the In review column on the board](apps/docs/public/screens/board-drag.gif)

**Changing dates on the timeline**

![Dragging the right end of a bar on the timeline to extend the due date by two days](apps/docs/public/screens/timeline-drag.gif)

**Comments, mentions and reactions**

![Reacting to a comment with an emoji and posting a comment with a mention](apps/docs/public/screens/comment-reaction.gif)

**Attaching files**

![Attaching an image in the comment box and posting a comment with the image in it](apps/docs/public/screens/attach-image.gif)

**Adding a subtask**

![Creating a subtask from Add subtask on the issue page, and seeing it appear in the parent issue's list of subtasks](apps/docs/public/screens/add-subtask.gif)

</details>

## Development

```bash
mise install && pnpm install
pnpm docs:dev   # documentation
pnpm dev        # app (first prepare .dev.vars and run pnpm db:migrate:local in apps/web)
```

See [CONTRIBUTING.en.md](CONTRIBUTING.en.md) for how to send issues and pull requests. Don't report vulnerabilities in public issues; follow [SECURITY.en.md](SECURITY.en.md).

## External API and AI agents

With the REST API (`/api/v1`), you can create issues in bulk, build schedules, update issues in bulk, and read and post comments. A Skill for AI agents is included. It uses the [Agent Skills](https://agentskills.io) format, so it works with agents that support it, such as Claude Code, Codex, Cursor, Gemini CLI and GitHub Copilot. See [`skills/tact/reference.md`](skills/tact/reference.md) for endpoints and fields (the Skill and the API's messages are in Japanese).

1. Create an API key in the **API keys** card of your account settings (anyone except viewers can create one; a key acts with the permissions of the person who created it). The key is shown only once, right after you create it.
2. Install the Skill. You choose the agents to install it for interactively (or pass them, like `-a codex`).

   ```bash
   npx skills add izu12ki/tact -g
   ```

   To install it by hand, copy `skills/tact` into your agent's skills directory (`~/.claude/skills/` for Claude Code, `~/.agents/skills/` for Codex).

3. Set the environment variables.

   ```bash
   export PM_API_URL="https://<your deployed URL>"
   export PM_API_KEY="pm_..."
   ```

Ask your agent something like "Add this schedule to the project", and the Skill confirms the list with you before creating the issues in bulk. For agents that don't support Skills, ask them to read `skills/tact/SKILL.md` before starting.

## License

MIT
