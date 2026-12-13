import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { DB } from '../db';
import { inList } from '../db/limits';
import { notification } from '../db/schema';

/**
 * 保持期間（NOTIFICATION_RETENTION_DAYS）より前の通知を、通知を作る batch（と通知の画面を開くとき）に足す DELETE で消す。
 * cron も D1 の往復も増やさない。
 *
 * - 通知の表は主キー (user_id, id) の順に並んでいて（WITHOUT ROWID）、全員の通知を時刻順に引く索引はない。
 *   そこで、通知を受け取る人ごと（と、通知の画面を開いた人）に、その人の `id < その時刻の最小の uuidv7` の範囲を
 *   主キーの先頭から読んで消す。ID は uuidv7（時刻順。画面のまとめて操作の ID も時刻を先頭に持つ。index.ts の
 *   bulkNotificationId）なので、範囲の中は古い行だけで、消す行のほかはほとんど読まない。
 *   通知が届かず通知の画面も開かない人の古い通知は、次に届くか開くまで残る（その人の最後の保持期間分まで）。
 * - 受け取る人の分は、人数によらず 1 つの文で消す（まとめて操作で受け取る人が多くても文を増やさない）。
 *   1 回に消すのは合わせて PRUNE_PER_WRITE × 人数件まで。1 回の batch で 1 人に作る通知は 1 件までなので、作るより多く消し、
 *   古い通知が溜まり続けない（消す 1 件につき 1 行。未読なら未読数の行も書くので 2 行）。
 * - 通知の画面を開いたときは、一覧を引く前にその人の分を PRUNE_ON_OPEN 件まで消す。しばらく開かなかった人にも、
 *   保持期間より前の通知を一覧や未読数に出さない。
 * - まとめ通知（project_id あり）は、書き込むプロジェクトの分も部分索引 notification_project_idx (project_id, created_at)
 *   の範囲 `project_id = ? and created_at < ?` で消す。範囲の中は消す行だけなので、読むのはほぼ消す行数。
 *   課題ごとの通知を作るときも、その課題のプロジェクトの分をこの範囲で消す（最大 PRUNE_PER_WRITE 件）。
 *   まとめて操作をしなくなったプロジェクトでも、課題ごとの通知があれば消えていく。
 */
export const PRUNE_PER_WRITE = 5;
/** 通知の画面を開いたときに、その人の古い通知を消す件数の上限 */
export const PRUNE_ON_OPEN = 500;

const DAY_MS = 86_400_000;

/** 時刻 ms の uuidv7 のうち、いちばん小さい文字列（先頭 48 ビットが ms、version 7、variant 8、残りは 0） */
export function uuidv7Floor(ms: number): string {
	const h = Math.max(0, Math.floor(ms)).toString(16).padStart(12, '0');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-7000-8000-000000000000`;
}

/**
 * userIds の人たちの、days 日より前の通知（課題ごと・まとめ）を、合わせて最大 limit 件（既定は PRUNE_PER_WRITE × 人数）
 * 消す 1 つの文。人ごとに主キーの範囲 `user_id = ? and id < ?` を古い順に読む。
 * days が 0 か人がいなければ消さない（null）。ID が時刻順でない形のまとめ通知（範囲に入っても新しいもの）は created_at で残す
 */
export function pruneUserNotifications(
	db: DB,
	userIds: readonly string[],
	days: number,
	opts: { limit?: number; now?: number } = {}
): BatchItem<'sqlite'> | null {
	const users = [...new Set(userIds)];
	if (days === 0 || users.length === 0) return null;
	const cutoff = (opts.now ?? Date.now()) - days * DAY_MS;
	// 消す行は主キー (user_id, id) の組で引く（id だけでは、主キーの先頭が user_id なので表を全部読む）
	const old = db
		.select({ userId: notification.userId, id: notification.id })
		.from(notification)
		.where(
			and(
				inList(notification.userId, users),
				lt(notification.id, uuidv7Floor(cutoff)),
				or(isNull(notification.projectId), lt(notification.createdAt, new Date(cutoff)))
			)
		)
		.limit(opts.limit ?? PRUNE_PER_WRITE * users.length);
	return db.delete(notification).where(sql`(${notification.userId}, ${notification.id}) in ${old}`);
}

/**
 * プロジェクト projectId のまとめ通知のうち、days 日より前のものを古い順に最大 max(PRUNE_PER_WRITE, written) 件消す。
 * days が 0 なら消さない（null）
 */
export function pruneBulkNotifications(
	db: DB,
	projectId: string,
	days: number,
	/** この batch で作る通知の行数 */
	written: number,
	now = Date.now()
): BatchItem<'sqlite'> | null {
	if (days === 0) return null;
	const cutoff = now - days * DAY_MS;
	// 消す行は主キー (user_id, id) の組で引く（id だけでは、主キーの先頭が user_id なので表を全部読む）
	const old = db
		.select({ userId: notification.userId, id: notification.id })
		.from(notification)
		.where(and(eq(notification.projectId, projectId), lt(notification.createdAt, new Date(cutoff))))
		.orderBy(asc(notification.createdAt))
		.limit(Math.max(PRUNE_PER_WRITE, written));
	return db.delete(notification).where(sql`(${notification.userId}, ${notification.id}) in ${old}`);
}
