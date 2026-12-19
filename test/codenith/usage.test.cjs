/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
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
const { saveSessions, loadSessions } = require('../../out/vs/platform/codenith/common/sessionHistory.js');

const request = root => ({
	root, requestId: 'turn', prompt: 'Find the state', model: { provider: 'ollama', name: 'test' },
	maxCalls: 1, history: [], plan: false, attachments: [], selection: ''
});

const reply = action => Response.json({ choices: [{ message: { content: JSON.stringify(action) } }] });

test('a one-request limit stops before the next fetch, reports the count and restores it from history', async ctx => {
	const { root, channel } = await fixture(ctx);
	const calls = ctx.mock.method(globalThis, 'fetch', async () => reply({ action: 'read', path: 'app.ts', offset: 0 }));
	const counts = [];
	channel.listen('one', 'progress', 'turn')(event => { if (event.usage) { counts.push(event.usage.used); } });
	const result = await channel.call('one', 'task', request(root));
	assert.match(result.answer, /limit reached/);
	assert.equal(calls.mock.callCount(), 1);
	assert.deepEqual(counts, [1]);
	assert.deepEqual(result.usage, { limit: 1, used: 1 });
	const thread = { id: 'thread', title: 'Test', root, turns: [result], when: Date.now() };
	const raw = saveSessions({ threads: [thread], root, mode: 'agent' }, new WeakMap(), undefined, 'Interrupted');
	assert.deepEqual(loadSessions(raw, [root], new WeakMap()).threads[0].turns[0].usage, result.usage);
});

test('invalid request limits fail before contacting the provider', async ctx => {
	const { root, channel } = await fixture(ctx);
	const calls = ctx.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected request'));
	for (const maxCalls of [-1, 0, 1.2, 13, '9']) {
		await assert.rejects(channel.call('one', 'task', { ...request(root), maxCalls }), /limit from 1 to 12/);
	}
	assert.equal(calls.mock.callCount(), 0);
});

test('steering cannot silently bypass an exhausted request allowance', async ctx => {
	const { root, channel } = await fixture(ctx);
	const calls = ctx.mock.method(globalThis, 'fetch', async () => {
		assert.equal(await channel.call('one', 'steer', { root, steerId: 'turn', note: 'Change direction' }), true);
		return reply({ action: 'finish', message: 'discarded' });
	});
	await assert.rejects(channel.call('one', 'task', request(root)), /limit reached/);
	assert.equal(calls.mock.callCount(), 1);
});

test('a final-call proposal is still reviewable and a final-call tool request cannot trigger side effects', async ctx => {
	const { root, channel } = await fixture(ctx);
	let action = { action: 'write', path: 'new.ts', content: 'export const n = 1;' };
	ctx.mock.method(globalThis, 'fetch', async () => reply(action));
	const first = await channel.call('one', 'task', request(root));
	assert.equal(first.edits[0].state, 'pending');
	action = { action: 'mcp', index: 0, args: {} };
	let count = 0;
	channel.listen('one', 'progress', 'turn')(event => {
		if (event.call) {
			count++;
			void channel.call('one', 'toolReply', { replyId: event.call.id });
		}
	});
	await channel.call('one', 'task', { ...request(root), tools: [{ server: 'test', name: 'tool', schema: '{}', description: '' }] });
	assert.equal(count, 0);
});
