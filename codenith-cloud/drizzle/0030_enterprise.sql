-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
ALTER TABLE teams ADD COLUMN audit_days INTEGER NOT NULL DEFAULT 30 CHECK(audit_days BETWEEN 1 AND 365);
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN allow_sharing INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN allow_tools INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN allow_invites INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE teams ADD COLUMN scim_hash TEXT;
--> statement-breakpoint
CREATE TABLE directory_users (
 id TEXT PRIMARY KEY, team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 principal TEXT NOT NULL, external_id TEXT NOT NULL, username TEXT COLLATE NOCASE NOT NULL,
 label TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','editor')), active INTEGER NOT NULL CHECK(active IN (0,1)), version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(team,username), UNIQUE(team,principal)
);
--> statement-breakpoint
CREATE INDEX directory_principal ON directory_users(principal,active);
--> statement-breakpoint
CREATE TABLE team_secrets (
 team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, alias TEXT NOT NULL,
 sealed TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(team,alias)
);
--> statement-breakpoint
CREATE TRIGGER privacy_changed AFTER UPDATE OF audit_days,allow_sharing,allow_tools,allow_invites ON teams
BEGIN
 DELETE FROM team_audit WHERE team=NEW.id AND created<(unixepoch()-NEW.audit_days*86400)*1000;
 DELETE FROM team_members WHERE team=NEW.id AND code_hash IS NOT NULL AND NEW.allow_invites=0;
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 VALUES(NEW.owner,NEW.id,'privacy.changed','owner',json_object('days',NEW.audit_days,'sharing',NEW.allow_sharing,'tools',NEW.allow_tools,'invites',NEW.allow_invites),unixepoch()*1000);
END;
--> statement-breakpoint
CREATE TRIGGER scim_key AFTER UPDATE OF scim_hash ON teams
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,created)
 VALUES(NEW.owner,NEW.id,CASE WHEN NEW.scim_hash IS NULL THEN 'scim.revoked' ELSE 'scim.rotated' END,'owner',unixepoch()*1000);
END;
--> statement-breakpoint
CREATE TRIGGER secret_added AFTER INSERT ON team_secrets
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'secret.set','owner',NEW.alias,unixepoch()*1000 FROM teams WHERE id=NEW.team;
END;
--> statement-breakpoint
CREATE TRIGGER secret_changed AFTER UPDATE ON team_secrets
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'secret.rotated','owner',NEW.alias,unixepoch()*1000 FROM teams WHERE id=NEW.team;
END;
--> statement-breakpoint
CREATE TRIGGER secret_removed AFTER DELETE ON team_secrets
BEGIN
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'secret.removed','owner',OLD.alias,unixepoch()*1000 FROM teams WHERE id=OLD.team;
END;
--> statement-breakpoint
CREATE TRIGGER directory_created AFTER INSERT ON directory_users
BEGIN
 INSERT INTO team_members(id,team,owner,label,role,expires)
 SELECT NEW.id,NEW.team,NEW.principal,NEW.label,NEW.role,0 WHERE NEW.active=1;
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'scim.created',NEW.id,NEW.active,unixepoch()*1000 FROM teams WHERE id=NEW.team;
END;
--> statement-breakpoint
CREATE TRIGGER directory_changed AFTER UPDATE ON directory_users
BEGIN
 DELETE FROM team_members WHERE id=NEW.id AND NEW.active=0;
 INSERT INTO team_members(id,team,owner,label,role,expires)
 SELECT NEW.id,NEW.team,NEW.principal,NEW.label,NEW.role,0 WHERE NEW.active=1 AND OLD.active=0;
 UPDATE team_members SET label=NEW.label WHERE id=NEW.id AND NEW.active=1;
 INSERT INTO team_audit(owner,team,event,subject,detail,created)
 SELECT owner,id,'scim.updated',NEW.id,NEW.active,unixepoch()*1000 FROM teams WHERE id=NEW.team;
END;
--> statement-breakpoint
CREATE TRIGGER directory_deleted AFTER DELETE ON directory_users
BEGIN
 DELETE FROM team_members WHERE id=OLD.id;
 INSERT INTO team_audit(owner,team,event,subject,created)
 SELECT owner,id,'scim.deleted',OLD.id,unixepoch()*1000 FROM teams WHERE id=OLD.team;
END;
--> statement-breakpoint
-- A manual removal also disables the corresponding directory entry. Losing
-- the last grant invalidates outstanding writes and unattended credentials.
CREATE TRIGGER directory_revoke AFTER DELETE ON team_members
WHEN OLD.owner LIKE 'access:%' AND OLD.code_hash IS NULL
BEGIN
 UPDATE directory_users SET active=0,version=version+1 WHERE id=OLD.id AND active=1;
END;
--> statement-breakpoint
CREATE TRIGGER directory_logout AFTER DELETE ON team_members
WHEN OLD.owner LIKE 'access:%' AND OLD.code_hash IS NULL
 AND NOT EXISTS(SELECT 1 FROM team_members WHERE owner=OLD.owner AND code_hash IS NULL)
BEGIN
 DELETE FROM api_tokens WHERE owner=OLD.owner;
 DELETE FROM subscriptions WHERE owner=OLD.owner;
 DELETE FROM github_sessions WHERE owner=OLD.owner;
 UPDATE jobs SET status='cancelled',report='Directory access revoked.',changes='{}'
  WHERE owner=OLD.owner AND status IN ('queued','running');
 INSERT INTO account_epochs(owner,epoch,closed) VALUES(OLD.owner,lower(hex(randomblob(16))),0)
  ON CONFLICT(owner) DO UPDATE SET epoch=excluded.epoch;
END;
