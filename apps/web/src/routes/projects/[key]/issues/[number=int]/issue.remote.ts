import * as v from 'valibot';
import { command, form, query, requested } from '$app/server';
import { hasBarAttributes } from '#lib/comment-bar.ts';
import { attachmentUrl, isSafeImage } from '#lib/attachment-rules.ts';
import { existingCustomValues } from '#lib/custom-fields.ts';
import { can } from '#lib/server/authz.ts';
import { renderMarkdown } from '#lib/markdown/render.ts';
import { getUnreadCount } from '#lib/notifications.remote.ts';
import { AppError } from '#lib/server/errors.ts';
import type { AppContext } from '#lib/server/context.ts';
import type { IssuePatch } from '#lib/server/services/issue-input.ts';
import { remoteContext, runCommand, runForm, runQuery } from '#lib/server/remote-helpers.ts';
import type { ProjectRow } from '#lib/server/services/projects.ts';
import { deleteAttachment, getAttachmentRows } from '#lib/server/services/attachments.ts';
import {
	addComment,
	deleteComment,
	editComment,
	getRecentCommentRows,
	toggleReaction
} from '#lib/server/services/comments.ts';
import {
	getActivityRows,
	getIssueCoreRows,
	getIssueDetailRows
} from '#lib/server/services/issue-detail.ts';
import {
	readDescriptionDiff,
	listParentCandidates,
	updateIssue,
	updateIssueWithComment
} from '#lib/server/services/issues.ts';
import { markIssueRead } from '#lib/server/services/notifications.ts';
import { visibleProjectKeys } from '#lib/server/services/projects.ts';
import { unwatchIssue, watchIssue } from '#lib/server/services/watches.ts';

const IssueRef = v.object({
	key: v.string(),
	number: v.pipe(v.number(), v.integer(), v.minValue(1))
});

const IssueRefFields = IssueRef.entries;
const opt = v.optional(v.string());

/** 画面が送る customFields（JSON の文字列）をオブジェクトにする。壊れていれば 400（runForm と同じ AppError） */
function parseCustomFieldsJson(raw: string | undefined): Record<string, unknown> | undefined {
	if (raw === undefined) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new AppError('validation', 'カスタム属性の値が正しくありません');
	}
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new AppError('validation', 'カスタム属性の値が正しくありません');
	}
	return parsed as Record<string, unknown>;
}

/** コメント・添付を変更・削除できるかを決める、プロジェクトと課題の状態 */
interface WriteState {
	project: Pick<ProjectRow, 'key' | 'archivedAt'>;
	issue: { deletedAt: Date | null };
}

type CommentRows = Awaited<ReturnType<typeof getActivityRows>>['comments'];
type AttachmentRows = Awaited<ReturnType<typeof getAttachmentRows>>['attachments'];

/** 画面に出すコメント（自分が編集・削除できるか付き）。課題の詳細と getComments で同じ形にする */
function commentViews(ctx: AppContext, { project, issue }: WriteState, comments: CommentRows) {
	return comments.map((c) => ({
		...c,
		canModify:
			!project.archivedAt &&
			!issue.deletedAt &&
			can(ctx.actor, 'comment:modify', { authorId: c.authorId })
	}));
}

/** 画面に出す添付（URL・画像か・自分が削除できるか付き）。課題の詳細と getAttachments で同じ形にする */
function attachmentViews(
	ctx: AppContext,
	{ project, issue }: WriteState,
	attachments: AttachmentRows
) {
	return attachments.map((a) => ({
		...a,
		url: attachmentUrl(project.key, a.id),
		isImage: isSafeImage(a.contentType),
		canDelete:
			!project.archivedAt &&
			!issue.deletedAt &&
			can(ctx.actor, 'attachment:delete', { uploaderId: a.uploaderId })
	}));
}

type IssueRow = Awaited<ReturnType<typeof getIssueCoreRows>>['issue'];
type CustomFieldDefs = Awaited<ReturnType<typeof getIssueCoreRows>>['customFields'];

