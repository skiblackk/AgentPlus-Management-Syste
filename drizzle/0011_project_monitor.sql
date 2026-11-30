-- Project monitor: the company's live sites and the probe history behind their status.
-- Additive only: two new tables, nothing existing is touched. Safe to re-run.

CREATE TABLE IF NOT EXISTS `projectMonitors` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `name` varchar(160) NOT NULL,
  `url` varchar(2048) NOT NULL,
  `description` varchar(500) NOT NULL DEFAULT '',
  `environment` enum('production', 'staging', 'preview') NOT NULL DEFAULT 'production',
  `repo` varchar(160),
  `active` boolean NOT NULL DEFAULT true,
  `sortOrder` int NOT NULL DEFAULT 0,
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `project_monitors_workspace_idx` (`workspaceId`, `sortOrder`),
  KEY `project_monitors_url_idx` (`workspaceId`, `url`(191))
);

CREATE TABLE IF NOT EXISTS `projectMonitorChecks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `monitorId` int NOT NULL,
  `ok` boolean NOT NULL,
  `statusCode` int NOT NULL DEFAULT 0,
  `latencyMs` int NOT NULL DEFAULT 0,
  `detail` varchar(200) NOT NULL DEFAULT '',
  `checkedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `project_monitor_checks_monitor_idx` (`monitorId`, `id`),
  KEY `project_monitor_checks_workspace_idx` (`workspaceId`, `checkedAt`)
);
