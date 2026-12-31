// Licensed under the MIT License. See License.txt in the project root.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chatEndpoint, withCredentials } = require('../../out/vs/platform/codenith/common/providers.js');
const { connect } = require('../../out/vs/platform/codenith/electron-main/agent.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { BudgetLedger } = require('../../out/vs/platform/codenith/electron-main/budgetLedger.js');

const run = (model, messages = [{ role: 'user', content: 'hello' }], publish, charge) =>
	connect(model, new AbortController().signal, s => s, publish, charge)(messages);
const model = (provider, options) => ({ name: provider + '-test', provider, key: 'fixture', options });
const auto = { ...model('openai'), routes: [
	model('gemini', { context: 2048, specialty: 'quality', textOnly: true }),
	model('openai', { specialty: 'speed' }), model('anthropic')
] };
const answer = () => Response.json({ choices: [{ message: { content: 'ok' } }] });

test('Auto ranks approved models, filters context and images, and charges only attempted requests', async ctx => {
	const seen = [];
	ctx.mock.method(globalThis, 'fetch', async (url, { body }) => {
		const id = JSON.parse(body).model;
		seen.push(id);
		return seen.length === 1 ? new Response(null, { status: 429 }) : answer();
	});
	let charged = 0;
	const send = (strategy, message = { role: 'user', content: 'short' }) =>
		run({ ...auto, strategy }, [message], undefined, () => charged++);
	await send('quality');
	await send('speed');
	await send('quality', { role: 'user', content: 'x'.repeat(2100) });
	await send(undefined, { role: 'user', content: 'see', images: ['data:image/png;base64,AAAA'] });
	assert.deepEqual(seen, ['gemini-test', 'anthropic-test', 'openai-test', 'anthropic-test', 'anthropic-test']);
	assert.equal(charged, seen.length);
	await assert.rejects(run({ ...auto, routes: [auto.routes[0]] }, [{ role: 'user', content: '😀'.repeat(600) }]), /fits/);
	await assert.rejects(run(auto.routes[0], [{ role: 'user', content: 'x'.repeat(2048) }]), /context/);
	assert.equal(seen.length, 5);
});

test('Auto stops on auth errors, incomplete streams, cancellation and empty consent', async ctx => {
	let calls = 0;
	ctx.mock.method(globalThis, 'fetch', async () => {
		if (++calls === 1) { return new Response(null, { status: 401 }); }
		return new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
	});
	await assert.rejects(run(auto), /credentials/);
	await assert.rejects(run(auto, undefined, () => {}), /stream ended early/);
	await assert.rejects(run({ ...auto, routes: [] }), /No connected/);
	await assert.rejects(connect(auto, AbortSignal.abort(), s => s)([]), /abort/i);
	assert.equal(calls, 2);
});

test('Per-model effort and context stay out of incompatible and Fast Tab requests', async ctx => {
	const sent = [];
	ctx.mock.method(globalThis, 'fetch', async (url, { body }) => { sent.push(JSON.parse(body)); return answer(); });
	const options = { effort: 'medium', context: 2048 };
	await run(model('openai', options));
	await run(model('anthropic', options));
	await connect(model('openai', options), new AbortController().signal, s => s, undefined, undefined, undefined, true)([]);
	assert.equal(sent[0].reasoning_effort, 'medium');
	assert.ok(sent[0].max_completion_tokens > 0 && sent[0].max_completion_tokens < 2048);
	assert.equal(sent[1].reasoning_effort, undefined);
	assert.equal(sent[2].reasoning_effort, undefined);
	assert.equal(sent[2].max_completion_tokens, 192);
});

test('Custom endpoints bind the key and tariff to a validated URL and never follow redirects', async ctx => {
	const endpoint = 'https://models.example.org/v1/chat/completions';
	const local = 'http://127.0.0.1:6789/v1/chat/completions';
	const custom = { provider: 'custom', endpoint, name: 'test', key: 'stale' };
	const seen = [];
	ctx.mock.method(globalThis, 'fetch', async (url, request) => {
		assert.equal(request.redirect, 'error');
		assert.doesNotMatch(request.body, /stale|fresh/);
		seen.push([url, request.headers.Authorization]);
		return answer();
	});
	for (const invalid of [endpoint.replace('https:', 'http:'), 'file:///chat/completions', endpoint + '?token=x',
		endpoint + '#x', 'https://user:pwd@example.org/chat/completions', 'http://localhost.example.org/chat/completions']) {
		assert.equal(chatEndpoint(invalid), undefined);
		await assert.rejects(run({ ...custom, endpoint: invalid }), /credentials/);
	}
	const credential = await withCredentials(custom, async id => id === 'codenith.custom.' + endpoint ? 'fresh' : undefined);
	await run(credential);
	await run({ ...custom, endpoint: local, key: undefined });
	await assert.rejects(run({ ...custom, key: undefined }), /credentials/);
	assert.deepEqual(seen, [[endpoint, 'Bearer fresh'], [local, undefined]]);
	const ledger = new BudgetLedger();
	ledger.configure({ budget: 'set', limit: 50000, rate: { ...custom, input: 1000000, output: 2000000 } });
	assert.equal(ledger.estimate(custom, 12, 4), 20);
	assert.equal(ledger.estimate({ ...custom, endpoint: local }, 12, 4), undefined);
	assert.throws(() => ledger.reserve({ ...custom, endpoint: local }, 10, 1, false), /rates/);
	assert.doesNotMatch(JSON.stringify(ledger.configure({ budget: 'read' })), /stale/);
});

test('Live estimates reconcile to exact usage across a two-step chat without changing the spending limit', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'model-controls-'));
	const channel = new CodenithChannel();
	const snapshots = [];
	const listener = channel.listen('desktop', 'progress', 'meter')(e => { if (e.meter) { snapshots.push(e.meter); } });
	ctx.after(async () => { listener.dispose(); channel.dispose(); await rm(root, { recursive: true, force: true }); });
	const active = model('openai');
	const rate = { provider: active.provider, name: active.name, input: 1000000, output: 2000000 };
	const state = await channel.call('desktop', 'budget', { budget: 'rate', rate });
	assert.equal(state.limit, null);
	let calls = 0;
	ctx.mock.method(globalThis, 'fetch', async (url, req) => {
		assert.equal(JSON.parse(req.body).stream_options.include_usage, true);
		const content = JSON.stringify(++calls === 1 ? { action: 'search', query: 'test' } : { action: 'finish', message: 'done' });
		const events = [{ choices: [{ delta: { content } }] }, { usage: { prompt_tokens: 20, completion_tokens: 5 }, choices: [] }];
		return new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n',
			{ headers: { 'Content-Type': 'text/event-stream' } });
	});
	const turn = await channel.call('desktop', 'task', { requestId: 'meter', root, model: active, prompt: 'Inspect test',
		history: [], plan: false, selection: '', attachments: [] });
	assert.equal(turn.answer, 'done');
	assert.equal(turn.usage.used, 2);
	assert.ok(snapshots[0].estimated);
	assert.deepEqual(turn.meter, { input: 40, output: 10, micros: 60, estimated: false });
	assert.deepEqual(snapshots.at(-1), turn.meter);
	assert.equal((await channel.call('desktop', 'budget', { budget: 'read' })).spent, 0);
});

test('Ollama discovery is explicit, loopback-only and filters malformed model names', async ctx => {
	const channel = new CodenithChannel();
	ctx.after(() => channel.dispose());
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		assert.equal(url, 'http://127.0.0.1:11434/api/tags');
		assert.equal(options.redirect, 'error');
		return Response.json({ models: [{ name: 'coder:7b' }, { name: 'coder:7b' }, {}, { name: '<invalid>' }] });
	});
	assert.deepEqual(await channel.call('desktop', 'ollamaModels', {}), ['coder:7b']);
});
