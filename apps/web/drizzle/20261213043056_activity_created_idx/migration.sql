DROP INDEX `comment_issue_idx`;--> statement-breakpoint
DROP INDEX `issue_change_issue_idx`;--> statement-breakpoint
CREATE INDEX `comment_issue_created_idx` ON `comment` (`issue_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `issue_change_issue_created_idx` ON `issue_change` (`issue_id`,`created_at`,`id`);