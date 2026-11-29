CREATE TABLE `attendanceRecords` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `userId` int NOT NULL,
  `businessDate` varchar(10) NOT NULL,
  `checkInAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `checkOutAt` timestamp DEFAULT NULL,
  `note` text,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `attendance_workspace_user_date_uq` (`workspaceId`, `userId`, `businessDate`),
  KEY `attendance_workspace_date_idx` (`workspaceId`, `businessDate`),
  KEY `attendance_user_date_idx` (`userId`, `businessDate`)
);

CREATE TABLE `leaveRequests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` int NOT NULL,
  `userId` int NOT NULL,
  `type` enum('annual','sick','personal','unpaid') NOT NULL DEFAULT 'annual',
  `startDate` varchar(10) NOT NULL,
  `endDate` varchar(10) NOT NULL,
  `reason` text NOT NULL,
  `status` enum('pending','approved','declined','cancelled') NOT NULL DEFAULT 'pending',
  `decisionBy` int DEFAULT NULL,
  `decisionAt` timestamp DEFAULT NULL,
  `decisionNote` text,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `leave_workspace_status_idx` (`workspaceId`, `status`, `createdAt`),
  KEY `leave_user_idx` (`userId`, `createdAt`)
);
