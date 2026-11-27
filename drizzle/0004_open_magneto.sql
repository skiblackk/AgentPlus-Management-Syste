CREATE TABLE `activities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`actorUserId` int,
	`kind` varchar(40) NOT NULL,
	`entityType` varchar(40),
	`entityId` int,
	`summary` varchar(400) NOT NULL,
	`amountMinor` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `activities_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `auditLogs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`actorUserId` int,
	`action` varchar(60) NOT NULL,
	`entityType` varchar(40) NOT NULL,
	`entityId` int NOT NULL,
	`detail` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `auditLogs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `businessNotifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`kind` varchar(40) NOT NULL,
	`title` varchar(200) NOT NULL,
	`body` varchar(500) NOT NULL DEFAULT '',
	`link` varchar(200),
	`readAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `businessNotifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `clientNotes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`clientId` int NOT NULL,
	`kind` enum('note','call','email','meeting','whatsapp','follow_up') NOT NULL DEFAULT 'note',
	`body` text NOT NULL,
	`followUpOn` varchar(10),
	`followUpDone` boolean NOT NULL DEFAULT false,
	`authorUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `clientNotes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `clients` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`code` varchar(24) NOT NULL,
	`name` varchar(200) NOT NULL,
	`company` varchar(200),
	`phone` varchar(40),
	`email` varchar(320),
	`location` varchar(200),
	`type` enum('lead','prospect','active','previous','inactive') NOT NULL DEFAULT 'lead',
	`source` varchar(120),
	`notes` text,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `clients_id` PRIMARY KEY(`id`),
	CONSTRAINT `clients_workspace_code_uq` UNIQUE(`workspaceId`,`code`)
);
--> statement-breakpoint
CREATE TABLE `documentItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`documentId` int NOT NULL,
	`description` varchar(400) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`unitPriceMinor` int NOT NULL DEFAULT 0,
	`sortOrder` int NOT NULL DEFAULT 0,
	CONSTRAINT `documentItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`type` enum('quotation','invoice','receipt','statement','proposal') NOT NULL DEFAULT 'invoice',
	`number` varchar(40) NOT NULL,
	`clientId` int NOT NULL,
	`projectId` int,
	`status` enum('draft','sent','partial','paid','overdue','void') NOT NULL DEFAULT 'draft',
	`issueDate` varchar(10) NOT NULL,
	`dueDate` varchar(10),
	`currency` varchar(3) NOT NULL DEFAULT 'SGD',
	`subtotalMinor` int NOT NULL DEFAULT 0,
	`discountMinor` int NOT NULL DEFAULT 0,
	`taxPercent` int NOT NULL DEFAULT 0,
	`totalMinor` int NOT NULL DEFAULT 0,
	`notes` text,
	`paymentInstructions` text,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `documents_id` PRIMARY KEY(`id`),
	CONSTRAINT `documents_workspace_number_uq` UNIQUE(`workspaceId`,`number`)
);
--> statement-breakpoint
CREATE TABLE `projectMembers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`userId` int NOT NULL,
	`role` varchar(80) NOT NULL DEFAULT 'Contributor',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `projectMembers_id` PRIMARY KEY(`id`),
	CONSTRAINT `project_members_project_user_uq` UNIQUE(`projectId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`code` varchar(24) NOT NULL,
	`clientId` int NOT NULL,
	`serviceId` int,
	`name` varchar(240) NOT NULL,
	`description` text,
	`serviceCategory` varchar(120),
	`budgetMinor` int NOT NULL DEFAULT 0,
	`startDate` varchar(10),
	`deadline` varchar(10),
	`status` enum('lead','quotation_sent','awaiting_deposit','in_progress','under_review','completed','delivered','on_hold','cancelled') NOT NULL DEFAULT 'lead',
	`progress` int NOT NULL DEFAULT 0,
	`notes` text,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `projects_id` PRIMARY KEY(`id`),
	CONSTRAINT `projects_workspace_code_uq` UNIQUE(`workspaceId`,`code`)
);
--> statement-breakpoint
CREATE TABLE `services` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`name` varchar(200) NOT NULL,
	`category` varchar(120) NOT NULL DEFAULT 'General',
	`description` text,
	`priceMinor` int NOT NULL DEFAULT 0,
	`billing` enum('one_time','recurring','maintenance') NOT NULL DEFAULT 'one_time',
	`interval` varchar(40),
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `services_id` PRIMARY KEY(`id`),
	CONSTRAINT `services_workspace_name_uq` UNIQUE(`workspaceId`,`name`)
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`kind` enum('income','expense') NOT NULL,
	`clientId` int,
	`projectId` int,
	`serviceId` int,
	`invoiceId` int,
	`occurredOn` varchar(10) NOT NULL,
	`amountMinor` int NOT NULL,
	`currency` varchar(3) NOT NULL DEFAULT 'SGD',
	`method` varchar(40),
	`reference` varchar(120),
	`description` text,
	`category` varchar(80),
	`status` enum('received','pending','refunded','cancelled') NOT NULL DEFAULT 'received',
	`receiptUrl` varchar(2048),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `workspaceMembers` ADD `role` enum('owner','admin','finance','project_manager','staff') DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaceMembers` ADD `title` varchar(120);--> statement-breakpoint
CREATE INDEX `activities_workspace_idx` ON `activities` (`workspaceId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `auditLogs` (`entityType`,`entityId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `business_notifications_workspace_idx` ON `businessNotifications` (`workspaceId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `client_notes_client_idx` ON `clientNotes` (`clientId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `client_notes_follow_up_idx` ON `clientNotes` (`followUpOn`);--> statement-breakpoint
CREATE INDEX `clients_workspace_idx` ON `clients` (`workspaceId`,`type`);--> statement-breakpoint
CREATE INDEX `clients_name_idx` ON `clients` (`name`);--> statement-breakpoint
CREATE INDEX `document_items_document_idx` ON `documentItems` (`documentId`);--> statement-breakpoint
CREATE INDEX `documents_client_idx` ON `documents` (`clientId`);--> statement-breakpoint
CREATE INDEX `documents_workspace_type_idx` ON `documents` (`workspaceId`,`type`,`status`);--> statement-breakpoint
CREATE INDEX `project_members_user_idx` ON `projectMembers` (`userId`);--> statement-breakpoint
CREATE INDEX `projects_client_idx` ON `projects` (`clientId`);--> statement-breakpoint
CREATE INDEX `projects_workspace_status_idx` ON `projects` (`workspaceId`,`status`);--> statement-breakpoint
CREATE INDEX `projects_deadline_idx` ON `projects` (`deadline`);--> statement-breakpoint
CREATE INDEX `services_workspace_idx` ON `services` (`workspaceId`);--> statement-breakpoint
CREATE INDEX `transactions_workspace_date_idx` ON `transactions` (`workspaceId`,`occurredOn`);--> statement-breakpoint
CREATE INDEX `transactions_client_idx` ON `transactions` (`clientId`);--> statement-breakpoint
CREATE INDEX `transactions_project_idx` ON `transactions` (`projectId`);--> statement-breakpoint
CREATE INDEX `transactions_invoice_idx` ON `transactions` (`invoiceId`);--> statement-breakpoint
CREATE INDEX `transactions_workspace_kind_idx` ON `transactions` (`workspaceId`,`kind`,`status`);