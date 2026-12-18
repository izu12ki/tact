// プロジェクトの設定画面（管理者だけ）に要る行を 1 回の batch（D1 への 1 往復）で引く。方式は project-access.ts の先頭を参照
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import { invitation, issue, projectIssueCount, projectTeam, team, teamMember } from '../db/schema';
import {
	invitationProjectsQuery,
	invitationTeamsQuery,
	joinsProject,
	pendingInvitationsQuery,
	toPendingInvitations
} from './invitations';
import { customFieldsQuery, toCustomFieldDef } from './custom-fields';
import { categoriesQuery, issueTypesQuery, milestonesQuery } from './issue-fields';
import {
	cachedByKey,
	checkProjectAccess,
	ofProject,
	projectAccessRead,
	type ProjectCond
} from './project-access';
import { membersQuery } from './projects';
import { usersQuery } from './users';
import { webhooksQuery } from './webhooks';

/**
 * 完全削除の確認に出す課題の数（削除した課題を含む）を、生きている課題は件数表（project_issue_count）、削除した課題は
 * その部分索引（issue_deleted_idx）から引く。課題を数えると、設定画面を開くたびにプロジェクトの課題の数だけ読む
 */
export function issueCountQueries(db: DB, of: ProjectCond) {
	return [
		db
			.select({ n: sql<number>`coalesce(sum(${projectIssueCount.n}), 0)` })
			.from(projectIssueCount)
			.where(of(projectIssueCount.projectId)),
		db
			.select({ n: count() })
			.from(issue)
			.where(and(of(issue.projectId), isNotNull(issue.deletedAt)))
	] as const;
}

export async function getProjectSettingsRows(ctx: AppContext, key: string) {
	authorize(ctx.actor, 'user:manage');
	const { db } = ctx;
	const of = ofProject(db, key);
	// このプロジェクトに参加する（直接か、チーム経由で）、受諾されていない招待の ID（参加プロジェクトとチームの名前を引くのに使う）
	const pendingIds = db
		.select({ id: invitation.id })
		.from(invitation)
		.where(and(isNull(invitation.acceptedAt), joinsProject(db, of)));
	const [
		access,
		members,
		users,
		invitations,
		invitationProjects,
		invitationTeams,
		issueTypes,
		categories,
		milestones,
		customFields,
		webhooks,
		projectTeams,
		memberTeams,
		allTeams,
		[live],
		[deleted]
	] = await ctx.readBatch([
		projectAccessRead(ctx, key),
		membersQuery(db, of),
		usersQuery(db),
		pendingInvitationsQuery(db, of),
		invitationProjectsQuery(db, pendingIds),
		invitationTeamsQuery(db, pendingIds),
		// レイアウトも引く（同じ文は 1 回だけ送る。db/read-batch.ts）
		cachedByKey(issueTypesQuery)(db, key),
		cachedByKey(categoriesQuery)(db, key),
		cachedByKey(milestonesQuery)(db, key),
		cachedByKey(customFieldsQuery)(db, key),
		webhooksQuery(db, of),
		// このプロジェクトに入っているチームと人数、そのメンバーの組、選べるチームの全部
		db
			.select({
				id: team.id,
				name: team.name,
				memberCount: sql<number>`(select count(*) from ${teamMember} where ${teamMember.teamId} = ${team.id})`
			})
			.from(projectTeam)
			.innerJoin(team, eq(team.id, projectTeam.teamId))
			.where(of(projectTeam.projectId))
			.orderBy(asc(team.name)),
		db
			.select({ userId: teamMember.userId, teamId: teamMember.teamId })
			.from(projectTeam)
			.innerJoin(teamMember, eq(teamMember.teamId, projectTeam.teamId))
			.where(of(projectTeam.projectId)),
		db.select({ id: team.id, name: team.name }).from(team).orderBy(asc(team.name)),
		...issueCountQueries(db, of)
	]);
	return {
		project: checkProjectAccess(ctx, access),
		members,
		users,
		invitations: toPendingInvitations(invitations, invitationProjects, invitationTeams),
		issueTypes,
		categories,
		milestones,
		customFields: customFields.map(toCustomFieldDef),
		webhooks,
		projectTeams,
		memberTeams,
		allTeams,
		issueCount: live.n + deleted.n
	};
}
