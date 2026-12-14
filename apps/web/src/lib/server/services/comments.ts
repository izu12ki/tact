import { and, asc, desc, eq, sql, type Placeholder } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import * as v from 'valibot';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import type { DB } from '../db';
import { cachedRead } from '../db/cached-read';
import { inList } from '../db/limits';
import { customEmojiName } from '../../custom-emoji';
import { REACTION_EMOJIS, type ReactionGroup } from '../../reactions';
import { comment, commentReaction, issue as issueTable, issueChange, user } from '../db/schema';
import { AppError } from '../errors';
import { notify } from '../notifications';
import { dispatchWebhooks } from '../webhooks/dispatch';
import { parse } from '../validation';
import { linkAttachments } from './attachment-links';
import { findCustomEmojiByName } from './custom-emojis';
import { CommentBodySchema } from './issue-input';
import { RECENT_ACTIVITY_LIMIT, assertNotDeleted, getIssue, issueStateQuery } from './issues';
import {
	byProjectId,
	checkProjectAccess,
	ofProject,
	projectAccessRead,
	type ProjectCond
} from './project-access';
import { assertWritable, requireProject } from './projects';
import { clearOwnWatchUnread } from './watch-unread';

const BodyInput = v.object({
	body: v.pipe(CommentBodySchema, v.minLength(1, 'コメントを入力してください'))
});

/** 課題を絞る条件（プロジェクトと番号）。プロジェクトは ID でもキーの副問い合わせでもよい */
const ofIssue = (of: ProjectCond, number: number | Placeholder) =>
	and(of(issueTable.projectId), eq(issueTable.number, number));

function commentsSelect(db: DB) {
	return db
		.select({
			id: comment.id,
			body: comment.body,
			changes: comment.changes,
			authorId: comment.authorId,
			authorName: user.name,
			createdAt: comment.createdAt,
			updatedAt: comment.updatedAt
		})
		.from(comment)
		.innerJoin(user, eq(user.id, comment.authorId))
		.innerJoin(issueTable, eq(issueTable.id, comment.issueId));
}

function commentsQuery(db: DB, of: ProjectCond, number: number | Placeholder) {
	return commentsSelect(db)
		.where(ofIssue(of, number))
		.orderBy(asc(comment.createdAt), asc(comment.id));
}

/** 新しいコメント RECENT_ACTIVITY_LIMIT 件（新しい順）。索引 comment_issue_created_idx の順なので、この件数だけ読んで止まる */
function recentCommentsQuery(db: DB, of: ProjectCond, number: number | Placeholder) {
	return commentsSelect(db)
		.where(ofIssue(of, number))
		.orderBy(desc(comment.createdAt), desc(comment.id))
		.limit(RECENT_ACTIVITY_LIMIT);
}

function reactionsQuery(db: DB, of: ProjectCond, number: number | Placeholder) {
	return db
		.select({
			commentId: commentReaction.commentId,
			emoji: commentReaction.emoji,
			userId: user.id,
			userName: user.name
		})
		.from(commentReaction)
		.innerJoin(user, eq(user.id, commentReaction.userId))
		.innerJoin(comment, eq(comment.id, commentReaction.commentId))
		.innerJoin(issueTable, eq(issueTable.id, comment.issueId))
		.where(ofIssue(of, number))
		.orderBy(asc(commentReaction.createdAt), asc(commentReaction.userId));
}

/** recentCommentsQuery のコメントに付いたリアクション（同じ並びで ID を選ぶ） */
function recentReactionsQuery(db: DB, of: ProjectCond, number: number | Placeholder) {
	return db
		.select({
			commentId: commentReaction.commentId,
			emoji: commentReaction.emoji,
			userId: user.id,
			userName: user.name
		})
		.from(commentReaction)
		.innerJoin(user, eq(user.id, commentReaction.userId))
		.where(
			inList(
				commentReaction.commentId,
				db
					.select({ id: comment.id })
					.from(comment)
					.innerJoin(issueTable, eq(issueTable.id, comment.issueId))
					.where(ofIssue(of, number))
					.orderBy(desc(comment.createdAt), desc(comment.id))
					.limit(RECENT_ACTIVITY_LIMIT)
			)
		)
		.orderBy(asc(commentReaction.createdAt), asc(commentReaction.userId));
}

type CommentRow = Awaited<ReturnType<typeof commentsQuery>>[number];
type ReactionRow = Awaited<ReturnType<typeof reactionsQuery>>[number];

/** コメントにリアクションを付ける。絵文字は最初に付いた順、人は付けた順に並べる */
export function withReactions(rows: CommentRow[], reactions: ReactionRow[]) {
	const byComment = new Map<string, ReactionGroup[]>();
	for (const r of reactions) {
		const groups = byComment.get(r.commentId) ?? [];
		byComment.set(r.commentId, groups);
		let g = groups.find((x) => x.emoji === r.emoji);
		if (!g) groups.push((g = { emoji: r.emoji, users: [] }));
		g.users.push({ id: r.userId, name: r.userName });
	}
	return rows.map((c) => ({ ...c, reactions: byComment.get(c.id) ?? [] }));
}

