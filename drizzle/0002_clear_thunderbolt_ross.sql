ALTER TABLE `workPeople` ADD `userId` int;--> statement-breakpoint
ALTER TABLE `workPeople` ADD CONSTRAINT `work_people_workspace_user_uq` UNIQUE(`workspaceId`,`userId`);