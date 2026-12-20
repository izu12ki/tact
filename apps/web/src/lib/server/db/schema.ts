import { defineRelations, sql } from 'drizzle-orm';
import {
	type AnySQLiteColumn,
	blob,
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';
import { CUSTOM_FIELD_TYPES, type CustomFieldItem, type CustomValues } from '../../custom-fields';
import { COLORS, PRIORITIES, RESOLUTIONS, type IssueChangeItem } from '../../labels';
import type { Locale } from '../../paraglide/runtime.js';

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull().default(now);
const updatedAt = () =>
	integer('updated_at', { mode: 'timestamp_ms' })
		.notNull()
		.default(now)
		.$onUpdate(() => new Date());

// ---- better-auth（キー名は better-auth のフィールド名と一致させること） ----

export const user = sqliteTable(
	'user',
	{
		id: text().primaryKey(),
		name: text().notNull(),
		email: text().notNull(),
		emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
		/**
		 * アイコン写真の ID（アカウント設定で変える。services/profile.ts）。R2 のキーは user-avatar/{id}。
		 * better-auth の image 欄をそのまま使うので、Cookie のセッションにも入る（サイドバーの自分のアイコン）
		 */
		image: text(),
		/** ふりがな（アルファベット）。メンションの候補をこの文字でも探す（アカウント設定で変える） */
		nameRomaji: text('name_romaji'),
		role: text({ enum: ['admin', 'member', 'guest', 'viewer'] })
			.notNull()
			.default('member'),
		disabledAt: integer('disabled_at', { mode: 'timestamp_ms' }),
		/** 担当者に設定されたとき・メンションされたときに、メールでも知らせるか（アカウント設定で変える） */
		emailNotifications: integer('email_notifications', { mode: 'boolean' }).notNull().default(true),
		/**
		 * 表示言語。作ったとき（初期セットアップ・招待の受諾）と、無いままログインしたときにその画面の言語を入れ、
		 * アカウント設定で変えたときは Cookie の locale と一緒に保存する。通知のメール・Slack の DM を
		 * 受け取る人の言語で書くのと、別のブラウザでログインしたときに Cookie へ戻すのに使う。null は未設定（日本語。閲覧者など）
		 */
		locale: text().$type<Locale>(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [
		uniqueIndex('user_email_uq').on(t.email),
		// 管理者だけを引く（担当者候補。services/projects.ts の assignableUsersQuery）。条件はクエリでもリテラルで書く
		index('user_admin_idx')
			.on(t.id)
			.where(sql`${t.role} = 'admin'`)
	]
);

export const session = sqliteTable(
	'session',
	{
		id: text().primaryKey(),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		token: text().notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		ipAddress: text('ip_address'),
		userAgent: text('user_agent'),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' })
	},
	(t) => [uniqueIndex('session_token_uq').on(t.token), index('session_user_id_idx').on(t.userId)]
);

export const account = sqliteTable(
	'account',
	{
		id: text().primaryKey(),
		accountId: text('account_id').notNull(),
		providerId: text('provider_id').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accessToken: text('access_token'),
		refreshToken: text('refresh_token'),
		idToken: text('id_token'),
		accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
		refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
		scope: text(),
		password: text(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [index('account_user_id_idx').on(t.userId)]
);

export const verification = sqliteTable(
	'verification',
	{
		id: text().primaryKey(),
		identifier: text().notNull(),
		value: text().notNull(),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [index('verification_identifier_idx').on(t.identifier)]
);

export const rateLimit = sqliteTable(
	'rate_limit',
	{
		id: text().primaryKey(),
		key: text().notNull(),
		count: integer().notNull(),
		lastRequest: integer('last_request').notNull()
	},
	(t) => [uniqueIndex('rate_limit_key_uq').on(t.key)]
);

// ---- アプリ ----

export const project = sqliteTable(
	'project',
	{
		id: text().primaryKey(),
		key: text().notNull(),
		name: text().notNull(),
		description: text().notNull().default(''),
		/** アイコンに出す文字（絵文字など）。null はキーの頭文字 */
		icon: text(),
		/** アイコン画像。設定すると文字の代わりに出す。R2 のキーは project-icon/{id} */
		iconImageId: text('icon_image_id'),
		iconImageType: text('icon_image_type'),
		/** null はキーから自動で選ぶ */
		color: text({ enum: COLORS }),
		nextIssueNumber: integer('next_issue_number').notNull().default(1),
		archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [uniqueIndex('project_key_uq').on(t.key)]
);

/**
 * プロジェクトの参加者。消すと project_member_unassign が、そのプロジェクトの課題の担当から外す（管理者の行を除く）
 */
export const projectMember = sqliteTable(
	'project_member',
	{
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id),
		/**
		 * 真 = 個人として追加。偽 = チーム経由でだけ参加。行がある ⇔ direct か、このプロジェクトに入っているチームのどれかにいる
		 * （services/teams.ts が保つ）
		 */
		direct: integer('direct', { mode: 'boolean' }).notNull().default(true),
		createdAt: createdAt()
	},
	(t) => [
		primaryKey({ columns: [t.projectId, t.userId] }),
		index('project_member_user_idx').on(t.userId)
	]
);

export const team = sqliteTable(
	'team',
	{
		id: text().primaryKey(),
		name: text().notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [uniqueIndex('team_name_uq').on(t.name)]
);

export const teamMember = sqliteTable(
	'team_member',
	{
		teamId: text('team_id')
			.notNull()
			.references(() => team.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id),
		createdAt: createdAt()
	},
	(t) => [primaryKey({ columns: [t.teamId, t.userId] }), index('team_member_user_idx').on(t.userId)]
);

/** チームが入っているプロジェクト。チームのメンバーは project_member に direct = 偽で入る */
export const projectTeam = sqliteTable(
	'project_team',
	{
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		teamId: text('team_id')
			.notNull()
			.references(() => team.id, { onDelete: 'cascade' }),
		createdAt: createdAt()
	},
	(t) => [
		primaryKey({ columns: [t.projectId, t.teamId] }),
		index('project_team_team_idx').on(t.teamId)
	]
);

export const invitation = sqliteTable(
	'invitation',
	{
		id: text().primaryKey(),
		email: text().notNull(),
		role: text({ enum: ['admin', 'member', 'guest', 'viewer'] }).notNull(),
		/** 招待を受ける画面の名前欄に最初から入れる名前（Backlog のハンドルネームなど） */
		name: text(),
		tokenHash: text('token_hash').notNull(),
		invitedBy: text('invited_by')
			.notNull()
			.references(() => user.id),
		expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
		acceptedAt: integer('accepted_at', { mode: 'timestamp_ms' }),
		createdAt: createdAt()
	},
	(t) => [
		uniqueIndex('invitation_token_hash_uq').on(t.tokenHash),
		index('invitation_email_idx').on(t.email)
	]
);

/** 招待を受け入れたときに参加するプロジェクト */
export const invitationProject = sqliteTable(
	'invitation_project',
	{
		invitationId: text('invitation_id')
			.notNull()
			.references(() => invitation.id, { onDelete: 'cascade' }),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' })
	},
	(t) => [
		primaryKey({ columns: [t.invitationId, t.projectId] }),
		index('invitation_project_project_idx').on(t.projectId)
	]
);

/** 招待を受け入れたときに入るチーム */
export const invitationTeam = sqliteTable(
	'invitation_team',
	{
		invitationId: text('invitation_id')
			.notNull()
			.references(() => invitation.id, { onDelete: 'cascade' }),
		teamId: text('team_id')
			.notNull()
			.references(() => team.id, { onDelete: 'cascade' })
	},
	(t) => [
		primaryKey({ columns: [t.invitationId, t.teamId] }),
		index('invitation_team_team_idx').on(t.teamId)
	]
);

/** 個人の API キー（閲覧者以外が作れる）。平文は保存せず sha256 のみ持つ */
export const apiKey = sqliteTable(
	'api_key',
	{
		id: text().primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		tokenHash: text('token_hash').notNull(),
		prefix: text().notNull(),
		lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
		revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
		createdAt: createdAt()
	},
	(t) => [
		index('api_key_user_idx').on(t.userId),
		uniqueIndex('api_key_token_hash_uq').on(t.tokenHash)
	]
);

/** プロジェクトごとのステータス。issue.status は key を持つ */
export const issueStatus = sqliteTable(
	'issue_status',
	{
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		/** 既定のものは 'todo' などの固定値、追加したものは UUID */
		key: text().notNull(),
		name: text().notNull(),
		color: text({ enum: COLORS }).notNull().default('gray'),
		position: integer().notNull(),
		createdAt: createdAt()
	},
	(t) => [primaryKey({ columns: [t.projectId, t.key] })]
);

export const issueType = sqliteTable(
	'issue_type',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		color: text({ enum: COLORS }).notNull().default('gray'),
		/** 起票時に本文へ入れるテンプレート（Markdown） */
		template: text().notNull().default(''),
		position: integer().notNull(),
		createdAt: createdAt()
	},
	(t) => [uniqueIndex('issue_type_project_name_uq').on(t.projectId, t.name)]
);

export const category = sqliteTable(
	'category',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		createdAt: createdAt()
	},
	(t) => [uniqueIndex('category_project_name_uq').on(t.projectId, t.name)]
);

export const milestone = sqliteTable(
	'milestone',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		/** リリース予定日 'YYYY-MM-DD'（任意） */
		releaseDate: text('release_date'),
		/** 完了にした日時。完了したものは課題の選択肢に出さない */
		completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
		createdAt: createdAt()
	},
	(t) => [uniqueIndex('milestone_project_name_uq').on(t.projectId, t.name)]
);

export const customField = sqliteTable(
	'custom_field',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		/** 作った後は変えられない */
		type: text({ enum: CUSTOM_FIELD_TYPES }).notNull(),
		description: text().notNull().default(''),
		required: integer({ mode: 'boolean' }).notNull().default(false),
		/** 出す課題種別。[] ならすべての課題 */
		issueTypeIds: text('issue_type_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
		/** 選択肢（選択肢を持つ形式だけ）。配列の順が並び順 */
		items: text({ mode: 'json' }).$type<CustomFieldItem[]>().notNull().default([]),
		position: integer().notNull(),
		createdAt: createdAt()
	},
	(t) => [uniqueIndex('custom_field_project_name_uq').on(t.projectId, t.name)]
);

export const issue = sqliteTable(
	'issue',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		number: integer().notNull(),
		title: text().notNull(),
		description: text().notNull().default(''),
		typeId: text('type_id').references(() => issueType.id, { onDelete: 'set null' }),
		status: text().notNull().default('todo'),
		/** 完了理由 */
		resolution: text({ enum: RESOLUTIONS }),
		priority: text({ enum: PRIORITIES }).notNull().default('none'),
		/** 担当者の user.id（設定した順）。担当者なしは [] */
		assigneeIds: text('assignee_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
		/**
		 * 旧・単一の担当者。assignee_ids へ移した後は読み書きしない。
		 * 列を消すにはテーブルの作り直しが要り、子テーブルの ON DELETE CASCADE を巻き込む恐れがあるため残している
		 */
		legacyAssigneeId: text('assignee_id').references(() => user.id),
		/** 親課題。子課題は 1 階層まで（子課題の子課題は作れない） */
		parentId: text('parent_id').references((): AnySQLiteColumn => issue.id, {
			onDelete: 'set null'
		}),
		reporterId: text('reporter_id')
			.notNull()
			.references(() => user.id),
		startDate: text('start_date'),
		dueDate: text('due_date'),
		/** 予定時間・実績時間（時間）。未設定は null */
		estimatedHours: real('estimated_hours'),
		actualHours: real('actual_hours'),
		/** カスタム属性の値。キーは custom_field.id。消した属性のキーも残す（表示では落とす） */
		customValues: text('custom_values', { mode: 'json' })
			.$type<CustomValues>()
			.notNull()
			.default({}),
		/** 付いているカテゴリーの category.id（プロジェクトのカテゴリー順）。なしは [] */
		categoryIds: text('category_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
		/**
		 * 旧・単一のカテゴリー。category_ids へ移した後は読み書きしない。
		 * 列を消すにはテーブルの作り直しが要り、子テーブルの ON DELETE CASCADE を巻き込む恐れがあるため残している
		 */
		legacyCategoryId: text('category_id').references(() => category.id, { onDelete: 'set null' }),
		milestoneId: text('milestone_id').references(() => milestone.id, { onDelete: 'set null' }),
		/** Backlog から取り込んだ課題の元のキー（PROJ-531）。二重取り込みの防止と、分けて取り込んだときの親子に使う */
		backlogKey: text('backlog_key'),
		position: text().notNull(),
		/** 削除した日時。削除した課題は一覧から外し、削除履歴として閲覧だけできる */
		deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
		deletedBy: text('deleted_by').references(() => user.id),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [
		uniqueIndex('issue_project_number_uq').on(t.projectId, t.number),
		// カンバン: 列の先頭 N 件を、並び順（position, number）に索引だけで読んで止める。削除した課題も索引で飛ばす
		// （services/issues.ts の boardCardsQuery）。列の末尾の位置（max(position)）も先頭の 2 列で使う
		index('issue_board_idx').on(t.projectId, t.status, t.position, t.number, t.deletedAt),
		// 課題一覧の既定（完了以外・番号順）の 1 ページを、完了の課題を飛ばしながら読まずに 25 件だけ読む
		// （services/issues.ts の listFilterConds）。完了以外の課題だけの索引なので、完了の課題が多くても読む行は増えない。
		// 'done' は DONE_STATUS と同じ値。文の側も同じ字面（status <> 'done'）で書かないと SQLite はこの索引を使わない
		index('issue_open_idx')
			.on(t.projectId, t.number)
			.where(sql`${t.status} <> 'done' and ${t.deletedAt} is null`),
		// タイムライン: 表示の開始日以降に終わる課題だけを、ステータスごとに読む（services/issues.ts の timelineQueries）
		index('issue_timeline_idx').on(
			t.projectId,
			t.status,
			sql`coalesce(${t.dueDate}, ${t.startDate})`
		),
		index('issue_parent_idx').on(t.parentId),
		// マイルストーンで絞ったカンバン（列ごとに position の順に読んで上限で止める）。マイルストーンのある課題だけの索引
		index('issue_milestone_idx')
			.on(t.milestoneId, t.status, t.position)
			.where(sql`${t.milestoneId} is not null`),
		// 自分の課題の「登録した課題」（services/my-issues.ts）
		index('issue_reporter_idx').on(t.reporterId),
		// 課題一覧の「削除した課題」（services/issues.ts の deletedIssuesQuery）。削除した課題だけの索引なので、ふだんの書き込みでは増えない
		index('issue_deleted_idx')
			.on(t.projectId, t.deletedAt)
			.where(sql`${t.deletedAt} is not null`),
		uniqueIndex('issue_project_backlog_key_uq').on(t.projectId, t.backlogKey),
		// 種別・カテゴリーを消すときの外部キー（SET NULL）で引く。ないと消す 1 行ごとに全プロジェクトの課題を読む
		// （db/fk-index.test.ts）。旧カテゴリーの列は常に null なので、この部分索引は空のまま
		index('issue_type_idx')
			.on(t.typeId)
			.where(sql`${t.typeId} is not null`),
		index('issue_category_idx')
			.on(t.legacyCategoryId)
			.where(sql`${t.legacyCategoryId} is not null`)
	]
);

/**
 * 課題の担当者（issue.assignee_ids を 1 人 1 行に開いたもの）。自分の課題（services/my-issues.ts）を、
 * プロジェクトの課題をすべて読まずに引くための索引で、アプリからは書かない。
 * issue の INSERT・UPDATE のトリガー（drizzle/20261128*_issue_assignee/migration.sql）が assignee_ids と
 * 完了かどうかに合わせて書き直す。issue テーブルを作り直すとトリガーが消えるので、作り直すマイグレーションでは
 * トリガーも作り直すこと（db/issue-assignee.test.ts が確かめる）。
 * user_id には外部キーを付けない（assignee_ids には消えたユーザーの ID が残りうる）
 */
export const issueAssignee = sqliteTable(
	'issue_assignee',
	{
		userId: text('user_id').notNull(),
		issueId: text('issue_id')
			.notNull()
			.references(() => issue.id, { onDelete: 'cascade' }),
		/** 課題が完了か（status = 'done'）。完了以外だけを読めるよう主キーに入れる */
		done: integer({ mode: 'boolean' }).notNull()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.done, t.issueId] }),
		index('issue_assignee_issue_idx').on(t.issueId)
	]
);

/**
 * 課題のウォッチ（Backlog のウォッチ）。通知は出さず、「ウォッチ中」の一覧（services/watches.ts）で未読を知らせる。
 * unread は issue の UPDATE のトリガー（drizzle/*_watch/migration.sql。削除した課題・アーカイブしたプロジェクトの課題では
 * 立てない形に drizzle/*_unread_counter/migration.sql で作り直した）が立て、課題を開いたとき（markIssueRead）と、
 * 自分で課題を書き込んだとき（同じ batch の clearOwnWatchUnread）に外す。issue テーブルを作り直すとトリガーが消えるので、
 * 作り直すマイグレーションではトリガーも作り直すこと（db/watch-trigger.test.ts が確かめる）。
 * unread の条件は `sql\`${watch.unread} = 1\`` のリテラルで書く（バインド変数だと SQLite は部分索引 watch_unread_idx を使えない）
 */
export const watch = sqliteTable(
	'watch',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		issueId: text('issue_id')
			.notNull()
			.references(() => issue.id, { onDelete: 'cascade' }),
		/** 自分だけのメモ（200 字まで） */
		note: text().notNull().default(''),
		unread: integer({ mode: 'boolean' }).notNull().default(false),
		createdAt: createdAt()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.issueId] }),
		index('watch_issue_idx').on(t.issueId),
		// サイドバーの未読数（未読の行だけを読む）
		index('watch_unread_idx')
			.on(t.userId)
			.where(sql`${t.unread} = 1`)
	]
);

