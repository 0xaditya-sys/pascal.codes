/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { Worker } from 'node:worker_threads';
import type { Translate } from '../common/codenith.js';
import { indexReader } from './workspaceFiles.js';

interface Document { path: string; text: string }
interface Hit { path: string; line: number; text: string }

// Only the fixed program runs in this worker. Patterns and file contents travel as data.
// A slow expression can be terminated without blocking Electron's main thread.
const program = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const pattern = workerData.regex ? new RegExp(workerData.term, 'u') : undefined;
parentPort.on('message', files => {
	const hits = [];
	for (const {path, text} of files) {
		const lines = text.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const at = pattern ? lines[i].search(pattern) : lines[i].indexOf(workerData.term);
			if (at >= 0) {
				hits.push({path, line:i + 1, text:lines[i].slice(Math.max(0,at-60),at+160)});
				if (hits.length === 60) { return parentPort.postMessage(hits); }
			}
		}
	}
	parentPort.postMessage(hits);
});
`;

export class CodeLookup {
	private cache = new Map<string, { signature: string; text: string }>();
	private generation = 0;

	async query(root: string, paths: string[], term: string, regex: boolean, signal: AbortSignal, t: Translate) {
		if (!term || term.length > 256) { throw Error(t("Use a search term of 1–256 characters.")); }
		signal.throwIfAborted();
		const inspect = await indexReader(root, t);
		const generation = ++this.generation;
		const cache = new Map<string, { signature: string; text: string }>();
		const hits: Hit[] = [];
		let bytes = 0, refreshed = 0, examined = 0;
		const worker = new Worker(program, { eval: true, workerData: { term, regex } });
		let failure: Error | undefined;
		worker.on('error', error => { failure = error instanceof Error ? error : Error(String(error)); });
		const search = (documents: Document[]) => new Promise<Hit[]>((resolve, reject) => {
			const done = (items?: Hit[]) => {
				clearTimeout(timer);
				worker.off('message', done);
				worker.off('error', failed);
				signal.removeEventListener('abort', failed);
				if (items) { resolve(items); }
				else { reject(signal.reason ?? failure ?? Error(t("Search timed out. Try a simpler pattern."))); }
			};
			const failed = () => done();
			const timer = setTimeout(failed, 1500);
			if (failure || signal.aborted) { failed(); return; }
			signal.addEventListener('abort', failed, { once: true });
			worker.once('error', failed);
			worker.once('message', done);
			worker.postMessage(documents);
		});
		try {
			for (let offset = 0; offset < paths.length && bytes < 128 * 1024 * 1024 && hits.length < 60; offset += 24) {
				signal.throwIfAborted();
				const docs = await Promise.all(paths.slice(offset, offset + 24).map(async path => {
					const file = await inspect(path).catch(() => undefined);
					examined++;
					if (!file) { return; }
					const cached = this.cache.get(path);
					const text = cached?.signature === file.signature ? cached.text : await file.read().catch(() => undefined);
					if (text === undefined) { return; }
					if (cached?.signature !== file.signature) { refreshed++; }
					bytes += file.size;
					if (bytes <= 16 * 1024 * 1024 && cache.size < 24000) { cache.set(path, { text, signature: file.signature }); }
					return { path, text };
				}));
				const matches = await search(docs.filter((doc): doc is Document => !!doc));
				hits.push(...matches.slice(0, 60 - hits.length));
			}
			signal.throwIfAborted();
			if (generation === this.generation) { this.cache = cache; }
			return { hits, refreshed, examined, limited: examined < paths.length || hits.length >= 60 };
		} finally { await worker.terminate(); }
	}
}
