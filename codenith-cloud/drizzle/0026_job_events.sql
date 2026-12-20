-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
ALTER TABLE api_tokens ADD COLUMN can_cancel INTEGER NOT NULL DEFAULT 0 CHECK(can_cancel IN (0,1));
--> statement-breakpoint
ALTER TABLE api_tokens ADD COLUMN can_download INTEGER NOT NULL DEFAULT 0 CHECK(can_download IN (0,1));
--> statement-breakpoint
CREATE TABLE api_events (
 job TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
 owner TEXT NOT NULL,
 seq INTEGER NOT NULL,
 status TEXT NOT NULL,
 created INTEGER NOT NULL,
 PRIMARY KEY(job,seq)
);
--> statement-breakpoint
INSERT INTO api_events(job,owner,seq,status,created)
 SELECT j.id,j.owner,1,j.status,j.created FROM jobs j JOIN deliveries d ON d.job=j.id
 WHERE d.source='api';
--> statement-breakpoint
CREATE TRIGGER api_received AFTER INSERT ON deliveries WHEN NEW.source='api'
BEGIN
 INSERT INTO api_events(job,owner,seq,status,created) VALUES(NEW.job,NEW.owner,1,'queued',NEW.created);
END;
--> statement-breakpoint
CREATE TRIGGER api_transition AFTER UPDATE OF status ON jobs
WHEN OLD.status<>NEW.status AND EXISTS(SELECT 1 FROM api_events WHERE job=NEW.id)
BEGIN
 INSERT INTO api_events(job,owner,seq,status,created)
 SELECT NEW.id,NEW.owner,MAX(seq)+1,NEW.status,unixepoch()*1000 FROM api_events WHERE job=NEW.id;
END;
