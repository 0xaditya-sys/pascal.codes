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
const { readPlugin, loadLibrary, permittedTools } = require('../../out/vs/platform/codenith/common/skills.js');

const skill = { name: 'Audit', instructions: 'Cite relevant tests', tools: ['test/echo'] };
const plugin = { name: 'Quality', skills: [skill] };
const tool = { server: 'test', name: 'echo', description: 'Test tool', schema: '{}' };
const model = { provider: 'ollama', name: 'fixture' };
const finish = { action: 'finish', message: 'Finished' };
const request = root => ({ root, requestId: 'task', prompt: 'Audit project', skill, model, tools: [tool], plan: false, attachments: [], history: [], selection: '' });

function provider(ctx, reply) {
	let count = 0;
	ctx.mock.method(globalThis, 'fetch', async (_url, options) => {
		const messages = JSON.parse(options.body).messages;
		const action = reply(messages, count++);
		return Response.json({ choices: [{ message: { content: JSON.stringify(action) } }] });
	});
}

test('skill bundles round trip, retain disable state and restrict available live tools', () => {
	assert.deepEqual(readPlugin(JSON.stringify(plugin)), plugin);
	const [saved] = loadLibrary(JSON.stringify([{ plugin, enabled: false }]));
	assert.equal(saved.enabled, false);
	assert.deepEqual(saved.plugin, plugin);
	assert.deepEqual(permittedTools([tool, { ...tool, server: 'other' }], skill), [tool]);
	assert.deepEqual(permittedTools([tool], { ...skill, tools: [] }), []);
	assert.equal(permittedTools(Array(25).fill(tool)).length, 20);
});

test('executable fields, duplicates and invalid tool lists are rejected before install', () => {
	for (const item of [{ ...plugin, command: 'bad' }, { ...plugin, skills: [skill, skill] },
		...[{ script: 'bad' }, { instructions: 'x'.repeat(4001) }, { tools: ['*'] }, { name: 'bad/path' }].map(change => ({ ...plugin, skills: [{ ...skill, ...change }] }))]) {
		assert.throws(() => readPlugin(JSON.stringify(item)), /Invalid plugin/);
		assert.deepEqual(loadLibrary(JSON.stringify([{ plugin: item, enabled: true }])), []);
	}
});

test('automatic tool reply is bound to the requesting window and accepted only once', async ctx => {
	const { root, channel } = await fixture(ctx);
	const calls = [];
	provider(ctx, (messages, i) => {
		const data = JSON.parse(messages[1].content);
		assert.deepEqual(data.tools, [tool]);
		assert.equal(data.skill.instructions, skill.instructions);
		if (!i) { return { action: 'mcp', index: 0, args: { q: 'test' } }; }
		assert.equal(JSON.parse(messages.at(-1).content).result.text, 'reviewed');
		return finish;
	});
	channel.listen('window', 'progress', 'task')(({ call }) => {
		if (!call) { return; }
		const payload = { replyId: call.id, text: 'reviewed' };
		calls.push(channel.call('other', 'toolReply', payload), channel.call('window', 'toolReply', payload), channel.call('window', 'toolReply', payload));
	});
	const turn = await channel.call('window', 'task', request(root));
	assert.deepEqual(await Promise.all(calls), [false, true, false]);
	assert.equal(turn.answer, 'Finished');
	assert.deepEqual(turn.edits, []);
});

test('three-call maximum, denial, and read-only modes are enforced by the agent loop', async ctx => {
	const { root, channel } = await fixture(ctx);
	let total = 0;
	let denied = false;
	provider(ctx, messages => {
		const i = Math.floor(messages.length / 2);
		return i > 4 ? finish : { action: 'mcp', index: 0, args: { i } };
	});
	channel.listen('window', 'progress', 'task')(({ call }) => {
		if (call) {
			total++;
			void channel.call('window', 'toolReply', { replyId: call.id, text: denied ? undefined : 'ok' });
		}
	});
	for (const flag of ['ask', 'debug', 'plan']) {
		await channel.call('window', 'task', { ...request(root), [flag]: true });
	}
	assert.equal(total, 0);
	await channel.call('window', 'task', request(root));
	assert.equal(total, 3);
	denied = true;
	await channel.call('window', 'task', request(root));
	assert.equal(total, 4);
});

test('cancellation closes the pending tool request and discards late responses', async ctx => {
	const { root, channel } = await fixture(ctx);
	const source = new CancellationTokenSource();
	let replyId;
	provider(ctx, () => ({ action: 'mcp', index: 0, args: {} }));
	channel.listen('window', 'progress', 'task')(({ call }) => {
		if (call) { replyId = call.id; source.cancel(); }
	});
	await assert.rejects(channel.call('window', 'task', request(root), source.token), { name: 'AbortError' });
	assert.ok(replyId);
	assert.equal(await channel.call('window', 'toolReply', { replyId, text: 'late' }), false);
	source.dispose();
});

test('delegation carries the selected skill without granting workers MCP access', async ctx => {
	const { root, channel } = await fixture(ctx);
	const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: root });
	git('init', '-q');
	git('add', 'app.ts');
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'seed');
	provider(ctx, messages => {
		const data = JSON.parse(messages[1].content);
		assert.equal(data.skill.instructions, skill.instructions);
		assert.equal(data.tools, undefined);
		return finish;
	});
	const turn = await channel.call('window', 'delegate', request(root));
	assert.equal(turn.answer, 'Finished');
	assert.ok(turn.steps.includes('Skill · Audit'));
});

test('Agent toolbar controls, shortcut panels and SVG symbols have distinct DOM ids', async () => {
	const html = await require('node:fs/promises').readFile(join(__dirname, '../../src/vs/workbench/contrib/codenith/electron-browser/media/agent.html'), 'utf8');
	const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
	assert.deepEqual(ids, [...new Set(ids)]);
	assert.match(html, /<button id="skills" data-action="skills"/);
	assert.ok(ids.includes('shortcuts'));
	for (const [, ref] of html.matchAll(/href="#([^"]+)"/g)) { assert.ok(ids.includes(ref), ref); }
});
