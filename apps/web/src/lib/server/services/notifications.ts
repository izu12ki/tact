import {
	and,
	desc,
	eq,
	exists,
	isNull,
	lt,
	or,
	sql,
	type Placeholder,
	type SQL
} from 'drizzle-orm';
import { cachedRead } from '../db/cached-read';
import { inList } from '../db/limits';
import { alias } from 'drizzle-orm/sqlite-core';
import { statusLabel, statusName } from '#lib/labels.ts';
import { m } from '#lib/paraglide/messages.js';
import { can } from '../authz';
import type { AppContext } from '../context';
import type { DB } from '../db';
import {
	comment,
	issue,
	issueStatus,
	notification,
	project,
	projectMember,
	userUnread,
	type NotificationType
} from '../db/schema';
import { AppError } from '../errors';
import { bulkPath } from '../notifications/channels';
import { excerpt } from '../notifications/format';
import { PRUNE_ON_OPEN, pruneUserNotifications } from '../notifications/retention';
import { NOTIFICATION_PAGE_SIZE } from '#lib/pagination.ts';
import { assignableOfProjects, mergeAssignable } from './assignable-cache';
import { issueNamer } from './issue-names';
import { getIssue } from './issues';
import { listProjectsRead } from './projects';
import { clearOwnWatchUnread } from './watch-unread';

export interface NotificationItem {
	id: string;
	type: NotificationType;
	summary: string;
	actorName: string;
	projectKey: string;
	/** まとめ通知では null */
	issueNumber: number | null;
	issueTitle: string | null;
	/** まとめ通知の課題数。課題ごとの通知では null */
	count: number | null;
	href: string;
	read: boolean;
	createdAt: Date;
}

/**
 * 自分宛てで、今もアクセスできるプロジェクトの通知（課題ごとの通知は課題、まとめ通知はプロジェクトで判定）。
 * 1 件だけ引く markRead が使う。一覧（listNotifications）は結合した課題で参加を確かめる
 */
function mine(ctx: AppContext): SQL {
	return mineOf(ctx.db, ctx.actor.role === 'admin', ctx.actor.id);
}

/** 通知の課題（一覧で結合する issue と分ける） */
const notifiedIssue = alias(issue, 'notified_issue');

/** mine の条件。actorId は値か、cachedRead のプレースホルダー */
function mineOf(db: DB, admin: boolean, actorId: string | Placeholder): SQL {
	const own = eq(notification.userId, actorId);
	if (admin) return own;
	const joined = db
		.select({ id: projectMember.projectId })
		.from(projectMember)
		.where(eq(projectMember.userId, actorId));
	// 課題ごとの通知は、通知 1 件ごとに課題とその参加を主キーで引く。参加しているプロジェクトの課題を IN の一覧にすると、
	// 通知が 1 件でもあればそのプロジェクトの課題をすべて読む（D1 の読み取りが課題の数だけ増える）
	const viaIssue = exists(
		db
			.select({ one: sql`1` })
			.from(notifiedIssue)
			.innerJoin(
				projectMember,
				and(eq(projectMember.projectId, notifiedIssue.projectId), eq(projectMember.userId, actorId))
			)
			.where(eq(notifiedIssue.id, notification.issueId))
	);
	return and(own, or(viaIssue, inList(notification.projectId, joined)))!;
}

function summaryOf(r: {
	type: NotificationType;
	commentId: string | null;
	commentBody: string | null;
	fromStatus: string | null;
	toStatus: string | null;
	fromStatusName: string | null;
	toStatusName: string | null;
	count: number | null;
}): string {
	const body = r.commentBody ? excerpt(r.commentBody, 80) : '';
	// 既定の名前のままのステータスは見る人の言語で、削除されたものは既定の名前か「削除されたステータス」で出す
	const statusOf = (key: string | null, name: string | null) =>
		key === null ? null : name === null ? statusName([], key) : statusLabel({ key, name });
	const from = statusOf(r.fromStatus, r.fromStatusName);
	const to = statusOf(r.toStatus, r.toStatusName);
	// 1 回の保存でステータスも変わったとき（status_changed 以外の通知に前後が付く）
	const withStatus = (text: string) =>
		from && to ? m.notify_summary_with_status({ text, from, to }) : text;
	const count = r.count ?? 0;
	switch (r.type) {
		case 'assigned':
			return withStatus(m.notify_summary_assigned());
		case 'commented':
			return withStatus(m.notify_summary_commented({ body }));
		case 'status_changed':
			return m.notify_summary_status_changed({ from: from!, to: to! });
		case 'mentioned':
			return withStatus(
				r.commentId
					? m.notify_summary_mentioned({ body })
					: m.notify_summary_mentioned_description()
			);
		case 'bulk_assigned':
			return m.notify_summary_bulk_assigned({ count });
		case 'bulk_mentioned':
			return m.notify_summary_bulk_mentioned({ count });
		case 'bulk_updated':
			return m.notify_summary_bulk_updated({ count });
	}
}

