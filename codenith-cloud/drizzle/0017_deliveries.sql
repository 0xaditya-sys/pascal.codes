ALTER TABLE spaces ADD COLUMN paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1));
--> statement-breakpoint
CREATE TABLE deliveries (
 owner TEXT NOT NULL,
 space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 source TEXT NOT NULL,
 event TEXT NOT NULL,
 job TEXT NOT NULL UNIQUE,
 rev INTEGER NOT NULL,
 kind TEXT NOT NULL,
 created INTEGER NOT NULL,
 PRIMARY KEY(owner, space, source, event)
);
--> statement-breakpoint
CREATE INDEX deliveries_expiry ON deliveries(owner, created);