/** 画面に渡す課題（詳細と getIssueCore で同じ形）。消した属性・選択肢の値は送らず、本文は HTML にして付ける */
function issueView(issue: IssueRow, customFields: CustomFieldDefs, projectKeys: Set<string>) {
	return {
		...issue,
		customValues: existingCustomValues(customFields, issue.customValues),
		descriptionHtml: renderMarkdown(issue.description, { projectKeys })
	};
}

/**
 * 課題の詳細。コメント・変更履歴・添付も同じリクエスト（同じ batch）で返す。リクエストを分けると、Workers の
 * リクエスト数とアクセス権の確認の読み取りがその数だけかかる。コメントの投稿などのあとは getComments・getAttachments
 * だけを取り直す（画面は届いた値をそれらの query に入れて使う）。
 * コメントと変更履歴は新しいものだけを返す（RECENT_ACTIVITY_COUNT。それより前は画面で開いたときに getAllActivity で取る）
 */
export const getIssueDetail = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(async () => {
		// 同時に呼んで、詳細と同じ読み取りの batch（DB への 1 往復）に入れる
		const [
			{
				project,
				issue,
				children,
				assignees,
				categories,
				milestones,
				customFields,
				watching,
				unread,
				unreadCounts,
				comments,
				changes,
				commentTotal,
				changeTotal,
				attachments
			},
			projectKeys
		] = await Promise.all([getIssueDetailRows(ctx, key, number), visibleProjectKeys(ctx)]);
		const res = { reporterId: issue.reporterId };
		// 削除した課題は閲覧だけできる
		const writable = !project.archivedAt && !issue.deletedAt;
		const state = { project, issue };
		return {
			/** この詳細を取った引数。コメント・添付の query をこれで作る（届いた値を入れる先） */
			ref: { key, number },
			issue: issueView(issue, customFields, projectKeys),
			// コメントの Markdown はブラウザで HTML にする（IssueView）。課題キーをリンクにするのに使う
			projectKeys: [...projectKeys],
			assignees,
			categories,
			customFields,
			// 完了済みは選択肢から外す。ただし現在設定されているものは残す
			milestones: milestones.filter((m) => !m.completedAt || m.id === issue.milestoneId),
			children,
			watching,
			/** 開いたときに既読にするものがあるか。なければ画面は既読のリクエストを送らず、unreadCounts でサイドバーを更新する */
			unread,
			unreadCounts,
			/** 新しいコメント（古い順）と、コメントの件数（返さなかったものも含む） */
			comments: commentViews(ctx, state, comments),
			commentTotal,
			/** 新しい変更履歴（古い順）と、変更履歴の件数 */
			changes,
			changeTotal,
			attachments: attachmentViews(ctx, state, attachments),
			perms: {
				writable,
				create: writable && can(ctx.actor, 'issue:create'),
				comment: writable && can(ctx.actor, 'comment:create'),
				edit: writable && can(ctx.actor, 'issue:edit', res),
				changeStatus: writable && can(ctx.actor, 'issue:changeStatus', res),
				assign: writable && can(ctx.actor, 'issue:assign', res),
				delete: writable && can(ctx.actor, 'issue:delete', res),
				watch: writable && can(ctx.actor, 'issue:watch')
			}
		};
	});
});

/**
 * 課題と新しい変更履歴（詳細と同じ形）。保存の後に取り直す（保存で変わるのはこれだけ）。開いたときは詳細と一緒に届くので、
 * 画面は届いた詳細の値をこの query に入れて使う（IssueView）。カンバン・タイムラインでシートの課題を動かしたあとも取り直す
 */
export const getIssueCore = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(async () => {
		// 同時に呼んで、同じ読み取りの batch（DB への 1 往復）に入れる
		const [{ issue, customFields, changes, changeTotal }, projectKeys] = await Promise.all([
			getIssueCoreRows(ctx, key, number),
			visibleProjectKeys(ctx)
		]);
		return { issue: issueView(issue, customFields, projectKeys), changes, changeTotal };
	});
});