const fromStatus = alias(issueStatus, 'from_status');
const toStatus = alias(issueStatus, 'to_status');

function hrefOf(
	ctx: AppContext,
	r: { type: NotificationType; key: string; number: number | null; commentId: string | null }
): string {
	if (r.type === 'bulk_assigned' || r.type === 'bulk_mentioned' || r.type === 'bulk_updated')
		return bulkPath(r.key, r.type, ctx.actor.id);
	return `/projects/${r.key}/issues/${r.number}${r.commentId ? `#comment-${r.commentId}` : ''}`;
}

/** まとめ通知は notification.project_id、課題ごとの通知は課題のプロジェクト */
const projectJoin = eq(project.id, sql`coalesce(${notification.projectId}, ${issue.projectId})`);

/**
 * 人の未読を引く FROM。部分索引 notification_unread_idx (user_id, issue_id) WHERE read_at IS NULL を INDEXED BY で使う。
 * 通知の表は主キー (user_id, id) なので、統計のない DB（本番の D1）は索引があっても主キーの範囲（その人の通知すべて）
 * を選ぶ。条件には ownUnread（read_at is null を含む）を使う。含まないと索引を使えず、文の準備でエラーになる
 */
export const unreadNotifications = sql`${notification} indexed by ${sql.identifier('notification_unread_idx')}`;

/** 自分宛ての未読（unreadNotifications と一緒に使う） */
export function ownUnread(userId: string | Placeholder): SQL {
	return and(eq(notification.userId, userId), isNull(notification.readAt))!;
}

/**
 * 自分宛ての未読（cond で絞れる）を更新する UPDATE・DELETE の条件。未読の部分索引で (user_id, id) を引き、
 * 主キーで更新する（UPDATE の対象には INDEXED BY を書けない文もあるので、トリガーと同じ形にそろえる）
 */
export function ownUnreadRows(db: DB, userId: string, cond?: SQL): SQL {
	// FROM が SQL なので、列は sql で選ぶ（drizzle は FROM にない表の列を選ぶとエラーにする）
	const rows = db
		.select({ userId: sql`${notification.userId}`, id: sql`${notification.id}` })
		.from(unreadNotifications)
		.where(and(ownUnread(userId), cond));
	return sql`(${notification.userId}, ${notification.id}) in ${rows}`;
}

export interface NotificationPage {
	items: NotificationItem[];
	/** items より古い通知がまだあるか（「さらに表示」を出す） */
	hasMore: boolean;
	/** 続きを読むときの before（読んだ 25 件目の ID）。続きがなければ null */
	nextBefore: string | null;
	/** 1 ページ目は、自分に見える未読の通知があるか（未読数の行。読み込んでいない分も含む）。続きのページは items に未読があるか */
	hasUnread: boolean;
}

/**
 * 自分宛ての通知を新しい順に NOTIFICATION_PAGE_SIZE 件返す。before（前のページの最後の通知の ID）があれば、それより古いもの。
 * ID は時刻順なので、主キー (user_id, id) の範囲を新しい順に読んで止まる（1 件多く読んで、続きがあるかを知る）。
 *
 * D1 の読み取りを抑えるため、通知ごとに読むのは通知・課題・コメント・ステータス名（変更の前後）だけにする。
 * - 見てよいか（管理者以外）は、結合した課題のプロジェクト（まとめ通知は project_id）を、参加プロジェクトの一覧（IN の
 *   副問い合わせ。1 回だけ読む）と照らし合わせる。通知ごとに課題と参加を引き直さない
 * - 送った人の名前は、見られるプロジェクトの担当者候補（プロジェクトごとに 1 行）から付ける。候補にいない人（無効にした人・
 *   抜けた人）から届いた通知があるときだけ、issueNamer がユーザーの表を読む（往復が 1 回増える）
 * - プロジェクトのキーは、サイドバーと同じプロジェクトの一覧から付ける
 *
 * 1 ページ目（before なし）は、同じ往復で、一覧より先に自分の保持期間より前の通知を消す（通知が届かない人の古い通知も、
 * 開けば消える。notifications/retention.ts）
 */
