import { and, asc, desc, eq, sql, type Placeholder } from 'drizzle-orm';
import * as v from 'valibot';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import type { DB } from '../db';
import { cachedRead } from '../db/cached-read';
import { inList } from '../db/limits';
import { customEmojiName } from '../../custom-emoji';
import { REACTION_EMOJIS, type ReactionGroup } from '../../reactions';
import {
	comment,
	commentReaction,
	issue as issueTable,
	issueChange,
	notification,
	user
} from '../db/schema';
import { AppError } from '../errors';
import { m } from '#lib/paraglide/messages.js';
import { notify } from '../notifications';
import { parse } from '../validation';
import { linkAttachments } from './attachment-links';
import { findCustomEmojiByName } from './custom-emojis';
import { CommentBodySchema } from './issue-input';
import {
	RECENT_ACTIVITY_LIMIT,
	assertNotDeleted,
	getIssue,
	issueStateQuery,
	updateIssueWithComment
} from './issues';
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
	body: v.pipe(
		CommentBodySchema,
		v.minLength(1, () => m.error_comment_required())
	)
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
	if (!issue) throw new AppError('not_found', m.error_issue_not_found());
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
	if (!issue) throw new AppError('not_found', m.error_issue_not_found());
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

/**
 * コメントの投稿（コメント欄・REST API・課題の詳細の下の欄のコメントだけの登録）。属性を変えないコメント付きの保存
 * （updateIssueWithComment）として書く: 読み取りは 1 往復（アクセス・課題・通知の受け取り手・Webhook の送り先）、
 * 書き込みは 1 回の batch（コメント・更新日時・添付の紐付け・自分のウォッチの既読）、通知も 1 回の batch。
 * 読み取りを分けると D1 への往復ごとに CPU 時間がかかる（分けていたときは 11 往復で、保存より長かった）
 */
export async function addComment(
	ctx: AppContext,
	key: string,
	number: number,
	input: unknown
): Promise<{ id: string }> {
	const { body } = parse(BodyInput, input);
	const { commentId } = await updateIssueWithComment(ctx, key, number, { body });
	// 本文が空でないので、必ずコメントを作る
	return { id: commentId! };
}

async function findOwnedComment(ctx: AppContext, key: string, number: number, commentId: string) {
	const { project, issue } = await getIssue(ctx, key, number);
	assertWritable(project);
	assertNotDeleted(issue);
	const [c] = await ctx.db
		.select()
		.from(comment)
		.where(and(eq(comment.id, commentId), eq(comment.issueId, issue.id)));
	if (!c) throw new AppError('not_found', m.error_comment_not_found());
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
	// 通知の comment_id には外部キーがないので、そのコメントの通知はここで消す（db/schema.ts の notification）
	const removeNotifications = ctx.db.delete(notification).where(eq(notification.commentId, c.id));
	if (!c.changes?.length) {
		await ctx.db.batch([removeNotifications, remove]);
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
		removeNotifications,
		remove
	]);
	return true;
}

const ReactionInput = v.object({ emoji: v.string() });

/** 標準の絵文字か、登録済みのカスタム絵文字（:name:）だけを受け付ける */
async function assertReactable(ctx: AppContext, emoji: string): Promise<void> {
	if ((REACTION_EMOJIS as readonly string[]).includes(emoji)) return;
	const name = customEmojiName(emoji);
	if (!name || !(await findCustomEmojiByName(ctx, name)))
		throw new AppError('validation', m.error_reaction_unknown_emoji());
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
	if (!c) throw new AppError('not_found', m.error_comment_not_found());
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
