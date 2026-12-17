-- 完全削除（services/purge.ts）に向けて、外部キーの走査が子の表の全件読みにならないようにする。
-- SQLite は親の行を 1 行消すたびに、子の表をその列で探す。列が先頭の索引がないと子の表を全部読む
-- （課題 500 件・通知 3 万行で約 1,500 万行の読み取り。db/fk-index.test.ts が確かめる）。
-- - 通知の issue_id・comment_id の外部キーを外す（通知の表を作り直す）。この 2 列に索引を足すと通知の挿入と削除の
--   書き込みが増えるため。課題・コメントを消すときはアプリが通知を消す（services/purge.ts・comments.ts の deleteComment）
-- - 添付の comment_id、課題の type_id・category_id（旧列。常に null）に部分索引を足す
-- 通知の表は WITHOUT ROWID のまま（Drizzle は書けないので手で足している）。通知の表のトリガーは表と一緒に消えるので
-- 作り直す。通知を参照するほかの表のトリガー（unread_admin_demoted・unread_member_removed）は表の作り直しで壊れるので、
-- 外して作り直す（中身は *_unread_index と同じ）
PRAGMA foreign_keys=OFF;--> statement-breakpoint
DROP TRIGGER `unread_admin_demoted`;--> statement-breakpoint
DROP TRIGGER `unread_member_removed`;--> statement-breakpoint
CREATE TABLE `__new_notification` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`issue_id` text,
	`project_id` text,
	`type` text NOT NULL,
	`count` integer,
	`comment_id` text,
	`from_status` text,
	`to_status` text,
	`read_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `notification_pk` PRIMARY KEY(`user_id`, `id`),
	CONSTRAINT `fk_notification_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_notification_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`),
	CONSTRAINT `fk_notification_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON DELETE CASCADE
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_notification`(`id`, `user_id`, `actor_id`, `issue_id`, `project_id`, `type`, `count`, `comment_id`, `from_status`, `to_status`, `read_at`, `created_at`) SELECT `id`, `user_id`, `actor_id`, `issue_id`, `project_id`, `type`, `count`, `comment_id`, `from_status`, `to_status`, `read_at`, `created_at` FROM `notification`;--> statement-breakpoint
DROP TABLE `notification`;--> statement-breakpoint
ALTER TABLE `__new_notification` RENAME TO `notification`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notification_project_idx` ON `notification` (`project_id`,`created_at`) WHERE "notification"."project_id" is not null;--> statement-breakpoint
CREATE INDEX `notification_unread_idx` ON `notification` (`user_id`,`issue_id`) WHERE "notification"."read_at" is null;--> statement-breakpoint
CREATE INDEX `attachment_comment_idx` ON `attachment` (`comment_id`) WHERE "attachment"."comment_id" is not null;--> statement-breakpoint
CREATE INDEX `issue_type_idx` ON `issue` (`type_id`) WHERE "issue"."type_id" is not null;--> statement-breakpoint
CREATE INDEX `issue_category_idx` ON `issue` (`category_id`) WHERE "issue"."category_id" is not null;--> statement-breakpoint
CREATE TRIGGER `user_unread_notification_delete` AFTER DELETE ON `notification` WHEN old.`read_at` IS NULL BEGIN
	UPDATE `user_unread` SET `notifications` = `notifications` - 1 WHERE `user_id` = old.`user_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `user_unread_notification_insert` AFTER INSERT ON `notification` WHEN new.`read_at` IS NULL BEGIN
	INSERT INTO `user_unread` (`user_id`, `notifications`, `watching`) VALUES (new.`user_id`, 1, 0)
		ON CONFLICT (`user_id`) DO UPDATE SET `notifications` = `notifications` + 1;
END;
--> statement-breakpoint
CREATE TRIGGER `user_unread_notification_read` AFTER UPDATE OF `read_at` ON `notification`
	WHEN (old.`read_at` IS NULL) IS NOT (new.`read_at` IS NULL)
BEGIN
	INSERT INTO `user_unread` (`user_id`, `notifications`, `watching`)
		VALUES (new.`user_id`, CASE WHEN new.`read_at` IS NULL THEN 1 ELSE -1 END, 0)
		ON CONFLICT (`user_id`) DO UPDATE SET `notifications` = `notifications` + excluded.`notifications`;
END;
--> statement-breakpoint
CREATE TRIGGER `unread_admin_demoted` AFTER UPDATE OF `role` ON `user`
	WHEN old.`role` = 'admin' AND new.`role` IS NOT 'admin'
BEGIN
	UPDATE `notification` SET `read_at` = cast(unixepoch('subsecond') * 1000 as integer)
	WHERE (`user_id`, `id`) IN (SELECT `user_id`, `id` FROM `notification` INDEXED BY `notification_unread_idx`
		WHERE `user_id` = new.`id` AND `read_at` IS NULL
			AND NOT EXISTS (SELECT 1 FROM `project_member` m WHERE m.`user_id` = new.`id`
				AND m.`project_id` IN (`notification`.`project_id`, (SELECT `project_id` FROM `issue` WHERE `id` = `notification`.`issue_id`))));
	DELETE FROM `watch`
	WHERE `user_id` = new.`id`
		AND NOT EXISTS (SELECT 1 FROM `issue` i JOIN `project_member` m ON m.`project_id` = i.`project_id` AND m.`user_id` = new.`id`
			WHERE i.`id` = `watch`.`issue_id`);
END;
--> statement-breakpoint
CREATE TRIGGER `unread_member_removed` AFTER DELETE ON `project_member`
	WHEN (SELECT `role` FROM `user` WHERE `id` = old.`user_id`) IS NOT 'admin'
BEGIN
	UPDATE `notification` SET `read_at` = cast(unixepoch('subsecond') * 1000 as integer)
	WHERE (`user_id`, `id`) IN (SELECT `user_id`, `id` FROM `notification` INDEXED BY `notification_unread_idx`
		WHERE `user_id` = old.`user_id` AND `read_at` IS NULL
			AND (`project_id` = old.`project_id`
				OR (SELECT `project_id` FROM `issue` WHERE `id` = `notification`.`issue_id`) = old.`project_id`));
	DELETE FROM `watch`
	WHERE `user_id` = old.`user_id`
		AND (SELECT `project_id` FROM `issue` WHERE `id` = `watch`.`issue_id`) = old.`project_id`;
END;
