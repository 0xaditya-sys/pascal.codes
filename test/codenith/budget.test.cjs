/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { BudgetLedger } = require('../../out/vs/platform/codenith/electron-main/budgetLedger.js');
const { micros, dollars } = require('../../out/vs/platform/codenith/common/budget.js');
const { connect } = require('../../out/vs/platform/codenith/electron-main/agent.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

const model = { provider: 'openai', name: 'test', key: 'dummy' };
const rate = { provider: 'openai', name: 'test', input: micros('1'), output: micros('2') };
const setup = { budget: 'set', limit: micros('0.01'), rate };
const read = { budget: 'read' };
const msgs = [{ role: 'user', content: 'hello' }];
const t = s => s;
const request = (ledger, publish) => connect(model, new AbortController().signal, t, publish, undefined, ledger)(msgs);

test('exact USD conversion and rounding up sub-micro costs', () => {
	assert.equal(micros('1.000001'), 1000001);
	assert.equal(dollars(1234000), '1.234');
	assert.equal(dollars(0), '0.00');
	for (const invalid of ['-1', '1.0000001', 'NaN', '1e2', '']) { assert.equal(micros(invalid), undefined); }
	const ledger = new BudgetLedger();
	ledger.configure({ ...setup, rate: { ...rate, input: 1, output: 1 } });
	ledger.reserve(model, 100, 1, false).settle({ prompt_tokens: 1, completion_tokens: 1 });
	assert.equal(ledger.configure(read).spent, 1);
});

test('concurrent workers share a persisted reservation and restarts do not refund interrupted calls', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'budget-'));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	const file = join(root, 'ledger.json');
	const ledger = new BudgetLedger(file);
	ledger.configure(setup);
	const first = ledger.reserve(model, 100, 1, false);
	assert.equal(ledger.configure(read).spent, 5348);
	assert.throws(() => ledger.reserve(model, 100, 1, false), /blocked/);
	assert.throws(() => ledger.configure({ budget: 'reset' }), /active/);
	assert.equal(new BudgetLedger(file).configure(read).spent, 5348);
	first.settle({ prompt_tokens: 100, completion_tokens: 15 });
	first.settle({ prompt_tokens: 1, completion_tokens: 1 });
	assert.equal(new BudgetLedger(file).configure(read).spent, 130);
	assert.doesNotMatch(await readFile(file, 'utf8'), /dummy/);
	await writeFile(file, 'broken');
	assert.throws(() => new BudgetLedger(file).reserve(model, 1, 1, false), /paused/);
});

test('unknown prices, image requests and a zero balance fail before fetch, local inference remains available', async ctx => {
	const ledger = new BudgetLedger();
	const calls = ctx.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected network'));
	ledger.configure({ budget: 'set', limit: 10000 });
	await assert.rejects(request(ledger), /rates/);
	ledger.configure(setup);
	assert.throws(() => ledger.reserve(model, 10, 1, true), /Image/);
	ledger.configure({ budget: 'set', limit: 0 });
	await assert.rejects(request(ledger), /spending limit/);
	assert.equal(ledger.reserve({ provider: 'ollama', name: 'local' }, 1, 1, false), undefined);
	assert.equal(calls.mock.callCount(), 0);
});

test('JSON and SSE usage reconcile reservations and a missing usage record retains the reserve', async ctx => {
	const ledger = new BudgetLedger();
	ledger.configure(setup);
	let iteration = 0;
	ctx.mock.method(globalThis, 'fetch', async (_url, options) => {
		const body = JSON.parse(options.body);
		assert.equal(body.max_completion_tokens, 2048);
		const usage = { prompt_tokens: 100, completion_tokens: 20 };
		if (body.stream) {
			assert.equal(body.stream_options.include_usage, true);
			const chunks = [{ choices: [{ delta: { content: 'ok' } }] }, { choices: [], usage }];
			return new Response(chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
		}
		return Response.json({ choices: [{ message: { content: 'ok' } }], usage: iteration++ === 0 ? usage : undefined });
	});
	await request(ledger);
	await request(ledger, () => {});
	assert.equal(ledger.configure(read).spent, 280);
	await request(ledger);
	assert.ok(ledger.configure(read).spent > 5000);
});

test('a cancelled or failed dispatch retains its reservation, then allows an explicit reset', async ctx => {
	const ledger = new BudgetLedger();
	ledger.configure(setup);
	ctx.mock.method(globalThis, 'fetch', async () => { throw new Error('disconnected'); });
	await assert.rejects(request(ledger), /disconnected/);
	assert.ok(ledger.configure(read).spent > 5000);
	assert.equal(ledger.configure({ budget: 'reset' }).spent, 0);
});

test('budget blocks planner calls across window IDs before any model request', async ctx => {
	const channel = new CodenithChannel();
	ctx.after(() => channel.dispose());
	const calls = ctx.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected network'));
	await channel.call('settings', 'budget', { budget: 'set', limit: 0 });
	await assert.rejects(channel.call('other', 'planAssignments', { model, root: '.', goal: 'Read', files: [], researchOnly: true }), /spending limit/);
	assert.equal(calls.mock.callCount(), 0);
});
