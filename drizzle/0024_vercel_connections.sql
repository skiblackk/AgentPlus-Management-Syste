-- Vercel connection: which Vercel project a monitored site is built from, and the newest
-- deployment answer for it, cached so no page view calls Vercel.
-- Additive only: two new tables, no existing table or column is touched. Safe to re-run.

CREATE TABLE IF NOT EXISTS `projectVercelLinks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `monitorId` int NOT NULL,
  `projectId` varchar(120) NOT NULL,
  `connectedBy` int,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `project_vercel_links_monitor_uq` (`workspaceId`, `monitorId`)
);

CREATE TABLE IF NOT EXISTS `projectInfraSnapshots` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `monitorId` int NOT NULL,
  `capturedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ok` boolean NOT NULL DEFAULT false,
  `deploymentState` varchar(24) NOT NULL DEFAULT '',
  `deploymentUrl` varchar(1024) NOT NULL DEFAULT '',
  `deploymentTarget` varchar(32) NOT NULL DEFAULT '',
  `deploymentCommit` varchar(120) NOT NULL DEFAULT '',
  `deploymentMessage` varchar(300) NOT NULL DEFAULT '',
  `deployedAt` timestamp NULL,
  `deployments` longtext,
  `detail` varchar(300) NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  KEY `project_infra_snapshots_monitor_idx` (`monitorId`, `id`),
  KEY `project_infra_snapshots_workspace_idx` (`workspaceId`, `capturedAt`)
);
