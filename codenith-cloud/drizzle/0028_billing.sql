-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
CREATE TABLE billing_accounts (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL,
 team TEXT REFERENCES teams(id) ON DELETE CASCADE,
 mode TEXT NOT NULL CHECK(mode IN ('sandbox','stripe-test')),
 customer TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'inactive',
 period INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL DEFAULT 0,
 included INTEGER NOT NULL, budget INTEGER NOT NULL, member_cap INTEGER NOT NULL,
 threshold INTEGER NOT NULL DEFAULT 80, version INTEGER NOT NULL DEFAULT 1,
 CHECK(budget BETWEEN 0 AND included AND member_cap BETWEEN 0 AND included AND threshold BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX personal_plan ON billing_accounts(owner) WHERE team IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX team_plan ON billing_accounts(team) WHERE team IS NOT NULL;
--> statement-breakpoint
CREATE TABLE billing_periods (
 owner TEXT NOT NULL, account TEXT NOT NULL REFERENCES billing_accounts(id) ON DELETE CASCADE,
 period INTEGER NOT NULL, ends INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
 included INTEGER NOT NULL, cents INTEGER, invoice TEXT NOT NULL UNIQUE, PRIMARY KEY(account,period)
);
--> statement-breakpoint
CREATE TABLE billing_alerts (
 owner TEXT NOT NULL, account TEXT NOT NULL REFERENCES billing_accounts(id) ON DELETE CASCADE,
 period INTEGER NOT NULL, level TEXT NOT NULL, used INTEGER NOT NULL, budget INTEGER NOT NULL,
 created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account,period,level)
);
--> statement-breakpoint
ALTER TABLE jobs ADD COLUMN funding TEXT NOT NULL DEFAULT 'personal';
--> statement-breakpoint
ALTER TABLE model_attempts ADD COLUMN funding TEXT NOT NULL DEFAULT 'personal';
--> statement-breakpoint
ALTER TABLE model_attempts ADD COLUMN billing_id TEXT;
--> statement-breakpoint
ALTER TABLE model_attempts ADD COLUMN period INTEGER;
--> statement-breakpoint
CREATE INDEX member_period ON model_attempts(billing_id,period,owner);
--> statement-breakpoint
CREATE TRIGGER count_shared_usage AFTER INSERT ON model_attempts
WHEN NEW.billing_id IS NOT NULL
BEGIN
 UPDATE billing_periods SET used=used+1 WHERE account=NEW.billing_id AND period=NEW.period;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Unknown allowance period') END;
END;
--> statement-breakpoint
CREATE TRIGGER monitor_budget AFTER UPDATE OF used ON billing_periods
BEGIN
 INSERT INTO billing_alerts(owner,account,period,level,used,budget,created)
 SELECT NEW.owner,NEW.account,NEW.period,
  CASE WHEN NEW.used>=budget THEN 'exhausted' ELSE 'warning' END,NEW.used,budget,unixepoch()*1000
 FROM billing_accounts WHERE id=NEW.account AND NEW.used*100>=budget*threshold
 ON CONFLICT(account,period,level) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER monitor_limit_change AFTER UPDATE OF budget,threshold ON billing_accounts
BEGIN
 UPDATE billing_periods SET used=used WHERE account=NEW.id AND period=NEW.period;
END;
