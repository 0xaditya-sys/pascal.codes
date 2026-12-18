/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { allowed, lineStats } = require('../../out/vs/platform/codenith/common/codenith.js');
const { connect, listFiles, runTask, source } = require('../../out/vs/platform/codenith/electron-main/agent.js');

const t = (message, ...values) => message.replace(/\{(\d+)\}/g, (_, n) => values[n]);
const original = 'const theme = "dark";\n// TODO: use system colours\n';

async function fixture(ctx, prompt = 'Change theme') {
	const root = await mkdtemp(join(tmpdir(), 'codenith-'));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, 'src'));
	await writeFile(join(root, 'src/index.ts'), original);
	await writeFile(join(root, '.env'), 'EXCLUDED');
	return {
		root, attachments: [], history: [], selection: '', plan: false, t, progress() {},
		turn: { prompt, steps: [], edits: [], answer: '' }, signal: new AbortController().signal
	};
}

function model(...actions) {
	return async () => JSON.stringify(actions.shift() ?? { action: 'finish', message: 'Done' });
}

test('scans project source, excluding hidden files, links, dependencies and unsafe paths', async ctx => {
	const { root, signal } = await fixture(ctx);
	for (const path of ['../oops', '/etc/passwd', 'a/../x', 'a/.git/config', 'src//file', 'C:/windows', 'a\\b', 'src/id_rsa', 'ssl.key', 'aux.txt', 'credentials.json', 'data:stream']) {
		assert.equal(allowed(path), false, path);
	}
	await mkdir(join(root, 'node_modules'));
	await writeFile(join(root, 'node_modules/one.js'), 'ignored');
	await symlink(join(root, 'src'), join(root, 'alias'), 'junction');
	await assert.rejects(source(root, 'alias/index.ts', t), /Links/);
	assert.deepEqual(await listFiles(root, signal), ['src/index.ts']);
	assert.equal(await source(root, 'src/new.ts', t), null);
});

test('excludes invalid, binary and oversized source files', async ctx => {
	const { root } = await fixture(ctx);
	for (const data of [Buffer.from([0, 65]), Buffer.from([255]), Buffer.alloc(262145, 65)]) {
		await writeFile(join(root, 'src/test.ts'), data);
		await assert.rejects(source(root, 'src/test.ts', t));
	}
});

test('offline find and replace leave files unchanged until review', async ctx => {
	const task = await fixture(ctx, 'Find TODOs');
	await runTask(task);
	assert.match(task.turn.answer, /src\/index.ts:2/);
	task.turn.prompt = 'replace "dark" with "light"';
	task.attachments.push('src/index.ts');
	await runTask(task);
	assert.equal(task.turn.edits[0].state, 'pending');
	assert.equal(task.turn.edits[0].after, original.replace('dark', 'light'));
	assert.equal(await readFile(join(task.root, 'src/index.ts'), 'utf8'), original);
});

test('the agent can search, read, chain replacements and propose a new file', async ctx => {
	const task = await fixture(ctx);
	const path = 'src/index.ts';
	task.complete = model(
		{ action: 'search', query: 'theme' },
		{ action: 'read', path },
		{ action: 'replace', path, oldText: 'dark', newText: 'light' },
		{ action: 'replace', path, oldText: 'light', newText: 'warm' },
		{ action: 'write', path: 'new.ts', content: 'const x = 3;' }
	);
	await runTask(task);
	assert.match(task.turn.answer, /Review the proposed/);
	assert.equal(task.turn.edits.length, 2);
	assert.equal(task.turn.edits[0].before, original);
	assert.equal(task.turn.edits[0].after, original.replace('dark', 'warm'));
	assert.equal(task.turn.edits[1].before, null);
	assert.equal(await source(task.root, 'new.ts', t), null);
});

test('model instructions cannot override plan mode or access an excluded file', async ctx => {
	const task = await fixture(ctx);
	task.plan = true;
	const respond = model(
		{ action: 'read', path: '.env' },
		{ action: 'read', path: 'src/index.ts' },
		{ action: 'write', path: 'src/index.ts', content: 'overwritten' },
		{ action: 'write', path: 'new.ts', content: 'new' }
	);
	task.complete = messages => {
		assert.doesNotMatch(JSON.stringify(messages), /EXCLUDED/);
		return respond();
	};
	await runTask(task);
	assert.deepEqual(task.turn.edits, []);
});

test('the model must read existing files and use an unambiguous match', async ctx => {
	const task = await fixture(ctx);
	const path = 'src/index.ts';
	task.complete = model(
		{ action: 'write', path, content: 'overwritten' },
		{ action: 'write', path: '../outside.ts', content: 'bad' },
		{ action: 'read', path },
		{ action: 'replace', path, oldText: 'e', newText: 'x' }
	);
	await runTask(task);
	assert.deepEqual(task.turn.edits, []);
});

test('bounds distinct actions at twelve requests and supports cancellation', async ctx => {
	const task = await fixture(ctx);
	let calls = 0;
	task.complete = async () => { return JSON.stringify({ action: 'read', path: 'src/index.ts', offset: calls++ }); };
	await runTask(task);
	assert.equal(calls, 12);
	assert.match(task.turn.answer, /limit/);
	const controller = new AbortController();
	task.signal = controller.signal;
	task.complete = async () => { controller.abort(); return '{"action":"finish","message":"done"}'; };
	await assert.rejects(runTask(task), { name: 'AbortError' });
});

test('line counts ignore unchanged text between two edits', () => {
	assert.deepEqual(lineStats({ before: 'a\r\nb\r\nc\r\n', after: 'd\nb\ne\n' }), { added: 2, removed: 2 });
	assert.deepEqual(lineStats({ before: null, after: 'x\ny\n' }), { added: 2, removed: 0 });
});

test('model transports keep cloud credentials off local requests and reject redirects', async ctx => {
	const signal = new AbortController().signal;
	const requests = [];
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		requests.push({ url, options });
		return Response.json({ choices: [{ message: { content: '{"action":"finish"}' } }] });
	});
	await assert.rejects(connect({ provider: 'openai', name: 'test' }, signal, t)([]));
	await connect({ provider: 'ollama', name: 'test', key: 'fake' }, signal, t)([]);
	await connect({ provider: 'openai', name: 'test', key: 'fake' }, signal, t)([]);
	assert.equal(requests.length, 2);
	assert.equal(requests[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
	assert.equal(requests[0].options.headers.Authorization, undefined);
	assert.equal(requests[1].url, 'https://api.openai.com/v1/chat/completions');
	assert.equal(requests[1].options.headers.Authorization, 'Bearer fake');
	assert.equal(requests[1].options.redirect, 'error');
	assert.equal(JSON.parse(requests[1].options.body).store, false);
});
