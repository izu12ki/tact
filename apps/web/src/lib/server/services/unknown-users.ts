// Backlog の取り込みで「不明なユーザー」にした登録者・コメントの投稿者と、空にした担当者を、後から本人に付け替える
// （管理者だけ）。取り込みは、対応付けられなかった登録者・投稿者の元の名前を本文・コメントの先頭に
// `（Backlog: 名前）` と空行で残し（issue-import.ts の originalName）、担当者の名前を本文の末尾の移行情報に
// `- 担当者（Backlog）: 名前` の行で残すので、その名前で探す。付け替えるときは先頭の名前と空行を消す。
// 移行情報の行は記録として残す。
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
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
	/** 担当者がこの名前で、担当者を空にしたままの課題の数 */
	assigned: number;
	/** 投稿者がこの名前のコメントの数 */
	comments: number;
}

/** 先頭を読む文字数。名前を取り出すのに足りる長さだけ読む */
const HEAD = 200;
const ORIGINAL_NAME = /^（Backlog: (.+?)）\n\n/;
/** 付け替えるときに消す先頭（取り込みの composeDescription・composeComment と同じ形） */
const prefixOf = (name: string) => `${originalName(name)}\n\n`;
/** 移行情報の担当者の行の頭（composeDescription の行。移行情報の 1 行目は元のキーなので、必ず前に改行がある） */
const ASSIGNEE_NOTE = '\n- 担当者（Backlog）: ';
/** 担当者を空にしたままの課題 */
const unassigned = sql`json_array_length(${issue.assigneeIds}) = 0`;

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
	// 担当者の行の後ろ（行の終わりまでが名前）
	const afterNote = sql`substr(${issue.description}, instr(${issue.description}, ${ASSIGNEE_NOTE}) + length(${ASSIGNEE_NOTE}))`;
	const [issues, assigned, comments, users] = await ctx.db.batch([
		ctx.db
			.select({ head: sql<string>`substr(${issue.description}, 1, ${HEAD})` })
			.from(issue)
			.where(and(eq(issue.projectId, p.id), eq(issue.reporterId, UNKNOWN_USER_ID))),
		ctx.db
			.select({
				name: sql<string>`substr(${afterNote}, 1, instr(${afterNote} || char(10), char(10)) - 1)`
			})
			.from(issue)
			.where(
				and(
					eq(issue.projectId, p.id),
					unassigned,
					sql`instr(${issue.description}, ${ASSIGNEE_NOTE}) > 0`
				)
			),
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
	const count = (name: string | undefined, kind: 'issues' | 'assigned' | 'comments') => {
		if (!name) return;
		const a = byName.get(name) ?? { name, issues: 0, assigned: 0, comments: 0 };
		a[kind] += 1;
		byName.set(name, a);
	};
	for (const r of issues) count(ORIGINAL_NAME.exec(r.head)?.[1], 'issues');
	for (const r of assigned) count(r.name, 'assigned');
	for (const r of comments) count(ORIGINAL_NAME.exec(r.head)?.[1], 'comments');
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
 * 担当者がその名前で空のままの課題は、そのユーザーを担当者にする（取り込んだ後に担当者を選んだ課題は変えない）。
 * 参加していないユーザー（管理者を除く）はプロジェクトに参加させる。更新日時は変えない。書き込みは 1 回の batch
 */
export async function reassignUnknownAuthor(
	ctx: AppContext,
	key: string,
	input: unknown
): Promise<{ issues: number; assigned: number; comments: number }> {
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
	if (!target) throw new AppError('validation', m.error_import_reassign_user_not_found());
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
			.update(issue)
			.set({ assigneeIds: [userId], updatedAt: sql`${issue.updatedAt}` })
			.where(
				and(
					eq(issue.projectId, p.id),
					unassigned,
					// 行の終わりまで一致させる（「山田」で「山田 太郎」の行に当たらないように）
					sql`instr(${issue.description} || char(10), ${`${ASSIGNEE_NOTE}${name}\n`}) > 0`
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
	return { issues: results[0].length, assigned: results[1].length, comments: results[2].length };
}
