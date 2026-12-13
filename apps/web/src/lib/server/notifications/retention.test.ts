import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { UUID, uuidv7 } from 'uuidv7';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { issue, notification, projectMember, userUnread } from '../db/schema';
import { createIssue } from '../services/issues';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	recordStatements,
	seedProject,
	seedUser
} from '../test-utils';
import { bulkNotificationId, notify, notifyBulk, type NotifyInput } from '.';
import { pruneBulkNotifications, pruneUserNotifications, uuidv7Floor } from './retention';

const DAY = 86_400_000;

describe('通知の保持期間', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, guest: Actor;
	let project: NotifyInput['project'];
	let target: NotifyInput['issue'];
	const as = (a: Actor) => ctxOf(base, a);
	const assign = (): NotifyInput['events'] => [
		{ kind: 'assignees_added', assigneeIds: [member.id] }
	];
	const ids = async () =>
		(await db.select({ id: notification.id }).from(notification)).map((r) => r.id);
	/** いまから ago ミリ秒前に作られた課題ごとの通知を直接入れ、その ID を返す */
	const insertOld = async (ago: number, extra: Partial<typeof notification.$inferInsert> = {}) => {
		const ms = Date.now() - ago;
		const id = UUID.fromFieldsV7(ms, 0, 0, 0).toString();
		await db.insert(notification).values({
			id,
			userId: member.id,
			actorId: admin.id,
			issueId: target.id,
			type: 'assigned',
			createdAt: new Date(ms),
			...extra
		});
		return id;
	};
	const insertOldBulk = (id: string, ago: number, projectId = project.id) =>
		db.insert(notification).values({
			id,
			userId: member.id,
			actorId: admin.id,
			projectId,
			type: 'bulk_assigned',
			count: 1,
			createdAt: new Date(Date.now() - ago)
		});
	const run = (events = assign()) => notify(as(admin), { project, issue: target, events });

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin', '管理');
		member = await seedUser(db, 'member', '花子');
		guest = await seedUser(db, 'guest', '太郎');
		const p = await seedProject(db, { key: 'ACME', members: [member, guest] });
		project = { id: p.id, key: 'ACME', name: 'Acme' };
		await createIssue(as(guest), 'ACME', { title: 'A' });
		await Promise.all(base.pending);
		const [i] = await db.select().from(issue);
		target = { id: i.id, number: i.number, title: i.title };
		await db.delete(notification);
	});

	it('uuidv7Floor はその時刻の uuidv7 より小さくなく、1ms 前の uuidv7 より大きい', () => {
		const t = Date.now();
		const prev = UUID.fromFieldsV7(t - 1, 4095, 0x3fffffff, 0xffffffff).toString();
		const same = UUID.fromFieldsV7(t, 0, 0, 0).toString();
		expect(prev < uuidv7Floor(t)).toBe(true);
		expect(uuidv7Floor(t) <= same).toBe(true);
	});

	it('通知を作ると、30 日より前の通知（既読・未読）を消し、それより新しい通知は残す', async () => {
		const readOld = await insertOld(31 * DAY, { readAt: new Date() });
		const unreadOld = await insertOld(31 * DAY + 1000);
		const recent = await insertOld(29 * DAY);
		await run();
		const left = await ids();
		expect(left).not.toContain(readOld);
		expect(left).not.toContain(unreadOld);
		expect(left).toContain(recent);
		expect(left).toHaveLength(2);
	});

	it('未読の通知を消すと未読数が減る', async () => {
		await insertOld(31 * DAY);
		await insertOld(31 * DAY + 1000);
		await insertOld(31 * DAY + 2000, { readAt: new Date() });
		const unread = async () =>
			(await db.select().from(userUnread).where(eq(userUnread.userId, member.id)))[0]
				?.notifications ?? 0;
		expect(await unread()).toBe(2);
		await run();
		// 古い未読 2 件が消え、新しい未読 1 件が増える
		expect(await unread()).toBe(1);
	});

	it('古い通知が 5 件より多くても、1 回に消すのは 5 件', async () => {
		for (let i = 0; i < 7; i++) await insertOld(31 * DAY + i * 1000);
		await run();
		// 古い 2 件 + 新しい 1 件
		expect(await ids()).toHaveLength(3);
	});

	it('まとめ通知は ID が小さくても課題ごとの通知では消さない', async () => {
		const id = '00000000-0000-8000-8000-000000000000';
		await insertOldBulk(id, DAY);
		await run();
		expect(await ids()).toContain(id);
	});

	it('まとめ通知を作ると、30 日より前のまとめ通知を消す', async () => {
		await insertOldBulk('bulk-old', 31 * DAY);
		await notifyBulk(as(admin), { project, items: [{ issue: target, events: assign() }] });
		const left = await ids();
		expect(left).not.toContain('bulk-old');
		expect(left).toHaveLength(1);
	});

	it('opId のまとめ通知で古いまとめ通知を消しても、初回の外部通知は送る', async () => {
		await insertOldBulk('bulk-old', 31 * DAY);
		await notifyBulk(as(admin), {
			project,
			opId: '0193f1c2-0000-4000-8000-000000000001',
			items: [{ issue: target, events: assign() }]
		});
		await Promise.all(base.pending);
		const left = await ids();
		expect(left).not.toContain('bulk-old');
		expect(left).toHaveLength(1);
		expect(base.sent.filter((m) => m.to === member.email)).toHaveLength(1);
	});

	it('古い通知は受け取る人の分だけ消し、ほかの人の古い通知は残す', async () => {
		const mine = await insertOld(31 * DAY);
		const others = await insertOld(31 * DAY + 1000, { userId: guest.id });
		await run();
		const left = await ids();
		expect(left).not.toContain(mine);
		expect(left).toContain(others);
	});

	it('pruneUserNotifications は 1 つの文で、渡した人たちの古い通知を合わせて 5 × 人数件まで消す', async () => {
		for (let i = 0; i < 7; i++) await insertOld(31 * DAY + i * 1000);
		for (let i = 0; i < 2; i++) await insertOld(31 * DAY + i * 1000, { userId: guest.id });
		const recent = await insertOld(DAY);
		const old = await insertOld(31 * DAY, { userId: admin.id });
		const stmt = pruneUserNotifications(db, [member.id, guest.id], 30);
		await db.batch([stmt!]);
		expect(await ids()).toEqual(expect.arrayContaining([recent, old]));
		expect(await ids()).toHaveLength(2);
	});

	it('pruneUserNotifications は limit で 1 回に消す件数を決められる', async () => {
		for (let i = 0; i < 7; i++) await insertOld(31 * DAY + i * 1000);
		await db.batch([pruneUserNotifications(db, [member.id], 30, { limit: 3 })!]);
		expect(await ids()).toHaveLength(4);
	});

	it('pruneUserNotifications は保持期間が 0 か人がいなければ null', () => {
		expect(pruneUserNotifications(db, [member.id], 0)).toBeNull();
		expect(pruneUserNotifications(db, [], 30)).toBeNull();
	});

	it('まとめ通知で受け取る人が多くても、受け取る人の古い通知を消す文は 1 つ', async () => {
		const users: Actor[] = [];
		for (let i = 0; i < 30; i++) users.push(await seedUser(db, 'member', `u${i}`));
		for (const u of users)
			await db.insert(projectMember).values({ projectId: project.id, userId: u.id });
		const log = recordStatements(db);
		await notifyBulk(as(admin), {
			project,
			opId: uuidv7(),
			items: [
				{
					issue: target,
					events: [{ kind: 'assignees_added', assigneeIds: users.map((u) => u.id) }]
				}
			]
		});
		const deletes = log.filter((st) =>
			/^delete from "notification"/.test(typeof st === 'string' ? st : st.sql)
		);
		// 受け取る人の分 1 つと、プロジェクトのまとめ通知の分 1 つ
		expect(deletes).toHaveLength(2);
	});

	it('課題ごとの通知を作ると、古いまとめ通知（uuidv7 の ID）も消す', async () => {
		const ms = Date.now() - 31 * DAY;
		const id = UUID.fromFieldsV7(ms, 0, 0, 0).toString();
		await db.insert(notification).values({
			id,
			userId: member.id,
			actorId: admin.id,
			projectId: project.id,
			type: 'bulk_assigned',
			count: 1,
			createdAt: new Date(ms)
		});
		await run();
		expect(await ids()).not.toContain(id);
	});

	it('課題ごとの通知を作ると、そのプロジェクトの古いまとめ通知（画面のまとめて操作の ID）も消す', async () => {
		// まとめて操作をしなくなったプロジェクトに、最後の保持期間分のまとめ通知が残らない
		await insertOldBulk('f-old', 31 * DAY);
		await insertOldBulk('f-young', 29 * DAY);
		await run();
		const left = await ids();
		expect(left).not.toContain('f-old');
		expect(left).toContain('f-young');
	});

	it('課題ごとの通知では、古いまとめ通知を 1 回に 5 件まで消す', async () => {
		for (let i = 0; i < 7; i++) await insertOldBulk(`f-old-${i}`, 31 * DAY + i * 1000);
		await run();
		expect((await ids()).filter((id) => id.startsWith('f-old-'))).toHaveLength(2);
	});

	it('課題ごとの通知を作っても、ほかのプロジェクトの古いまとめ通知は消さない', async () => {
		const other = await seedProject(db, { key: 'OTHER', members: [member] });
		await insertOldBulk('f-other', 31 * DAY, other.id);
		await run();
		expect(await ids()).toContain('f-other');
	});

	it('まとめ通知を作っても、ほかのプロジェクトの古いまとめ通知は消さない', async () => {
		const other = await seedProject(db, { key: 'OTHER', members: [member] });
		await insertOldBulk('bulk-other', 31 * DAY, other.id);
		await insertOldBulk('bulk-old', 31 * DAY);
		await notifyBulk(as(admin), { project, items: [{ issue: target, events: assign() }] });
		await notifyBulk(as(admin), {
			project,
			opId: '0193f1c2-0000-4000-8000-000000000003',
			items: [{ issue: target, events: assign() }]
		});
		const left = await ids();
		expect(left).toContain('bulk-other');
		expect(left).not.toContain('bulk-old');
	});

	describe('画面のまとめて操作の通知の ID', () => {
		const now = Date.parse('2026-12-13T00:00:00Z');
		const v7 = (ms: number) => UUID.fromFieldsV7(ms, 1, 2, 3).toString();
		const inMs = (id: string, ms: number) => uuidv7Floor(ms) <= id && id < uuidv7Floor(ms + 1);

		it('同じ操作・同じ人なら同じ ID で、人が違えば違う ID', async () => {
			const op = v7(now - 5000);
			const id = await bulkNotificationId(op, member.id, now);
			expect(await bulkNotificationId(op, member.id, now + 60_000)).toBe(id);
			expect(await bulkNotificationId(op, guest.id, now)).not.toBe(id);
		});

		it('opId が uuidv7 なら、その時刻の uuidv7 の位置に並ぶ', async () => {
			const id = await bulkNotificationId(v7(now - 5000), member.id, now);
			expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
			expect(inMs(id, now - 5000)).toBe(true);
		});

		it('opId が uuidv7 でない・1 日より前・1 分より先のときは、今の時刻の 1 時間の区切りの位置', async () => {
			for (const op of [
				'0193f1c2-0000-4000-8000-000000000015',
				v7(now - 2 * DAY),
				// 呼ぶ時刻（now + 10 分）より 2 分先
				v7(now + 12 * 60_000)
			])
				expect(inMs(await bulkNotificationId(op, member.id, now + 10 * 60_000), now)).toBe(true);
		});

		it('opId が uuidv7 でなくても、同じ 1 時間の送り直しは同じ ID（行も外部通知も 1 つ）', async () => {
			const op = '0193f1c2-0000-4000-8000-000000000015';
			expect(await bulkNotificationId(op, member.id, now + 5 * 60_000)).toBe(
				await bulkNotificationId(op, member.id, now + 50 * 60_000)
			);
		});
	});

	it('29 日前のまとめ通知は、まとめ通知を作っても消さない', async () => {
		await insertOldBulk('bulk-young', 29 * DAY);
		await notifyBulk(as(admin), { project, items: [{ issue: target, events: assign() }] });
		expect(await ids()).toContain('bulk-young');
	});

	it('NOTIFICATION_RETENTION_DAYS が 0 なら、まとめ通知（opId なし・あり）でも消さない', async () => {
		base = createTestBase(db, { notificationRetentionDays: 0 });
		await insertOldBulk('bulk-old', 31 * DAY);
		await notifyBulk(as(admin), { project, items: [{ issue: target, events: assign() }] });
		await notifyBulk(as(admin), {
			project,
			opId: '0193f1c2-0000-4000-8000-000000000002',
			items: [{ issue: target, events: assign() }]
		});
		expect(await ids()).toContain('bulk-old');
	});

	it('NOTIFICATION_RETENTION_DAYS が 0 なら消さない', async () => {
		base = createTestBase(db, { notificationRetentionDays: 0 });
		const old = await insertOld(31 * DAY);
		await insertOldBulk('f-old', 31 * DAY);
		await run();
		expect(await ids()).toContain(old);
		expect(await ids()).toContain('f-old');
	});

	it('通知を作らないときは消さない', async () => {
		const old = await insertOld(31 * DAY);
		await run([{ kind: 'assignees_added', assigneeIds: [] }]);
		expect(await ids()).toEqual([old]);
	});

	describe('実行計画', () => {
		const plan = async (item: unknown) => {
			const { sql: text, params } = (
				item as { toSQL(): { sql: string; params: unknown[] } }
			).toSQL();
			// 変数を値に置き換えて EXPLAIN にかける（`?` は比較の値の位置に現れる）
			let i = 0;
			const inlined = text.replace(/\?/g, () => {
				const v = params[i++];
				return typeof v === 'string' ? `'${v}'` : String(v);
			});
			const rows = await db.all<{ detail: string }>(sql.raw(`EXPLAIN QUERY PLAN ${inlined}`));
			return rows.map((r) => r.detail);
		};

		it('受け取る人ごとの削除は、その人の主キーを ID の範囲で引く', async () => {
			const details = (await plan(pruneUserNotifications(db, [member.id, guest.id], 30))).join(
				'\n'
			);
			expect(details).toContain('PRIMARY KEY (user_id=? AND id<?)');
			expect(details).not.toContain('SCAN notification');
		});

		it('まとめ通知の削除は、そのプロジェクトの古い行だけを部分索引の範囲で引く', async () => {
			const details = await plan(pruneBulkNotifications(db, project.id, 30, 1));
			expect(details.join('\n')).toContain(
				'notification_project_idx (project_id=? AND created_at<?)'
			);
			// 消す行は主キー (user_id, id) で引く
			expect(details.join('\n')).toContain('PRIMARY KEY (user_id=? AND id=?)');
			expect(details.some((d) => d.includes('SCAN notification'))).toBe(false);
			// order by created_at は索引の順で済む（並べ替えの一時表を作らない）
			expect(details.some((d) => d.includes('TEMP B-TREE'))).toBe(false);
		});
	});
});
