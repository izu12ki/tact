-- 通知を、人ごとに引く順に並んだ表（WITHOUT ROWID、主キー (user_id, id)）に作り直す。D1 は索引の行も書き込みに
-- 数えるので、id の自動索引と (user_id, created_at) の索引をなくす（通知の挿入 5 → 3 行）。
-- Drizzle は WITHOUT ROWID を書けないので、生成した SQL に手で足している。
-- 変更履歴は id を主キーにしない普通の表に作り直し、id の自動索引をなくす（挿入 3 → 2 行）。本文の差分の行が
-- 大きい（1〜2KB）ので WITHOUT ROWID にはしない（はみ出しページで容量が 2 倍ほどになる）。
-- uuidv7 でない ID（画面のまとめて操作の通知。先頭が操作と人の SHA-256 で時刻順でない）は、作成日時を先頭にした
-- uuidv7 の形に書き換える
-- （一覧を id の順に並べ、保持期間の削除が id の範囲で引くため。notifications/index.ts の bulkNotificationId と同じ形）。
-- notification を参照するトリガーは、表を消すと一緒に消える（他の表のものは表の作り直しで壊れる）ので、外して作り直す
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_issue_change` (
	`id` text NOT NULL,
	`issue_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`changes` text NOT NULL,
	`description_diff` blob,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_issue_change_issue_id_issue_id_fk` FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_issue_change_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`)
);
--> statement-breakpoint
INSERT INTO `__new_issue_change`(`id`, `issue_id`, `actor_id`, `changes`, `description_diff`, `created_at`) SELECT `id`, `issue_id`, `actor_id`, `changes`, `description_diff`, `created_at` FROM `issue_change`;--> statement-breakpoint
DROP TABLE `issue_change`;--> statement-breakpoint
ALTER TABLE `__new_issue_change` RENAME TO `issue_change`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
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
	CONSTRAINT `fk_notification_issue_id_issue_id_fk` FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_notification_project_id_project_id_fk` FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_notification_comment_id_comment_id_fk` FOREIGN KEY (`comment_id`) REFERENCES `comment`(`id`) ON DELETE CASCADE
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_notification`(`id`, `user_id`, `actor_id`, `issue_id`, `project_id`, `type`, `count`, `comment_id`, `from_status`, `to_status`, `read_at`, `created_at`) SELECT CASE WHEN substr(`id`, 15, 1) <> '7' THEN substr(printf('%012x', `created_at`), 1, 8) || '-' || substr(printf('%012x', `created_at`), 9, 4) || '-7' || substr(`id`, 16) ELSE `id` END, `user_id`, `actor_id`, `issue_id`, `project_id`, `type`, `count`, `comment_id`, `from_status`, `to_status`, `read_at`, `created_at` FROM `notification`;--> statement-breakpoint
DROP TABLE `notification`;--> statement-breakpoint
ALTER TABLE `__new_notification` RENAME TO `notification`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `issue_change_issue_created_idx` ON `issue_change` (`issue_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `notification_project_idx` ON `notification` (`project_id`,`created_at`) WHERE "notification"."project_id" is not null;--> statement-breakpoint
CREATE INDEX `notification_issue_unread_idx` ON `notification` (`issue_id`,`user_id`) WHERE "notification"."read_at" is null;--> statement-breakpoint
CREATE TRIGGER `unread_admin_demoted` AFTER UPDATE OF `role` ON `user`
	WHEN old.`role` = 'admin' AND new.`role` IS NOT 'admin'
BEGIN
	UPDATE `notification` SET `read_at` = cast(unixepoch('subsecond') * 1000 as integer)
	WHERE `user_id` = new.`id` AND `read_at` IS NULL
		AND NOT EXISTS (SELECT 1 FROM `project_member` m WHERE m.`user_id` = new.`id`
			AND m.`project_id` IN (`notification`.`project_id`, (SELECT `project_id` FROM `issue` WHERE `id` = `notification`.`issue_id`)));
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
	WHERE `user_id` = old.`user_id` AND `read_at` IS NULL
		AND (`project_id` = old.`project_id`
			OR (SELECT `project_id` FROM `issue` WHERE `id` = `notification`.`issue_id`) = old.`project_id`);
	DELETE FROM `watch`
	WHERE `user_id` = old.`user_id`
		AND (SELECT `project_id` FROM `issue` WHERE `id` = `watch`.`issue_id`) = old.`project_id`;
END;
--> statement-breakpoint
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
