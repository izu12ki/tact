import * as v from 'valibot';
import { command, query, requested } from '$app/server';
import { remoteContext, runCommand, runQuery } from '#lib/server/remote-helpers.ts';
import {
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
 * 引数の検証（valibot）が非同期なので for await で回す
 */
export const readAllNotifications = command(() =>
	runCommand(async () => {
		await markAllRead(remoteContext());
		void getUnreadCount().refresh();
		for await (const { query } of requested(getNotifications, 50)) void query.refresh();
	})
);