/** 親課題の候補。プロジェクトの課題数だけ増えるので、詳細とは別に親課題の欄を使うときだけ取る */
export const getParentCandidates = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(() => listParentCandidates(ctx, key, number));
});

/**
 * 新しいコメント（課題の詳細と同じ件数、古い順）とコメントの件数。
 * コメントは Markdown のまま返し、ブラウザで HTML にする（IssueView）。サーバーで変換すると
 * 件数に比例して CPU 時間がかかり、コメントの多い課題で Workers Free の 10ms を超えるため。
 * 開いたときは課題の詳細と一緒に届くので、これはコメントの投稿・編集・削除・リアクションのあとに取り直すときに使う
 */
export const getComments = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(async () => {
		const { comments, commentTotal, ...state } = await getRecentCommentRows(ctx, key, number);
		return { items: commentViews(ctx, state, comments), total: commentTotal };
	});
});

/**
 * すべてのコメントと変更履歴（古い順）。画面で「以前の◯件を表示」を押したとき・リンク先のコメントが
 * 新しいものに入っていないときに取る。開いている間は、コメントの投稿などのあとに画面が求めたら取り直す（refreshRequestedActivity）
 */
export const getAllActivity = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(async () => {
		const { comments, changes, ...state } = await getActivityRows(ctx, key, number);
		return { comments: commentViews(ctx, state, comments), changes };
	});
});

/**
 * 画面が getAllActivity を開いていて取り直しを求めたら（.updates）、同じ課題のものだけ同じ応答で返す。
 * 引数の検証（valibot）が非同期なので for await で回す
 */
async function refreshRequestedActivity(key: string, number: number) {
	for await (const { arg, query } of requested(getAllActivity, 1)) {
		if (arg.key === key && arg.number === number) void query.refresh();
	}
}

/** 履歴の本文の変更前後（圧縮して残してあるので、差分を開いたときに 1 件だけ読む） */
export const getDescriptionDiff = query(
	v.object({ ...IssueRefFields, changeId: v.string(), createdAt: v.optional(v.number()) }),
	({ key, number, changeId, createdAt }) => {
		const ctx = remoteContext();
		return runQuery(() => readDescriptionDiff(ctx, key, number, changeId, createdAt));
	}
);

/** 添付。開いたときは課題の詳細と一緒に届くので、これはコメントの投稿・添付の削除のあとに取り直すときに使う */
export const getAttachments = query(IssueRef, ({ key, number }) => {
	const ctx = remoteContext();
	return runQuery(async () => {
		const { attachments, ...state } = await getAttachmentRows(ctx, key, number);
		return attachmentViews(ctx, state, attachments);
	});
});

export const saveIssue = form(
	v.object({
		...IssueRefFields,
		title: opt,
		typeId: opt,
		resolution: opt,
		description: opt,
		status: opt,
		priority: opt,
		assigneeIds: v.optional(v.array(v.string())),
		parentNumber: opt,
		categoryIds: v.optional(v.array(v.string())),
		milestoneId: opt,
		startDate: opt,
		dueDate: opt,
		// 文字列のまま送る（数のフィールドにすると空欄が undefined になり、消して保存できない）
		estimatedHours: opt,
		actualHours: opt,
		// 変えた属性だけの JSON（{ 属性ID: 値 | null }）。IssueView の dropUnchanged が作る
		customFields: opt
	}),
	({ key, number, customFields, ...rest }) =>
		runForm(async () => {
			const input = { ...rest, customFields: parseCustomFieldsJson(customFields) };
			const changed = await updateIssue(remoteContext(), key, number, input);
			// 保存で変わる課題と変更履歴だけを取り直し、同じ応答で返す（コメント・選択肢の一覧などは変わらないので読まない）。
			// 何も変わらなくても返す。1 つも取り直さないと、ブラウザは画面のすべての query を取り直す
			void getIssueCore({ key, number }).refresh();
			// 本文で参照した添付は、保存で課題に紐付く
			if (changed.includes('description')) void getAttachments({ key, number }).refresh();
			return { saved: true };
		})
);

