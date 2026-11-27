CREATE TABLE `assistantMessages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`userId` int NOT NULL,
	`role` enum('user','assistant') NOT NULL,
	`content` text NOT NULL,
	`payload` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `assistantMessages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `documents` MODIFY COLUMN `currency` varchar(3) NOT NULL DEFAULT 'USD';--> statement-breakpoint
ALTER TABLE `transactions` MODIFY COLUMN `currency` varchar(3) NOT NULL DEFAULT 'USD';--> statement-breakpoint
ALTER TABLE `services` ADD `features` text;--> statement-breakpoint
ALTER TABLE `services` ADD `priceMaxMinor` int;--> statement-breakpoint
ALTER TABLE `services` ADD `priceMaxOpen` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `services` ADD `priceNote` varchar(255);--> statement-breakpoint
ALTER TABLE `users` ADD `passwordHash` varchar(255);--> statement-breakpoint
ALTER TABLE `workspaces` ADD `logoUrl` mediumtext;--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_email_uq` UNIQUE(`email`);--> statement-breakpoint
CREATE INDEX `assistant_thread_idx` ON `assistantMessages` (`workspaceId`,`userId`,`createdAt`);