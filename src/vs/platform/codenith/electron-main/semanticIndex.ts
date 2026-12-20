/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { lstat } from 'node:fs/promises';
import { IndexHealth, Reference, Translate } from '../common/codenith.js';
import { ProjectRules } from './projectRules.js';
import { resolveFile, source } from './workspaceFiles.js';

const concepts = [
	'login signin authenticate authentication auth credentials password session identity',
	'logout signout revoke invalidate expire',
	'permission permissions authorize authorization access role rbac guard',
	'purchase payment charge billing checkout invoice stripe transaction',
	'basket cart shopping order',
	'price cost total amount subtotal currency',
	'discount coupon promotion promo rebate',
	'mail email smtp inbox notification notify message',
	'persist save storage database db repository store write insert',
	'fetch retrieve load query read get request download',
	'delete remove destroy erase purge drop',
	'create add new register signup initialize',
	'validate verify check validation valid validator',
	'crypt hash encrypt digest bcrypt',
	'error exception failure throw catch retry',
	'route navigate redirect router endpoint controller handler',
	'cache memoize memo ttl eviction',
	'configuration settings config preferences options',
	'image photo picture thumbnail avatar resize',
	'filter search find lookup match rank index',
	'logger log trace telemetry event',
	'queue schedule worker background job task',
	'customer account user profile member',
	'parse decode deserialize convert transform format serialize encode',
	'test spec mock fixture assert'
];
const aliases = new Map<string, string>();
concepts.forEach((group, i) => group.split(' ').forEach(word => aliases.set(word, '#' + i)));
const stop = new Set('a an and api are at by can code const do does export file find for from function how i implementation in is it let me of on or our return show that the this to var what when where which with would you'.split(' '));

function vector(text: string): Map<string, number> {
	const vector = new Map<string, number>();
	const add = (term: string, weight: number) => vector.set(term, Math.min(3, (vector.get(term) ?? 0) + weight));
	for (const token of text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}][\p{L}\d]*/gu) ?? []) {
		if (stop.has(token) || token.length > 70) { continue; }
		const stem = token.replace(/(ing|ed|es|s)$/, '');
		const alias = aliases.get(token) ?? aliases.get(stem) ?? aliases.get(stem + 'e') ?? aliases.get(token.replace(/s$/, ''));
		if (alias) { add(alias, 1.4); }
		add(token, 1);
		if (stem.length > 3 && stem !== token) { add(stem, 0.6); }
	}
	return vector;
}

interface Chunk extends Reference {
	text: string;
	symbol: string;
	terms: Map<string, number>;
	embedding?: Float32Array;
}

const documentation = /(?:^|\/)(?:readme|changelog|contributing|license)$|\.(?:md|mdx|markdown|rst|adoc|txt)$/i;
type SearchScope = 'all' | 'symbol' | 'docs';

