ALTER TABLE jobs ADD COLUMN route TEXT;
--> statement-breakpoint
ALTER TABLE jobs ADD COLUMN approved TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE jobs ADD COLUMN calls TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE model_cost (
 owner TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL, attempts INTEGER NOT NULL,
 unpriced INTEGER NOT NULL, micros INTEGER NOT NULL, PRIMARY KEY(owner,day,model)
);
