// Local test double for the subset of D1 used in the worker. Never bundled in the hosted application.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function database() {
	const sql = new DatabaseSync(':memory:');
	sql.exec('PRAGMA foreign_keys=ON');
	const migrations = new URL('../drizzle/', import.meta.url);
	for (const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) { sql.exec(readFileSync(new URL(file, migrations),'utf8')); }
	return {
		close: () => sql.close(),
		async batch(statements) {
			// Run synchronously so a second request cannot enter the transaction.
			sql.exec('BEGIN');
			try {
				const results=statements.map(statement=>statement.batchResult());
				sql.exec('COMMIT');
				return results;
			} catch(error) {
				sql.exec('ROLLBACK');
				throw error;
			}
		},
		prepare: text => ({
			bind: (...args) => {
				const statement = sql.prepare(text);
				return {
					batchResult: () => statement.columns().length ? { results:statement.all(...args) } : { meta:statement.run(...args) },
					first: async () => statement.get(...args) ?? null,
					all: async () => ({ results: statement.all(...args) }),
					run: async () => ({ meta: statement.run(...args) })
				};
			}
		})
	};
}
