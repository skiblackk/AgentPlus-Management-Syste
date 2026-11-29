-- Team private messages and owner/admin broadcasts.
-- Additive only: two new tables, no existing column changes.

CREATE TABLE `teamMessages` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `senderUserId` int NOT NULL,
  `recipientUserId` int,
  `kind` enum('direct', 'broadcast') NOT NULL DEFAULT 'direct',
  `body` text NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `team_messages_workspace_idx` (`workspaceId`),
  KEY `team_messages_recipient_idx` (`recipientUserId`),
  KEY `team_messages_sender_idx` (`senderUserId`)
);

CREATE TABLE `teamMessageReads` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `messageId` int NOT NULL,
  `userId` int NOT NULL,
  `readAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `team_message_reads_message_user_uq` (`messageId`, `userId`),
  KEY `team_message_reads_user_idx` (`workspaceId`, `userId`)
);
