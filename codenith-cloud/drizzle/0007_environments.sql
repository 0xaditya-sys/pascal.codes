CREATE TABLE environments (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, repo TEXT NOT NULL, branch TEXT NOT NULL,
 machine TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(owner,repo,branch,machine)
);