/**
 * プロジェクト・ステータスごとの課題の数（削除した課題は数えない）。課題一覧の件数を、課題を数えずに出すために使う
 * （ステータス以外で絞らないとき。services/issue-list.ts）。アプリからは書かない。
 * issue の INSERT・UPDATE・DELETE のトリガー（drizzle/20261128*_project_issue_count/migration.sql）が書き直す。
 * issue テーブルを作り直すとトリガーが消えるので、作り直すマイグレーションではトリガーも作り直すこと
 * （db/project-issue-count.test.ts が確かめる）
 */
export const projectIssueCount = sqliteTable(
	'project_issue_count',
	{
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		status: text().notNull(),
		n: integer().notNull()
	},
	(t) => [primaryKey({ columns: [t.projectId, t.status] })]
);

export const comment = sqliteTable(
	'comment',
	{
		id: text().primaryKey(),
		issueId: text('issue_id')
			.notNull()
			.references(() => issue.id, { onDelete: 'cascade' }),
		authorId: text('author_id')
			.notNull()
			.references(() => user.id),
		body: text().notNull(),
		/** コメントと一緒に登録した属性の変更。null は普通のコメント。コメントを消すと issue_change に移る */
		changes: text({ mode: 'json' }).$type<IssueChangeItem[]>(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	// 課題の詳細は新しいものから決まった件数だけ読む（作成日時の順に並んだ索引なら、その件数だけ読んで止まる）
	(t) => [index('comment_issue_created_idx').on(t.issueId, t.createdAt, t.id)]
);

/** コメントへの絵文字リアクション。1 人が同じ絵文字を付けられるのは 1 回 */
export const commentReaction = sqliteTable(
	'comment_reaction',
	{
		commentId: text('comment_id')
			.notNull()
			.references(() => comment.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		emoji: text().notNull(),
		createdAt: createdAt()
	},
	(t) => [primaryKey({ columns: [t.commentId, t.userId, t.emoji] })]
);

/** ワークスペース共通のカスタム絵文字。リアクションには「:name:」で保存する */
export const customEmoji = sqliteTable(
	'custom_emoji',
	{
		id: text().primaryKey(),
		name: text().notNull(),
		creatorId: text('creator_id')
			.notNull()
			.references(() => user.id),
		contentType: text('content_type').notNull(),
		r2Key: text('r2_key').notNull(),
		createdAt: createdAt()
	},
	(t) => [uniqueIndex('custom_emoji_name_uq').on(t.name)]
);

/**
 * 課題の編集履歴。1 回の保存で 1 行。
 * id を主キーにしない（id の自動索引をなくし、挿入で書くのを表と (issue_id, created_at, id) の索引の 2 行にする。
 * D1 は索引の行も書き込みに数える）。1 件は課題・作成日時・id で引く（readDescriptionDiff）。
 * 表の順で並べる WITHOUT ROWID にはしない: 本文の差分（description_diff、1〜2KB）の行がはみ出しページを使い、
 * 1 行の容量が 2 倍ほど（本文 1,000 字で約 2.2KB → 4.7KB）になるため
 */
export const issueChange = sqliteTable(
	'issue_change',
	{
		id: text().notNull(),
		issueId: text('issue_id')
			.notNull()
			.references(() => issue.id, { onDelete: 'cascade' }),
		actorId: text('actor_id')
			.notNull()
			.references(() => user.id),
		// 本文の項目は { field: 'description', from: null, to: null }。前後の全文は description_diff に入れる
		changes: text({ mode: 'json' }).$type<IssueChangeItem[]>().notNull(),
		// 本文の変更前後 [before, after] の JSON（UTF-8）を deflate-raw で圧縮したもの。本文を変えていない行と、
		// 圧縮を入れる前の行は null（前の行は changes に全文が残っている）
		descriptionDiff: blob('description_diff', { mode: 'buffer' }),
		createdAt: createdAt()
	},
	// コメントと同じく、課題の詳細は新しいものから決まった件数だけ読む
	(t) => [index('issue_change_issue_created_idx').on(t.issueId, t.createdAt, t.id)]
);

// issueId が null の行は「仮置き」（起票・コメント投稿前にアップロードしたもの）
export const attachment = sqliteTable(
	'attachment',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		issueId: text('issue_id').references(() => issue.id, { onDelete: 'cascade' }),
		commentId: text('comment_id').references(() => comment.id, { onDelete: 'set null' }),
		uploaderId: text('uploader_id')
			.notNull()
			.references(() => user.id),
		filename: text().notNull(),
		contentType: text('content_type').notNull(),
		size: integer().notNull(),
		r2Key: text('r2_key').notNull(),
		createdAt: createdAt()
	},
	(t) => [
		uniqueIndex('attachment_r2_key_uq').on(t.r2Key),
		index('attachment_issue_idx').on(t.issueId),
		// コメントを消すときの外部キー（SET NULL）で引く。コメントに付けた添付だけの索引（db/fk-index.test.ts）
		index('attachment_comment_idx')
			.on(t.commentId)
			.where(sql`${t.commentId} is not null`),
		index('attachment_uploader_idx').on(t.uploaderId, t.issueId)
	]
);

export const NOTIFICATION_TYPES = [
	'assigned',
	'commented',
	'status_changed',
	'mentioned',
	/** 一括 API のまとめ通知。issueId は null で、projectId と count を持つ */
	'bulk_assigned',
	'bulk_mentioned',
	'bulk_updated'
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * アプリ内の通知。主キー (user_id, id) の順に並んだ表（WITHOUT ROWID）。id は uuidv7（時刻順）なので、
 * 人ごとの一覧はこの順に読んで止まり、挿入で書くのは表・未読の部分索引・未読数の 3 行（D1 は索引の行も書き込みに数える）。
 * WITHOUT ROWID は Drizzle で書けないので、マイグレーションの SQL（*_append_tables_layout）で付けている。
 * この表を作り直すマイグレーションでは WITHOUT ROWID とトリガーを付け直すこと（db/notification-indexes.test.ts・
 * db/user-unread.test.ts が確かめる）
 * issue_id・comment_id には外部キーを付けない。付けると、課題・コメントを 1 行消すたびに SQLite がこの表を全部読んで
 * 子の行を探す（この 2 列の索引はなく、足すと通知の挿入と削除の書き込みが増える）。課題・コメントを消すときは、
 * アプリがその通知を 1 回の文で消す（services/purge.ts、services/comments.ts の deleteComment）
 */
export const notification = sqliteTable(
	'notification',
	{
		id: text().notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id),
		actorId: text('actor_id')
			.notNull()
			.references(() => user.id),
		/** まとめ通知では null。外部キーなし（表の説明を参照） */
		issueId: text('issue_id'),
		/** まとめ通知の対象プロジェクト。課題ごとの通知では null */
		projectId: text('project_id').references(() => project.id, { onDelete: 'cascade' }),
		type: text({ enum: NOTIFICATION_TYPES }).notNull(),
		/** まとめ通知の課題数 */
		count: integer(),
		/** 外部キーなし（表の説明を参照） */
		commentId: text('comment_id'),
		fromStatus: text('from_status'),
		toStatus: text('to_status'),
		readAt: integer('read_at', { mode: 'timestamp_ms' }),
		createdAt: createdAt()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.id] }),
		// まとめ通知だけが project_id を持つ。保持期間より前のまとめ通知の削除（そのプロジェクトの created_at < ?）と、
		// 外部キーの削除（project_id = ?）をこの部分索引で引く
		index('notification_project_idx')
			.on(t.projectId, t.createdAt)
			.where(sql`${t.projectId} is not null`),
		// 人の未読だけを引く（課題を開いたときの既読・課題の詳細・すべて既読・プロジェクトや管理者から外したときの
		// トリガー）。統計のない DB（本番の D1）は、この索引があっても主キーの範囲（その人の通知すべて）を選ぶので、
		// 引く文は INDEXED BY でこの索引を指定する（services/notifications.ts の unreadNotifications、
		// drizzle/*_unread_index/migration.sql のトリガー）
		index('notification_unread_idx')
			.on(t.userId, t.issueId)
			.where(sql`${t.readAt} is null`)
	]
);

