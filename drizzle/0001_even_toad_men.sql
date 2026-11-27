CREATE TABLE `digestOwnerDeliveries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`runId` int NOT NULL,
	`ownerPersonId` int NOT NULL,
	`status` enum('claimed','sent') NOT NULL DEFAULT 'claimed',
	`itemCount` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`sentAt` timestamp,
	CONSTRAINT `digestOwnerDeliveries_id` PRIMARY KEY(`id`),
	CONSTRAINT `digest_owner_delivery_run_person_uq` UNIQUE(`runId`,`ownerPersonId`)
);
--> statement-breakpoint
CREATE TABLE `digestRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`boardId` int NOT NULL,
	`localDate` varchar(10) NOT NULL,
	`status` enum('running','completed','failed') NOT NULL DEFAULT 'running',
	`overdueCount` int NOT NULL DEFAULT 0,
	`ownerCount` int NOT NULL DEFAULT 0,
	`error` text,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	CONSTRAINT `digestRuns_id` PRIMARY KEY(`id`),
	CONSTRAINT `digest_runs_board_date_uq` UNIQUE(`boardId`,`localDate`)
);
--> statement-breakpoint
CREATE TABLE `workBoards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`stableKey` varchar(96),
	`name` varchar(200) NOT NULL,
	`completionEnabled` boolean NOT NULL DEFAULT true,
	`digestEnabled` boolean NOT NULL DEFAULT false,
	`digestTaskUid` varchar(160),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `workBoards_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_boards_workspace_stable_uq` UNIQUE(`workspaceId`,`stableKey`)
);
--> statement-breakpoint
CREATE TABLE `workCellValues` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`columnId` int NOT NULL,
	`value` text,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `workCellValues_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_cell_item_column_uq` UNIQUE(`itemId`,`columnId`)
);
--> statement-breakpoint
CREATE TABLE `workColumns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`boardId` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`type` enum('text','number','date','status','person') NOT NULL,
	`options` json,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `workColumns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `workGroups` (
	`id` int AUTO_INCREMENT NOT NULL,
	`boardId` int NOT NULL,
	`stableKey` varchar(96),
	`name` varchar(200) NOT NULL,
	`color` varchar(32) NOT NULL DEFAULT '#858585',
	`collapsed` boolean NOT NULL DEFAULT false,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `workGroups_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_groups_board_stable_uq` UNIQUE(`boardId`,`stableKey`)
);
--> statement-breakpoint
CREATE TABLE `workItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`boardId` int NOT NULL,
	`groupId` int NOT NULL,
	`stableKey` varchar(120),
	`title` varchar(500) NOT NULL,
	`status` enum('Not started','Working on it','Stuck','In review','Done') NOT NULL DEFAULT 'Not started',
	`ownerPersonId` int,
	`startDate` varchar(10),
	`dueDate` varchar(10),
	`priority` enum('Critical','High','Medium','Low') NOT NULL DEFAULT 'Medium',
	`notes` text,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `workItems_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_items_board_stable_uq` UNIQUE(`boardId`,`stableKey`)
);
--> statement-breakpoint
CREATE TABLE `workNotifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`boardId` int NOT NULL,
	`itemId` int NOT NULL,
	`recipientPersonId` int NOT NULL,
	`kind` enum('completion','overdue_digest') NOT NULL,
	`digestDate` varchar(10),
	`title` varchar(240) NOT NULL,
	`body` text NOT NULL,
	`readAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `workNotifications_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_notifications_completion_uq` UNIQUE(`kind`,`itemId`),
	CONSTRAINT `work_notifications_digest_uq` UNIQUE(`kind`,`boardId`,`digestDate`,`recipientPersonId`)
);
--> statement-breakpoint
CREATE TABLE `workPeople` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`stableKey` varchar(120),
	`name` varchar(160) NOT NULL,
	`role` varchar(160) NOT NULL DEFAULT 'Team member',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `workPeople_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_people_workspace_stable_uq` UNIQUE(`workspaceId`,`stableKey`)
);
--> statement-breakpoint
CREATE TABLE `workspaceMembers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`userId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `workspaceMembers_id` PRIMARY KEY(`id`),
	CONSTRAINT `workspace_members_workspace_user_uq` UNIQUE(`workspaceId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` int AUTO_INCREMENT NOT NULL,
	`stableKey` varchar(96) NOT NULL,
	`name` varchar(200) NOT NULL,
	`websiteUrl` varchar(2048) NOT NULL DEFAULT '',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `workspaces_id` PRIMARY KEY(`id`),
	CONSTRAINT `workspaces_stable_key_uq` UNIQUE(`stableKey`)
);
--> statement-breakpoint
CREATE INDEX `digest_owner_delivery_run_idx` ON `digestOwnerDeliveries` (`runId`);--> statement-breakpoint
CREATE INDEX `digest_runs_board_date_idx` ON `digestRuns` (`boardId`,`localDate`);--> statement-breakpoint
CREATE INDEX `work_boards_workspace_idx` ON `workBoards` (`workspaceId`);--> statement-breakpoint
CREATE INDEX `work_boards_digest_task_idx` ON `workBoards` (`digestTaskUid`);--> statement-breakpoint
CREATE INDEX `work_cell_column_idx` ON `workCellValues` (`columnId`);--> statement-breakpoint
CREATE INDEX `work_columns_board_idx` ON `workColumns` (`boardId`);--> statement-breakpoint
CREATE INDEX `work_groups_board_idx` ON `workGroups` (`boardId`);--> statement-breakpoint
CREATE INDEX `work_items_board_group_idx` ON `workItems` (`boardId`,`groupId`);--> statement-breakpoint
CREATE INDEX `work_items_owner_idx` ON `workItems` (`ownerPersonId`);--> statement-breakpoint
CREATE INDEX `work_items_due_idx` ON `workItems` (`dueDate`);--> statement-breakpoint
CREATE INDEX `work_notifications_workspace_idx` ON `workNotifications` (`workspaceId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `work_people_workspace_idx` ON `workPeople` (`workspaceId`);--> statement-breakpoint
CREATE INDEX `workspace_members_user_idx` ON `workspaceMembers` (`userId`);