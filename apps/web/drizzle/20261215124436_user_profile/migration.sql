ALTER TABLE `user` ADD `name_romaji` text;--> statement-breakpoint
-- project_assignable の候補に、ふりがな（アルファベット）とアイコン写真の ID を足す（メンションの候補・担当者のアイコン）。
-- 20261209143610_project_assignable のトリガーを、同じ条件で JSON の形だけ変えて作り直し、今ある行も作り直す。
-- user_update は、ふりがなとアイコン写真が変わったときにも作り直す
DROP TRIGGER `project_assignable_member_insert`;--> statement-breakpoint
DROP TRIGGER `project_assignable_member_delete`;--> statement-breakpoint
DROP TRIGGER `project_assignable_project_insert`;--> statement-breakpoint
DROP TRIGGER `project_assignable_user_insert`;--> statement-breakpoint
DROP TRIGGER `project_assignable_user_update`;--> statement-breakpoint
DROP TRIGGER `project_assignable_user_delete`;--> statement-breakpoint
INSERT INTO `project_assignable` (`project_id`, `users`)
SELECT p.`id`, (
	SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
	FROM (
		SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
			WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
		UNION
		SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
	) c)
FROM `project` p WHERE 1
ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;--> statement-breakpoint
CREATE TRIGGER `project_assignable_member_insert` AFTER INSERT ON `project_member` BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE p.`id` = new.`project_id`
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;--> statement-breakpoint
CREATE TRIGGER `project_assignable_member_delete` AFTER DELETE ON `project_member` BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE p.`id` = old.`project_id`
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;--> statement-breakpoint
CREATE TRIGGER `project_assignable_project_insert` AFTER INSERT ON `project` BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE p.`id` = new.`id`
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;--> statement-breakpoint
-- 有効な管理者はすべてのプロジェクトの候補に入る
CREATE TRIGGER `project_assignable_user_insert` AFTER INSERT ON `user` WHEN new.`role` = 'admin' AND new.`disabled_at` IS NULL BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE 1
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;--> statement-breakpoint
-- 名前・ふりがな・アイコン写真・ロール・無効化が変わったとき。前か後が管理者ならすべてのプロジェクト、それ以外は参加しているプロジェクト
CREATE TRIGGER `project_assignable_user_update` AFTER UPDATE OF `name`, `name_romaji`, `image`, `role`, `disabled_at` ON `user`
	WHEN old.`name` IS NOT new.`name` OR old.`name_romaji` IS NOT new.`name_romaji` OR old.`image` IS NOT new.`image`
		OR old.`role` IS NOT new.`role` OR (old.`disabled_at` IS NULL) IS NOT (new.`disabled_at` IS NULL)
BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE old.`role` = 'admin' OR new.`role` = 'admin'
			OR p.`id` IN (SELECT `project_id` FROM `project_member` WHERE `user_id` = new.`id`)
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;--> statement-breakpoint
CREATE TRIGGER `project_assignable_user_delete` AFTER DELETE ON `user` WHEN old.`role` = 'admin' BEGIN
	INSERT INTO `project_assignable` (`project_id`, `users`)
	SELECT p.`id`, (
		SELECT json_group_array(json_object('id', c.`id`, 'name', c.`name`, 'romaji', c.`name_romaji`, 'image', c.`image`) ORDER BY c.`name`, c.`id`)
		FROM (
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `project_member` m JOIN `user` u ON u.`id` = m.`user_id`
				WHERE m.`project_id` = p.`id` AND u.`disabled_at` IS NULL
			UNION
			SELECT u.`id`, u.`name`, u.`name_romaji`, u.`image` FROM `user` u WHERE u.`role` = 'admin' AND u.`disabled_at` IS NULL
		) c)
	FROM `project` p WHERE 1
	ON CONFLICT (`project_id`) DO UPDATE SET `users` = excluded.`users`;
END;
