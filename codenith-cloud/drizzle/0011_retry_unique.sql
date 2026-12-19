CREATE UNIQUE INDEX one_retry_per_job ON jobs(retry_parent) WHERE retry_parent IS NOT NULL;
