import { and, desc, eq, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import { inList } from '../db/limits';
import { issue, project, projectMember } from '../db/schema';

/**
 * 課題キー（PROJ-12）で、見られる課題を探す。Backlog の課題の URL（https://xxx.backlog.com/view/PROJ-12）の
 * ドメインだけを置き換えたリンクや、本文中の課題キーのリンク（/view/PROJ-12?from=本文のある課題のプロジェクトのキー）
 * から開けるようにするため、Backlog から取り込んだ課題の元のキーも探す。見つからない・見られないなら null。
 *
 * from（本文中のリンク）があれば、from と PROJ のプロジェクトに取り込んだ課題 → このツールのキーの課題 →
 * ほかのプロジェクトに取り込んだ課題の順（使っていた PROJ の本文の PROJ-12 が、別のプロジェクトに取り込んだ
 * Backlog の PROJ-12 を開かないように）。from がなければ（Backlog の URL）、取り込んだ課題を先にする。
 * どちらも、削除した課題はこのツールのキーの課題より後。
 * 元のキーは見られるプロジェクトごとに (project_id, backlog_key) の索引で引く（課題の表を全部読まない）。
 * 2 つの問い合わせは 1 回の batch（1 往復）
 */
export async function findIssueByKey(
	ctx: AppContext,
	key: string,
	from?: string | null
): Promise<{ projectKey: string; number: number } | null> {
	const m = /^([A-Za-z][A-Za-z0-9_]*)-(\d{1,9})$/.exec(key.trim());
	if (!m) return null;
	const prefix = m[1].toUpperCase();
	const number = Number(m[2]);
	const fromKey = from && /^[A-Za-z][A-Za-z0-9_]*$/.test(from) ? from.toUpperCase() : null;
	const visible =
		ctx.actor.role === 'admin'
			? ctx.db.select({ id: project.id }).from(project)
			: ctx.db
					.select({ id: projectMember.projectId })
					.from(projectMember)
					.where(eq(projectMember.userId, ctx.actor.id));
	const found = { projectKey: project.key, number: issue.number };
	const [imported, [byKey]] = await ctx.db.batch([
		ctx.db
			.select({ ...found, deletedAt: issue.deletedAt })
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
			.limit(20),
		ctx.db
			.select(found)
			.from(issue)
			.innerJoin(project, eq(project.id, issue.projectId))
			.where(and(eq(project.key, prefix), eq(issue.number, number), inList(project.id, visible)))
			.limit(1)
	]);
	const live = imported.filter((r) => r.deletedAt === null);
	const near = fromKey
		? (live.find((r) => r.projectKey === fromKey) ?? live.find((r) => r.projectKey === prefix))
		: live[0];
	const hit = near ?? byKey ?? live[0] ?? imported[0];
	return hit ? { projectKey: hit.projectKey, number: hit.number } : null;
}
