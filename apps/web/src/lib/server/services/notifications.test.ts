import type { Client, InArgs } from '@libsql/client';
import { and, eq } from 'drizzle-orm';
import { UUID, uuidv7 } from 'uuidv7';
import { beforeEach, describe, expect, it } from 'vitest';
import { mentionToken } from '#lib/mentions.ts';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { inList } from '../db/limits';
import { issue, notification, user, userUnread } from '../db/schema';
import { bulkNotificationId, notifyBulk } from '../notifications';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	inLocale,
	recordStatements,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { addComment, listComments } from './comments';
import { bulkCreateIssues } from './issue-bulk';
import { getIssueDetailRows } from './issue-detail';
import { createIssue, updateIssue } from './issues';
import {
	keepsOlderPages,
	listNotifications,
	markAllRead,
	markIssueRead,
	markRead,
	ownUnreadRows,
	unreadCounts,
	unreadCountsRead
} from './notifications';
import { removeMember } from './projects';

describe('notifications service', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, guest: Actor;
	const as = (a: Actor) => ctxOf(base, a);
	const unreadN = async (a: Actor) => (await unreadCounts(as(a))).notifications;

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin', '管理');
		member = await seedUser(db, 'member', '花子');
		guest = await seedUser(db, 'guest', '太郎');
		await seedProject(db, { key: 'ACME', members: [member, guest] });
		await createIssue(as(guest), 'ACME', { title: 'ログイン' });
		await updateIssue(as(member), 'ACME', 1, { assigneeIds: [guest.id], status: 'in_progress' });
		await addComment(as(member), 'ACME', 1, { body: `${mentionToken(guest)} 確認お願いします` });
	});

	it('自分宛てを新しい順に、文面と遷移先付きで返す', async () => {
		const { items: list } = await listNotifications(as(guest));
		const [c] = await listComments(as(guest), 'ACME', 1);
		expect(list.map((n) => [n.type, n.summary, n.href])).toEqual([
			[
				'mentioned',
				'メンションしました: @太郎 確認お願いします',
				`/projects/ACME/issues/1#comment-${c.id}`
			],
			// 担当者とステータスを 1 回の更新で変えたので、担当の通知にステータスの前後も付く
			['assigned', '担当者に設定しました（ステータス: 未着手 → 進行中）', '/projects/ACME/issues/1']
		]);
		expect(list[0]).toMatchObject({
			actorName: '花子',
			projectKey: 'ACME',
			issueNumber: 1,
			issueTitle: 'ログイン',
			read: false
		});
		expect((await listNotifications(as(member))).items).toEqual([]);
	});

	it('status_changed と commented と説明のメンションの文面', async () => {
		await updateIssue(as(guest), 'ACME', 1, { status: 'done' });
		await updateIssue(as(guest), 'ACME', 1, { description: mentionToken(member) });
		const summaries = (await listNotifications(as(member))).items.map((n) => n.summary);
		expect(summaries).toEqual(['説明でメンションしました', '進行中 → 完了']);
		await addComment(as(guest), 'ACME', 1, { body: 'a'.repeat(100) });
		expect((await listNotifications(as(member))).items[0].summary).toBe(
			`コメントしました: ${'a'.repeat(80)}…`
		);
	});

	it('文面は見ている人の表示言語で書く', async () => {
		const { items } = await inLocale('en', () => listNotifications(as(guest)));
		expect(items.map((n) => n.summary)).toEqual([
			'mentioned you: @太郎 確認お願いします',
			// 既定の名前のままのステータスは見ている人の言語で出す
			'assigned you (status: Todo → In progress)'
		]);
	});

	it('コメントや担当の通知にステータスの変更が付いていれば、文の後ろに前後を出す', async () => {
		await addComment(as(guest), 'ACME', 1, { body: '終わりました' });
		await db
			.update(notification)
			.set({ fromStatus: 'in_progress', toStatus: 'done' })
			.where(and(eq(notification.userId, member.id), inList(notification.type, ['commented'])));
		await db
			.update(notification)
			.set({ fromStatus: 'in_progress', toStatus: 'done' })
			.where(and(eq(notification.userId, guest.id), eq(notification.type, 'assigned')));
		expect((await listNotifications(as(member))).items[0].summary).toBe(
			'コメントしました: 終わりました（ステータス: 進行中 → 完了）'
		);
		expect(
			(await listNotifications(as(guest))).items.find((n) => n.type === 'assigned')?.summary
		).toBe('担当者に設定しました（ステータス: 進行中 → 完了）');
	});

	it('未読数と既読化', async () => {
		expect(await unreadN(guest)).toBe(2);
		const {
			items: [first]
		} = await listNotifications(as(guest));
		expect(await markRead(as(guest), first.id)).toEqual({ href: first.href });
		expect(await markRead(as(guest), first.id)).toEqual({ href: first.href }); // 2 回目も成功
		expect(await unreadN(guest)).toBe(1);
		await markAllRead(as(guest));
		expect(await unreadN(guest)).toBe(0);
		expect((await listNotifications(as(guest))).items[0].read).toBe(true);
	});

	it('閲覧者も担当・メンションで通知を受け取るが、既読にはならない（共用アカウントの未読を残す）', async () => {
		const viewer = await seedUser(db, 'viewer', '閲覧');
		await seedProject(db, { key: 'DEMO', members: [member, viewer] });
		await createIssue(as(member), 'DEMO', { title: 'デモ' });
		await updateIssue(as(member), 'DEMO', 1, { assigneeIds: [viewer.id] });
		await addComment(as(member), 'DEMO', 1, { body: `${mentionToken(viewer)} 見てください` });
		expect(await unreadN(viewer)).toBe(2);
		const {
			items: [first]
		} = await listNotifications(as(viewer));
		// 遷移先は返すが、既読にはしない
		expect(await markRead(as(viewer), first.id)).toEqual({ href: first.href });
		await markIssueRead(as(viewer), 'DEMO', 1);
		await markAllRead(as(viewer));
		expect(await unreadN(viewer)).toBe(2);
	});

	it('他人の通知は既読化できない（not_found）', async () => {
		const [n] = await db.select().from(notification).where(eq(notification.userId, guest.id));
		await expect(markRead(as(member), n.id)).rejects.toMatchObject({ code: 'not_found' });
	});

	it('課題を開くとその課題の自分宛て未読が既読になる', async () => {
		await markIssueRead(as(guest), 'ACME', 1);
		expect(await unreadN(guest)).toBe(0);
	});

	it('一度も通知を受けていない人の未読数は 0', async () => {
		await db.delete(userUnread).where(eq(userUnread.userId, admin.id));
		expect(await unreadCounts(as(admin))).toEqual({ notifications: 0, watching: 0 });
	});

	/** 文の実行計画の各行（SQLite の EXPLAIN QUERY PLAN の detail） */
	async function planOf(q: object) {
		const { sql: text, params } =
			'toSQL' in q
				? (q as { toSQL(): { sql: string; params: unknown[] } }).toSQL()
				: (q as { _prepare(): { getQuery(): { sql: string; params: unknown[] } } })
						._prepare()
						.getQuery();
		const client = (db as unknown as { $client: Client }).$client;
		const r = await client.execute({ sql: `EXPLAIN QUERY PLAN ${text}`, args: params as InArgs });
		return r.rows.map((row) => String(row.detail));
	}

	it('未読数は 1 文で、user_unread を主キーで引く', async () => {
		const plan = await planOf(unreadCountsRead(db, { actorId: guest.id }));
		expect(plan).toEqual([
			expect.stringMatching(/^SEARCH user_unread USING INDEX .*\(user_id=\?\)$/)
		]);
	});

	it('課題を開いて既読にする UPDATE は、その課題の自分宛ての未読だけを部分索引で引き、主キーで更新する', async () => {
		const plan = await planOf(
			db
				.update(notification)
				.set({ readAt: new Date() })
				.where(ownUnreadRows(db, guest.id, eq(notification.issueId, 'x')))
		);
		expect(plan.join('\n')).toContain('notification_unread_idx (user_id=? AND issue_id=?)');
		expect(plan.join('\n')).toContain('PRIMARY KEY (user_id=? AND id=?)');
	});

	it('すべて既読の UPDATE は、自分の未読を部分索引だけで引いて更新する（主キーで引き直さない）', async () => {
		// 引き直すと未読 1 件につき 2 行多く読み、未読が通知の 3 分の 1 を超える人は主キーの範囲（通知すべて）より多く読む
		const log = recordStatements(db);
		await markAllRead(as(guest));
		const updates = log
			.map((st) => (typeof st === 'string' ? { sql: st, args: [] } : st))
			.filter((st) => /^update "notification"/i.test(st.sql));
		expect(updates).toHaveLength(1);
		expect(await unreadN(guest)).toBe(0);
		// 計画は最後に取る（テストの libsql は、この UPDATE の EXPLAIN の後に次の batch を SQLITE_BUSY にする）
		const client = (db as unknown as { $client: Client }).$client;
		const r = await client.execute({
			sql: `EXPLAIN QUERY PLAN ${updates[0].sql}`,
			args: updates[0].args as InArgs
		});
		expect(r.rows.map((row) => String(row.detail))).toEqual([
			'SEARCH notification USING INDEX notification_unread_idx (user_id=?)'
		]);
	});

	it('一覧は課題ごとの通知とまとめ通知を、作った時刻の新しい順に並べる', async () => {
		const [i] = await db.select({ id: issue.id, projectId: issue.projectId }).from(issue);
		const at = (h: number) => Date.now() - h * 3_600_000;
		const one = (h: number) => ({
			id: UUID.fromFieldsV7(at(h), 0, 0, 0).toString(),
			userId: guest.id,
			actorId: member.id,
			issueId: i.id,
			type: 'assigned' as const,
			createdAt: new Date(at(h))
		});
		const opId = UUID.fromFieldsV7(at(2), 0, 0, 0).toString();
		await db.insert(notification).values([
			one(3),
			{
				id: await bulkNotificationId(opId, guest.id),
				userId: guest.id,
				actorId: member.id,
				projectId: i.projectId,
				type: 'bulk_updated',
				count: 2,
				createdAt: new Date(at(2))
			},
			one(1)
		]);
		const { items: list } = await listNotifications(as(guest));
		expect(list.map((n) => n.createdAt.getTime())).toEqual(
			[...list.map((n) => n.createdAt.getTime())].sort((a, b) => b - a)
		);
		expect(list.map((n) => n.type).slice(2)).toEqual(['assigned', 'bulk_updated', 'assigned']);
	});

	it('通知の画面を開くと、自分の保持期間より前の通知を消す（ほかの人の分は残す）', async () => {
		const [i] = await db.select({ id: issue.id }).from(issue);
		// 時刻は 1 回だけ取る。呼ぶたびに取ると、間に 1ms 進んだとき 2 人の通知の ID が同じになり、消えたかを ID で確かめられない
		const now = Date.now();
		const old = (userId: string, n: number) => {
			const ms = now - 31 * 86_400_000 - n;
			return {
				id: UUID.fromFieldsV7(ms, 0, 0, 0).toString(),
				userId,
				actorId: admin.id,
				issueId: i.id,
				type: 'assigned' as const,
				createdAt: new Date(ms)
			};
		};
		const [mine, others] = [old(guest.id, 1), old(member.id, 2)];
		await db.insert(notification).values([mine, others]);
		const before = await unreadN(guest);
		await listNotifications(as(guest));
		const rows = await db
			.select({ id: notification.id, userId: notification.userId })
			.from(notification);
		expect(rows.map((r) => r.id)).not.toContain(mine.id);
		expect(rows.map((r) => r.id)).toContain(others.id);
		expect(await unreadN(guest)).toBe(before - 1);
	});

	it('通知の画面を開くと、しばらく開かなかった人の古い通知をまとめて消し、一覧に出さない', async () => {
		const [i] = await db.select({ id: issue.id }).from(issue);
		const now = Date.now();
		const olds = Array.from({ length: 20 }, (_, n) => {
			const ms = now - 31 * 86_400_000 - n * 1000;
			return {
				id: UUID.fromFieldsV7(ms, 0, 0, 0).toString(),
				userId: guest.id,
				actorId: admin.id,
				issueId: i.id,
				type: 'assigned' as const,
				createdAt: new Date(ms)
			};
		});
		for (let n = 0; n < olds.length; n += 10)
			await db.insert(notification).values(olds.slice(n, n + 10));
		const { items: list } = await listNotifications(as(guest));
		expect(list.map((n) => n.id)).not.toEqual(expect.arrayContaining([olds[0].id]));
		expect(list).toHaveLength(2);
		const left = await db.select({ id: notification.id }).from(notification);
		expect(left.map((r) => r.id).filter((id) => olds.some((o) => o.id === id))).toEqual([]);
		expect(await unreadN(guest)).toBe(2);
	});

	it('通知の表を引く文は、表を全部読まない（主キーか索引で引く）', async () => {
		const [i] = await db.select({ id: issue.id, projectId: issue.projectId }).from(issue);
		const log = recordStatements(db);
		await listNotifications(as(guest));
		await listNotifications(as(admin));
		const [n] = await db.select().from(notification).where(eq(notification.userId, guest.id));
		await markRead(as(guest), n.id);
		await getIssueDetailRows(as(guest), 'ACME', 1);
		await markIssueRead(as(guest), 'ACME', 1);
		await markAllRead(as(guest));
		await updateIssue(as(member), 'ACME', 1, { status: 'done' });
		const project = { id: i.projectId, key: 'ACME', name: 'ACME' };
		const items = [
			{
				issue: { id: i.id, number: 1, title: 'ログイン' },
				events: [{ kind: 'assignees_added' as const, assigneeIds: [guest.id] }]
			}
		];
		await notifyBulk(as(admin), { project, items });
		await notifyBulk(as(admin), { project, opId: uuidv7(), items });
		await Promise.all(base.pending);
		const client = (db as unknown as { $client: Client }).$client;
		const touched = log.filter((st) =>
			/\bnotification\b/.test(typeof st === 'string' ? st : st.sql)
		);
		expect(touched.length).toBeGreaterThan(10);
		for (const st of touched) {
			const { sql: text, args } = typeof st === 'string' ? { sql: st, args: [] } : st;
			const r = await client.execute({ sql: `EXPLAIN QUERY PLAN ${text}`, args: args as InArgs });
			const plan = r.rows.map((row) => String(row.detail)).join('\n');
			expect(plan, text).not.toMatch(/SCAN notification\b/);
			// 未読を引く文は未読の部分索引を通す（主キーの範囲 = その人の通知すべてを読まない）
			if (/"read_at" is null/.test(text)) expect(plan, text).toContain('notification_unread_idx');
		}
	});

	it('プロジェクトから外れた人には、古い通知も見せない', async () => {
		await removeMember(as(admin), 'ACME', guest.id);
		expect((await listNotifications(as(guest))).items).toEqual([]);
		expect(await unreadN(guest)).toBe(0);
		const [n] = await db.select().from(notification).where(eq(notification.userId, guest.id));
		await expect(markRead(as(guest), n.id)).rejects.toMatchObject({ code: 'not_found' });
	});
	/** guest 宛ての assigned を n 件足す（既存の 2 件より古い。h 時間前から 1 分ずつ古く） */
	async function addAssigned(n: number, opts: { daysAgo?: number } = {}) {
		const [i] = await db.select({ id: issue.id }).from(issue);
		const start = Date.now() - (opts.daysAgo ?? 0) * 86_400_000 - 3_600_000;
		const rows = Array.from({ length: n }, (_, k) => {
			const ms = start - k * 60_000;
			return {
				id: UUID.fromFieldsV7(ms, 0, 0, 0).toString(),
				userId: guest.id,
				actorId: member.id,
				issueId: i.id,
				type: 'assigned' as const,
				createdAt: new Date(ms)
			};
		});
		for (let k = 0; k < rows.length; k += 10)
			await db.insert(notification).values(rows.slice(k, k + 10));
		return rows;
	}

	it('25 件ずつ返し、26 件目があれば hasMore、before で続きを返す', async () => {
		await addAssigned(28);
		const first = await listNotifications(as(guest));
		expect(first.items).toHaveLength(25);
		expect(first.hasMore).toBe(true);
		// 続きの境目は、読んだ 25 件目の ID（出さなかった行があっても進む）
		expect(first.nextBefore).toBe(first.items.at(-1)!.id);
		const next = await listNotifications(as(guest), { before: first.nextBefore! });
		expect(next.items).toHaveLength(5);
		expect(next.hasMore).toBe(false);
		expect(next.nextBefore).toBeNull();
		const ids = [...first.items, ...next.items].map((n) => n.id);
		expect(new Set(ids).size).toBe(30);
		expect(ids).toEqual([...ids].sort().reverse());
	});

	it('1 ページ目は、読み込んでいない分も含めて自分に未読があるかを返す', async () => {
		await addAssigned(28);
		const shown = (await listNotifications(as(guest))).items.map((n) => n.id);
		await db
			.update(notification)
			.set({ readAt: new Date() })
			.where(and(eq(notification.userId, guest.id), inList(notification.id, shown)));
		const first = await listNotifications(as(guest));
		expect(first.items.every((n) => n.read)).toBe(true);
		expect(first.hasUnread).toBe(true);
		await markAllRead(as(guest));
		expect((await listNotifications(as(guest))).hasUnread).toBe(false);
	});

	it('すべて既読で取り直した 1 ページ目の境目が、読み込んだ続きのページの境目と同じときだけ、続きのページも取り直す', async () => {
		await addAssigned(58);
		const first = await listNotifications(as(guest));
		const second = await listNotifications(as(guest), { before: first.nextBefore! });
		const befores = [second.nextBefore!, first.nextBefore!];
		expect(keepsOlderPages(first, befores)).toBe(true);
		// 新しい通知が届くと 1 ページ目の境目がずれる。画面は新しい境目から取り直すので、古い境目のページは読まない
		await addAssigned(1, { daysAgo: -1 });
		expect(keepsOlderPages(await listNotifications(as(guest)), befores)).toBe(false);
		expect(keepsOlderPages(first, [])).toBe(false);
	});

	it('ちょうど 25 件なら hasMore は false', async () => {
		await addAssigned(23);
		const page = await listNotifications(as(guest));
		expect(page.items).toHaveLength(25);
		expect(page.hasMore).toBe(false);
	});

	it('続きのページでは古い通知を消さない（1 ページ目を開いたときだけ消す）', async () => {
		const [old] = await addAssigned(1, { daysAgo: 31 });
		const [latest] = (await listNotifications(as(guest), { before: 'ffffffff' })).items;
		expect(latest).toBeDefined();
		const left = async () =>
			(await db.select({ id: notification.id }).from(notification)).map((r) => r.id);
		expect(await left()).toContain(old.id);
		await listNotifications(as(guest));
		expect(await left()).not.toContain(old.id);
	});

	it('担当者の候補にいない送り手（無効にした人）の名前も付ける（D1 への往復が 1 回増える）', async () => {
		let trips = roundTrips(db);
		await listNotifications(as(guest));
		expect(roundTrips(db) - trips).toBe(1);
		await db.update(user).set({ disabledAt: new Date() }).where(eq(user.id, member.id));
		trips = roundTrips(db);
		const { items } = await listNotifications(as(guest));
		expect(roundTrips(db) - trips).toBe(2);
		expect(items.map((n) => n.actorName)).toEqual(['花子', '花子']);
	});

	it('管理者は参加していないプロジェクトの通知も、キーと送り手の名前付きで見られる', async () => {
		await updateIssue(as(member), 'ACME', 1, { assigneeIds: [guest.id, admin.id] });
		const { items } = await listNotifications(as(admin));
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			type: 'assigned',
			actorName: '花子',
			projectKey: 'ACME',
			issueNumber: 1,
			issueTitle: 'ログイン'
		});
	});

	it('管理者は参加していないプロジェクトのまとめ通知も、キーと送り手の名前付きで見られる', async () => {
		const [i] = await db.select({ projectId: issue.projectId }).from(issue);
		await db.insert(notification).values({
			id: uuidv7(),
			userId: admin.id,
			actorId: member.id,
			projectId: i.projectId,
			type: 'bulk_updated',
			count: 3
		});
		const { items } = await listNotifications(as(admin));
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			summary: '3 件の課題を更新しました',
			actorName: '花子',
			projectKey: 'ACME',
			href: '/projects/ACME'
		});
	});

	it('プロジェクトを抜けた送り手の名前も付ける', async () => {
		await removeMember(as(admin), 'ACME', member.id);
		const { items } = await listNotifications(as(guest));
		expect(items.map((n) => n.actorName)).toEqual(['花子', '花子']);
	});

	it('プロジェクトにないステータスのキーは、既定の名前か「削除されたステータス」で出す', async () => {
		await updateIssue(as(guest), 'ACME', 1, { status: 'done' });
		await db
			.update(notification)
			.set({ fromStatus: 'gone' })
			.where(and(eq(notification.userId, member.id), eq(notification.type, 'status_changed')));
		const { items } = await listNotifications(as(member));
		expect(items.map((n) => n.summary)).toContain('削除されたステータス → 完了');
	});

	it('管理者の担当者候補は、プロジェクトの一覧で絞らずにすべて読む（IN の一覧を作らない）', async () => {
		const log = recordStatements(db);
		await listNotifications(as(admin));
		const texts = log.map((st) => (typeof st === 'string' ? st : st.sql));
		const assignable = texts.filter((t) => /from "project_assignable"/.test(t));
		expect(assignable).toHaveLength(1);
		expect(assignable[0]).not.toMatch(/\bwhere\b/);
	});

	it('一覧の文は、送り手・プロジェクトを通知ごとに引かず、参加は IN の副問い合わせで 1 回だけ確かめる', async () => {
		const log = recordStatements(db);
		await listNotifications(as(guest));
		const texts = log.map((st) => (typeof st === 'string' ? st : st.sql));
		const list = texts.filter((t) => /order by "notification"\."id" desc/.test(t));
		expect(list).toHaveLength(1);
		expect(list[0]).not.toMatch(/join "user"/);
		expect(list[0]).not.toMatch(/join "project" /);
		expect(list[0]).not.toMatch(/\bexists\b/);
		expect(list[0].match(/"project_member"/g)).toHaveLength(2);
	});

	it('一覧の文は主キーの範囲を新しい順に読み、並べ替えの一時表を作らない', async () => {
		const [i] = await addAssigned(1);
		const log = recordStatements(db);
		await listNotifications(as(guest));
		await listNotifications(as(admin));
		await listNotifications(as(guest), { before: i.id });
		const client = (db as unknown as { $client: Client }).$client;
		const lists = log.filter((st) =>
			/order by "notification"\."id" desc/.test(typeof st === 'string' ? st : st.sql)
		);
		expect(lists).toHaveLength(3);
		for (const [n, st] of lists.entries()) {
			const { sql: text, args } = typeof st === 'string' ? { sql: st, args: [] } : st;
			const r = await client.execute({ sql: `EXPLAIN QUERY PLAN ${text}`, args: args as InArgs });
			const plan = r.rows.map((row) => String(row.detail)).join('\n');
			expect(plan, text).toMatch(
				n === 2
					? /SEARCH notification USING PRIMARY KEY \(user_id=\? AND id<\?\)/
					: /SEARCH notification USING PRIMARY KEY \(user_id=\?\)/
			);
			expect(plan, text).not.toContain('TEMP B-TREE');
		}
	});

	describe('まとめ通知', () => {
		beforeEach(async () => {
			await bulkCreateIssues(
				as(admin),
				'ACME',
				{
					items: [
						{ title: 'X', assigneeIds: [member.id] },
						{ title: 'Y', assigneeIds: [member.id] }
					]
				},
				{ dryRun: false }
			);
		});

		it('一覧では件数の要約と、自分で絞り込んだ課題一覧へのリンクを返す', async () => {
			const {
				items: [n]
			} = await listNotifications(as(member));
			expect(n).toMatchObject({
				type: 'bulk_assigned',
				summary: '2 件の課題であなたを担当者に設定しました',
				actorName: '管理',
				projectKey: 'ACME',
				issueNumber: null,
				issueTitle: null,
				count: 2,
				href: `/projects/ACME?assignee=${member.id}`,
				read: false
			});
		});

		it('markRead でまとめ通知を既読にすると、href が課題一覧の URL', async () => {
			const {
				items: [n]
			} = await listNotifications(as(member));
			expect(await markRead(as(member), n.id)).toEqual({
				href: `/projects/ACME?assignee=${member.id}`
			});
			expect(await unreadN(member)).toBe(0);
		});

		it('bulk_mentioned の要約とリンク', async () => {
			await db
				.update(notification)
				.set({ type: 'bulk_mentioned', count: 4 })
				.where(eq(notification.userId, member.id));
			const {
				items: [n]
			} = await listNotifications(as(member));
			expect(n.summary).toBe('4 件の課題であなたをメンションしました');
			expect(n.href).toBe('/projects/ACME');
		});

		it('bulk_updated の要約とリンク', async () => {
			await db
				.update(notification)
				.set({ type: 'bulk_updated', count: 3 })
				.where(eq(notification.userId, member.id));
			const {
				items: [n]
			} = await listNotifications(as(member));
			expect(n.summary).toBe('3 件の課題を更新しました');
			expect(n.href).toBe('/projects/ACME');
		});

		it('member は、自分が参加していないプロジェクトのまとめ通知を listNotifications で見られず、未読数にも数えない', async () => {
			expect(await unreadN(member)).toBe(1);
			await removeMember(as(admin), 'ACME', member.id);
			expect((await listNotifications(as(member))).items).toEqual([]);
			expect(await unreadN(member)).toBe(0);
			const [n] = await db.select().from(notification).where(eq(notification.userId, member.id));
			await expect(markRead(as(member), n.id)).rejects.toMatchObject({ code: 'not_found' });
		});
	});
});
