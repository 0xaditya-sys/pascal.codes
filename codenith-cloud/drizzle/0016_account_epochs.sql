CREATE TABLE account_epochs (
 owner TEXT PRIMARY KEY,
 epoch TEXT NOT NULL,
 closed INTEGER NOT NULL CHECK(closed IN (0,1))
);
