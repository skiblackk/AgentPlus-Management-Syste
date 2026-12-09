CREATE TABLE IF NOT EXISTS projectTodos (
  id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  projectId int NOT NULL,
  workspaceId int NOT NULL,
  title varchar(240) NOT NULL,
  done boolean NOT NULL DEFAULT false,
  position int NOT NULL DEFAULT 0,
  createdBy int,
  completedAt timestamp NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY project_todos_project_idx (projectId),
  KEY project_todos_workspace_idx (workspaceId)
);
