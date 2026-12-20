-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
-- SQLite cannot extend the original source CHECK in place. Preserve all existing rules.
CREATE TABLE subscriptions_next (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL,
 space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('issue','ci','webhook','schedule','github','slack','linear','jira','teams')),
 kind TEXT NOT NULL CHECK(kind IN ('audit','tidy')),
 repository TEXT NOT NULL, clock TEXT NOT NULL, zone TEXT NOT NULL, secret TEXT NOT NULL,
 created INTEGER NOT NULL, checked INTEGER NOT NULL,
 delegate_id INTEGER CHECK(delegate_id IS NULL OR (source='issue' AND delegate_id>0)),
 UNIQUE(owner,space,source,kind,repository,clock,zone)
);
--> statement-breakpoint
INSERT INTO subscriptions_next SELECT id,owner,space,source,kind,repository,clock,zone,secret,created,checked,delegate_id FROM subscriptions;
--> statement-breakpoint
DROP TABLE subscriptions;
--> statement-breakpoint
ALTER TABLE subscriptions_next RENAME TO subscriptions;
--> statement-breakpoint
CREATE INDEX subscriptions_due ON subscriptions(source,checked);
--> statement-breakpoint
CREATE TABLE job_threads (
 job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
 owner TEXT NOT NULL,
 space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 subscription TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
 destination TEXT NOT NULL,
 scope TEXT NOT NULL,
 stage INTEGER NOT NULL DEFAULT 0 CHECK(stage BETWEEN 0 AND 3),
 approved_pr TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 next_try INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX job_threads_due ON job_threads(next_try,stage);