export async function listNotifications(
	ctx: AppContext,
	opts: { before?: string } = {}
): Promise<NotificationPage> {
	const { db } = ctx;
	const me = ctx.actor.id;
	const admin = ctx.actor.role === 'admin';
	const joined = db
		.select({ id: projectMember.projectId })
		.from(projectMember)
		.where(eq(projectMember.userId, me));
	const list = db
		.select({
			id: notification.id,
			type: notification.type,
			actorId: notification.actorId,
			projectId: notification.projectId,
			commentId: notification.commentId,
			fromStatus: notification.fromStatus,
			toStatus: notification.toStatus,
			// batch の結果は列名で並ぶので、同じ name の列には別名を付ける（D1 は同名の列をまとめてしまう）
			fromStatusName: sql<string | null>`${fromStatus.name}`.as('from_status_name'),
			toStatusName: sql<string | null>`${toStatus.name}`.as('to_status_name'),
			readAt: notification.readAt,
			createdAt: notification.createdAt,
			issueProjectId: sql<string | null>`${issue.projectId}`.as('issue_project_id'),
			issueNumber: issue.number,
			issueTitle: issue.title,
			count: notification.count,
			commentBody: comment.body
		})
		.from(notification)
		.leftJoin(issue, eq(issue.id, notification.issueId))
		.leftJoin(comment, eq(comment.id, notification.commentId))
		.leftJoin(
			fromStatus,
			and(eq(fromStatus.projectId, issue.projectId), eq(fromStatus.key, notification.fromStatus))
		)
		.leftJoin(
			toStatus,
			and(eq(toStatus.projectId, issue.projectId), eq(toStatus.key, notification.toStatus))
		)
		.where(
			and(
				eq(notification.userId, me),
				admin
					? undefined
					: inList(sql`coalesce(${notification.projectId}, ${issue.projectId})`, joined),
				opts.before === undefined ? undefined : lt(notification.id, opts.before)
			)
		)
		.orderBy(desc(notification.id))
		.limit(NOTIFICATION_PAGE_SIZE + 1);
	// 管理者はすべてのプロジェクトの候補（行はプロジェクトごとに 1 行）。プロジェクトの一覧の IN で絞ると、その一覧の分も読む
	const assignable = assignableOfProjects(db, admin ? undefined : joined);
	const projects = listProjectsRead(ctx);
	// 一覧より先に、保持期間より前の通知を消す（しばらく開かなかった人の一覧と未読数に出さない）
	const prune =
		opts.before === undefined
			? pruneUserNotifications(db, [me], ctx.notificationRetentionDays, { limit: PRUNE_ON_OPEN })
			: null;
	// 1 ページ目は未読数の行も読む（「すべて既読にする」を、読み込んでいない通知の未読でも押せるようにする。1 行）
	const [rows, assignableRows, projectRows, unreadRows] = prune
		? (
				await db.batch([
					prune,
					list,
					assignable,
					projects.query,
					unreadCountsRead(db, { actorId: me })
				])
			).slice(1)
		: opts.before === undefined
			? await db.batch([list, assignable, projects.query, unreadCountsRead(db, { actorId: me })])
			: await db.batch([list, assignable, projects.query]);
	const page = (rows as Awaited<typeof list>).slice(0, NOTIFICATION_PAGE_SIZE);
	const actorRef = (actorId: string) => ({
		typeId: null,
		milestoneId: null,
		assigneeIds: [actorId],
		categoryIds: []
	});
	const names = await issueNamer(
		db,
		page.map((r) => actorRef(r.actorId)),
		{
			types: [],
			categories: [],
			milestones: [],
			// 送り手は自分以外（通知を作るときに送り手を受け取り手から外す。recipients.ts の planNotifications）
			users: mergeAssignable(assignableRows as { users: string }[])
		}
	);
	const projectOf = new Map(projects.rows(projectRows).map((p) => [p.id, p]));
	// 送った人・プロジェクトが見つからない行は出さない（前の inner join と同じ。外部キーがあるので本来は起きない）
	const items = page.flatMap((r) => {
		const actorName = names(actorRef(r.actorId)).assignees[0]?.name;
		const p = projectOf.get(r.projectId ?? r.issueProjectId ?? '');
		if (actorName === undefined || !p) return [];
		return [
			{
				id: r.id,
				type: r.type,
				summary: summaryOf(r),
				actorName,
				projectKey: p.key,
				issueNumber: r.issueNumber,
				issueTitle: r.issueTitle,
				count: r.count,
				href: hrefOf(ctx, {
					type: r.type,
					key: p.key,
					number: r.issueNumber,
					commentId: r.commentId
				}),
				read: r.readAt !== null,
				createdAt: r.createdAt
			}
		];
	});
	const hasUnread = unreadRows
		? toUnreadCounts((unreadRows as { notifications: number; watching: number }[])[0])
				.notifications > 0
		: items.some((n) => !n.read);
	const hasMore = rows.length > NOTIFICATION_PAGE_SIZE;
	return { items, hasMore, nextBefore: hasMore ? page.at(-1)!.id : null, hasUnread };
}

