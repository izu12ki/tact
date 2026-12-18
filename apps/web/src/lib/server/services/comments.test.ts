import { beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { eq } from 'drizzle-orm';
import {
	comment as commentTable,
	commentReaction,
	issue as issueTable,
	notification,
	userUnread
} from '../db/schema';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import {
	addComment,
	deleteComment,
	editComment,
	getCommentRows,
	listComments,
	toggleReaction
} from './comments';
import { createIssue, deleteIssue, getIssue, listIssueChanges } from './issues';
import { setProjectArchived } from './projects';

describe('comments', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, guest: Actor;
	const as = (a: Actor) => ctxOf(base, a);

	beforeEach(async () => {
		db = await createTestDb();
		base = createTestBase(db);
		admin = await seedUser(db, 'admin');
		member = await seedUser(db, 'member');
		guest = await seedUser(db, 'guest');
		await seedProject(db, { key: 'ACME', members: [member, guest] });
		await createIssue(as(member), 'ACME', { title: 'A' });
	});

	it('参加者は投稿でき、古い順に並ぶ', async () => {
		await addComment(as(guest), 'ACME', 1, { body: 'first' });
		await addComment(as(member), 'ACME', 1, { body: 'second' });
		const list = await listComments(as(member), 'ACME', 1);
		expect(list.map((c) => [c.body, c.authorName])).toEqual([
			['first', 'guest'],
			['second', 'member']
		]);
	});

	it('投稿・編集で課題の更新日時が進む。削除・リアクションでは進まない', async () => {
		const old = new Date(Date.UTC(2026, 0, 1));
		const reset = () =>
			db.update(issueTable).set({ updatedAt: old }).where(eq(issueTable.number, 1));
		const updatedAt = async () =>
			(await db.select().from(issueTable).where(eq(issueTable.number, 1)))[0].updatedAt;

		await reset();
		await addComment(as(guest), 'ACME', 1, { body: 'g' });
		expect((await updatedAt()).getTime()).toBeGreaterThan(old.getTime());
		const [c] = await listComments(as(guest), 'ACME', 1);

		await reset();
		await editComment(as(guest), 'ACME', 1, c.id, { body: 'g2' });
		expect((await updatedAt()).getTime()).toBeGreaterThan(old.getTime());

		await reset();
		await toggleReaction(as(member), 'ACME', 1, c.id, { emoji: '👍' });
		await deleteComment(as(guest), 'ACME', 1, c.id);
		expect(await updatedAt()).toEqual(old);
	});

	it('コメントを消すと、そのコメントの通知も消え、未読数が減る', async () => {
		await addComment(as(guest), 'ACME', 1, { body: 'g' });
		const [c] = await listComments(as(guest), 'ACME', 1);
		const unread = async () =>
			(await db.select().from(userUnread).where(eq(userUnread.userId, member.id)))[0]
				?.notifications;
		expect(await unread()).toBe(1);
		await deleteComment(as(guest), 'ACME', 1, c.id);
		expect(await db.select().from(notification).where(eq(notification.commentId, c.id))).toEqual(
			[]
		);
		expect(await unread()).toBe(0);
	});

	it('空のコメントは validation', async () => {
		await expect(addComment(as(guest), 'ACME', 1, { body: '   ' })).rejects.toMatchObject({
			code: 'validation'
		});
	});

	it('自分のコメントだけ編集・削除できる。admin は全部できる', async () => {
		await addComment(as(guest), 'ACME', 1, { body: 'g' });
		const [c] = await listComments(as(guest), 'ACME', 1);
		await expect(editComment(as(member), 'ACME', 1, c.id, { body: 'x' })).rejects.toMatchObject({
			code: 'forbidden'
		});
		await editComment(as(guest), 'ACME', 1, c.id, { body: 'g2' });
		expect((await listComments(as(guest), 'ACME', 1))[0].body).toBe('g2');
		await deleteComment(as(admin), 'ACME', 1, c.id);
		expect(await listComments(as(guest), 'ACME', 1)).toHaveLength(0);
	});

	it('別の課題の ID を指定しても操作できない', async () => {
		await createIssue(as(member), 'ACME', { title: 'B' });
		await addComment(as(guest), 'ACME', 1, { body: 'g' });
		const [c] = await listComments(as(guest), 'ACME', 1);
		await expect(deleteComment(as(guest), 'ACME', 2, c.id)).rejects.toMatchObject({
			code: 'not_found'
		});
	});

	describe('リアクション', () => {
		let commentId: string;
		const reactionsOf = async () => (await listComments(as(member), 'ACME', 1))[0].reactions;
		beforeEach(async () => {
			await addComment(as(guest), 'ACME', 1, { body: 'g' });
			commentId = (await listComments(as(guest), 'ACME', 1))[0].id;
		});

		it('付けた人が絵文字ごとにまとまり、もう一度押すと外れる', async () => {
			await toggleReaction(as(member), 'ACME', 1, commentId, { emoji: '👍' });
			await toggleReaction(as(guest), 'ACME', 1, commentId, { emoji: '🎉' });
			await toggleReaction(as(guest), 'ACME', 1, commentId, { emoji: '👍' });
			expect((await reactionsOf()).map((r) => [r.emoji, r.users.map((u) => u.name)])).toEqual([
				['👍', ['member', 'guest']],
				['🎉', ['guest']]
			]);
			await toggleReaction(as(member), 'ACME', 1, commentId, { emoji: '👍' });
			await toggleReaction(as(guest), 'ACME', 1, commentId, { emoji: '🎉' });
			expect((await reactionsOf()).map((r) => [r.emoji, r.users.map((u) => u.name)])).toEqual([
				['👍', ['guest']]
			]);
		});

		it('決まった絵文字以外は validation', async () => {
			await expect(
				toggleReaction(as(member), 'ACME', 1, commentId, { emoji: '<b>' })
			).rejects.toMatchObject({ code: 'validation' });
		});

		it('別の課題のコメントには付けられない', async () => {
			await createIssue(as(member), 'ACME', { title: 'B' });
			await expect(
				toggleReaction(as(member), 'ACME', 2, commentId, { emoji: '👍' })
			).rejects.toMatchObject({ code: 'not_found' });
		});

		it('削除した課題では付けられない', async () => {
			await deleteIssue(as(member), 'ACME', 1);
			await expect(
				toggleReaction(as(member), 'ACME', 1, commentId, { emoji: '👍' })
			).rejects.toThrow();
		});

		it('コメントを消すとリアクションも消える', async () => {
			await toggleReaction(as(member), 'ACME', 1, commentId, { emoji: '👍' });
			await deleteComment(as(guest), 'ACME', 1, commentId);
			expect(await db.select().from(commentReaction)).toHaveLength(0);
		});
	});

	describe('getCommentRows', () => {
		beforeEach(async () => {
			await addComment(as(guest), 'ACME', 1, { body: 'first' });
			const [c] = await listComments(as(member), 'ACME', 1);
			await toggleReaction(as(member), 'ACME', 1, c.id, { emoji: '👍' });
			await addComment(as(member), 'ACME', 1, { body: 'second' });
			await seedProject(db, { key: 'OTHER' });
			await createIssue(as(admin), 'OTHER', { title: '別プロジェクトの 1' });
			await addComment(as(admin), 'OTHER', 1, { body: '混ざらないこと' });
		});

		it('returns the same project, issue state and comments as getIssue and listComments', async () => {
			await deleteIssue(as(member), 'ACME', 1);
			await setProjectArchived(as(admin), 'ACME', true);
			for (const actor of [guest, admin]) {
				const { project, issue } = await getIssue(as(actor), 'ACME', 1);
				const rows = await getCommentRows(as(actor), 'ACME', 1);
				expect(rows.project).toEqual(project);
				expect(rows.issue.deletedAt).toEqual(issue.deletedAt);
				expect(rows.comments).toEqual(await listComments(as(actor), 'ACME', 1));
			}
		});

		it('hides projects the actor has not joined and missing issues', async () => {
			const outsider = await seedUser(db, 'member', 'outsider');
			await expect(getCommentRows(as(outsider), 'ACME', 1)).rejects.toMatchObject({
				code: 'not_found'
			});
			await expect(getCommentRows(as(member), 'ACME', 99)).rejects.toMatchObject({
				code: 'not_found'
			});
		});

		it('reads everything in one round trip', async () => {
			const before = roundTrips(db);
			await getCommentRows(as(member), 'ACME', 1);
			expect(roundTrips(db) - before).toBe(1);
		});
	});

	describe('comment.changes', () => {
		const changes = [{ field: 'status' as const, from: '未着手', to: '完了' }];

		it('changes のあるコメントを消すと、同じ ID・作成日時・作者で変更履歴に移る', async () => {
			await addComment(as(guest), 'ACME', 1, { body: 'g' });
			const [c] = await listComments(as(guest), 'ACME', 1);
			await db.update(commentTable).set({ changes }).where(eq(commentTable.id, c.id));
			expect(await deleteComment(as(guest), 'ACME', 1, c.id)).toBe(true);
			expect(await listComments(as(guest), 'ACME', 1)).toHaveLength(0);
			const rows = await listIssueChanges(as(guest), 'ACME', 1);
			const moved = rows.find((r) => r.id === c.id);
			expect(moved).toMatchObject({ id: c.id, actorId: guest.id, changes });
			expect(new Date(moved!.createdAt).getTime()).toBe(new Date(c.createdAt).getTime());
		});

		it('changes のないコメントを消しても変更履歴は増えない', async () => {
			await addComment(as(guest), 'ACME', 1, { body: 'g' });
			const [c] = await listComments(as(guest), 'ACME', 1);
			const before = await listIssueChanges(as(guest), 'ACME', 1);
			expect(await deleteComment(as(guest), 'ACME', 1, c.id)).toBe(false);
			expect(await listIssueChanges(as(guest), 'ACME', 1)).toHaveLength(before.length);
		});

		it('コメントの一覧は changes を返す（普通のコメントは null）', async () => {
			await addComment(as(guest), 'ACME', 1, { body: 'a' });
			await addComment(as(guest), 'ACME', 1, { body: 'b' });
			const [a, b] = await listComments(as(guest), 'ACME', 1);
			await db.update(commentTable).set({ changes }).where(eq(commentTable.id, b.id));
			const rows = await listComments(as(guest), 'ACME', 1);
			expect(rows.find((r) => r.id === a.id)!.changes).toBeNull();
			expect(rows.find((r) => r.id === b.id)!.changes).toEqual(changes);
		});
	});
});
