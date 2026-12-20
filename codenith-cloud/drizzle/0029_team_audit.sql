-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
ALTER TABLE teams ADD COLUMN allowed_models TEXT;
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN policy_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE team_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL,
 team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 event TEXT NOT NULL, subject TEXT, detail TEXT, created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX audit_scope ON team_audit(team,id);
--> statement-breakpoint
CREATE INDEX audit_expiry ON team_audit(created);
--> statement-breakpoint
CREATE TRIGGER audit_join AFTER UPDATE OF code_hash ON team_members
WHEN NEW.code_hash IS NULL AND OLD.code_hash IS NOT NULL
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'member.joined',NEW.id,NEW.role,unixepoch()*1000 FROM teams WHERE id=NEW.team;
END;
--> statement-breakpoint
CREATE TRIGGER audit_removal BEFORE DELETE ON team_members
WHEN OLD.code_hash IS NULL
BEGIN
 UPDATE jobs SET status='cancelled',report='Team membership removed.',changes='{}'
 WHERE owner=OLD.owner AND funding=OLD.team AND status IN ('queued','running');
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'member.removed',OLD.id,OLD.role,unixepoch()*1000 FROM teams WHERE id=OLD.team;
END;
--> statement-breakpoint
CREATE TRIGGER audit_policy AFTER UPDATE OF allowed_models ON teams
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 VALUES (NEW.owner,NEW.id,'models.changed','owner',COALESCE(NEW.allowed_models,'inherit'),unixepoch()*1000);
 UPDATE jobs SET status='cancelled',report='Team model policy changed.',changes='{}'
 WHERE funding=NEW.id AND status IN ('queued','running') AND NEW.allowed_models IS NOT NULL AND EXISTS(
  SELECT 1 FROM json_each(jobs.approved) WHERE value NOT IN (SELECT value FROM json_each(NEW.allowed_models)));
END;
--> statement-breakpoint
CREATE TRIGGER audit_dispatch AFTER INSERT ON model_attempts
WHEN NEW.billing_id IS NOT NULL
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT t.owner,t.id,'model.reserved',CASE WHEN t.owner=NEW.owner THEN 'owner' ELSE m.id END,NEW.model,unixepoch()*1000
 FROM teams t LEFT JOIN team_members m ON m.team=t.id AND m.owner=NEW.owner AND m.code_hash IS NULL
 WHERE t.id=NEW.funding;
END;
--> statement-breakpoint
CREATE TRIGGER cancel_deleted_team BEFORE DELETE ON teams
BEGIN
 UPDATE jobs SET status='cancelled',report='Team deleted.',changes='{}'
 WHERE funding=OLD.id AND status IN ('queued','running');
END;
