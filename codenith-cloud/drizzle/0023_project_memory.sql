-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
ALTER TABLE team_projects ADD COLUMN memory TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE team_projects ADD COLUMN memory_rev INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE project_history (
 owner TEXT NOT NULL, project TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, body TEXT NOT NULL, replaced INTEGER NOT NULL,
 PRIMARY KEY (project,version)
);
--> statement-breakpoint
CREATE TRIGGER project_memory_archive AFTER UPDATE OF memory ON team_projects
BEGIN
 INSERT INTO project_history(owner,project,version,body,replaced)
 SELECT OLD.owner,OLD.id,OLD.memory_rev,OLD.memory,unixepoch()*1000
 WHERE OLD.memory<>'' AND NEW.memory<>'';
 DELETE FROM project_history WHERE project=NEW.id AND (NEW.memory='' OR version<NEW.memory_rev-10);
END;
