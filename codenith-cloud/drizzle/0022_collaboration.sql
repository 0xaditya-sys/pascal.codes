-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE team_projects (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 name TEXT NOT NULL, files TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL,
 UNIQUE(team,name)
);
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN project TEXT REFERENCES team_projects(id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN reviewer TEXT NOT NULL DEFAULT 'owner';
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN author_id TEXT;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN base_rev INTEGER;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN mode TEXT;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN focus TEXT;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN cursor INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN proposal TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN report TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE team_tasks ADD COLUMN next_step INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX team_run_queue ON team_tasks(status,next_step);
--> statement-breakpoint
CREATE TABLE team_comments (
 id TEXT PRIMARY KEY, team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 task TEXT NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE, owner TEXT NOT NULL,
 author TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX team_comments_by_task ON team_comments(task,created);
--> statement-breakpoint
CREATE TRIGGER team_revoke BEFORE DELETE ON team_members
WHEN OLD.code_hash IS NULL
BEGIN
 UPDATE team_tasks SET version=version+1,
  reviewer=CASE WHEN reviewer=OLD.id THEN 'owner' ELSE reviewer END,
  status=CASE WHEN assignee=OLD.id AND status='running' THEN 'paused' ELSE status END
 WHERE team=OLD.team AND (assignee=OLD.id OR reviewer=OLD.id);
END;
--> statement-breakpoint
CREATE TRIGGER team_apply AFTER UPDATE OF status ON team_tasks
WHEN NEW.status='approved' AND OLD.status='review' AND NEW.proposal<>'{}'
BEGIN
 UPDATE team_projects SET files=NEW.proposal,rev=rev+1
 WHERE id=NEW.project AND team=NEW.team AND rev=NEW.base_rev;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Stale team project') END;
END;
