-- Research collaboration: edit permission requests and merged diff copies.
-- Additive only: one nullable column and two new tables, no existing data rewritten.

ALTER TABLE `businessNotifications`
  ADD COLUMN `actorUserId` int NULL AFTER `workspaceId`;

CREATE TABLE `researchEditRequests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `postId` int NOT NULL,
  `requesterUserId` int NOT NULL,
  `ownerUserId` int NOT NULL,
  `message` varchar(500) NOT NULL DEFAULT '',
  `status` enum('pending', 'approved', 'declined', 'revoked') NOT NULL DEFAULT 'pending',
  `decisionNote` varchar(500),
  `decidedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `research_edit_requests_pair_uq` (`postId`, `requesterUserId`),
  KEY `research_edit_requests_post_idx` (`postId`),
  KEY `research_edit_requests_owner_idx` (`workspaceId`, `ownerUserId`, `status`),
  KEY `research_edit_requests_requester_idx` (`workspaceId`, `requesterUserId`)
);

CREATE TABLE `researchMerges` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `createdByUserId` int NOT NULL,
  `title` varchar(240) NOT NULL,
  `topic` varchar(80) NOT NULL DEFAULT '',
  `sourceIds` json NOT NULL,
  `sources` json,
  `diff` mediumtext NOT NULL,
  `summary` mediumtext,
  `summaryModel` varchar(80),
  `summarisedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `research_merges_workspace_idx` (`workspaceId`, `createdAt`)
);
