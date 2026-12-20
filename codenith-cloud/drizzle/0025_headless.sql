-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE api_tokens (
 id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, owner TEXT NOT NULL,
 space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('audit','tidy')), created INTEGER NOT NULL,
 expires INTEGER NOT NULL, window INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX api_workspace_tokens ON api_tokens(owner,space);
