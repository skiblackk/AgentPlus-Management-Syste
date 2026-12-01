-- Stores one row per browser push subscription so AgentPlus can reach a phone even when the
-- app is closed. Additive only: a new table, nothing existing is touched.

CREATE TABLE IF NOT EXISTS `pushSubscriptions` (
  `id` int AUTO_INCREMENT PRIMARY KEY,
  `userId` int NOT NULL,
  `endpoint` varchar(500) NOT NULL,
  `p256dh` varchar(200) NOT NULL,
  `auth` varchar(100) NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  UNIQUE KEY `push_subscriptions_endpoint_unique` (`endpoint`),
  KEY `push_subscriptions_user_idx` (`userId`)
);