/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdtemp, writeFile, readFile, readdir, rm, mkdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');
const { inAgentWorktree } = require('../../out/vs/platform/codenith/electron-main/agentWorktree.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { saveSessions, loadSessions } = require('../../out/vs/platform/codenith/common/sessionHistory.js');

async function project(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'parallel project '));
	const channel = new CodenithChannel();
	ctx.after(async () => {
		channel.dispose();
		await rm(root, { recursive: true, force: true });
	});
	const git = async (...args) => (await promisify(execFile)('git', args, { cwd: root })).stdout;
	await git('init', '-q');
	await writeFile(join(root, 'main.js'), 'const title = "committed";');
	await writeFile(join(root, 'hidden.js'), 'sensitive');
	await git('add', 'main.js', 'hidden.js');
	await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial');
	await writeFile(join(root, 'main.js'), 'const title = "saved";');
	await writeFile(join(root, '.codenithignore'), 'hidden.js');
	await writeFile(join(root, 'scratch.js'), 'private');
	const request = (id, prompt, ask = false) => ({
		requestId: id, root, prompt, model: { provider: 'local', name: 'Local Tools' },
		attachments: ['main.js'], selection: '', history: [], plan: false, ask
	});
	return { root, git, channel, request };
}

test('concurrent detached worktrees have separate indexes and only eligible saved files, then clean up', async ctx => {
	const { root, git } = await project(ctx);
	const paths = new Set();
	const both = Promise.withResolvers();
	const signal = AbortSignal.timeout(10000);
	const head = await git('rev-parse', 'HEAD');
	const job = () => inAgentWorktree(root, signal, async tree => {
		paths.add(tree);
		if (paths.size === 2) { both.resolve(); }
		await Promise.race([both.promise, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))]);
		assert.deepEqual((await readdir(tree)).sort(), ['.git', 'main.js']);
		assert.equal(await readFile(join(tree, 'main.js'), 'utf8'), 'const title = "saved";');
		assert.equal(await git('-C', tree, 'rev-parse', 'HEAD'), head);
		assert.equal(await git('-C', tree, 'branch', '--show-current'), '');
		assert.match(await git('-C', tree, 'ls-files'), /main.js/);
		await writeFile(join(tree, 'main.js'), tree);
		assert.equal(await readFile(join(tree, 'main.js'), 'utf8'), tree);
		return { edits: [] };
	});
	await Promise.all([job(), job()]);
	assert.equal(paths.size, 2);
	assert.equal((await git('worktree', 'list', '--porcelain')).match(/^worktree /gm).length, 1);
	assert.equal(await readFile(join(root, 'main.js'), 'utf8'), 'const title = "saved";');
	for (const path of paths) { await assert.rejects(readdir(path), { code: 'ENOENT' }); }
});

test('two conflicting tasks return separate proposals, with neither patch silently applied', async ctx => {
	const { root, channel, request } = await project(ctx);
	const [a, b, reader] = await Promise.all(['first', 'second', 'research'].map(name =>
		channel.call('one', 'delegate', request(name, 'replace "saved" with "' + name + '"', name === 'research'))));
	assert.equal(a.edits[0].after, 'const title = "first";');
	assert.equal(b.edits[0].after, 'const title = "second";');
	assert.deepEqual(reader.edits, []);
	const original = await readFile(join(root, 'main.js'), 'utf8');
	assert.equal(original, a.edits[0].before);
	await writeFile(join(root, 'main.js'), b.edits[0].after);
	const check = await channel.call('one', 'check', { root, path: 'main.js' });
	assert.notEqual(check.text, a.edits[0].before);
	assert.equal(check.text, b.edits[0].after);
});

test('cancel one active subagent without stopping its peers, leaking history or exceeding the window limit', async ctx => {
	const { request, channel, git } = await project(ctx);
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	const token = new CancellationTokenSource();
	ctx.after(() => { token.dispose(); release.resolve(); });
	const prompts = [];
	ctx.mock.method(globalThis, 'fetch', async (_url, options) => {
		const input = JSON.parse(JSON.parse(options.body).messages[1].content);
		assert.deepEqual(input.history, []);
		prompts.push(input.task);
		if (prompts.length === 3) { started.resolve(); }
		await Promise.race([release.promise, new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))]);
		const content = JSON.stringify({ action: 'finish', message: input.task });
		return Response.json({ choices: [{ message: { content } }] });
	});
	const delegate = (id, cancel) => channel.call('one', 'delegate', {
		...request(id, id, true), history: [{ prompt: 'private', answer: 'do not share' }], model: { provider: 'ollama', name: 'test' }
	}, cancel);
	const first = delegate('one', token.token);
	const other = Promise.all([delegate('two'), delegate('three')]);
	await started.promise;
	await assert.rejects(delegate('four'), /up to three/);
	token.cancel();
	await assert.rejects(first, { name: 'AbortError' });
	release.resolve();
	assert.deepEqual((await other).map(turn => turn.answer), ['two', 'three']);
	assert.equal((await git('worktree', 'list', '--porcelain')).match(/^worktree /gm).length, 1);
});