function split(path: string, content: string): Chunk[] {
	const result: Chunk[] = [];
	const lines = content.split(/\r?\n/);
	const declaration = /^\s*(?:(?:public|private|protected|static|export|default|async|pub|abstract|final)\s+)*(?:(?:class|function\*?|def|interface|type|enum|struct|fn|func|const|let|var|trait|module|namespace)\s+|(?:[\w<>\[\]]+\s+)?(?=[\w$]+\s*\([^)]*\)\s*[{:]|[\w$]+\s*=\s*(?:async\s*)?\())([\w$]+)/;
	let start = 0, symbol = '';
	const flush = (end: number) => {
		const text = lines.slice(start, end).join('\n').trim().slice(0, 1500);
		if (text) {
			const terms = vector(path + ' ' + symbol + ' ' + text);
			for (const word of vector(symbol).keys()) { terms.set(word, 4); }
			result.push({ path, line: start + 1, text, symbol, terms });
		}
	};
	for (let i = 0; i < lines.length && result.length < 160; i++) {
		const heading = documentation.test(path) && /^#{1,6}\s+/.test(lines[i]);
		const name = documentation.test(path) ? undefined : declaration.exec(lines[i].slice(0, 300))?.[1];
		if (heading || name || i - start >= 28) {
			flush(i);
			start = i;
			symbol = name ?? '';
		}
	}
	flush(lines.length);
	return result;
}

async function embed(input: string[], signal: AbortSignal, t: Translate): Promise<Float32Array[]> {
	const failed = () => Error(t("Local embeddings need Ollama with nomic-embed-text. Use /search for offline search."));
	const response = await fetch('http://127.0.0.1:11434/api/embed', {
		method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
		body: JSON.stringify({ model: 'nomic-embed-text', input }),
		signal: AbortSignal.any([signal, AbortSignal.timeout(45000)])
	}).catch(() => { signal.throwIfAborted(); throw failed(); });
	if (!response.ok) { throw failed(); }
	const { embeddings } = await response.json() as { embeddings: number[][] };
	if (!Array.isArray(embeddings) || embeddings.length !== input.length) { throw failed(); }
	return embeddings.map(values => {
		if (!Array.isArray(values) || !values.length || values.length > 4096 || !values.every(Number.isFinite)) { throw failed(); }
		const norm = Math.hypot(...values);
		if (!norm) { throw failed(); }
		return Float32Array.from(values, value => value / norm);
	});
}

interface Entry { signature: string; chunks: Chunk[] }

/** A bounded, in-memory snapshot. Refresh file identities before reusing chunks, evict deleted and newly ignored files. */
export class SemanticIndex {
	private files = new Map<string, Entry>();
	private generation = 0;

	async search(root: string, paths: string[], query: string, signal: AbortSignal, t: Translate, dense = false, scope: SearchScope = 'all') {
		const generation = ++this.generation;
		// Visit documentation first so generated code cannot exhaust the chunk limit before the guides.
		if (scope === 'docs') {
			paths = [...paths.filter(p => documentation.test(p)), ...paths.filter(p => !documentation.test(p))];
		}
		const rules = new ProjectRules(root);
		const next = new Map<string, Entry>();
		const chunks: Chunk[] = [];
		let refreshed = 0, bytes = 0, limited = paths.length >= 6000;
		for (let offset = 0; offset < paths.length; offset += 12) {
			signal.throwIfAborted();
			const results = await Promise.all(paths.slice(offset, offset + 12).map(async path => {
				try {
					const file = await resolveFile(root, path, t, rules);
					const stat = await lstat(file, { bigint: true });
					if (!stat.isFile() || stat.size > 262144n) { return; }
					const signature = [root, stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(':');
					const cached = this.files.get(path);
					if (cached?.signature === signature) { return { path, entry: cached, size: Number(stat.size) }; }
					const text = await source(root, path, t, rules);
					if (text === null) { return; }
					refreshed++;
					return { path, entry: { signature, chunks: split(path, text) }, size: Number(stat.size) };
				} catch { return; }
			}));
			for (const item of results) {
				if (!item) { continue; }
				bytes += item.size;
				next.set(item.path, item.entry);
				chunks.push(...item.entry.chunks);
			}
			if (bytes > 16 * 1024 * 1024 || chunks.length >= 24000) { limited = true; break; }
		}
		signal.throwIfAborted();
		if (this.generation === generation) { this.files = next; }
		const q = vector(query.slice(0, 2000));
		if (q.size > 48) { for (const term of [...q.keys()].slice(48)) { q.delete(term); } }
		const freq = new Map<string, number>();
		for (const chunk of chunks) {
			for (const term of q.keys()) {
				if (chunk.terms.has(term)) { freq.set(term, (freq.get(term) ?? 0) + 1); }
			}
		}
		const name = query.trim().toLowerCase();
		const candidates = chunks.filter(chunk => {
			if (scope === 'symbol') { return !!chunk.symbol && chunk.symbol.toLowerCase().startsWith(name); }
			return scope === 'all' || documentation.test(chunk.path);
		});
		let ranked = candidates.map(chunk => {
			if (scope === 'symbol') {
				const score = chunk.symbol === query.trim() ? 3 : chunk.symbol.toLowerCase() === name ? 2 : 1;
				return { chunk, score };
			}
			let score = 0;
			for (const [term, weight] of q) {
				score += weight * (chunk.terms.get(term) ?? 0) * Math.log(2 + chunks.length / (1 + (freq.get(term) ?? 0)));
			}
			return { chunk, score: score / Math.sqrt(8 + chunk.terms.size) };
		}).sort((a, b) => b.score - a.score);
		if (dense && ranked.length) {
			// This explicit search mode is the only code path that sends chunks to local Ollama.
			limited ||= ranked.length > 512;
			ranked = ranked.slice(0, 512);
			const [needle] = await embed(['search_query: ' + query.slice(0, 2000)], signal, t);
			const missing = ranked.filter(r => r.chunk.embedding?.length !== needle.length);
			for (let i = 0; i < missing.length; i += 24) {
				signal.throwIfAborted();
				const batch = missing.slice(i, i + 24);
				const vectors = await embed(batch.map(({ chunk }) => 'search_document: ' + chunk.path + '\n' + chunk.text), signal, t);
				batch.forEach(({ chunk }, n) => chunk.embedding = vectors[n]);
			}
			for (const row of ranked) {
				const embedding = row.chunk.embedding!;
				if (embedding.length !== needle.length) { throw Error(t("Invalid embedding dimensions.")); }
				row.score = needle.reduce((sum, v, i) => sum + v * embedding[i], 0) + Math.min(0.08, row.score / 100);
			}
			ranked.sort((a, b) => b.score - a.score);
		}
		const health: IndexHealth = {
			files: next.size, refreshed, symbols: chunks.filter(chunk => chunk.symbol).length,
			skipped: paths.length - next.size, limited, dense
		};
		const hits = ranked.filter(row => row.score > 0).slice(0, 6).map(({ chunk }) => ({
			path: chunk.path, line: chunk.line, symbol: chunk.symbol, text: chunk.text.slice(0, 700)
		}));
		return { health, hits };
	}
}
