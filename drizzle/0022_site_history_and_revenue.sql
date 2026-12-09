CREATE TABLE IF NOT EXISTS siteConnections (
  id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  workspaceId int NOT NULL,
  token text NOT NULL,
  connectedBy int,
  connectedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastSyncAt timestamp NULL,
  lastError varchar(400),
  UNIQUE KEY site_connections_workspace_uq (workspaceId)
);

CREATE TABLE IF NOT EXISTS siteHistory (
  id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  workspaceId int NOT NULL,
  kind varchar(20) NOT NULL,
  externalId varchar(190) NOT NULL,
  title varchar(200) NOT NULL,
  detail varchar(500),
  status varchar(60),
  country varchar(56),
  occurredAt timestamp NOT NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY site_history_workspace_external_uq (workspaceId, kind, externalId),
  KEY site_history_workspace_date_idx (workspaceId, occurredAt)
);

ALTER TABLE workspaces ADD COLUMN revenueMinor int NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN revenueCurrency varchar(3) NOT NULL DEFAULT 'USD';
ALTER TABLE workspaces ADD COLUMN revenueAsOf varchar(10) NULL;
ALTER TABLE workspaces ADD COLUMN revenueNote varchar(200) NULL;
