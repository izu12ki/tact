import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { issue } from '../db/schema';
import type { Client, InArgs } from '@libsql/client';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	recordStatements,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { findIssueByKey } from './issue-lookup';
import { createIssue } from './issues';

describe('findIssueByKey', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, outsider: Actor;
	const as = (a: Actor) => ctxOf(base, a);

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin');
		member = await seedUser(db, 'member');
		outsider = await seedUser(db, 'member', 'outsider');
		await seedProject(db, { key: 'ACME', members: [member] });
		await seedProject(db, { key: 'NEW', members: [member] });
		for (const title of ['1', '2', '3']) await createIssue(as(admin), 'ACME', { title });
		await createIssue(as(admin), 'NEW', { title: 'Backlog の OLD-7' });
		// NEW-1 は Backlog の OLD-7、ACME-2 は Backlog の ACME-3 を取り込んだもの（番号がずれた）
		const [newIssue] = await db.select().from(issue).where(eq(issue.title, 'Backlog の OLD-7'));
		await db.update(issue).set({ backlogKey: 'OLD-7' }).where(eq(issue.id, newIssue.id));
		await db.update(issue).set({ backlogKey: 'ACME-3' }).where(eq(issue.title, '2'));
	});

	it('Backlog の元のキーを先に、なければこのツールのキーで探す', async () => {
		expect(await findIssueByKey(as(member), 'OLD-7')).toEqual({ projectKey: 'NEW', number: 1 });
		// ACME-3 は Backlog の ACME-3（今の ACME-2）を指す
		expect(await findIssueByKey(as(member), 'ACME-3')).toEqual({ projectKey: 'ACME', number: 2 });
		expect(await findIssueByKey(as(member), 'ACME-1')).toEqual({ projectKey: 'ACME', number: 1 });
		expect(await findIssueByKey(as(member), 'acme-01')).toEqual({ projectKey: 'ACME', number: 1 });
	});

	it('見つからない・見られない・形が違うときは null。管理者は参加していなくても見つかる', async () => {
		expect(await findIssueByKey(as(member), 'ACME-99')).toBeNull();
		expect(await findIssueByKey(as(outsider), 'ACME-1')).toBeNull();
		expect(await findIssueByKey(as(outsider), 'OLD-7')).toBeNull();
		expect(await findIssueByKey(as(admin), 'OLD-7')).toEqual({ projectKey: 'NEW', number: 1 });
		for (const bad of ['ACME', 'ACME-', '1-2', 'ACME-1-2', "ACME-1' or 1=1"]) {
			expect(await findIssueByKey(as(member), bad), bad).toBeNull();
		}
	});

	it('同じ元のキーを複数のプロジェクトに取り込んだときは、削除していないもの・キーが同じプロジェクトのものを先にする', async () => {
		// 試しに取り込んだ TRIAL（削除済み）・別のプロジェクト OTHER・本番の OLD に、Backlog の OLD-9 がある
		await seedProject(db, { key: 'TRIAL', members: [member] });
		await seedProject(db, { key: 'OTHER', members: [member] });
		await seedProject(db, { key: 'OLD', members: [member] });
		for (const key of ['TRIAL', 'OTHER', 'OLD']) {
			await createIssue(as(admin), key, { title: `${key} の OLD-9` });
			await db
				.update(issue)
				.set({ backlogKey: 'OLD-9', createdAt: new Date(2024, 0, 1) })
				.where(eq(issue.title, `${key} の OLD-9`));
		}
		await db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.title, 'TRIAL の OLD-9'));
		expect(await findIssueByKey(as(member), 'OLD-9')).toEqual({ projectKey: 'OLD', number: 1 });
		// キーが同じプロジェクトになければ、削除していないもの
		await db.update(issue).set({ backlogKey: null }).where(eq(issue.title, 'OLD の OLD-9'));
		expect(await findIssueByKey(as(member), 'OLD-9')).toEqual({ projectKey: 'OTHER', number: 1 });
	});

	it('リンクを置いたプロジェクト（from）があれば、そこと、キーが同じプロジェクトに取り込んだ課題 → このツールのキー → ほかに取り込んだ課題の順', async () => {
		// ACME を使っていたので、Backlog の ACME は ACME2 に取り込んだ（ACME2-1 が Backlog の ACME-1）
		await seedProject(db, { key: 'ACME2', members: [member] });
		await createIssue(as(admin), 'ACME2', { title: 'Backlog の ACME-1' });
		await db
			.update(issue)
			.set({ backlogKey: 'ACME-1' })
			.where(eq(issue.title, 'Backlog の ACME-1'));
		// ACME や NEW の本文の ACME-1 は ACME の 1 番、ACME2 の本文（取り込んだ本文）の ACME-1 は取り込んだ課題
		expect(await findIssueByKey(as(member), 'ACME-1', 'ACME')).toEqual({
			projectKey: 'ACME',
			number: 1
		});
		expect(await findIssueByKey(as(member), 'ACME-1', 'NEW')).toEqual({
			projectKey: 'ACME',
			number: 1
		});
		expect(await findIssueByKey(as(member), 'ACME-1', 'acme2')).toEqual({
			projectKey: 'ACME2',
			number: 1
		});
		// Backlog の URL のドメインを置き換えたもの（from なし）は、取り込んだ課題
		expect(await findIssueByKey(as(member), 'ACME-1')).toEqual({ projectKey: 'ACME2', number: 1 });
		// キーが同じプロジェクトに取り込んだ課題（番号がずれた Backlog の ACME-3 = ACME の 2 番）は、どこからでもそちら
		expect(await findIssueByKey(as(member), 'ACME-3', 'NEW')).toEqual({
			projectKey: 'ACME',
			number: 2
		});
		// このツールのキーの課題がなければ、ほかのプロジェクトに取り込んだ課題
		expect(await findIssueByKey(as(member), 'OLD-7', 'ACME')).toEqual({
			projectKey: 'NEW',
			number: 1
		});
	});

	it('削除した取り込み済みの課題より、このツールのキーの課題を先にする（ほかになければ削除したもの）', async () => {
		await seedProject(db, { key: 'TRIAL', members: [member] });
		await createIssue(as(admin), 'TRIAL', { title: '試しの ACME-1' });
		await createIssue(as(admin), 'TRIAL', { title: '試しの GONE-1' });
		await db
			.update(issue)
			.set({ backlogKey: 'ACME-1', deletedAt: new Date() })
			.where(eq(issue.title, '試しの ACME-1'));
		await db
			.update(issue)
			.set({ backlogKey: 'GONE-1', deletedAt: new Date() })
			.where(eq(issue.title, '試しの GONE-1'));
		expect(await findIssueByKey(as(member), 'ACME-1')).toEqual({ projectKey: 'ACME', number: 1 });
		expect(await findIssueByKey(as(member), 'ACME-1', 'ACME')).toEqual({
			projectKey: 'ACME',
			number: 1
		});
		expect(await findIssueByKey(as(member), 'GONE-1')).toEqual({ projectKey: 'TRIAL', number: 2 });
	});

	it('課題の表を全部読まない（元のキーも見られるプロジェクトごとの索引で引く）・1 往復', async () => {
		for (const a of [member, admin]) {
			const log = recordStatements(db);
			const before = roundTrips(db);
			await findIssueByKey(as(a), 'ACME-3');
			expect(roundTrips(db) - before).toBe(1);
			const client = (db as unknown as { $client: Client }).$client;
			let checked = 0;
			for (const st of log) {
				const { sql: text, args } = typeof st === 'string' ? { sql: st, args: [] } : st;
				if (!/^select/i.test(text)) continue;
				checked++;
				const plan = await client.execute({
					sql: `EXPLAIN QUERY PLAN ${text}`,
					args: args as InArgs
				});
				const detail = plan.rows.map((r) => String(r.detail)).join('\n');
				expect(detail, text).not.toMatch(/SCAN issue\b/);
			}
			expect(checked).toBe(2);
		}
	});
});
