import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_BAR_MESSAGE } from '#lib/comment-bar.ts';
import { mentionToken } from '#lib/mentions.ts';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { attachment, issue as issueTable, notification } from '../db/schema';
import {
	createTestBase,
	createTestDb,
	ctxOf,
	roundTrips,
	seedProject,
	seedUser
} from '../test-utils';
import { uploadAttachment } from './attachments';
import { addComment, deleteComment } from './comments';
import { getIssueDetailRows } from './issue-detail';
import {
	createIssue,
	deleteIssue,
	getIssue,
	listIssueChanges,
	updateIssue,
	updateIssueWithComment
} from './issues';
import { listNotifications } from './notifications';
import { addMember, setProjectArchived } from './projects';
import { createWebhook } from './webhooks';

// 課題の詳細の下の欄の登録。属性の変更とコメントを 1 回で送り、書き込み・通知・変更履歴を 1 つにまとめる
describe('updateIssueWithComment', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let admin: Actor, member: Actor, guest: Actor, guest2: Actor;
	let posts: { event: string; body: Record<string, unknown> }[];
	let issueId: string;
	const as = (a: Actor) => ctxOf(base, a);
	/** レスポンスの後（waitUntil）の処理を待つ */
	const flush = async () => {
		while (base.pending.length) await Promise.all(base.pending.splice(0));
	};
	const detail = () => getIssueDetailRows(as(admin), 'ACME', 1);
	const changeCount = async () => (await listIssueChanges(as(admin), 'ACME', 1)).length;
	const notificationsOf = (a: Actor) =>
		db
			.select({
				type: notification.type,
				commentId: notification.commentId,
				fromStatus: notification.fromStatus,
				toStatus: notification.toStatus
			})
			.from(notification)
			.where(eq(notification.userId, a.id));

	beforeEach(async () => {
		db = await createTestDb();
		posts = [];
		base = createTestBase(db, {
			fetch: async (_input, init) => {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				posts.push({ event: String(body.event), body });
				return new Response('ok', { status: 200 });
			}
		});
		admin = await seedUser(db, 'admin');
		member = await seedUser(db, 'member');
		guest = await seedUser(db, 'guest');
		guest2 = await seedUser(db, 'guest', 'guest2');
		await seedProject(db, { key: 'ACME', members: [member, guest, guest2] });
		// 受け取る人: 起票した guest と担当の member（操作するのは admin）
		await createIssue(as(guest), 'ACME', { title: 'A', assigneeIds: [member.id] });
		issueId = (await getIssue(as(admin), 'ACME', 1)).issue.id;
		await db.delete(notification);
		await flush();
	});

	it('両方: 課題が変わり、changes 入りのコメントが 1 件、変更履歴は増えない', async () => {
		const before = await changeCount();
		const out = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: '  着手しました  '
		});
		expect(out).toEqual({ changed: ['status'], commentId: expect.any(String) });
		const { issue, comments } = await detail();
		expect(issue.status).toBe('in_progress');
		expect(comments).toHaveLength(1);
		expect(comments[0]).toMatchObject({
			id: out.commentId,
			body: '着手しました',
			authorId: admin.id,
			changes: [{ field: 'status', from: '未着手', to: '進行中' }]
		});
		expect(await changeCount()).toBe(before);
	});

	it('両方: 受け取る人 1 人に通知 1 件で、commented・comment_id・from/to を持つ', async () => {
		const { commentId } = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: '着手しました'
		});
		for (const a of [guest, member]) {
			expect(await notificationsOf(a)).toEqual([
				{ type: 'commented', commentId, fromStatus: 'todo', toStatus: 'in_progress' }
			]);
		}
		expect(await notificationsOf(guest2)).toEqual([]);
		expect((await listNotifications(as(guest))).items[0].summary).toBe(
			'コメントしました: 着手しました（ステータス: 未着手 → 進行中）'
		);
	});

	it('両方: Webhook は issue_updated と issue_commented の 2 件', async () => {
		await createWebhook(as(admin), 'ACME', {
			name: '受け口',
			url: 'https://hooks.example.com/a',
			events: ['created', 'updated', 'commented', 'deleted']
		});
		const { commentId } = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: '着手しました'
		});
		await flush();
		expect(posts.map((p) => p.event).sort()).toEqual(['issue_commented', 'issue_updated']);
		expect(posts.find((p) => p.event === 'issue_updated')!.body).toMatchObject({
			changes: [{ field: 'status', from: '未着手', to: '進行中' }]
		});
		expect(posts.find((p) => p.event === 'issue_commented')!.body).toMatchObject({
			comment: { id: commentId, body: '着手しました' }
		});
	});

	it('コメントだけ: changes は null、変更履歴なし、通知は commented', async () => {
		const old = new Date(Date.UTC(2026, 0, 1));
		await db.update(issueTable).set({ updatedAt: old }).where(eq(issueTable.id, issueId));
		const before = await changeCount();
		// 今と同じ値は変更にしない
		const out = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'todo',
			body: '確認します'
		});
		expect(out).toEqual({ changed: [], commentId: expect.any(String) });
		const { issue, comments } = await detail();
		expect(comments.map((c) => [c.body, c.changes])).toEqual([['確認します', null]]);
		expect(await changeCount()).toBe(before);
		// コメントの投稿と同じく、課題の更新日時を進める
		expect(issue.updatedAt.getTime()).toBeGreaterThan(old.getTime());
		for (const a of [guest, member]) {
			expect(await notificationsOf(a)).toEqual([
				{ type: 'commented', commentId: out.commentId, fromStatus: null, toStatus: null }
			]);
		}
	});

	it('属性だけ: 今の updateIssue と同じく変更履歴の行、コメントなし', async () => {
		const before = await changeCount();
		const out = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: '   '
		});
		expect(out).toEqual({ changed: ['status'], commentId: null });
		const { comments } = await detail();
		expect(comments).toEqual([]);
		const changes = await listIssueChanges(as(admin), 'ACME', 1);
		expect(changes).toHaveLength(before + 1);
		expect(changes.at(-1)!.changes).toEqual([{ field: 'status', from: '未着手', to: '進行中' }]);
		expect(await notificationsOf(guest)).toEqual([
			{ type: 'status_changed', commentId: null, fromStatus: 'todo', toStatus: 'in_progress' }
		]);
	});

	it('どちらもない（変わらない値だけ・空白だけの本文）: validation で EMPTY_BAR_MESSAGE', async () => {
		const before = await changeCount();
		for (const input of [{}, { status: 'todo', body: '  \n ' }, { assigneeIds: [member.id] }]) {
			await expect(updateIssueWithComment(as(admin), 'ACME', 1, input)).rejects.toMatchObject({
				code: 'validation',
				message: EMPTY_BAR_MESSAGE()
			});
		}
		expect((await detail()).comments).toEqual([]);
		expect(await changeCount()).toBe(before);
	});

	it('コメントは 20,000 字まで（メッセージはコメントの投稿と同じ）', async () => {
		await expect(
			updateIssueWithComment(as(admin), 'ACME', 1, { body: 'x'.repeat(20_001) })
		).rejects.toMatchObject({
			code: 'validation',
			message: 'コメントは20,000文字以内で入力してください'
		});
		await expect(
			updateIssueWithComment(as(admin), 'ACME', 1, { body: ` ${'x'.repeat(20_000)} ` })
		).resolves.toMatchObject({ changed: [] });
	});

	it('コメントでメンションした人（課題の関係者でない参加者）に mentioned が届く', async () => {
		const { commentId } = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: `${mentionToken(guest2)} 見てください`
		});
		expect(await notificationsOf(guest2)).toEqual([
			{ type: 'mentioned', commentId, fromStatus: 'todo', toStatus: 'in_progress' }
		]);
	});

	it('担当の追加と一緒に送ったコメントを消すと、commented の通知は消え、assigned の通知は残る', async () => {
		const { commentId } = await updateIssueWithComment(as(admin), 'ACME', 1, {
			assigneeIds: [member.id, guest2.id],
			body: 'お願いします'
		});
		expect(await notificationsOf(guest2)).toEqual([
			{ type: 'assigned', commentId: null, fromStatus: null, toStatus: null }
		]);
		expect((await notificationsOf(guest)).map((n) => [n.type, n.commentId])).toEqual([
			['commented', commentId]
		]);
		await deleteComment(as(admin), 'ACME', 1, commentId!);
		expect(await notificationsOf(guest)).toEqual([]);
		expect(await notificationsOf(member)).toEqual([]);
		expect((await notificationsOf(guest2)).map((n) => n.type)).toEqual(['assigned']);
		// 変更は変更履歴に移って残る
		expect((await listIssueChanges(as(admin), 'ACME', 1)).at(-1)).toMatchObject({
			id: commentId,
			changes: [{ field: 'assignee', from: 'member', to: 'member、guest2' }]
		});
	});

	it('本文（description）の変更が来たら、変更履歴の行に入り、コメントの changes は null', async () => {
		const before = await changeCount();
		const { commentId } = await updateIssueWithComment(as(admin), 'ACME', 1, {
			description: '新しい説明',
			status: 'in_progress',
			body: '説明を直しました'
		});
		const { issue, comments } = await detail();
		expect(issue.description).toBe('新しい説明');
		expect(comments.map((c) => [c.id, c.changes])).toEqual([[commentId, null]]);
		const changes = await listIssueChanges(as(admin), 'ACME', 1);
		expect(changes).toHaveLength(before + 1);
		expect(changes.at(-1)!.changes.map((c) => c.field)).toEqual(['description', 'status']);
	});

	it('コメントで参照した添付が紐付く', async () => {
		const png = (name: string) => new File([new Uint8Array(4)], name, { type: 'image/png' });
		const rowOf = async (id: string) =>
			(await db.select().from(attachment).where(eq(attachment.id, id)))[0];
		// 属性と一緒に（課題の更新と同じ batch）
		const a = await uploadAttachment(as(admin), 'ACME', png('a.png'));
		const first = await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: `![a](${a.url})`
		});
		expect(await rowOf(a.id)).toMatchObject({ issueId, commentId: first.commentId });
		// コメントだけ
		const b = await uploadAttachment(as(admin), 'ACME', png('b.png'));
		const second = await updateIssueWithComment(as(admin), 'ACME', 1, { body: `![b](${b.url})` });
		expect(await rowOf(b.id)).toMatchObject({ issueId, commentId: second.commentId });
		// 本文の変更と一緒に（本文の添付はコメントに紐付けない）
		const c = await uploadAttachment(as(admin), 'ACME', png('c.png'));
		const d = await uploadAttachment(as(admin), 'ACME', png('d.png'));
		const third = await updateIssueWithComment(as(admin), 'ACME', 1, {
			description: `![c](${c.url})`,
			body: `![d](${d.url})`
		});
		expect(await rowOf(c.id)).toMatchObject({ issueId, commentId: null });
		expect(await rowOf(d.id)).toMatchObject({ issueId, commentId: third.commentId });
	});

	it('閲覧者は validation ではなく forbidden', async () => {
		const viewer = await seedUser(db, 'viewer', 'viewer');
		await addMember(as(admin), 'ACME', viewer.id);
		for (const input of [{ body: 'x' }, { status: 'todo', body: 'x' }]) {
			await expect(updateIssueWithComment(as(viewer), 'ACME', 1, input)).rejects.toMatchObject({
				code: 'forbidden'
			});
		}
		expect((await detail()).comments).toEqual([]);
	});

	it('アーカイブしたプロジェクト・削除した課題は書けない', async () => {
		await setProjectArchived(as(admin), 'ACME', true);
		await expect(updateIssueWithComment(as(admin), 'ACME', 1, { body: 'x' })).rejects.toMatchObject(
			{
				code: 'conflict',
				message: 'アーカイブ済みのプロジェクトは変更できません'
			}
		);
		await setProjectArchived(as(admin), 'ACME', false);
		await deleteIssue(as(admin), 'ACME', 1);
		await expect(updateIssueWithComment(as(admin), 'ACME', 1, { body: 'x' })).rejects.toMatchObject(
			{ code: 'conflict', message: '削除された課題は変更できません' }
		);
	});

	it('往復: 確認 1・書き込み 1・通知 1', async () => {
		const before = roundTrips(db);
		await updateIssueWithComment(as(admin), 'ACME', 1, {
			status: 'in_progress',
			body: '着手しました'
		});
		// 読み取り（webhook も一緒に読む）・書き込み（課題・コメント・ウォッチ）・通知の書き込み
		// （コメントとステータスの変更はメールで送らない。webhook がなければ書き込みの後に読まない）
		expect(roundTrips(db) - before).toBe(3);
		await flush();
		expect(roundTrips(db) - before).toBe(3);
	});

	it('コメントの投稿（addComment）も同じ往復で、受け取る人に commented の通知', async () => {
		const before = roundTrips(db);
		const { id } = await addComment(as(admin), 'ACME', 1, { body: '確認しました' });
		// 読み取り（アクセス・課題・受け取り手・webhook）・書き込み（コメント・更新日時・ウォッチ）・通知の書き込み
		expect(roundTrips(db) - before).toBe(3);
		await flush();
		expect(roundTrips(db) - before).toBe(3);
		for (const a of [guest, member])
			expect(await notificationsOf(a)).toEqual([
				{ type: 'commented', commentId: id, fromStatus: null, toStatus: null }
			]);
		expect(await notificationsOf(admin)).toEqual([]);
	});

	it('コメントを送らない保存（updateIssue）は、本文を受け取っても今と同じ', async () => {
		expect(await updateIssue(as(admin), 'ACME', 1, { status: 'in_progress', body: 'x' })).toEqual([
			'status'
		]);
		expect((await detail()).comments).toEqual([]);
		expect(await updateIssue(as(admin), 'ACME', 1, {})).toEqual([]);
	});
});