/**
 * すべて既読にした後に取り直した 1 ページ目（first）の境目が、画面が読み込んだ続きのページの境目（befores。いちばん新しい
 * ものが 2 ページ目）と同じなら true。そのときだけ続きのページも同じ応答で取り直す。境目がずれたとき（新しい通知が
 * 届いていた）は、画面が新しい境目から続きを読み直すので、古い境目のページを読むと D1 の読み取りが無駄になる
 */
export function keepsOlderPages(first: NotificationPage, befores: readonly string[]): boolean {
	if (befores.length === 0 || first.nextBefore === null) return false;
	return befores.reduce((a, b) => (a > b ? a : b)) === first.nextBefore;
}

// 未読数はどの画面でもサイドバーが引くので、組み立てを使い回す（db/cached-read.ts）
export const unreadCountsRead = cachedRead(['actorId'], (db, p) =>
	db
		.select({ notifications: userUnread.notifications, watching: userUnread.watching })
		.from(userUnread)
		.where(eq(userUnread.userId, p.actorId))
);

/**
 * サイドバーの未読数（通知・ウォッチ中）。トリガーが保つ user_unread の 1 行を読むので、未読の数によらず読むのは 1 行。
 * 全画面のレイアウトで引くので、同時の読み取りとまとめて送る（ctx.readBatch）
 */
export async function unreadCounts(
	ctx: AppContext
): Promise<{ notifications: number; watching: number }> {
	const [[row]] = await ctx.readBatch([unreadCountsRead(ctx.db, { actorId: ctx.actor.id })]);
	return toUnreadCounts(row);
}

/** user_unread の行を未読数にする。行がない人（まだ通知を受けていない）は 0。負の数にはしない */
export function toUnreadCounts(row: { notifications: number; watching: number } | undefined) {
	return {
		notifications: Math.max(0, row?.notifications ?? 0),
		watching: Math.max(0, row?.watching ?? 0)
	};
}

/** 既読にして遷移先を返す。既読済みでも成功する */
export async function markRead(ctx: AppContext, id: string): Promise<{ href: string }> {
	const [row] = await ctx.db
		.select({
			type: notification.type,
			key: project.key,
			number: issue.number,
			commentId: notification.commentId
		})
		.from(notification)
		.leftJoin(issue, eq(issue.id, notification.issueId))
		.innerJoin(project, projectJoin)
		.where(and(eq(notification.id, id), mine(ctx)));
	if (!row) throw new AppError('not_found', m.error_notification_not_found());
	if (can(ctx.actor, 'notification:read'))
		await ctx.db
			.update(notification)
			.set({ readAt: sql`coalesce(${notification.readAt}, ${Date.now()})` })
			// 主キー (user_id, id) で引く（id だけでは表を全部読む）
			.where(and(eq(notification.userId, ctx.actor.id), eq(notification.id, id)));
	return { href: hrefOf(ctx, row) };
}

export async function markAllRead(ctx: AppContext): Promise<void> {
	if (!can(ctx.actor, 'notification:read')) return;
	// UPDATE の対象に INDEXED BY を付け、未読の部分索引で引いた行をそのまま更新する。ownUnreadRows（索引で引いて
	// 主キーで引き直す）だと未読 1 件につき 2 行多く読み、未読が通知の 3 分の 1 を超える人は主キーの範囲より多く読む。
	// drizzle の update は INDEXED BY を書けないので SQL で書く（SET の列は表名を付けない）
	await ctx.db.run(
		sql`update ${unreadNotifications} set ${sql.identifier(notification.readAt.name)} = ${Date.now()} where ${ownUnread(ctx.actor.id)}`
	);
}

/** 課題詳細を開いたときに呼ぶ。課題に参加していなければ not_found（getIssue と同じ） */
export async function markIssueRead(ctx: AppContext, key: string, number: number): Promise<void> {
	const { issue: cur } = await getIssue(ctx, key, number);
	if (!can(ctx.actor, 'notification:read')) return;
	// 自分のウォッチの未読も外す（開いた課題は既読）
	await ctx.db.batch([
		ctx.db
			.update(notification)
			.set({ readAt: new Date() })
			.where(ownUnreadRows(ctx.db, ctx.actor.id, eq(notification.issueId, cur.id))),
		clearOwnWatchUnread(ctx, [cur.id])
	]);
}