/**
 * ユーザーごとのサイドバーの未読数（通知・ウォッチ中）。画面を開くたびに未読を数えずに、この 1 行を読む
 * （services/notifications.ts の unreadCounts）。アプリからは書かない。
 * notification・watch の INSERT・UPDATE・DELETE のトリガーが数を足し引きし、見えなくなった未読（プロジェクトから外れた、
 * 管理者でなくなった、課題の削除、プロジェクトのアーカイブ）は project_member・user・issue・project のトリガーが既読にする
 * （ウォッチは外す）ので、ここには見える未読だけが数えられる（drizzle/20261208*_unread_counter/migration.sql）。
 * これらの表を作り直すとトリガーが消えるので、作り直すマイグレーションではトリガーも作り直すこと
 * （db/user-unread.test.ts が確かめる）
 */
export const userUnread = sqliteTable('user_unread', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	notifications: integer().notNull().default(0),
	watching: integer().notNull().default(0)
});

/**
 * プロジェクトごとの担当者の候補（無効化されていない参加者と管理者）。`[{ id, name, romaji, image }]` の JSON で、名前・ID の順。
 * 画面（課題の詳細・一覧・起票・タイムライン）と REST API のプロジェクトの詳細は、参加者を全員読まずにこの 1 行を読む
 * （services/assignable-cache.ts）。担当者の検証・通知の受け取り手など書き込みの判断は、元の表を読む。
 * アプリからは書かない。project_member・project・user のトリガーが、そのプロジェクトの候補を元の表から作り直す
 * （drizzle/*_project_assignable/migration.sql。ふりがなとアイコン写真は *_user_profile で足した）。
 * これらの表を作り直すとトリガーが消えるので、作り直すマイグレーションではトリガーも作り直すこと
 * （db/project-assignable.test.ts が確かめる）
 */