/**
 * 課題の詳細の下の欄の「登録」。コメントと一部の属性の変更を 1 回で送る（IssueView。変えた属性だけを送る）。
 * 登録の後は、変わったものだけを取り直して同じ応答で返す: 属性を変えたら課題と変更履歴、コメントがあれば
 * コメント・添付と、画面が開いていればすべてのコメントと変更履歴。どちらもなければ updateIssueWithComment が断るので、
 * 何も取り直さない応答にはならない（1 つも取り直さないと、ブラウザは画面のすべての query を取り直す）
 */
export const postActivity = form(
	v.object({
		...IssueRefFields,
		body: opt,
		status: opt,
		resolution: opt,
		milestoneId: opt,
		startDate: opt,
		dueDate: opt,
		// 文字列のまま送る（saveIssue と同じ。数のフィールドにすると空欄が undefined になり、消して保存できない）
		estimatedHours: opt,
		actualHours: opt,
		assigneeIds: v.optional(v.array(v.string()))
	}),
	({ key, number, ...input }) =>
		runForm(async () => {
			// 属性の項目がなく本文がある送信は、コメントの投稿（addComment）と同じ読み取りで済ませる
			const { changed, commentId } =
				!hasBarAttributes(input) && input.body?.trim()
					? {
							changed: [] as (keyof IssuePatch)[],
							commentId: (await addComment(remoteContext(), key, number, { body: input.body })).id
						}
					: await updateIssueWithComment(remoteContext(), key, number, input);
			if (changed.length > 0) void getIssueCore({ key, number }).refresh();
			if (commentId) {
				void getComments({ key, number }).refresh();
				// コメントで参照した添付は、登録でコメントに紐付く
				void getAttachments({ key, number }).refresh();
				await refreshRequestedActivity(key, number);
			}
			return { changed, commentId };
		})
);

export const updateComment = form(
	v.object({ ...IssueRefFields, commentId: v.string(), body: v.string() }),
	({ key, number, commentId, body }) =>
		runForm(async () => {
			await editComment(remoteContext(), key, number, commentId, { body });
			void getComments({ key, number }).refresh();
			void getAttachments({ key, number }).refresh();
			await refreshRequestedActivity(key, number);
		})
);

export const removeComment = command(
	v.object({ ...IssueRefFields, commentId: v.string() }),
	({ key, number, commentId }) =>
		runCommand(async () => {
			const movedChanges = await deleteComment(remoteContext(), key, number, commentId);
			void getComments({ key, number }).refresh();
			// 一緒に登録した属性の変更は、コメントを消すと変更履歴の項目として残る
			if (movedChanges) void getIssueCore({ key, number }).refresh();
			await refreshRequestedActivity(key, number);
		})
);

export const reactToComment = command(
	v.object({ ...IssueRefFields, commentId: v.string(), emoji: v.string() }),
	({ key, number, commentId, emoji }) =>
		runCommand(async () => {
			await toggleReaction(remoteContext(), key, number, commentId, { emoji });
			void getComments({ key, number }).refresh();
			await refreshRequestedActivity(key, number);
		})
);

export const removeAttachment = command(
	v.object({ ...IssueRefFields, attachmentId: v.string() }),
	({ key, number, attachmentId }) =>
		runCommand(async () => {
			await deleteAttachment(remoteContext(), attachmentId);
			void getAttachments({ key, number }).refresh();
		})
);

export const readIssueNotifications = command(IssueRef, ({ key, number }) =>
	runCommand(async () => {
		await markIssueRead(remoteContext(), key, number);
		void getUnreadCount().refresh();
	})
);

/** ウォッチの付け外し。サイドバーのウォッチ中の未読数も取り直す（外した課題が未読だったとき） */
export const setWatching = command(
	v.object({ ...IssueRefFields, watching: v.boolean() }),
	({ key, number, watching }) =>
		runCommand(async () => {
			const ctx = remoteContext();
			if (watching) await watchIssue(ctx, key, number);
			else await unwatchIssue(ctx, key, number);
			void getUnreadCount().refresh();
			return { watching };
		})
);
