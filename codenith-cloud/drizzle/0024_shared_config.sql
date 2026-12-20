-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE config_history (
 owner TEXT NOT NULL, team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 project TEXT REFERENCES team_projects(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, body TEXT NOT NULL, replaced INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX config_versions ON config_history(team,project,version);
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN skill TEXT;
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN config TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN config_rev INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TRIGGER teams_config AFTER UPDATE OF config ON teams
BEGIN
 INSERT INTO config_history(owner,team,project,version,body,replaced)
 VALUES(NEW.owner,NEW.id,NULL,OLD.config_rev,OLD.config,unixepoch()*1000);
 DELETE FROM config_history WHERE team=NEW.id AND project IS NULL AND version<NEW.config_rev-10;
 UPDATE team_tasks SET version=version+1,skill=NULL,
  status=CASE WHEN status IN ('running','paused','review') THEN 'stale' ELSE status END
 WHERE team=NEW.id AND project IS NOT NULL AND status<>'approved' ;
END;
--> statement-breakpoint
ALTER TABLE team_projects ADD COLUMN config TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE team_projects ADD COLUMN config_rev INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TRIGGER team_projects_config AFTER UPDATE OF config ON team_projects
BEGIN
 INSERT INTO config_history(owner,team,project,version,body,replaced)
 VALUES(NEW.owner,NEW.team,NEW.id,OLD.config_rev,OLD.config,unixepoch()*1000);
 DELETE FROM config_history WHERE team=NEW.team AND project IS NEW.id AND version<NEW.config_rev-10;
 UPDATE team_tasks SET version=version+1,skill=NULL,
  status=CASE WHEN status IN ('running','paused','review') THEN 'stale' ELSE status END
 WHERE team=NEW.team AND project IS NOT NULL AND status<>'approved' AND project=NEW.id;
END;
