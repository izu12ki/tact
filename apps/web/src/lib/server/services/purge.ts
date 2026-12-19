// 完全削除（管理者だけ）。削除した課題・プロジェクトの課題すべて・プロジェクトを、行ごと消す。
// Backlog の試し取り込みをやり直せるようにするためのもの（取り込みは削除した課題も含めて元のキーと番号で判定する）。
//
// 子の行（コメント・リアクション・変更履歴・担当者の索引・ウォッチ・添付の行、プロジェクトの設定）は外部キーの
// ON DELETE CASCADE で消え、課題の件数（project_issue_count）と未読数（user_unread）はトリガーが合わせる。
// 通知の issue_id には外部キーを付けていない（db/schema.ts の notification）ので、通知はここで 1 回の文で消す。
// 消す親を指す子の列には索引があり、外部キーの走査で子の表を全部読まない（db/fk-index.test.ts）。
// 書き込みは 1 回の batch（1 往復・1 トランザクション）。R2 の添付は D1 から消した後に消す。Webhook は送らない
import { and, count, eq, isNotNull, type SQL } from 'drizzle-orm';
import { m } from '#lib/paraglide/messages.js';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import { inList } from '../db/limits';
import { attachment, issue, notification, project } from '../db/schema';
import { AppError } from '../errors';
import { r2KeyOf as projectIconKey } from './project-icons';
import { forgetProject, requireProject, type ProjectRow } from './projects';

/** R2 の delete に一度に渡せるキーの数 */
const R2_DELETE_MAX = 1000;

async function requirePurgeTarget(ctx: AppContext, key: string): Promise<ProjectRow> {
	authorize(ctx.actor, 'project:manage');
	return requireProject(ctx, key);
}

/** プロジェクトの完全削除・課題をすべて完全に削除は、確認にプロジェクトのキーを打たせる（JS なしの送信でも確かめる） */
function assertConfirmed(p: ProjectRow, confirm: string): void {
	if (confirm !== p.key) throw new AppError('validation', m.error_purge_key_mismatch());
}

/**
 * cond に当たる課題を消す文。件数・添付（R2 のキーを返す）・通知・子課題・残りの課題の順。
 * 子課題を先に消すのは、親を先に消すと外部キー（ON DELETE SET NULL）が子の親を書き換え、すぐ消す行への書き込みと
 * ウォッチの未読（watch_unread トリガー）が増えるから（子課題は 1 階層までなので、2 回で親より先に消せる）。
 * attachments を渡すと、課題に付いた添付の代わりにその条件の添付を消す（プロジェクトの削除で仮置きも含める）
 */
function purgeIssuesStatements(ctx: AppContext, cond: SQL, attachments?: SQL) {
	const { db } = ctx;
	const ids = db.select({ id: issue.id }).from(issue).where(cond);
	return [
		db.select({ n: count() }).from(issue).where(cond),
		db
			.delete(attachment)
			.where(attachments ?? inList(attachment.issueId, ids))
			.returning({ r2Key: attachment.r2Key }),
		db.delete(notification).where(inList(notification.issueId, ids)),
		db.delete(issue).where(and(cond, isNotNull(issue.parentId))),
		db.delete(issue).where(cond)
	] as const;
}

function deleteObjectsLater(ctx: AppContext, keys: string[]): void {
	for (let i = 0; i < keys.length; i += R2_DELETE_MAX) {
		const chunk = keys.slice(i, i + R2_DELETE_MAX);
		ctx.waitUntil(
			ctx.bucket.delete(chunk).catch((e) => console.error('purge: R2 delete failed', e))
		);
	}
}

/**
 * 削除した課題を完全に削除する（number なら 1 件、'all' ならすべて）。生きている課題は消さない。
 * 当たる課題が無ければ（ほかの管理者が先に消した・古い画面から送った）0 件を返す
 */
export async function purgeDeletedIssues(
	ctx: AppContext,
	key: string,
	target: number | 'all'
): Promise<{ count: number }> {
	if (target !== 'all' && !(Number.isSafeInteger(target) && target > 0)) {
		throw new AppError('validation', m.error_purge_issue_number());
	}
	const p = await requirePurgeTarget(ctx, key);
	const cond = and(
		eq(issue.projectId, p.id),
		isNotNull(issue.deletedAt),
		target === 'all' ? undefined : eq(issue.number, target)
	)!;
	const [[{ n }], removed] = await ctx.db.batch(purgeIssuesStatements(ctx, cond));
	deleteObjectsLater(
		ctx,
		removed.map((r) => r.r2Key)
	);
	return { count: n };
}

/**
 * プロジェクトの課題（削除した課題を含む）をすべて完全に削除する。プロジェクトの設定・参加者・Webhook は残し、
 * 次の番号を 1 に戻す。起票前の仮置きの添付は残す
 */
export async function purgeAllIssues(
	ctx: AppContext,
	key: string,
	confirm: string
): Promise<{ count: number }> {
	const p = await requirePurgeTarget(ctx, key);
	assertConfirmed(p, confirm);
	const [[{ n }], removed] = await ctx.db.batch([
		...purgeIssuesStatements(ctx, eq(issue.projectId, p.id)),
		ctx.db.update(project).set({ nextIssueNumber: 1 }).where(eq(project.id, p.id))
	]);
	deleteObjectsLater(
		ctx,
		removed.map((r) => r.r2Key)
	);
	return { count: n };
}

/**
 * プロジェクトを完全に削除する。キーは空き、同じキーで作り直せる。招待のうちこのプロジェクトへの参加の予定は消え、
 * 招待そのものは残す。
 * 課題と通知を先に消してからプロジェクトを消す（参加者の行の削除で走るトリガーが、課題や通知を書き換えないように）
 */
export async function purgeProject(ctx: AppContext, key: string, confirm: string): Promise<void> {
	const p = await requirePurgeTarget(ctx, key);
	assertConfirmed(p, confirm);
	const [, removed] = await ctx.db.batch([
		...purgeIssuesStatements(ctx, eq(issue.projectId, p.id), eq(attachment.projectId, p.id)),
		// まとめ通知（project_id を持つ）。外部キーでも消えるが、参加者の行の削除で走るトリガーが先に既読にしないよう先に消す
		ctx.db.delete(notification).where(eq(notification.projectId, p.id)),
		ctx.db.delete(project).where(eq(project.id, p.id))
	]);
	forgetProject(ctx, key);
	deleteObjectsLater(ctx, [
		...removed.map((r) => r.r2Key),
		...(p.iconImageId ? [projectIconKey(p.iconImageId)] : [])
	]);
}
