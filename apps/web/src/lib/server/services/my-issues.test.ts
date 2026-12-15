import type { Client, InArgs, InStatement } from '@libsql/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { issue as issueTable } from '../db/schema';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	recordStatements,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { createIssue, deleteIssue } from './issues';
import { ISSUE_PAGE_SIZE } from '#lib/pagination.ts';
import { listMyIssues } from './my-issues';
import { setProjectArchived } from './projects';
import { disableUser } from './users';

const sqlOf = (s: InStatement) => (typeof s === 'string' ? s : s.sql);

describe('listMyIssues', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, me: Actor, other: Actor;
	const as = (a: Actor) => ctxOf(base, a);
	const keys = async (a: Actor, filters: Parameters<typeof listMyIssues>[1] = {}) =>
		(await listMyIssues(as(a), filters)).issues.map((i) => `${i.projectKey}-${i.number}`);

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin');
		me = await seedUser(db, 'member', 'me');
		other = await seedUser(db, 'member', 'other');
		await seedProject(db, { key: 'ACME', members: [me, other] });
		await seedProject(db, { key: 'BETA', name: 'Beta', members: [me, other] });
		await seedProject(db, { key: 'GAMMA', members: [other] });
	});

	it('参加しているプロジェクトをまたいで、自分が担当している完了以外の課題を期限の近い順に返す', async () => {
		await createIssue(as(other), 'ACME', {
			title: 'A1',
			assigneeIds: [me.id],
			dueDate: '2026-12-20'
		});
		await createIssue(as(other), 'ACME', { title: 'A2', assigneeIds: [other.id] });
		await createIssue(as(other), 'BETA', { title: 'B1', assigneeIds: [other.id, me.id] });
		await createIssue(as(other), 'BETA', {
			title: 'B2',
			assigneeIds: [me.id],
			dueDate: '2026-12-01'
		});
		await createIssue(as(other), 'BETA', { title: 'B3', assigneeIds: [me.id], status: 'done' });
		await createIssue(as(other), 'BETA', { title: 'B4', assigneeIds: [me.id] });
		await deleteIssue(as(other), 'BETA', 4);

		const { issues, total } = await listMyIssues(as(me), {});
		expect(issues.map((i) => `${i.projectKey}-${i.number}`)).toEqual([
			'BETA-2',
			'ACME-1',
			'BETA-1'
		]);
		expect(total).toBe(3);
		expect(issues[0]).toMatchObject({
			projectName: 'Beta',
			title: 'B2',
			status: 'todo',
			statusName: '未着手'
		});
		expect(issues[2].assignees.map((u) => u.name)).toEqual(['other', 'me']);
	});

	it('ステータスは完了だけ・すべてにも切り替えられる', async () => {
		await createIssue(as(other), 'ACME', { title: 'A1', assigneeIds: [me.id] });
		await createIssue(as(other), 'ACME', { title: 'A2', assigneeIds: [me.id], status: 'done' });

		expect(await keys(me, { status: 'done' })).toEqual(['ACME-2']);
		expect((await keys(me, { status: 'all' })).sort()).toEqual(['ACME-1', 'ACME-2']);
	});

	it('登録した課題に切り替えられる', async () => {
		await createIssue(as(me), 'ACME', { title: 'A1', assigneeIds: [other.id] });
		await createIssue(as(other), 'ACME', { title: 'A2', assigneeIds: [me.id] });

		expect(await keys(me, { role: 'reporter' })).toEqual(['ACME-1']);
	});

	it('参加していないプロジェクトとアーカイブしたプロジェクトの課題は出さない', async () => {
		await createIssue(as(other), 'GAMMA', { title: 'G1' });
		// 担当のまま参加者から外れた場合
		await db
			.update(issueTable)
			.set({ assigneeIds: [me.id] })
			.where(eq(issueTable.title, 'G1'));
		await createIssue(as(other), 'BETA', { title: 'B1', assigneeIds: [me.id] });
		await setProjectArchived(as(admin), 'BETA', true);

		expect(await keys(me)).toEqual([]);
		// 管理者はすべてのプロジェクトが見られる
		await db
			.update(issueTable)
			.set({ assigneeIds: [admin.id] })
			.where(eq(issueTable.title, 'G1'));
		expect(await keys(admin)).toEqual(['GAMMA-1']);
	});

	it('ISSUE_PAGE_SIZE 件ずつのページと、条件に合う課題の総数を返す。ページをつなぐと全件が 1 回ずつ並ぶ', async () => {
		const count = ISSUE_PAGE_SIZE + 5;
		// 期限なし・更新日時が同じ課題が並んでも、ページの境目で重複・欠落しない
		for (let n = 0; n < count; n++) {
			await createIssue(as(other), n % 2 ? 'ACME' : 'BETA', {
				title: `T${n}`,
				assigneeIds: [me.id]
			});
		}
		await db.update(issueTable).set({ updatedAt: new Date('2026-11-01T00:00:00Z') });
		await createIssue(as(other), 'ACME', {
			title: 'mine-done',
			assigneeIds: [me.id],
			status: 'done'
		});

		const first = await listMyIssues(as(me), {}, 1);
		const second = await listMyIssues(as(me), {}, 2);
		expect(first.issues).toHaveLength(ISSUE_PAGE_SIZE);
		expect(second.issues).toHaveLength(5);
		expect(first.total).toBe(count);
		expect(second.total).toBe(count);
		const shown = [...first.issues, ...second.issues].map((i) => `${i.projectKey}-${i.number}`);
		expect(new Set(shown).size).toBe(count);
		expect((await listMyIssues(as(me), {}, 3)).issues).toEqual([]);
		// 最後のページを越えたページ（古いリンク）でも件数を返す（+page.server.ts が最後のページへ移す）
		expect((await listMyIssues(as(me), {}, 3)).total).toBe(count);
		expect((await listMyIssues(as(me), { status: 'done' })).total).toBe(1);
	});

	it('完了以外の 1 ページ目は 1 往復で読み、25 件に満たなければ件数の文を流さない', async () => {
		await createIssue(as(other), 'ACME', { title: 'A1', assigneeIds: [me.id] });
		const log = recordStatements(db);
		const before = roundTrips(db);
		const { issues, total } = await listMyIssues(as(me), {});
		expect(roundTrips(db) - before).toBe(1);
		expect(total).toBe(1);
		expect(issues).toHaveLength(1);
		expect(log.map(sqlOf).filter((s) => /count\(\*\)/.test(s))).toEqual([]);
	});

	/** listMyIssues が送った文のうち、課題の 1 ページを引く文の EXPLAIN QUERY PLAN と SQL */
	async function pagePlan(a: Actor, filters: Parameters<typeof listMyIssues>[1]) {
		const log = recordStatements(db);
		await listMyIssues(as(a), filters);
		const page = log.find((s) => /"page"\."number"/.test(sqlOf(s)));
		if (!page || typeof page === 'string') throw new Error('page statement not found');
		const client = (db as unknown as { $client: Client }).$client;
		const r = await client.execute({
			sql: `EXPLAIN QUERY PLAN ${page.sql}`,
			args: (page.args ?? []) as InArgs
		});
		return { sql: page.sql, details: r.rows.map((row) => String(row.detail)) };
	}

	it('完了以外のページの文は担当者の名前（json_each・user）とプロジェクトを引かず、issue_assignee から読む', async () => {
		await createIssue(as(other), 'ACME', { title: 'A1', assigneeIds: [me.id] });
		const assigned = await pagePlan(me, {});
		expect(assigned.sql).not.toContain('json_each');
		expect(assigned.sql).not.toContain('"user"');
		expect(assigned.sql).not.toContain('"project"."key"');
		expect(assigned.details).toContain(
			'SEARCH issue_assignee USING COVERING INDEX sqlite_autoindex_issue_assignee_1 (user_id=? AND done=?)'
		);
		const reported = await pagePlan(me, { role: 'reporter' });
		expect(reported.sql).not.toContain('json_each');
		expect(reported.details.some((d) => d.includes('issue_reporter_idx'))).toBe(true);
	});

	it('1 ページ分の課題を選んでから、ステータス・種別・マイルストーン・親を引く（条件に合う課題すべてでは引かない）', async () => {
		await createIssue(as(other), 'ACME', { title: 'A1', assigneeIds: [me.id] });
		for (const filters of [
			{},
			{ status: 'done' },
			{ status: 'all' },
			{ role: 'reporter' }
		] as const) {
			const { details, sql } = await pagePlan(me, filters);
			// LIMIT のある副問い合わせ（1 ページ分）を先に作り、その行にだけ join する
			const page = details.findIndex((d) => /^(CO-ROUTINE|MATERIALIZE) page$/.test(d));
			expect(page, JSON.stringify(details)).toBeGreaterThanOrEqual(0);
			const joins = details.filter((d) =>
				/SEARCH (parent|issue_type|milestone|issue_status) /.test(d)
			);
			expect(joins).toHaveLength(4);
			for (const j of joins) expect(details.indexOf(j)).toBeGreaterThan(page);
			// ID だけを選んで課題を引き直さない（課題の表を 1 ページ分の ID で読み直さない）
			expect(sql).not.toMatch(/"issue"\."id" in \(select/);
		}
	});

	it('25 件ちょうどのときは件数を数えて 25 を返す（2 往復）', async () => {
		for (let n = 0; n < ISSUE_PAGE_SIZE; n++)
			await createIssue(as(other), 'ACME', { title: `T${n}`, assigneeIds: [me.id] });
		const before = roundTrips(db);
		const { issues, total } = await listMyIssues(as(me), {});
		expect(roundTrips(db) - before).toBe(2);
		expect(issues).toHaveLength(ISSUE_PAGE_SIZE);
		expect(total).toBe(ISSUE_PAGE_SIZE);
	});

	it('2 ページ目は件数も最初の往復で読む（1 往復）', async () => {
		for (let n = 0; n < ISSUE_PAGE_SIZE + 1; n++)
			await createIssue(as(other), 'ACME', { title: `T${n}`, assigneeIds: [me.id] });
		const before = roundTrips(db);
		const { issues, total } = await listMyIssues(as(me), {}, 2);
		expect(roundTrips(db) - before).toBe(1);
		expect(issues).toHaveLength(1);
		expect(total).toBe(ISSUE_PAGE_SIZE + 1);
	});

	it('無効にした担当者の名前も出す（追加の 1 往復）', async () => {
		await createIssue(as(other), 'ACME', { title: 'A1', assigneeIds: [other.id, me.id] });
		await disableUser(as(admin), other.id);
		const before = roundTrips(db);
		const { issues } = await listMyIssues(as(me), {});
		expect(roundTrips(db) - before).toBe(2);
		expect(issues[0].assignees.map((u) => u.name)).toEqual(['other', 'me']);
	});

	it('登録した課題でも担当者の名前とプロジェクトの名前が付く（担当者の順を保つ）', async () => {
		await createIssue(as(me), 'BETA', { title: 'B1', assigneeIds: [other.id, me.id] });
		const { issues } = await listMyIssues(as(me), { role: 'reporter' });
		expect(issues[0]).toMatchObject({
			projectKey: 'BETA',
			projectName: 'Beta',
			assignees: [
				{ name: 'other', image: null },
				{ name: 'me', image: null }
			]
		});
	});

	it('完了・すべてでも担当者・プロジェクトの名前は一覧から付く', async () => {
		await createIssue(as(other), 'BETA', {
			title: 'B1',
			assigneeIds: [other.id, me.id],
			status: 'done'
		});
		for (const status of ['done', 'all'] as const) {
			const { issues } = await listMyIssues(as(me), { status });
			expect(issues[0]).toMatchObject({
				projectName: 'Beta',
				assignees: [
					{ name: 'other', image: null },
					{ name: 'me', image: null }
				],
				statusName: '完了'
			});
		}
	});
});
