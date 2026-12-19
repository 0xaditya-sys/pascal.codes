/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { mergeProposal } = require('../../out/vs/platform/codenith/common/review.js');

test('three-way resolution preserves adjacent edits, deletions, BOM and line endings', () => {
	assert.equal(mergeProposal('\uFEFFa\r\nb\r\nc', '\uFEFFA\r\nb\r\nc', '\uFEFFa\r\nB\r\nc').join(''), '\uFEFFA\r\nB\r\nc');
	assert.equal(mergeProposal('a\nb\nc', 'a\nc', 'a\nb\nC').join(''), 'a\nC');
	assert.deepEqual(mergeProposal('a', 'b', 'b'), ['b']);
	assert.deepEqual(mergeProposal(null, 'mine', 'theirs'), [{ line: 1, base: '', current: 'mine', proposed: 'theirs' }]);
});

test('concurrent inserts and overlapping replacements require decisions only at conflicts', () => {
	const parts = mergeProposal('a\nb\nc\nd', 'a\nx\nb\nC\nd', 'a\ny\nb\nz\nd');
	assert.deepEqual(parts.filter(p => typeof p !== 'string'), [
		{ line: 2, base: '', current: 'x\n', proposed: 'y\n' },
		{ line: 3, base: 'c\n', current: 'C\n', proposed: 'z\n' }
	]);
	assert.equal(parts.map(p => typeof p === 'string' ? p : p.current).join(''), 'a\nx\nb\nC\nd');
	assert.equal(mergeProposal('a\n'.repeat(1100), 'b\n'.repeat(1100), 'c\n'.repeat(1100))[0].line, 1);
});

async function project(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'cli project '));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	const git = async (...args) => (await promisify(execFile)('git', args, { cwd: root })).stdout;
	await git('init', '-q');
	const file = join(root, 'app.js');
	await writeFile(file, 'old\nline\nend');
	await git('add', 'app.js');
	await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial');
	const cli = (args, input = '') => new Promise((resolve, reject) => {
		const proc = spawn(process.execPath, [join(__dirname, '../../scripts/codenith-ai.mjs'), '--json', '--root', root, ...args]);
		let out = '', err = '';
		proc.on('error', reject);
		proc.stdout.setEncoding('utf8').on('data', data => out += data);
		proc.stderr.setEncoding('utf8').on('data', data => err += data);
		proc.on('close', code => resolve({ code, out, err }));
		proc.stdin.end(input);
	});
	return { cli, git, file, root };
}

test('parallel CLI reviews are isolated, approval-bound and recheck ignores and disk', async ctx => {
	const { cli, file, root, git } = await project(ctx);
	const review = join(root, 'local-review.json');
	const batch = await cli(['--agent', 'replace "old" with "one"', '--agent', 'replace "old" with "two"', '--attach', 'app.js', '--save-review', review, '--progress']);
	assert.equal(batch.code, 0, batch.err);
	assert.equal(JSON.parse(batch.out).results.length, 2);
	assert.deepEqual(new Set(batch.err.trim().split('\n').map(line => JSON.parse(line).id)), new Set([1, 2]));
	assert.equal(await readFile(file, 'utf8'), 'old\nline\nend');
	assert.equal((await git('worktree', 'list', '--porcelain')).match(/^worktree /gm).length, 1);
	const args = ['--review', review, '--file', 'app.js', '--select'];
	const first = await cli([...args, '1']);
	assert.equal(first.code, 0, first.err);
	const { approval, after } = JSON.parse(first.out);
	assert.equal(after, 'one\nline\nend');
	assert.equal(JSON.parse((await cli([...args, '1', '--apply', approval])).out).applied, true);
	const conflict = await cli([...args, '2']);
	assert.equal(conflict.code, 2);
	assert.equal(JSON.parse(conflict.out).conflicts[0].current, 'one\n');
	const resolve = [...args, '2', '--resolve', 'proposed'];
	const second = JSON.parse((await cli(resolve)).out);
	await writeFile(file, 'one\nline\nmanual');
	assert.equal((await cli([...resolve, '--apply', second.approval])).code, 1);
	assert.equal(await readFile(file, 'utf8'), 'one\nline\nmanual');
	const final = JSON.parse((await cli(resolve)).out);
	assert.equal(final.after, 'two\nline\nmanual');
	await writeFile(join(root, '.codenithignore'), 'app.js');
	assert.equal((await cli([...resolve, '--apply', final.approval])).code, 1);
	assert.equal(await readFile(file, 'utf8'), 'one\nline\nmanual');
});

test('CLI piped questions, invalid combinations and individual cancellation', async ctx => {
	const { cli } = await project(ctx);
	assert.equal((await cli(['--stdin'], 'Find TODOs\n')).code, 0);
	assert.equal((await cli(['--apply', 'anything', 'question'])).code, 1);
	assert.equal((await cli(['--agent', 'x', '--plan'])).code, 1);
	const stopped = await cli(['--controls', '--agent', 'Find TODOs', '--agent', 'Find TODOs'], 'stop 1\n');
	assert.equal(stopped.code, 0, stopped.err);
	const { results } = JSON.parse(stopped.out);
	assert.equal(results[0].error, 'Stopped');
	assert.ok(results[1].answer);
});
