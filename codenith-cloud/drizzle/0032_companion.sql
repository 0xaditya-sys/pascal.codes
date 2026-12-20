-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE live_apps (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 token_hash TEXT UNIQUE NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('private','link')),
 path TEXT NOT NULL, html TEXT NOT NULL, rev INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1, expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX live_by_owner ON live_apps(owner,space,expires);
--> statement-breakpoint
CREATE TABLE push_devices (
 endpoint TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX devices_by_owner ON push_devices(owner,expires);
