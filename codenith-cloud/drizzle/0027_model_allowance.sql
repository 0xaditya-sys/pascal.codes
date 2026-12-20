-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE personal_allowances (
 owner TEXT PRIMARY KEY,
 daily INTEGER NOT NULL CHECK(daily BETWEEN 0 AND 99999999)
);
--> statement-breakpoint
CREATE TABLE model_attempts (
 owner TEXT NOT NULL,
 space TEXT REFERENCES spaces(id) ON DELETE SET NULL,
 job TEXT NOT NULL,
 ordinal INTEGER NOT NULL,
 day TEXT NOT NULL,
 model TEXT NOT NULL,
 outcome TEXT NOT NULL DEFAULT 'pending',
 input_tokens INTEGER,
 output_tokens INTEGER,
 micros INTEGER,
 PRIMARY KEY(owner,job,ordinal)
);
--> statement-breakpoint
CREATE INDEX model_attempts_day ON model_attempts(owner,day,space,model);
--> statement-breakpoint
CREATE TRIGGER model_attempt_reserved AFTER INSERT ON model_attempts
BEGIN
 INSERT INTO model_usage(owner,day,used) VALUES(NEW.owner,NEW.day,1)
 ON CONFLICT(owner) DO UPDATE SET used=CASE WHEN day=excluded.day THEN used+1 ELSE 1 END,day=excluded.day;
END;
--> statement-breakpoint
CREATE TRIGGER model_attempt_settled AFTER UPDATE OF outcome ON model_attempts
WHEN OLD.outcome='pending' AND NEW.outcome<>'pending'
BEGIN
 INSERT INTO model_cost(owner,day,model,attempts,unpriced,micros)
 VALUES(NEW.owner,NEW.day,NEW.model,1,NEW.micros IS NULL,COALESCE(NEW.micros,0))
 ON CONFLICT(owner,day,model) DO UPDATE SET attempts=attempts+1,
  unpriced=unpriced+excluded.unpriced,micros=micros+excluded.micros;
END;
