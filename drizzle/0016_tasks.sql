-- Adds task management tables: tasks, taskComments, taskAttachments.
-- Additive only: new tables, nothing existing is touched.

CREATE TABLE IF NOT EXISTS `tasks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `title` varchar(240) NOT NULL,
  `description` text,
  `assignedUserId` int DEFAULT NULL,
  `createdBy` int DEFAULT NULL,
  `departmentId` int DEFAULT NULL,
  `priority` enum('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
  `status` enum('not_started','in_progress','under_review','completed','rejected') NOT NULL DEFAULT 'not_started',
  `startDate` varchar(10) DEFAULT NULL,
  `dueDate` varchar(10) DEFAULT NULL,
  `completionNotes` text,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `tasks_workspace_idx` (`workspaceId`),
  KEY `tasks_assignee_idx` (`assignedUserId`),
  KEY `tasks_department_idx` (`departmentId`),
  KEY `tasks_workspace_status_idx` (`workspaceId`, `status`),
  KEY `tasks_due_idx` (`workspaceId`, `dueDate`)
);

CREATE TABLE IF NOT EXISTS `taskComments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `taskId` int NOT NULL,
  `authorUserId` int NOT NULL,
  `body` text NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `task_comments_task_idx` (`taskId`, `createdAt`)
);

CREATE TABLE IF NOT EXISTS `taskAttachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `taskId` int NOT NULL,
  `fileName` varchar(255) NOT NULL,
  `mimeType` varchar(120) DEFAULT NULL,
  `sizeBytes` int DEFAULT NULL,
  `data` longtext,
  `url` mediumtext,
  `createdBy` int DEFAULT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `task_attachments_task_idx` (`taskId`)
);