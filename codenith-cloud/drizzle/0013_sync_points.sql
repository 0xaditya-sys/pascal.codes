CREATE TABLE sync_points (
 owner TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, title TEXT NOT NULL,
 label TEXT NOT NULL, modified INTEGER NOT NULL, doc TEXT NOT NULL,
 PRIMARY KEY(owner,id,rev)
);
