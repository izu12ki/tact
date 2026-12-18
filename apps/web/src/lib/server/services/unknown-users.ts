// Backlog の取り込みで「不明なユーザー」にした登録者・コメントの投稿者を、後から本人に付け替える（管理者だけ）。
// 取り込みは、対応付けられなかった人の元の名前を本文・コメントの先頭に `（Backlog: 名前）` と空行で残すので
// （issue-import.ts の originalName）、その名前で探し、付け替えるときに先頭の名前と空行を消す。
// 担当者は課題の画面やまとめて操作で変えられるので、ここでは扱わない。
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import * as v from 'valibot';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import { inList } from '../db/limits';
import { comment, issue, projectMember, user } from '../db/schema';
import { AppError } from '../errors';
import { parse } from '../validation';
import { originalName } from './issue-import';
import { assertWritable, requireProject, type ProjectRow } from './projects';
import { UNKNOWN_USER_ID } from './users';

export interface UnknownAuthor {
	/** Backlog の名前（本文・コメントの先頭に残したもの） */
	name: string;
	/** 登録者がこの名前の課題の数 */
	issues: number;
	/** 投稿者がこの名前のコメントの数 */
	comments: number;
}

/** 先頭を読む文字数。名前を取り出すのに足りる長さだけ読む */
const HEAD = 200;
const ORIGINAL_NAME = /^（Backlog: (.+?)）\n\n/;
/** 付け替えるときに消す先頭（取り込みの composeDescription・composeComment と同じ形） */
const prefixOf = (name: string) => `${originalName(name)}\n\n`;

const projectIssueIds = (ctx: AppContext, p: ProjectRow) =>
	ctx.db.select({ id: issue.id }).from(issue).where(eq(issue.projectId, p.id));

async function requireTarget(ctx: AppContext, key: string): Promise<ProjectRow> {
	authorize(ctx.actor, 'project:manage');
	return requireProject(ctx, key);
}

/**
 * プロジェクトの、不明なユーザーにした登録者・投稿者の元の名前と件数（名前順）と、付け替え先の候補（有効なユーザー）。
 * 不明なユーザーの課題とコメントだけを読む（コメントはプロジェクトの課題ごとの索引で引く）
 */
export async function listUnknownAuthors(
	ctx: AppContext,
	key: string
): Promise<{ authors: UnknownAuthor[]; users: { id: string; name: string; email: string }[] }> {
	const p = await requireTarget(ctx, key);
	const [issues, comments, users] = await ctx.db.batch([
		ctx.db
			.select({ head: sql<string>`substr(${issue.description}, 1, ${HEAD})` })
			.from(issue)
			.where(and(eq(issue.projectId, p.id), eq(issue.reporterId, UNKNOWN_USER_ID))),
		ctx.db
			.select({ head: sql<string>`substr(${comment.body}, 1, ${HEAD})` })
			.from(comment)
			.where(
				and(eq(comment.authorId, UNKNOWN_USER_ID), inList(comment.issueId, projectIssueIds(ctx, p)))
			),
		ctx.db
			.select({ id: user.id, name: user.name, email: user.email })
			.from(user)
			.where(and(isNull(user.disabledAt), ne(user.id, UNKNOWN_USER_ID)))
			.orderBy(asc(user.name), asc(user.email))
	]);
	const byName = new Map<string, UnknownAuthor>();
	const count = (head: string, kind: 'issues' | 'comments') => {
		const name = ORIGINAL_NAME.exec(head)?.[1];
		if (!name) return;
		const a = byName.get(name) ?? { name, issues: 0, comments: 0 };
		a[kind] += 1;
		byName.set(name, a);
	};
	for (const r of issues) count(r.head, 'issues');
	for (const r of comments) count(r.head, 'comments');
	return {
		authors: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja')),
		users
	};
}

const ReassignInput = v.object({
	name: v.pipe(v.string(), v.minLength(1), v.maxLength(1000)),
	userId: v.pipe(v.string(), v.maxLength(100))
});

/**
 * 元の名前が name の、不明なユーザーにした登録者・投稿者を userId のユーザーに付け替え、先頭の元の名前を消す。
 * 参加していないユーザー（管理者を除く）はプロジェクトに参加させる。更新日時は変えない。書き込みは 1 回の batch
 */
export async function reassignUnknownAuthor(
	ctx: AppContext,
	key: string,
	input: unknown
): Promise<{ issues: number; comments: number }> {
	const p = await requireTarget(ctx, key);
	assertWritable(p);
	const { name, userId } = parse(ReassignInput, input);
	const [target] = await ctx.db
		.select({ role: user.role, member: projectMember.userId })
		.from(user)
		.leftJoin(
			projectMember,
			and(eq(projectMember.projectId, p.id), eq(projectMember.userId, user.id))
		)
		.where(and(eq(user.id, userId), isNull(user.disabledAt), ne(user.id, UNKNOWN_USER_ID)));
	if (!target) throw new AppError('validation', '付け替え先のユーザーが見つかりません');
	const prefix = prefixOf(name);
	// 文字数は SQLite の数え方（文字単位）で揃える（JS の length は絵文字を 2 と数える）
	const len = sql`length(${prefix})`;
	const startsWithPrefix = (column: typeof issue.description | typeof comment.body) =>
		sql`substr(${column}, 1, ${len}) = ${prefix}`;
	const join =
		target.role !== 'admin' && !target.member
			? [ctx.db.insert(projectMember).values({ projectId: p.id, userId }).onConflictDoNothing()]
			: [];
	const results = await ctx.db.batch([
		ctx.db
			.update(issue)
			.set({
				reporterId: userId,
				description: sql`substr(${issue.description}, ${len} + 1)`,
				// 更新日時は自動で今にしない（付け替えは中身の変更ではない）
				updatedAt: sql`${issue.updatedAt}`
			})
			.where(
				and(
					eq(issue.projectId, p.id),
					eq(issue.reporterId, UNKNOWN_USER_ID),
					startsWithPrefix(issue.description)
				)
			)
			.returning({ id: issue.id }),
		ctx.db
			.update(comment)
			.set({
				authorId: userId,
				body: sql`substr(${comment.body}, ${len} + 1)`,
				// コメントの更新日時が変わると「編集済み」に見えるので変えない
				updatedAt: sql`${comment.updatedAt}`
			})
			.where(
				and(
					eq(comment.authorId, UNKNOWN_USER_ID),
					inList(comment.issueId, projectIssueIds(ctx, p)),
					startsWithPrefix(comment.body)
				)
			)
			.returning({ id: comment.id }),
		...join
	]);
	return { issues: results[0].length, comments: results[1].length };
}
