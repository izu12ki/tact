// 自分の課題（プロジェクトをまたいだ一覧）。Backlog のホームの「自分の課題」にあたる
import { and, asc, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { SQLiteSelect } from 'drizzle-orm/sqlite-core';
import type { ColorName } from '#lib/labels.ts';
import { ISSUE_PAGE_SIZE } from '#lib/pagination.ts';
import type { AppContext } from '../context';
import { inList } from '../db/limits';
import { issue, issueAssignee, issueStatus, project, projectMember } from '../db/schema';
import { assignableOfProjects, mergeAssignable } from './assignable-cache';
import { issueNamer } from './issue-names';
import { selectMyIssueView, statusCond } from './issues';
import { listProjects } from './projects';

/**
 * role は担当している課題（assignee、既定）か登録した課題（reporter）。
 * status は完了以外（open、既定）・完了（done）・すべて（all）
 */
export interface MyIssueFilters {
	role?: 'assignee' | 'reporter';
	status?: 'open' | 'done' | 'all';
}

/**
 * 見られるプロジェクト（管理者はすべて、ほかは参加しているもの）のうち、アーカイブしていないものの課題の
 * 1 ページ分（ISSUE_PAGE_SIZE 件）と、条件に合う課題の総数。
 * 期限の近い順（期限なしは末尾）、同じ期限の中は更新の新しい順。ページの境目で順が揺れないよう、最後に id で並べる。
 *
 * D1 の読み取り行数を抑えるため、プロジェクトの課題をすべては読まない。担当している課題は issue_assignee
 * （担当者・完了かどうかの索引）から、登録した課題は issue_reporter_idx から、自分の課題だけを引く。
 * 担当者とプロジェクトの名前は課題ごとに引かず、同じ batch で読む一覧（見られるプロジェクトの担当者候補と、
 * サイドバーと同じプロジェクトの一覧）から付ける。ステータス・種別・マイルストーン・親の番号は join で引く（1 件 1 行）。
 *
 * 完了以外（画面の既定）は、条件に合う課題をたどって並べ、そのまま 1 ページ分の行を返す。完了・すべては、
 * 1 ページ分の ID を先に選んでから行を引く。完了の課題は増え続けるので、選びながら引くと、条件に合う全件で
 * ステータスなどを引くことになるため。
 *
 * 件数は、1 ページ目が埋まらなければ返した行の数。埋まったときだけ 2 回目の往復で数える（自分の課題が
 * 1 ページに収まる人は、件数のために課題を読み直さない）。2 ページ目以降は、最初の往復で一緒に数える
 */
export async function listMyIssues(ctx: AppContext, filters: MyIssueFilters, page = 1) {
	const { db } = ctx;
	const me = ctx.actor.id;
	const status = filters.status ?? 'open';
	// 見られるプロジェクトを先に絞る（課題ごとに参加を確かめると、その分の行も読む）
	const visibleProjects =
		ctx.actor.role === 'admin'
			? db.select({ id: project.id }).from(project).where(isNull(project.archivedAt))
			: db
					.select({ id: projectMember.projectId })
					.from(projectMember)
					.innerJoin(project, eq(project.id, projectMember.projectId))
					.where(and(eq(projectMember.userId, me), isNull(project.archivedAt)));
	const visible = and(isNull(issue.deletedAt), inList(issue.projectId, visibleProjects));
	// 自分の課題に絞る。担当している課題は issue_assignee を先に読む（SQLite が結合の順を選ぶ）
	const mine = <Q extends SQLiteSelect>(q: Q) =>
		filters.role === 'reporter'
			? q.where(
					and(eq(issue.reporterId, me), status === 'all' ? undefined : statusCond(status), visible)
				)
			: q
					.innerJoin(issueAssignee, eq(issueAssignee.issueId, issue.id))
					.where(
						and(
							eq(issueAssignee.userId, me),
							status === 'all' ? undefined : eq(issueAssignee.done, status === 'done'),
							visible
						)
					);
	const order: SQL[] = [
		sql`${issue.dueDate} is null`,
		asc(issue.dueDate),
		desc(issue.updatedAt),
		asc(issue.id)
	];
	const offset = (page - 1) * ISSUE_PAGE_SIZE;
	const view = () =>
		selectMyIssueView(db, {
			statusName: sql<string | null>`${issueStatus.name}`.as('status_name'),
			statusColor: sql<ColorName | null>`${issueStatus.color}`.as('status_color')
		}).leftJoin(
			issueStatus,
			and(eq(issueStatus.projectId, issue.projectId), eq(issueStatus.key, issue.status))
		);
	const pageQuery =
		status === 'open'
			? mine(view())
					.orderBy(...order)
					.limit(ISSUE_PAGE_SIZE)
					.offset(offset)
			: view()
					.where(
						inList(
							issue.id,
							mine(db.select({ id: issue.id }).from(issue).$dynamic())
								.orderBy(...order)
								.limit(ISSUE_PAGE_SIZE)
								.offset(offset)
						)
					)
					.orderBy(...order);
	const countQuery = () =>
		mine(
			db
				.select({ total: sql<number>`count(*)`.as('issue_total') })
				.from(issue)
				.$dynamic()
		);
	// 同じ往復（readBatch が 1 回の db.batch にまとめる）で読む。プロジェクトの一覧は、画面を開き直したとき
	// （SSR）にはレイアウトが引くものと同じ文なので、1 回だけ送る
	const [[rows, assignable, counted], projects] = await Promise.all([
		page > 1
			? ctx.readBatch([pageQuery, assignableOfProjects(db, visibleProjects), countQuery()])
			: ctx.readBatch([pageQuery, assignableOfProjects(db, visibleProjects)]),
		listProjects(ctx)
	]);
	let total: number;
	if (counted) total = counted[0].total;
	else if (rows.length < ISSUE_PAGE_SIZE) total = rows.length;
	else [[{ total }]] = await ctx.readBatch([countQuery()]);
	// 担当者の名前だけを付ける（種別・マイルストーンの名前は join で引いている）
	const refOf = (assigneeIds: string[]) => ({
		typeId: null,
		milestoneId: null,
		assigneeIds,
		categoryIds: []
	});
	const names = await issueNamer(
		db,
		rows.map((r) => refOf(r.assigneeIds)),
		{
			types: [],
			categories: [],
			milestones: [],
			// 自分の名前は候補になくても分かる（自分が担当の課題で、名前のために往復を増やさない）
			users: [{ id: me, name: ctx.actor.name }, ...mergeAssignable(assignable)]
		}
	);
	const projectOf = new Map(projects.map((p) => [p.id, p]));
	// 見られるプロジェクトの一覧（同じ往復か、同じ閲覧のリクエストで先に読んだもの）なので、課題のプロジェクトは
	// 必ずある。無ければ（あり得ないが）その行を出さない
	const issues = rows.flatMap(({ projectId, assigneeIds, ...r }) => {
		const p = projectOf.get(projectId);
		if (!p) return [];
		const { assigneeNames } = names(refOf(assigneeIds));
		return [{ ...r, projectKey: p.key, projectName: p.name, assigneeNames }];
	});
	return { issues, total };
}
