CREATE TABLE github_sessions (
	id TEXT PRIMARY KEY, owner TEXT NOT NULL, handle TEXT NOT NULL UNIQUE,
	expires INTEGER NOT NULL, state TEXT, verifier TEXT, login TEXT, github_id INTEGER, secret TEXT
);
