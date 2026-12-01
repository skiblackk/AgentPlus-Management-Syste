-- Adds employee profile records linked to existing user accounts.
-- Additive only: a new table, nothing existing is touched.

CREATE TABLE IF NOT EXISTS `employeeProfiles` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `userId` int NOT NULL,
  `employeeCode` varchar(40) DEFAULT NULL,
  `phone` varchar(40) DEFAULT NULL,
  `photoUrl` mediumtext,
  `departmentId` int DEFAULT NULL,
  `jobTitle` varchar(120) DEFAULT NULL,
  `reportingManagerUserId` int DEFAULT NULL,
  `dateJoined` varchar(10) DEFAULT NULL,
  `employmentStatus` enum('active','inactive','on_leave') NOT NULL DEFAULT 'active',
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `employee_profiles_workspace_user_uq` (`workspaceId`, `userId`),
  UNIQUE KEY `employee_profiles_workspace_code_uq` (`workspaceId`, `employeeCode`),
  KEY `employee_profiles_workspace_idx` (`workspaceId`),
  KEY `employee_profiles_department_idx` (`departmentId`)
);