test('stale proposals, ignored destinations, a failing worker and non-root folders fail safely', async ctx => {
	const { root, git } = await project(ctx);
	const signal = new AbortController().signal;
	await assert.rejects(inAgentWorktree(root, signal, async () => { throw Error('worker stopped'); }), /worker stopped/);
	for (const path of ['hidden.js', 'scratch.js', 'main.js']) {
		await assert.rejects(inAgentWorktree(root, signal, async () => ({ edits: [{ path, before: null, after: 'x' }] })), /excluded|changed/);
	}
	const nested = join(root, 'nested');
	await mkdir(nested);
	await assert.rejects(inAgentWorktree(nested, signal, async () => assert.fail('unexpected worktree')), /repository root/);
	assert.equal((await git('worktree', 'list', '--porcelain')).match(/^worktree /gm).length, 1);
});

test('reopening an interrupted worker only restores its parent link and prompt', () => {
	const parent = { id: 'parent', when: 1, title: 'parent', root: '/p', turns: [] };
	const child = { ...parent, parentId: parent.id, id: 'child', turns: [{ prompt: 'investigate', answer: 'partial', steps: [], edits: [], mode: 'ask' }] };
	const raw = saveSessions({ threads: [parent, child], root: '/p', mode: 'agent', background: new Set([child]) }, new WeakMap(), undefined, 'Interrupted');
	const reopened = loadSessions(raw, ['/p'], new WeakMap()).threads[1];
	assert.equal(reopened.parentId, parent.id);
	assert.equal(reopened.turns[0].answer, '');
	assert.deepEqual(reopened.turns[0].steps, ['Interrupted']);
});

test('Local Tools auto-assigns research and edits, preserving quoted separators', async ctx => {
	const { root, channel, request } = await project(ctx);
	const tasks = await channel.call('auto', 'planAssignments', {
		root, model: { provider: 'local' }, files: ['main.js'], researchOnly: false,
		goal: 'Find saved; replace "saved" with "new; value"\nExplore project'
	});
	assert.deepEqual(tasks.map(task => task.readOnly), [true, false, true]);
	const turns = await Promise.all(tasks.map((task, i) =>
		channel.call('auto', 'delegate', request('auto-' + i, task.prompt, task.readOnly))));
	assert.match(turns[0].answer, /main.js:1/);
	assert.equal(turns[1].edits[0].after, 'const title = "new; value";');
	assert.equal(await readFile(join(root, 'main.js'), 'utf8'), 'const title = "saved";');
});

test('model planner gets only goal and file names, research-only overrides suggested implementation', async ctx => {
	const { root, channel } = await project(ctx);
	ctx.mock.method(globalThis, 'fetch', async (_url, options) => {
		const body = JSON.parse(options.body);
		assert.equal(body.stream, false);
		assert.deepEqual(JSON.parse(body.messages[1].content), { goal: 'Analyze imports', files: ['main.js'], researchOnly: true });
		const content = JSON.stringify({ tasks: [{ role: 'implement', prompt: 'replace "saved" with "other"' }] });
		return Response.json({ choices: [{ message: { content } }] });
	});
	const tasks = await channel.call('auto', 'planAssignments', {
		root, model: { provider: 'ollama', name: 'test' }, files: ['main.js'], researchOnly: true,
		goal: 'Analyze imports', history: ['private transcript'], context: ['private context']
	});
	assert.deepEqual(tasks, [{ prompt: 'replace "saved" with "other"', readOnly: true }]);
});

test('invalid plans reject the whole batch before any worker can start', async () => {
	const { planAssignments } = require('../../out/vs/platform/codenith/electron-main/delegation.js');
	const task = { role: 'research', prompt: 'Review' };
	for (const tasks of [null, [], [task, task], ['x'], [{ ...task, command: 'npm test' }], [{ ...task, role: 'admin' }],
		[{ ...task, prompt: ' ' }], [{ ...task, prompt: 'x'.repeat(4001) }], [task, task, task, task]]) {
		await assert.rejects(planAssignments('Goal', [], false, async () => JSON.stringify({ tasks })), /valid plan/);
	}
	await assert.rejects(planAssignments('Goal', [], false, async () => 'bad JSON'), /valid plan/);
	await assert.rejects(planAssignments('a;b;c;d', [], false), /valid plan/);
});

test('cancelling the planner stops the request before dispatch', async ctx => {
	const { channel, root } = await project(ctx);
	const token = new CancellationTokenSource();
	ctx.mock.method(globalThis, 'fetch', async (_url, options) => {
		token.cancel();
		options.signal.throwIfAborted();
	});
	await assert.rejects(channel.call('auto', 'planAssignments', {
		root, model: { provider: 'ollama', name: 'test' }, files: [], goal: 'Review', researchOnly: false
	}, token.token), { name: 'AbortError' });
	token.dispose();
});
