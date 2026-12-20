-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE teams (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL,
 name TEXT NOT NULL,
 created INTEGER NOT NULL,
 UNIQUE(owner,name)
);
--> statement-breakpoint
CREATE TABLE team_members (
 id TEXT PRIMARY KEY,
 team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 owner TEXT NOT NULL,
 label TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
 code_hash TEXT UNIQUE,
 expires INTEGER NOT NULL,
 UNIQUE(team,label)
);
--> statement-breakpoint
CREATE UNIQUE INDEX team_members_active ON team_members(team,owner) WHERE code_hash IS NULL;
--> statement-breakpoint
CREATE INDEX team_members_owner ON team_members(owner,team);
--> statement-breakpoint
CREATE TABLE team_tasks (
 id TEXT PRIMARY KEY,
 team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 owner TEXT NOT NULL,
 title TEXT NOT NULL,
 assignee TEXT REFERENCES team_members(id) ON DELETE SET NULL,
 created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX team_tasks_latest ON team_tasks(team,created);
