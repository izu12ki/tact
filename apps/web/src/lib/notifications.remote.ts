import * as v from 'valibot';
import { command, query, requested } from '$app/server';
import { remoteContext, runCommand, runQuery } from '#lib/server/remote-helpers.ts';
import {
	keepsOlderPages,
	listNotifications,
	markAllRead,
	markRead,
	unreadCounts
} from '#lib/server/services/notifications.ts';

/** サイドバーの未読数（通知とウォッチ中）。トリガーが保つ 1 行を読む（services/notifications.ts の unreadCounts） */
export const getUnreadCount = query(() => runQuery(() => unreadCounts(remoteContext())));

/** 通知の 1 ページ（25 件）。before は前のページの最後の通知の ID（「さらに表示」） */
export const getNotifications = query(v.object({ before: v.optional(v.string()) }), ({ before }) =>
	runQuery(() => listNotifications(remoteContext(), { before }))
);

export const openNotification = command(v.object({ id: v.string() }), ({ id }) =>
	runCommand(async () => {
		const res = await markRead(remoteContext(), id);
		void getUnreadCount().refresh();
		void getNotifications({}).refresh();
		return res;
	})
);

/**
 * すべて既読にする。画面が読み込んだページ（.updates で渡した getNotifications）を、同じ応答で取り直す。
 * 1 ページ目を先に読み、その境目が続きのページの境目と同じときだけ続きのページも読む（ずれたときは、画面が新しい
 * 境目から読み直すので、古い境目のページを読まない。keepsOlderPages）。
 * 引数の検証（valibot）が非同期なので for await で回す
 */
export const readAllNotifications = command(() =>
	runCommand(async () => {
		const ctx = remoteContext();
		await markAllRead(ctx);
		void getUnreadCount().refresh();
		const pages = [];
		for await (const page of requested(getNotifications, 50)) pages.push(page);
		const firstPage = pages.find((p) => p.arg.before === undefined);
		const older = pages.filter((p) => p.arg.before !== undefined);
		if (!firstPage) {
			for (const p of older) void p.query.refresh();
			return;
		}
		const first = await listNotifications(ctx);
		firstPage.query.set(first);
		if (
			keepsOlderPages(
				first,
				older.map((p) => p.arg.before!)
			)
		)
			for (const p of older) void p.query.refresh();
	})
);
