CREATE TABLE `googleWorkspaceConnections` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `accountEmail` varchar(320) NOT NULL,
  `encryptedTokens` mediumtext NOT NULL,
  `scopes` text NOT NULL,
  `connectedBy` int DEFAULT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `google_workspace_connections_workspace_uq` (`workspaceId`),
  KEY `google_workspace_connections_workspace_idx` (`workspaceId`)
);
