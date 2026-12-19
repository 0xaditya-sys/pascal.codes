/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { CancellationTokenSource } from '../out/vs/base/common/cancellation.js';
import { allowed } from '../out/vs/platform/codenith/common/codenith.js';
import { mergeProposal } from '../out/vs/platform/codenith/common/review.js';
import { maxBytes, resolveFile, source } from '../out/vs/platform/codenith/electron-main/workspaceFiles.js';
import { t } from '../out/vs/platform/codenith/common/labels.js';

const emit = data => console.error(JSON.stringify(data));
const validText = value => typeof value === 'string' && value.isWellFormed() && !value.includes('\0') && Buffer.byteLength(value) <= maxBytes;
const maxBundle = 32 * 1024 * 1024;

/** Each agent has its own token, request ID, and temporary Git worktree. */
export async function runBatch(values, channel, config, token) {
	const tasks = values.agent;
	if (!tasks.length || tasks.length > 3 || tasks.some(task => !task.trim() || task.length > 4000)) {
		throw Error('Provide one to three --agent tasks of up to 4,000 characters each.');
	}
	const jobs = tasks.map((prompt, i) => ({ prompt, id: i + 1, cancel: new CancellationTokenSource(token) }));
	const controls = values.controls ? createInterface({ input: process.stdin, terminal: false }) : undefined;
	controls?.on('line', line => {
		const job = jobs.find(item => line.trim() === 'stop ' + item.id);
		if (job) { job.cancel.cancel(); }
		else { emit({ error: 'Use stop N for a running agent.' }); }
	});
	try {
		const results = await Promise.all(jobs.map(async ({ id, prompt, cancel }) => {
			const requestId = randomUUID();
			const listener = channel.listen('cli', 'progress', requestId)(event => {
				if (values.progress && (event.step || event.usage)) { emit({ id, step: event.step, usage: event.usage }); }
			});
			try {
				const turn = await channel.call('cli', 'delegate', {
					...config, requestId, prompt, history: [], selection: '', ask: false, plan: false
				}, cancel.token);
				return { id, prompt, answer: turn.answer, edits: turn.edits, usage: turn.usage, sources: turn.sources ?? [] };
			} catch (error) {
				if (!cancel.token.isCancellationRequested) { process.exitCode = 1; }
				return { id, error: cancel.token.isCancellationRequested ? 'Stopped' : error.message, edits: [] };
			} finally {
				listener.dispose();
			}
		}));
		if (values['save-review']) {
			const data = JSON.stringify({ version: 1, root: config.root, results });
			if (Buffer.byteLength(data) > maxBundle) { throw Error('Review exceeds 32 MiB. Use smaller batches.'); }
			await writeFile(values['save-review'], data, { flag: 'wx', mode: 0o600 });
		}
		return results;
	} finally {
		controls?.close();
		if (controls) { process.stdin.pause(); }
		for (const job of jobs) { job.cancel.dispose(); }
	}
}

/** A digest is a stale-review guard. Only an explicit --apply can write one selected file. */
export async function reviewSaved(values, root) {
	const info = await lstat(values.review);
	if (!info.isFile() || info.size > maxBundle) { throw Error('Choose a regular review file up to 32 MiB.'); }
	const bundle = JSON.parse(await readFile(values.review, 'utf8'));
	if (bundle.version !== 1 || bundle.root !== root || !Array.isArray(bundle.results) || bundle.results.length > 3) {
		throw Error('Invalid review or wrong project root.');
	}
	const file = values.file;
	const job = bundle.results.find(item => item.id === Number(values.select));
	const edit = job?.edits?.find(item => item.path === file);
	if (!allowed(file) || !edit || edit.state !== 'pending' || !validText(edit.after) || (edit.before !== null && !validText(edit.before))) {
		throw Error('Choose a valid pending edit with --select N --file PATH.');
	}
	if (values.resolve !== undefined && !['current', 'proposed'].includes(values.resolve)) { throw Error('Use --resolve current or --resolve proposed.'); }
	const path = await resolveFile(root, file, t);
	const current = await source(root, file, t);
	if (current === null && edit.before !== null) { throw Error('File deleted since generation. Restore it or regenerate.'); }
	const parts = current === null ? [edit.after] : mergeProposal(edit.before, current, edit.after);
	const conflicts = parts.filter(part => typeof part !== 'string');
	const print = data => console.log(JSON.stringify(data, null, values.json ? 0 : 2));
	if (conflicts.length && !values.resolve) {
		print({ file, conflicts, message: 'Choose --resolve current or --resolve proposed for overlapping lines. No changes written.' });
		process.exitCode = 2;
		return;
	}
	const after = parts.map(part => typeof part === 'string' ? part : part[values.resolve]).join('');
	if (!validText(after)) { throw Error('Merged text exceeds the file limit.'); }
	const preview = { root, file, id: job.id, current, after };
	const approval = createHash('sha256').update(JSON.stringify(preview)).digest('hex');
	if (!values.apply) { print({ ...preview, approval, applied: false }); return; }
	if (values.apply !== approval) { throw Error('Review changed. Preview again before applying.'); }
	if (after === current) { print({ file, applied: false, unchanged: true }); return; }
	if (current === null) {
		await mkdir(dirname(path), { recursive: true });
		await resolveFile(root, file, t);
		await writeFile(path, after, { flag: 'wx' });
	} else {
		const stat = await lstat(path);
		if (stat.nlink !== 1 || !stat.isFile() || !(stat.mode & 0o222)) { throw Error('Cannot replace this linked or read-only file.'); }
		const tmp = join(dirname(path), '.codenith-' + randomUUID());
		await writeFile(tmp, after, { flag: 'wx', mode: 0o600 });
		try {
			await chmod(tmp, stat.mode & 0o777);
			if (await source(root, file, t) !== current) { throw Error('File changed during review.'); }
			await rename(tmp, path);
		} finally { await rm(tmp, { force: true }); }
	}
	print({ file, applied: true });
}

export function printBatch(results) {
	for (const item of results) {
		console.log(stripVTControlCharacters('[' + item.id + '] ' + (item.answer ?? item.error)));
		for (const edit of item.edits) {
			console.log(JSON.stringify({ file: edit.path, before: edit.before, after: edit.after }, null, 2));
		}
	}
}
