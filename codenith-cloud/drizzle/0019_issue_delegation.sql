-- Copyright (c) Microsoft Corporation. Licensed under the MIT License.
-- Existing GitHub issue rules continue to fire only on opened issues.
ALTER TABLE subscriptions ADD COLUMN delegate_id INTEGER CHECK(delegate_id IS NULL OR (source='issue' AND delegate_id>0));
--> statement-breakpoint
ALTER TABLE deliveries ADD COLUMN issue_url TEXT;
