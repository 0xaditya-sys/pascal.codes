-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE incident_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL,
 active INTEGER NOT NULL CHECK(active IN (0,1)), created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX incident_owner ON incident_events(owner,id);
--> statement-breakpoint
CREATE VIEW incident_holds AS SELECT owner FROM incident_events i
 WHERE active=1 AND id=(SELECT MAX(id) FROM incident_events WHERE owner=i.owner);
--> statement-breakpoint
CREATE TRIGGER incident_response AFTER INSERT ON incident_events
BEGIN
 UPDATE jobs SET status='cancelled',report='Stopped during incident response.',changes='{}'
 WHERE NEW.active=1 AND (owner=NEW.owner OR funding IN (SELECT id FROM teams WHERE owner=NEW.owner))
 AND status IN ('queued','running');
 UPDATE team_tasks SET status='paused',version=version+1
 WHERE NEW.active=1 AND team IN (SELECT id FROM teams WHERE owner=NEW.owner) AND status='running';
 UPDATE subscriptions SET checked=MAX(checked,NEW.created) WHERE NEW.active=0 AND owner=NEW.owner AND source='schedule';
 INSERT INTO team_audit(owner,team,event,subject,created)
 SELECT owner,id,CASE WHEN NEW.active=1 THEN 'incident.opened' ELSE 'incident.resolved' END,'owner',NEW.created
 FROM teams WHERE owner=NEW.owner;
END;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN probe_requested INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN probe_checked INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE subscriptions ADD COLUMN probe_result TEXT;
--> statement-breakpoint
CREATE INDEX probe_queue ON subscriptions(probe_requested) WHERE probe_requested>probe_checked;
--> statement-breakpoint
-- Preserve the anonymous ledger count when an editor deletes their account.
ALTER TABLE billing_periods ADD COLUMN erased INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TRIGGER retain_billed_count AFTER DELETE ON model_attempts
WHEN OLD.billing_id IS NOT NULL
BEGIN
 UPDATE billing_periods SET erased=erased+1 WHERE account=OLD.billing_id AND period=OLD.period;
END;
