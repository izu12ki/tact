import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { uuidv7 } from 'uuidv7';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../authz';
import type { DB } from '../db';
import {
	attachment,
	category,
	comment,
	invitation,
	invitationProject,
	issue,
	issueChange,
	issueType,
	notification,
	project,
	projectAssignable,
	projectIssueCount,
	projectMember,
	projectTeam,
	userUnread,
	watch,
	webhook
} from '../db/schema';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	recordStatements,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { addComment } from './comments';
import { createCustomField, listCustomFields } from './custom-fields';
import { createInvitation } from './invitations';
import { createCategory, createMilestone } from './issue-fields';
import { createIssue, deleteIssue, updateIssue } from './issues';
import { setProjectIconImage } from './project-icons';
import { createProject, setProjectArchived } from './projects';
import { purgeAllIssues, purgeDeletedIssues, purgeProject } from './purge';
import { addProjectTeam, createTeam } from './teams';
import { createWebhook } from './webhooks';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('purge', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, other: Actor;
	let acmeId: string;
	const as = (a: Actor) => ctxOf(base, a);
	const objects = () => (base.bucket as unknown as { objects: Map<string, Blob> }).objects;
	const settle = () => Promise.all(base.pending);

	const idOf = async (projectId: string, number: number) =>
		(
			await db
				.select({ id: issue.id })
				.from(issue)
				.where(and(eq(issue.projectId, projectId), eq(issue.number, number)))
		)[0].id;

	/** 課題に添付を付ける（行と R2 の中身）。issueId が null なら起票前の仮置き */
	const attach = async (projectId: string, issueId: string | null) => {
		const id = uuidv7();
		const r2Key = `${projectId}/${id}`;
		await db.insert(attachment).values({
			id,
			projectId,
			issueId,
			uploaderId: member.id,
			filename: 'a.txt',
			contentType: 'text/plain',
			size: 1,
			r2Key
		});
		await base.bucket.put(r2Key, new Blob(['a']), { httpMetadata: { contentType: 'text/plain' } });
		return r2Key;
	};

	/** other が課題の未読の通知と未読のウォッチを 1 件ずつ持つ */
	const unreadFor = async (issueId: string) => {
		await db.insert(notification).values({
			id: uuidv7(),
			userId: other.id,
			actorId: member.id,
			issueId,
			type: 'assigned'
		});
		await db.insert(watch).values({ userId: other.id, issueId, unread: true });
	};
	const unreadOf = async (userId: string) => {
		const [row] = await db
			.select({ notifications: userUnread.notifications, watching: userUnread.watching })
			.from(userUnread)
			.where(eq(userUnread.userId, userId));
		return row;
	};
	const count = async (table: SQLiteTable, where?: SQL) =>
		(
			await db
				.select({ n: sql<number>`count(*)` })
				.from(table)
				.where(where)
		)[0].n;

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin');
		member = await seedUser(db, 'member');
		other = await seedUser(db, 'member', 'other');
		({ id: acmeId } = await seedProject(db, { key: 'ACME', members: [member, other] }));
	});

	it('管理者以外は 3 つとも forbidden', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await deleteIssue(as(member), 'ACME', 1);
		await expect(purgeDeletedIssues(as(member), 'ACME', 1)).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(purgeAllIssues(as(member), 'ACME', 'ACME')).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(purgeProject(as(member), 'ACME', 'ACME')).rejects.toMatchObject({
			code: 'forbidden'
		});
		expect(await count(issue)).toBe(1);
	});

	it('キーが違うと消さない', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await expect(purgeAllIssues(as(admin), 'ACME', 'acme')).rejects.toMatchObject({
			code: 'validation'
		});
		await expect(purgeProject(as(admin), 'ACME', 'WRONG')).rejects.toMatchObject({
			code: 'validation'
		});
		await expect(purgeProject(as(admin), 'ACME', '')).rejects.toMatchObject({
			code: 'validation'
		});
		expect(await count(issue)).toBe(1);
		expect(await count(project)).toBe(1);
	});

	it('削除した課題を 1 件消すと、その中身と R2 の添付も消える', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await createIssue(as(member), 'ACME', { title: 'B' });
		const id1 = await idOf(acmeId, 1);
		await addComment(as(member), 'ACME', 1, { body: 'c' });
		await updateIssue(as(member), 'ACME', 1, { title: 'A2' });
		const key1 = await attach(acmeId, id1);
		const key2 = await attach(acmeId, await idOf(acmeId, 2));
		await unreadFor(id1);
		await deleteIssue(as(member), 'ACME', 1);

		expect(await purgeDeletedIssues(as(admin), 'ACME', 1)).toEqual({ count: 1 });
		await settle();
		expect(await count(issue, eq(issue.id, id1))).toBe(0);
		expect(await count(comment, eq(comment.issueId, id1))).toBe(0);
		expect(await count(issueChange, eq(issueChange.issueId, id1))).toBe(0);
		expect(await count(attachment, eq(attachment.issueId, id1))).toBe(0);
		expect(await count(watch, eq(watch.issueId, id1))).toBe(0);
		expect(await count(notification, eq(notification.issueId, id1))).toBe(0);
		expect(objects().has(key1)).toBe(false);
		expect(objects().has(key2)).toBe(true);
		expect(await count(issue, eq(issue.projectId, acmeId))).toBe(1);
	});

	it('生きている課題・無い番号では消さず、0 件を返す（ほかの管理者が先に消したときもエラーにしない）', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await createIssue(as(member), 'ACME', { title: 'B' });
		await deleteIssue(as(member), 'ACME', 2);
		expect(await purgeDeletedIssues(as(admin), 'ACME', 1)).toEqual({ count: 0 });
		expect(await purgeDeletedIssues(as(admin), 'ACME', 99)).toEqual({ count: 0 });
		expect(await purgeDeletedIssues(as(admin), 'ACME', 2)).toEqual({ count: 1 });
		expect(await purgeDeletedIssues(as(admin), 'ACME', 2)).toEqual({ count: 0 });
		expect(await count(issue)).toBe(1);
	});

	it('番号が正の整数でなければ validation', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await deleteIssue(as(member), 'ACME', 1);
		for (const n of [NaN, 0, -1, 1.5, Infinity]) {
			await expect(purgeDeletedIssues(as(admin), 'ACME', n)).rejects.toMatchObject({
				code: 'validation'
			});
		}
		expect(await count(issue)).toBe(1);
	});

	it('親と子を一緒に消すとき、子の親を書き換えない（消す行への余計な書き込みとウォッチの未読をなくす）', async () => {
		await createIssue(as(member), 'ACME', { title: '親' });
		await createIssue(as(member), 'ACME', { title: '子', parentNumber: 1 });
		await db.insert(watch).values({ userId: other.id, issueId: await idOf(acmeId, 2) });
		await db.run(sql`CREATE TEMP TABLE parent_cleared (id TEXT)`);
		await db.run(
			sql.raw(`CREATE TEMP TRIGGER log_parent_cleared AFTER UPDATE OF parent_id ON main.issue
				BEGIN INSERT INTO parent_cleared VALUES (new.id); END`)
		);
		expect(await purgeAllIssues(as(admin), 'ACME', 'ACME')).toEqual({ count: 2 });
		expect(await db.all(sql`SELECT id FROM parent_cleared`)).toEqual([]);
		expect((await unreadOf(other.id))?.watching ?? 0).toBe(0);
	});

	it("'all' は削除した課題だけ消す", async () => {
		for (const t of ['A', 'B', 'C']) await createIssue(as(member), 'ACME', { title: t });
		await deleteIssue(as(member), 'ACME', 1);
		await deleteIssue(as(member), 'ACME', 3);
		expect(await purgeDeletedIssues(as(admin), 'ACME', 'all')).toEqual({ count: 2 });
		expect((await db.select({ n: issue.number }).from(issue)).map((r) => r.n)).toEqual([2]);
		expect(await purgeDeletedIssues(as(admin), 'ACME', 'all')).toEqual({ count: 0 });
	});

	it('課題をすべて消すと設定は残り、番号は 1 から', async () => {
		await createCategory(as(admin), 'ACME', { name: 'カテゴリー' });
		await createCustomField(as(admin), 'ACME', { name: '属性', type: 'text' });
		await createWebhook(as(admin), 'ACME', {
			name: '受け口',
			url: 'https://hooks.example.com/a',
			events: ['created']
		});
		for (const t of ['A', 'B', 'C']) await createIssue(as(member), 'ACME', { title: t });
		await deleteIssue(as(member), 'ACME', 2);
		const temp = await attach(acmeId, null);
		await settle();
		base.fetched.length = 0;

		expect(await purgeAllIssues(as(admin), 'ACME', 'ACME')).toEqual({ count: 3 });
		await settle();
		expect(await count(issue)).toBe(0);
		expect(await count(category, eq(category.projectId, acmeId))).toBe(1);
		expect(await listCustomFields(as(admin), 'ACME')).toHaveLength(1);
		expect(await count(webhook, eq(webhook.projectId, acmeId))).toBe(1);
		expect(await count(projectMember, eq(projectMember.projectId, acmeId))).toBe(2);
		expect(base.fetched).toEqual([]);
		const counts = await db
			.select({ n: projectIssueCount.n })
			.from(projectIssueCount)
			.where(eq(projectIssueCount.projectId, acmeId));
		expect(counts.every((c) => c.n === 0)).toBe(true);
		expect(await count(attachment, isNull(attachment.issueId))).toBe(1);
		expect(objects().has(temp)).toBe(true);
		expect(await createIssue(as(member), 'ACME', { title: 'new' })).toEqual({ number: 1 });
	});

	it('未読数が消した分だけ減る', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await unreadFor(await idOf(acmeId, 1));
		expect(await unreadOf(other.id)).toEqual({ notifications: 1, watching: 1 });
		await purgeAllIssues(as(admin), 'ACME', 'ACME');
		expect(await unreadOf(other.id)).toEqual({ notifications: 0, watching: 0 });
	});

	it('ほかのプロジェクトは残る', async () => {
		const { id: otherProjectId } = await seedProject(db, {
			key: 'OTHER',
			members: [member, other]
		});
		await createIssue(as(member), 'ACME', { title: 'A' });
		await createIssue(as(member), 'OTHER', { title: 'B' });
		await unreadFor(await idOf(acmeId, 1));
		const otherIssue = await idOf(otherProjectId, 1);
		await unreadFor(otherIssue);
		await purgeProject(as(admin), 'ACME', 'ACME');
		expect(await count(issue, eq(issue.id, otherIssue))).toBe(1);
		expect(await count(notification, eq(notification.issueId, otherIssue))).toBe(1);
		expect(await count(watch, eq(watch.issueId, otherIssue))).toBe(1);
		expect(await unreadOf(other.id)).toEqual({ notifications: 1, watching: 1 });
		expect(await count(projectMember, eq(projectMember.projectId, otherProjectId))).toBe(2);
	});

	it('プロジェクトを消すと中身もキーも消え、同じキーで作り直せる', async () => {
		await createCategory(as(admin), 'ACME', { name: 'カテゴリー' });
		await createMilestone(as(admin), 'ACME', { name: 'v1' });
		await createWebhook(as(admin), 'ACME', {
			name: '受け口',
			url: 'https://hooks.example.com/a',
			events: ['created']
		});
		const { id: teamId } = await createTeam(as(admin), { name: 'チーム' });
		await addProjectTeam(as(admin), 'ACME', teamId);
		await createInvitation(
			as(admin),
			{ email: 'new@example.com', role: 'guest', projectIds: [acmeId] },
			{ sendMail: false }
		);
		await createIssue(as(member), 'ACME', { title: 'A', assigneeIds: [other.id] });
		await addComment(as(member), 'ACME', 1, { body: 'c' });
		const issueKey = await attach(acmeId, await idOf(acmeId, 1));
		const temp = await attach(acmeId, null);
		await setProjectIconImage(
			as(admin),
			'ACME',
			new File([PNG], 'icon.png', { type: 'image/png' })
		);
		const [{ iconImageId }] = await db
			.select({ iconImageId: project.iconImageId })
			.from(project)
			.where(eq(project.id, acmeId));
		await db.insert(notification).values({
			id: uuidv7(),
			userId: other.id,
			actorId: member.id,
			projectId: acmeId,
			type: 'bulk_updated',
			count: 2
		});
		await setProjectArchived(as(admin), 'ACME', true);
		await settle();
		expect(objects().has(`project-icon/${iconImageId}`)).toBe(true);

		await purgeProject(as(admin), 'ACME', 'ACME');
		await settle();
		for (const [name, n] of [
			['project', await count(project, eq(project.id, acmeId))],
			['issue', await count(issue)],
			['comment', await count(comment)],
			['notification', await count(notification)],
			['project_member', await count(projectMember, eq(projectMember.projectId, acmeId))],
			[
				'project_assignable',
				await count(projectAssignable, eq(projectAssignable.projectId, acmeId))
			],
			[
				'project_issue_count',
				await count(projectIssueCount, eq(projectIssueCount.projectId, acmeId))
			],
			['issue_type', await count(issueType, eq(issueType.projectId, acmeId))],
			['category', await count(category, eq(category.projectId, acmeId))],
			['webhook', await count(webhook, eq(webhook.projectId, acmeId))],
			['project_team', await count(projectTeam, eq(projectTeam.projectId, acmeId))],
			[
				'invitation_project',
				await count(invitationProject, eq(invitationProject.projectId, acmeId))
			],
			['attachment', await count(attachment)]
		] as const)
			expect(n, name).toBe(0);
		expect(await unreadOf(other.id)).toEqual({ notifications: 0, watching: 0 });
		expect(objects().has(issueKey)).toBe(false);
		expect(objects().has(temp)).toBe(false);
		expect(objects().has(`project-icon/${iconImageId}`)).toBe(false);
		expect(await count(invitation)).toBe(1);
		await expect(
			createProject(as(admin), { key: 'ACME', name: 'Acme', description: '' })
		).resolves.toEqual({ key: 'ACME' });
	});

	// 参加者の行の削除で走るトリガー（unread_member_removed）が、消す前の通知を既読に書き換えないように
	it('プロジェクト宛ての通知は、プロジェクトより先に消す', async () => {
		const log = recordStatements(db);
		await purgeProject(as(admin), 'ACME', 'ACME');
		const sqls = log.map((s) => (typeof s === 'string' ? s : s.sql));
		const byProject = sqls.findIndex((s) =>
			/^delete from "notification" where "notification"."project_id" = \?/.test(s)
		);
		const projectDelete = sqls.findIndex((s) => /^delete from "project"/.test(s));
		expect(byProject).toBeGreaterThanOrEqual(0);
		expect(byProject).toBeLessThan(projectDelete);
	});

	it('書き込みは 1 往復（プロジェクトの読み取りを除く）', async () => {
		await createIssue(as(member), 'ACME', { title: 'A' });
		await deleteIssue(as(member), 'ACME', 1);
		let before = roundTrips(db);
		await purgeDeletedIssues(as(admin), 'ACME', 'all');
		expect(roundTrips(db) - before).toBe(2);
		await createIssue(as(member), 'ACME', { title: 'B' });
		before = roundTrips(db);
		await purgeAllIssues(as(admin), 'ACME', 'ACME');
		expect(roundTrips(db) - before).toBe(2);
		before = roundTrips(db);
		await purgeProject(as(admin), 'ACME', 'ACME');
		expect(roundTrips(db) - before).toBe(2);
		expect(await count(project, eq(project.key, 'ACME'))).toBe(0);
	});
});
