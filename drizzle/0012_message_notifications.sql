-- A direct message now raises an inbox row that only its recipient may see, so private text
-- stays private while broadcasts keep reaching the whole workspace (recipientUserId null).
-- Additive only: one nullable column, nothing existing is touched.

ALTER TABLE `businessNotifications` ADD COLUMN `recipientUserId` int;
