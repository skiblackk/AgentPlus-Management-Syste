-- The AI news desk: one row per story, per workspace, with the AI's read on it.
-- Additive only: a new table, nothing existing is touched.

CREATE TABLE IF NOT EXISTS `aiNews` (
  `id` int AUTO_INCREMENT PRIMARY KEY,
  `workspaceId` int NOT NULL,
  `guid` varchar(64) NOT NULL,
  `source` varchar(48) NOT NULL,
  `sourceLabel` varchar(120) NOT NULL,
  `region` varchar(48) NOT NULL DEFAULT '',
  `title` varchar(500) NOT NULL,
  `url` varchar(1000) NOT NULL,
  `excerpt` text,
  `publishedAt` timestamp NOT NULL,
  `fetchedAt` timestamp NOT NULL DEFAULT (now()),
  `analysis` text,
  `impact` text,
  `analysisModel` varchar(120),
  `analysedAt` timestamp NULL,
  UNIQUE KEY `ai_news_workspace_guid_uq` (`workspaceId`, `guid`),
  KEY `ai_news_workspace_published_idx` (`workspaceId`, `publishedAt`)
);
