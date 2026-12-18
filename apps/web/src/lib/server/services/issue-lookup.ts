import { and, desc, eq, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import { inList } from '../db/limits';
import { issue, project, projectMember } from '../db/schema';

/**
 * 課題キー（PROJ-12）で、見られる課題を探す。Backlog の課題の URL（https://xxx.backlog.com/view/PROJ-12）の
 * ドメインだけを置き換えたリンクや、本文中の課題キーのリンク（/view/PROJ-12）から開けるようにするため、
 * Backlog から取り込んだ課題の元のキーを先に比べ、なければこのツールのキー（プロジェクトのキーと番号）で探す。
 * 見つからない・見られないなら null。
 * 元のキーは見られるプロジェクトごとに (project_id, backlog_key) の索引で引く（課題の表を全部読まない）。
 * 2 つの問い合わせは 1 回の batch（1 往復）
 */
export async function findIssueByKey(
	ctx: AppContext,
	key: string
): Promise<{ projectKey: string; number: number } | null> {
	const m = /^([A-Za-z][A-Za-z0-9_]*)-(\d{1,9})$/.exec(key.trim());
	if (!m) return null;
	const prefix = m[1].toUpperCase();
	const number = Number(m[2]);
	const visible =
		ctx.actor.role === 'admin'
			? ctx.db.select({ id: project.id }).from(project)
			: ctx.db
					.select({ id: projectMember.projectId })
					.from(projectMember)
					.where(eq(projectMember.userId, ctx.actor.id));
	const found = { projectKey: project.key, number: issue.number };
	const [[byBacklogKey], [byKey]] = await ctx.db.batch([
		ctx.db
			.select(found)
			.from(issue)
			.innerJoin(project, eq(project.id, issue.projectId))
			.where(and(eq(issue.backlogKey, `${prefix}-${number}`), inList(issue.projectId, visible)))
			// 元のキーが同じ課題を、別のプロジェクトにも取り込んでいるとき（試しに取り込んだものなど）は、
			// 削除していないもの → キーが元のキーと同じプロジェクト → アーカイブしていないもの → 新しいものの順
			.orderBy(
				sql`${issue.deletedAt} is not null`,
				sql`${project.key} <> ${prefix}`,
				sql`${project.archivedAt} is not null`,
				desc(issue.createdAt)
			)
			.limit(1),
		ctx.db
			.select(found)
			.from(issue)
			.innerJoin(project, eq(project.id, issue.projectId))
			.where(and(eq(project.key, prefix), eq(issue.number, number), inList(project.id, visible)))
			.limit(1)
	]);
	return byBacklogKey ?? byKey ?? null;
}
