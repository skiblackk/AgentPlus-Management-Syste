-- Adds the departments table for the HR / task management module.
-- Additive only: a new table, nothing existing is touched.

CREATE TABLE IF NOT EXISTS `departments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `name` varchar(120) NOT NULL,
  `managerUserId` int DEFAULT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `departments_workspace_name_uq` (`workspaceId`, `name`),
  KEY `departments_workspace_idx` (`workspaceId`)
);