import type { Client, InArgs } from '@libsql/client';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BacklogIssueRow } from '#lib/backlog-issues.ts';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { comment, issue, issueAssignee, projectMember, user } from '../db/schema';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	recordStatements,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { importIssues, planIssueImport } from './issue-import';
import { setProjectArchived } from './projects';
import { listUnknownAuthors, reassignUnknownAuthor } from './unknown-users';
import { UNKNOWN_USER_ID } from './users';

let n = 0;
function row(over: Partial<BacklogIssueRow> = {}): BacklogIssueRow {
	n += 1;
	return {
		rowNumber: n + 1,
		key: `DEMO-${n}`,
		keyId: n,
		type: '',
		categories: [],
		milestones: [],
		version: '',
		title: `課題 ${n}`,
		description: `本文 ${n}`,
		status: '未対応',
		priority: '中',
		resolution: '',
		assignee: '',
		assigneeId: '',
		reporter: '',
		reporterId: '',
		parentKey: '',
		createdAt: new Date(2024, 0, 1, 9, 0).getTime(),
		updatedAt: null,
		startDate: '',
		dueDate: '',
		estimatedHours: '',
		actualHours: '',
		attachments: 0,
		extra: [],
		comments: [],
		...over
	};
}

describe('unknown-users', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, outsider: Actor;
	let projectId: string;
	const as = (a: Actor) => ctxOf(base, a);

	/** key のプロジェクトに、誰とも対応付けずに取り込む */
	async function importUnmapped(key: string, rows: BacklogIssueRow[]) {
		const plan = await planIssueImport(as(admin), key, { rows });
		await importIssues(as(admin), key, {
			rows,
			people: plan.people.map((p) => ({ key: p.key, userId: null }))
		});
	}
	const issueByKey = async (backlogKey: string) =>
		(await db.select().from(issue).where(eq(issue.backlogKey, backlogKey)))[0];
	const commentsOf = async (issueId: string) =>
		db.select().from(comment).where(eq(comment.issueId, issueId)).orderBy(comment.createdAt);

	beforeEach(async () => {
		n = 0;
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin', '管理者');
		member = await seedUser(db, 'member', '鈴木 花子');
		outsider = await seedUser(db, 'member', '山田 太郎');
		({ id: projectId } = await seedProject(db, { key: 'DEMO', members: [member] }));
		await importUnmapped('DEMO', [
			row({
				reporter: '山田 太郎',
				comments: [
					{ at: new Date(2024, 0, 2).getTime(), author: '山田 太郎', body: 'コメント 1' },
					{ at: new Date(2024, 0, 3).getTime(), author: '架空 小林', body: 'コメント 2' }
				]
			}),
			row({ reporter: '山田 太郎', assignee: '山田 太郎' }),
			row({ reporter: '架空 小林', description: '' }),
			// 担当者だけ。名前が前方で重なる別の人（山田）は分ける
			row({ assignee: '山田 太郎' }),
			row({ assignee: '山田' })
		]);
	});

	it('管理者以外は forbidden', async () => {
		await expect(listUnknownAuthors(as(member), 'DEMO')).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(
			reassignUnknownAuthor(as(member), 'DEMO', { name: '山田 太郎', userId: member.id })
		).rejects.toMatchObject({ code: 'forbidden' });
	});

	it('不明なユーザーにした登録者・投稿者の元の名前と件数を、名前順に返す（プロジェクトの確認と 1 回の batch）', async () => {
		const before = roundTrips(db);
		const r = await listUnknownAuthors(as(admin), 'DEMO');
		expect(roundTrips(db) - before).toBe(2);
		expect(r.authors).toEqual([
			{ name: '架空 小林', issues: 1, assigned: 0, comments: 1 },
			{ name: '山田', issues: 0, assigned: 1, comments: 0 },
			{ name: '山田 太郎', issues: 2, assigned: 2, comments: 1 }
		]);
		// 付け替え先の候補は有効なユーザー（不明なユーザーは除く）
		expect(r.users.map((u) => u.id).sort()).toEqual([admin.id, member.id, outsider.id].sort());
	});

	it('付け替えると、登録者・投稿者が本人になり、先頭の元の名前が消え、参加していなければ参加させる（更新日時は変えない）', async () => {
		const before = await issueByKey('DEMO-1');
		const [beforeComment] = await commentsOf(before.id);
		const beforeAssigned = await issueByKey('DEMO-2');
		// 取り込んだ後に担当者を選んだ課題は変えない
		await db
			.update(issue)
			.set({ assigneeIds: [member.id] })
			.where(eq(issue.backlogKey, 'DEMO-4'));
		const result = await reassignUnknownAuthor(as(admin), 'DEMO', {
			name: '山田 太郎',
			userId: outsider.id
		});
		expect(result).toEqual({ issues: 2, assigned: 1, comments: 1 });
		const d2 = await issueByKey('DEMO-2');
		expect(d2.assigneeIds).toEqual([outsider.id]);
		expect(d2.updatedAt).toEqual(beforeAssigned.updatedAt);
		// 移行情報の行は残す
		expect(d2.description).toContain('- 担当者（Backlog）: 山田 太郎');
		const mine = await db.select().from(issueAssignee).where(eq(issueAssignee.userId, outsider.id));
		expect(mine.map((r) => r.issueId)).toEqual([d2.id]);
		expect((await issueByKey('DEMO-4')).assigneeIds).toEqual([member.id]);
		expect((await issueByKey('DEMO-5')).assigneeIds).toEqual([]);
		const d1 = await issueByKey('DEMO-1');
		expect(d1.reporterId).toBe(outsider.id);
		expect(d1.description.startsWith('本文 1\n\n---\n\n- Backlog から移行: DEMO-1')).toBe(true);
		expect((await issueByKey('DEMO-2')).reporterId).toBe(outsider.id);
		// ほかの名前はそのまま
		const d3 = await issueByKey('DEMO-3');
		expect(d3.reporterId).toBe(UNKNOWN_USER_ID);
		expect(d3.description.startsWith('（Backlog: 架空 小林）\n\n')).toBe(true);
		expect(d1.updatedAt).toEqual(before.updatedAt);
		const [c1, c2] = await commentsOf(d1.id);
		expect(c1.updatedAt).toEqual(beforeComment.updatedAt);
		expect(c1).toMatchObject({ authorId: outsider.id, body: 'コメント 1' });
		expect(c2).toMatchObject({
			authorId: UNKNOWN_USER_ID,
			body: '（Backlog: 架空 小林）\n\nコメント 2'
		});
		const joined = await db
			.select()
			.from(projectMember)
			.where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, outsider.id)));
		expect(joined).toHaveLength(1);
		expect((await listUnknownAuthors(as(admin), 'DEMO')).authors).toEqual([
			{ name: '架空 小林', issues: 1, assigned: 0, comments: 1 },
			{ name: '山田', issues: 0, assigned: 1, comments: 0 }
		]);
	});

	it('ほかのプロジェクトの不明なユーザーは付け替えない', async () => {
		await seedProject(db, { key: 'OTHER' });
		n = 100;
		await importUnmapped('OTHER', [
			row({ key: 'OTHER-1', reporter: '山田 太郎', assignee: '山田 太郎' })
		]);
		await reassignUnknownAuthor(as(admin), 'DEMO', { name: '山田 太郎', userId: member.id });
		expect(await issueByKey('OTHER-1')).toMatchObject({
			reporterId: UNKNOWN_USER_ID,
			assigneeIds: []
		});
	});

	it('付け替え先は有効なユーザーだけ（無効・不明なユーザー・いない ID は validation）', async () => {
		const disabled = await seedUser(db, 'member', '無効');
		await db.update(user).set({ disabledAt: new Date() }).where(eq(user.id, disabled.id));
		for (const userId of [disabled.id, UNKNOWN_USER_ID, 'nope']) {
			await expect(
				reassignUnknownAuthor(as(admin), 'DEMO', { name: '山田 太郎', userId })
			).rejects.toMatchObject({ code: 'validation' });
		}
		expect((await issueByKey('DEMO-1')).reporterId).toBe(UNKNOWN_USER_ID);
	});

	it('アーカイブしたプロジェクトでは付け替えない', async () => {
		await setProjectArchived(as(admin), 'DEMO', true);
		await expect(
			reassignUnknownAuthor(as(admin), 'DEMO', { name: '山田 太郎', userId: member.id })
		).rejects.toMatchObject({ code: 'conflict' });
	});

	it('付け替えは 3 往復（プロジェクト・ユーザーの確認と、1 回の batch）', async () => {
		const before = roundTrips(db);
		await reassignUnknownAuthor(as(admin), 'DEMO', { name: '山田 太郎', userId: member.id });
		expect(roundTrips(db) - before).toBe(3);
	});

	it('課題・コメントの表を全部読まない（プロジェクトの課題の索引で引く）', async () => {
		const log = recordStatements(db);
		await listUnknownAuthors(as(admin), 'DEMO');
		await reassignUnknownAuthor(as(admin), 'DEMO', { name: '山田 太郎', userId: member.id });
		const client = (db as unknown as { $client: Client }).$client;
		let checked = 0;
		for (const st of log) {
			const { sql: text, args } = typeof st === 'string' ? { sql: st, args: [] } : st;
			if (!/^(select|update)/i.test(text) || !/"(issue|comment)"/.test(text)) continue;
			checked++;
			const plan = await client.execute({
				sql: `EXPLAIN QUERY PLAN ${text}`,
				args: args as InArgs
			});
			const detail = plan.rows.map((r) => String(r.detail)).join('\n');
			expect(detail, text).not.toMatch(/SCAN (issue|comment)\b/);
		}
		expect(checked).toBeGreaterThanOrEqual(6);
	});
});