/** 課題のコメント（古い順）。ctx.readBatch 用（組み立てを使い回す。db/cached-read.ts）。課題の詳細の batch でも引く */
export const commentRowsRead = cachedRead(['key', 'number'], (db, p) =>
	commentsQuery(db, ofProject(db, p.key), p.number)
);
/** 課題のコメントに付いたリアクション。withReactions でコメントに付ける。ctx.readBatch 用 */
export const reactionRowsRead = cachedRead(['key', 'number'], (db, p) =>
	reactionsQuery(db, ofProject(db, p.key), p.number)
);
/** 新しいコメント RECENT_ACTIVITY_LIMIT 件（新しい順）。ctx.readBatch 用。課題の詳細の batch でも引く */
export const recentCommentRowsRead = cachedRead(['key', 'number'], (db, p) =>
	recentCommentsQuery(db, ofProject(db, p.key), p.number)
);
/** recentCommentRowsRead のコメントに付いたリアクション。ctx.readBatch 用 */
export const recentReactionRowsRead = cachedRead(['key', 'number'], (db, p) =>
	recentReactionsQuery(db, ofProject(db, p.key), p.number)
);

/** 課題のコメントの件数（索引だけを数える）。sql の select の項目に使う */
export const commentCountOf = (issueId: string) =>
	sql<number>`(select count(*) from ${comment} where ${comment.issueId} = ${issueId})`;

/** 課題が存在しない場合は空配列（課題の存在確認は getIssue で行う）。 */
export async function listComments(ctx: AppContext, key: string, number: number) {
	const p = await requireProject(ctx, key);
	const of = byProjectId(p.id);
	const [rows, reactions] = await Promise.all([
		commentsQuery(ctx.db, of, number),
		reactionsQuery(ctx.db, of, number)
	]);
	return withReactions(rows, reactions);
}

/**
 * 課題のすべてのコメントと、プロジェクト・課題の削除日時（API のコメント一覧）。1 回の batch（D1 への 1 往復）で引く。
 * 参加していないプロジェクト・無い課題は not_found
 */
export async function getCommentRows(ctx: AppContext, key: string, number: number) {
	const of = ofProject(ctx.db, key);
	const [access, issues, rows, reactions] = await ctx.readBatch([
		projectAccessRead(ctx, key),
		issueStateQuery(ctx.db, of, number),
		commentRowsRead(ctx.db, { key, number }),
		reactionRowsRead(ctx.db, { key, number })
	]);
	const project = checkProjectAccess(ctx, access);
	const [issue] = issues;
	if (!issue) throw new AppError('not_found', '課題が見つかりません');
	return { project, issue, comments: withReactions(rows, reactions) };
}

/**
 * 課題の詳細のコメント欄で、コメントの投稿などのあとに取り直すもの。新しいコメント RECENT_ACTIVITY_LIMIT 件（古い順）と
 * コメントの件数。読んだ件数が上限に届いたとき（それより前がある）だけ、件数を数えるもう 1 往復を送る
 */
export async function getRecentCommentRows(ctx: AppContext, key: string, number: number) {
	const of = ofProject(ctx.db, key);
	const [access, issues, rows, reactions] = await ctx.readBatch([
		projectAccessRead(ctx, key),
		issueStateQuery(ctx.db, of, number),
		recentCommentRowsRead(ctx.db, { key, number }),
		recentReactionRowsRead(ctx.db, { key, number })
	]);
	const project = checkProjectAccess(ctx, access);
	const [issue] = issues;
	if (!issue) throw new AppError('not_found', '課題が見つかりません');
	let total = rows.length;
	if (rows.length >= RECENT_ACTIVITY_LIMIT) {
		const [counted] = await ctx.db
			.select({ comments: commentCountOf(issue.id) })
			.from(issueTable)
			.where(eq(issueTable.id, issue.id));
		total = counted?.comments ?? total;
	}
	return {
		project,
		issue,
		comments: withReactions(rows.toReversed(), reactions),
		commentTotal: total
	};
}

/**
 * コメントの投稿・編集で、課題の更新日時（一覧の「更新日」）も進める。削除とリアクションでは進めない。
 * ウォッチしている人は未読になる（トリガー）ので、同じ batch で clearOwnWatchUnread も送る
 */
function touchIssue(ctx: AppContext, issueId: string) {
	return ctx.db.update(issueTable).set({ updatedAt: new Date() }).where(eq(issueTable.id, issueId));
}