export const projectAssignable = sqliteTable('project_assignable', {
	projectId: text('project_id')
		.primaryKey()
		.references(() => project.id, { onDelete: 'cascade' }),
	users: text().notNull()
});

/** Webhook で送る出来事の選択。一括 API の起票・更新はそれぞれ created・updated に含める */
export const WEBHOOK_EVENTS = ['created', 'updated', 'commented', 'deleted'] as const;
export type WebhookEventKind = (typeof WEBHOOK_EVENTS)[number];

/** プロジェクトの Webhook（管理者が設定）。送信は webhooks/dispatch.ts。secret は署名に使うので平文 */
export const webhook = sqliteTable(
	'webhook',
	{
		id: text().primaryKey(),
		projectId: text('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		url: text().notNull(),
		secret: text().notNull(),
		events: text({ mode: 'json' }).$type<WebhookEventKind[]>().notNull(),
		/** 最後の送信の失敗（「HTTP 500」など）。成功したら null に戻す */
		lastError: text('last_error'),
		lastErrorAt: integer('last_error_at', { mode: 'timestamp_ms' }),
		createdBy: text('created_by')
			.notNull()
			.references(() => user.id),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(t) => [index('webhook_project_idx').on(t.projectId)]
);

/**
 * インスタンス全体の設定。行は 1 つだけ（id = 1）。行がなければ既定値（authz.ts の DEFAULT_HEAVY_OPS_POLICY）。
 * *_min_role は、その重い操作を使える最も低いロール（admin / member / guest。authz.ts の HeavyOpsPolicy）
 */
export const instanceSetting = sqliteTable('instance_setting', {
	id: integer().primaryKey(),
	apiMinRole: text('api_min_role').notNull().default('guest'),
	exportMinRole: text('export_min_role').notNull().default('member'),
	bulkEditMinRole: text('bulk_edit_min_role').notNull().default('guest'),
	/** サイドバーの左上のアイコン画像の ID（`<uuid>.<拡張子>`。R2 の app-icon/{id}）。null なら Tact のロゴ */
	appIconId: text('app_icon_id'),
	updatedAt: updatedAt()
});

export const INTEGRATION_PROVIDERS = ['slack'] as const;
export type IntegrationProviderId = (typeof INTEGRATION_PROVIDERS)[number];

/** 個人の外部連携。行があればオン */
export const userIntegration = sqliteTable(
	'user_integration',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		provider: text({ enum: INTEGRATION_PROVIDERS }).notNull(),
		/** 連携先でのユーザー ID（Slack は U…） */
		externalId: text('external_id').notNull(),
		createdAt: createdAt()
	},
	(t) => [primaryKey({ columns: [t.userId, t.provider] })]
);

// better-auth の Drizzle アダプタ（relations-v2）が使う。アプリ側のクエリはコア API（select/join）で書く。
export const relations = defineRelations(
	{ user, session, account, verification, rateLimit },
	(r) => ({
		user: { sessions: r.many.session(), accounts: r.many.account() },
		session: { user: r.one.user({ from: r.session.userId, to: r.user.id }) },
		account: { user: r.one.user({ from: r.account.userId, to: r.user.id }) }
	})
);
