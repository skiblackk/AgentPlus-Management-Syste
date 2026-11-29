-- Research library and per-member module access.
-- Additive only: one nullable column and two new tables.

ALTER TABLE `workspaceMembers` ADD COLUMN `access` json NULL;

CREATE TABLE `researchPosts` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `authorUserId` int NOT NULL,
  `title` varchar(240) NOT NULL,
  `topic` varchar(80) NOT NULL DEFAULT '',
  `body` mediumtext NOT NULL,
  `pinned` boolean NOT NULL DEFAULT false,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `research_posts_workspace_idx` (`workspaceId`),
  KEY `research_posts_workspace_updated_idx` (`workspaceId`, `updatedAt`),
  KEY `research_posts_author_idx` (`authorUserId`)
);

CREATE TABLE `researchAssets` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `postId` int NOT NULL,
  `kind` enum('image', 'video', 'link') NOT NULL,
  `provider` varchar(32) NOT NULL DEFAULT '',
  `url` mediumtext,
  `mimeType` varchar(120),
  `fileName` varchar(255),
  `sizeBytes` int,
  `data` longtext,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `research_assets_post_idx` (`postId`),
  KEY `research_assets_workspace_idx` (`workspaceId`)
);