export async function addComment(
	ctx: AppContext,
	key: string,
	number: number,
	input: unknown
): Promise<{ id: string }> {
	const { project, issue } = await getIssue(ctx, key, number);
	assertWritable(project);
	assertNotDeleted(issue);
	authorize(ctx.actor, 'comment:create');
	const { body } = parse(BodyInput, input);
	const id = uuidv7();
	await ctx.db.batch([
		ctx.db.insert(comment).values({ id, issueId: issue.id, authorId: ctx.actor.id, body }),
		touchIssue(ctx, issue.id),
		clearOwnWatchUnread(ctx, [issue.id])
	]);
	await linkAttachments(ctx, { projectId: project.id, issueId: issue.id, commentId: id }, body);
	await notify(ctx, {
		project,
		issue: { id: issue.id, number: issue.number, title: issue.title },
		events: [{ kind: 'commented', commentId: id, body }]
	});
	dispatchWebhooks(ctx, project, {
		kind: 'issue_commented',
		number: issue.number,
		comment: { id, body, createdAt: new Date() }
	});
	return { id };
}

async function findOwnedComment(ctx: AppContext, key: string, number: number, commentId: string) {
	const { project, issue } = await getIssue(ctx, key, number);
	assertWritable(project);
	assertNotDeleted(issue);
	const [c] = await ctx.db
		.select()
		.from(comment)
		.where(and(eq(comment.id, commentId), eq(comment.issueId, issue.id)));
	if (!c) throw new AppError('not_found', 'コメントが見つかりません');
	authorize(ctx.actor, 'comment:modify', { authorId: c.authorId });
	return { ...c, projectId: project.id, project, issue };
}

export async function editComment(
	ctx: AppContext,
	key: string,
	number: number,
	commentId: string,
	input: unknown
): Promise<void> {
	const c = await findOwnedComment(ctx, key, number, commentId);
	const { body } = parse(BodyInput, input);
	await ctx.db.batch([
		ctx.db.update(comment).set({ body }).where(eq(comment.id, c.id)),
		touchIssue(ctx, c.issueId),
		clearOwnWatchUnread(ctx, [c.issueId])
	]);
	await linkAttachments(ctx, { projectId: c.projectId, issueId: c.issueId, commentId: c.id }, body);
	await notify(ctx, {
		project: c.project,
		issue: { id: c.issue.id, number: c.issue.number, title: c.issue.title },
		events: [{ kind: 'mentions_added', commentId: c.id, before: c.body, after: body }]
	});
}

export async function deleteComment(
	ctx: AppContext,
	key: string,
	number: number,
	commentId: string
): Promise<boolean> {
	const c = await findOwnedComment(ctx, key, number, commentId);
	const remove = ctx.db.delete(comment).where(eq(comment.id, c.id));
	if (!c.changes?.length) {
		await remove;
		return false;
	}
	// 一緒に登録した属性の変更は残す。同じ ID・作成日時・作者で変更履歴に移す
	await ctx.db.batch([
		ctx.db.insert(issueChange).values({
			id: c.id,
			issueId: c.issueId,
			actorId: c.authorId,
			changes: c.changes,
			createdAt: c.createdAt
		}),
		remove
	]);
	return true;
}

const ReactionInput = v.object({ emoji: v.string() });
const UNKNOWN_EMOJI = 'この絵文字ではリアクションできません';

/** 標準の絵文字か、登録済みのカスタム絵文字（:name:）だけを受け付ける */
async function assertReactable(ctx: AppContext, emoji: string): Promise<void> {
	if ((REACTION_EMOJIS as readonly string[]).includes(emoji)) return;
	const name = customEmojiName(emoji);
	if (!name || !(await findCustomEmojiByName(ctx, name)))
		throw new AppError('validation', UNKNOWN_EMOJI);
}

/** 自分のリアクションを付け外しする。付けていなければ付け、付けていれば外す */
export async function toggleReaction(
	ctx: AppContext,
	key: string,
	number: number,
	commentId: string,
	input: unknown
): Promise<void> {
	const { project, issue } = await getIssue(ctx, key, number);
	assertWritable(project);
	assertNotDeleted(issue);
	authorize(ctx.actor, 'comment:create');
	const { emoji } = parse(ReactionInput, input);
	await assertReactable(ctx, emoji);
	const [c] = await ctx.db
		.select({ id: comment.id })
		.from(comment)
		.where(and(eq(comment.id, commentId), eq(comment.issueId, issue.id)));
	if (!c) throw new AppError('not_found', 'コメントが見つかりません');
	const mine = and(
		eq(commentReaction.commentId, c.id),
		eq(commentReaction.userId, ctx.actor.id),
		eq(commentReaction.emoji, emoji)
	);
	const removed = await ctx.db
		.delete(commentReaction)
		.where(mine)
		.returning({ emoji: commentReaction.emoji });
	if (removed.length > 0) return;
	await ctx.db
		.insert(commentReaction)
		.values({ commentId: c.id, userId: ctx.actor.id, emoji })
		.onConflictDoNothing();
}
