ALTER TABLE `project` ADD `hours_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- 時間の入った課題があるプロジェクトは、今までどおり出す
UPDATE `project` SET `hours_enabled` = 1 WHERE EXISTS (SELECT 1 FROM `issue` WHERE `issue`.`project_id` = `project`.`id` AND (`issue`.`estimated_hours` IS NOT NULL OR `issue`.`actual_hours` IS NOT NULL));
