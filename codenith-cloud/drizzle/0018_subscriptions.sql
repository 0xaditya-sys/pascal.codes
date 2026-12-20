-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE subscriptions (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL,
 space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('issue','ci','webhook','schedule')),
 kind TEXT NOT NULL CHECK(kind IN ('audit','tidy')),
 repository TEXT NOT NULL,
 clock TEXT NOT NULL,
 zone TEXT NOT NULL,
 secret TEXT NOT NULL,
 created INTEGER NOT NULL,
 checked INTEGER NOT NULL,
 UNIQUE(owner, space, source, kind, repository, clock, zone)
);
--> statement-breakpoint
CREATE INDEX subscriptions_due ON subscriptions(source, checked);
