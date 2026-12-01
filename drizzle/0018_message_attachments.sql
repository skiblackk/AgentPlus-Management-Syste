-- Adds attachments (images, documents, videos) to team messages.
-- Makes message body nullable so a message can carry only an attachment.

ALTER TABLE `teamMessages` MODIFY `body` TEXT NULL;

CREATE TABLE IF NOT EXISTS `teamMessageAttachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `messageId` int NOT NULL,
  `kind` enum('image','video','document') NOT NULL,
  `mimeType` varchar(120) DEFAULT NULL,
  `fileName` varchar(255) DEFAULT NULL,
  `sizeBytes` int DEFAULT NULL,
  `data` longtext,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `team_message_attachments_message_idx` (`messageId`),
  KEY `team_message_attachments_workspace_idx` (`workspaceId`)
);
