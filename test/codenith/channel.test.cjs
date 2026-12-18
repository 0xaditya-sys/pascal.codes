/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

async function fixture(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'codenith-ipc-'));
	const channel = new CodenithChannel();
	ctx.after(async () => {
		channel.dispose();
		await rm(root, { recursive: true, force: true });
	});
	await writeFile(join(root, 'app.ts'), 'const state = "draft";');
	return { root, channel };
}

test('the main process reports progress only for the current request and never applies a proposal', async ctx => {
	const { root, channel } = await fixture(ctx);
	const steps = [];
	const other = [];
	channel.listen('window', 'progress', 'one')(event => steps.push(event.step));
	channel.listen('window', 'progress', 'two')(event => other.push(event));
	const result = await channel.call('window', 'task', {
		root, requestId: 'one', prompt: 'replace "draft" with "ready"', history: [], plan: false,
		attachments: ['app.ts'], selection: '', model: { provider: 'local', name: 'Local Tools' }
	});
	assert.deepEqual(steps, result.steps);
	assert.equal(steps.length, 2);
	assert.deepEqual(other, []);
	assert.equal(result.edits[0].after, 'const state = "ready";');
	const original = await channel.call('window', 'check', { root, path: 'app.ts' });
	assert.equal(original.text, 'const state = "draft";');
	await assert.rejects(channel.call('window', 'apply', { root, path: 'app.ts' }), /Unknown/);
	assert.equal(await readFile(join(root, 'app.ts'), 'utf8'), original.text);
});

test('cancellation and project path checks also apply to editor suggestions', async ctx => {
	const { root, channel } = await fixture(ctx);
	const tokenSource = new CancellationTokenSource();
	tokenSource.cancel();
	await assert.rejects(channel.call('window', 'list', { root }, tokenSource.token), { name: 'AbortError' });
	tokenSource.dispose();
	const input = { root, path: '../outside', before: 'const x = ', after: ';', model: { provider: 'ollama', name: 'test' } };
	const mock = ctx.mock.method(globalThis, 'fetch', async (_url, opts) => {
		assert.equal(JSON.parse(opts.body).messages.length, 2);
		return Response.json({ choices: [{ message: { content: '{"insert":"42"}' } }] });
	});
	await assert.rejects(channel.call('window', 'inline', input), /excluded/);
	assert.equal(mock.mock.calls.length, 0);
	assert.equal(await channel.call('window', 'inline', { ...input, path: 'app.ts' }), '42');
	assert.equal(mock.mock.calls.length, 1);
});

test('multiline inline edits require an exact suffix at the cursor', async ctx => {
	const { root, channel } = await fixture(ctx);
	const input = { root, path: 'app.ts', before: 'function f() ', after: '{\r\n\treturn 0;\r\n}\r\n', model: { provider: 'ollama', name: 'test' } };
	let reply;
	ctx.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
	const ask = () => channel.call('window', 'inline', input);
	reply = { insert: '{\r\n\treturn 1;\r\n}', replace: '{\r\n\treturn 0;\r\n}' };
	assert.deepEqual(await ask(), reply);
	for (const replace of ['return 0;', '{\n', {}, 'not present', input.after + 'extra']) {
		reply = { insert: 'bad', replace };
		assert.equal(await ask(), '');
	}
	reply = { insert: input.after, replace: input.after };
	assert.equal(await ask(), '');
});
