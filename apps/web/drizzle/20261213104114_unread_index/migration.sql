-- 人の未読を引く部分索引を (issue_id, user_id) から (user_id, issue_id) に変え、人の未読をまとめて引く文
-- （すべて既読・プロジェクトや管理者から外したときのトリガー）が、その人の通知すべてではなく未読だけを読むようにする。
-- 本番の D1 は統計（sqlite_stat1）がなく、この索引があっても主キー (user_id, id) の範囲を選ぶので、
-- INDEXED BY で索引を指定する。トリガーの UPDATE・DELETE の対象には INDEXED BY を書けないので、
-- 索引で引いた (user_id, id) の行を主キーで更新する
CREATE INDEX `notification_unread_idx` ON `notification` (`user_id`,`issue_id`) WHERE "notification"."read_at" is null;--> statement-breakpoint
DROP INDEX `notification_issue_unread_idx`;--> statement-breakpoint
DROP TRIGGER `unread_admin_demoted`;--> statement-breakpoint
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
DROP TRIGGER `unread_member_removed`;--> statement-breakpoint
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
