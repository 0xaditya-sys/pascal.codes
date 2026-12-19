/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { withCredentials } = require('../../out/vs/platform/codenith/common/providers.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

test('one thread can switch providers while each call resolves only its own key and uses its own URL', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'provider test '));
	const channel = new CodenithChannel();
	ctx.after(async () => { channel.dispose(); await rm(root, { recursive: true, force: true }); });
	const history = [];
	const keys = new Map([['codenith.openai', 'first-key'], ['codenith.gemini', 'second-key'], ['codenith.anthropic', 'third-key']]);
	const calls = [];
	const stream = [];
	const listener = channel.listen('desktop', 'progress', 'request')(event => { if (event.draft) { stream.push(event.draft); } });
	ctx.after(() => listener.dispose());
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		const body = JSON.parse(options.body);
		assert.equal(options.redirect, 'error');
		assert.equal(body.stream, true);
		assert.equal(JSON.parse(body.messages[1].content).history.length, history.length);
		assert.doesNotMatch(options.body, /first-key|second-key|third-key|stale-key/);
		calls.push({ url, auth: options.headers.Authorization, format: body.response_format, store: body.store });
		const content = JSON.stringify({ action: 'finish', message: 'Answer from ' + body.model });
		const delta = JSON.stringify({ choices: [{ delta: { content } }] });
		return new Response('data: ' + delta + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
	});
	const run = async provider => {
		const model = await withCredentials({ provider, name: provider + '-model', key: 'stale-key' }, async id => keys.get(id));
		return channel.call('desktop', 'task', { requestId: 'request', root, model, history, prompt: 'Explain this', ask: true, plan: false, selection: '', attachments: [] });
	};
	for (const id of ['openai', 'gemini', 'anthropic', 'ollama']) {
		const turn = await run(id);
		assert.equal(turn.answer, 'Answer from ' + id + '-model');
		history.push({ prompt: turn.prompt, answer: turn.answer });
	}
	assert.deepEqual(calls.map(c => [c.url, c.auth]), [
		['https://api.openai.com/v1/chat/completions', 'Bearer first-key'],
		['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'Bearer second-key'],
		['https://api.anthropic.com/v1/chat/completions', 'Bearer third-key'],
		['http://127.0.0.1:11434/v1/chat/completions', undefined]
	]);
	assert.equal(calls[0].store, false);
	assert.equal(calls[1].format.type, 'json_object');
	assert.equal(calls[2].format, undefined);
	assert.ok(stream.some(text => text.includes('anthropic-model')));
	keys.delete('codenith.anthropic');
	await assert.rejects(run('anthropic'), /credentials/);
	await assert.rejects(run('unknown'), /credentials/);
	await run('local');
	assert.equal(calls.length, 4);
});

test('the source CLI uses project exclusions and rejects missing credentials without editing or running tools', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'codenith-cli '));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	await writeFile(join(root, 'index.js'), '// TODO: improve');
	await writeFile(join(root, 'excluded.js'), '// TODO: private');
	await writeFile(join(root, '.codenithignore'), 'excluded.js');
	const cli = (...args) => promisify(execFile)(process.execPath, [join(__dirname, '../../scripts/codenith-ai.mjs'), '--root', root, ...args],
		{ env: { ...process.env, GEMINI_API_KEY: '' } });
	const result = JSON.parse((await cli('--json', 'Find TODOs')).stdout);
	assert.match(result.answer, /improve/);
	assert.deepEqual(result.usage, { used: 0, limit: 12 });
	assert.deepEqual(JSON.parse((await cli('--json', '--max-calls', '3', 'Find TODOs')).stdout).usage, { used: 0, limit: 3 });
	await assert.rejects(cli('--max-calls', '0', 'Find TODOs'), /whole number/);
	assert.doesNotMatch(result.answer, /private/);
	await assert.rejects(cli('--provider', 'gemini', '--model', 'test', 'plan'), /GEMINI_API_KEY/);
	await assert.rejects(cli('--provider', 'unknown', 'hello'), /Unknown provider/);
	await assert.rejects(cli('/embed query'), /Ollama/);
	await cli('--plan', 'replace "improve" with "done"');
	assert.equal(JSON.parse((await cli('--json', '--budget-usd', '0', 'Find TODOs')).stdout).estimatedUSD, '0.00');
	await assert.rejects(cli('--input-rate', '1', 'test'), /budget-usd/);
	await assert.rejects(cli('--budget-usd', '-1', 'test'), /budget-usd/);
	assert.equal(await readFile(join(root, 'index.js'), 'utf8'), '// TODO: improve');
});

test('comparison CLI keeps model responses separate and removes temporary worktrees on completion', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'codenith-compare '));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	const run = promisify(execFile);
	const git = (...args) => run('git', args, { cwd: root });
	await git('init', '-q');
	await writeFile(join(root, 'config.js'), 'const greeting = "hello";');
	await git('add', 'config.js');
	await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial');
	const fixture = join(root, 'mock.mjs');
	await writeFile(fixture, `
		globalThis.fetch = async (url, options) => {
			const body = JSON.parse(options.body);
			const data = JSON.parse(body.messages[1].content);
			if (data.history.length || data.tools || data.files.includes('mock.mjs') || !body.messages[0].content.includes('Do not edit')) throw Error('unexpected context');
			const content = JSON.stringify({action:'finish',message:'Answer from '+body.model});
			return Response.json({ choices: [{ message: { content } }] });
		};
	`);
	const compare = other => run(process.execPath, ['--import', fixture, join(__dirname, '../../scripts/codenith-ai.mjs'), '--root', root, '--provider', 'ollama', '--model', 'a', '--compare-model', other, '--json', 'Explain greeting']);
	const { results } = JSON.parse((await compare('b')).stdout);
	assert.deepEqual(results.map(item => item.answer), ['Answer from a', 'Answer from b']);
	assert.deepEqual(results.map(item => item.usage.used), [1, 1]);
	await assert.rejects(compare('a'), /distinct model/);
	assert.equal((await git('worktree', 'list', '--porcelain')).stdout.match(/^worktree /gm).length, 1);
	assert.equal(await readFile(join(root, 'config.js'), 'utf8'), 'const greeting = "hello";');
});

test('desktop Auto meters each attempt, reports the winning model and respects pins', async ctx => {
	const { connect } = require('../../out/vs/platform/codenith/electron-main/agent.js');
	const routes = ['openai','gemini','anthropic'].map(provider => ({ provider, name: provider + '-model', key: provider + '-key' }));
	const calls = [];
	const served = [];
	let charges = 0;
	const controller = new AbortController();
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		const body = JSON.parse(options.body);
		calls.push(body.model);
		assert.equal(options.headers.Authorization, 'Bearer ' + body.model.replace('-model','-key'));
		assert.doesNotMatch(options.body, /-key/);
		if (body.model === 'gemini-model') { return new Response(null, { status: 503 }); }
		return Response.json({ choices: [{ message: { content: '{"insert":"hello"}' } }] });
	});
	const run = (m, content) => connect(m, controller.signal, s => s, undefined, () => charges++, undefined, false, id => served.push(id))([{role:'user', content}]);
	const auto = {provider:'openai',name:'Auto',routes};
	await run(auto, 'short');
	await run(auto, 'a'.repeat(13000));
	await assert.rejects(run(routes[1], 'pinned'), /temporarily unavailable/);
	controller.abort();
	await assert.rejects(run(auto, 'cancelled'));
	assert.deepEqual(calls, ['gemini-model','openai-model','anthropic-model','gemini-model']);
	assert.deepEqual(served, ['openai / openai-model','anthropic / anthropic-model']);
	assert.equal(charges,4);
});

test('Fast Tab caps output and never delegates a pinned request', async ctx => {
	const { connect } = require('../../out/vs/platform/codenith/electron-main/agent.js');
	const seen = [];
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		const body = JSON.parse(options.body);
		seen.push([body.model, body.max_completion_tokens, body.max_tokens]);
		return Response.json({choices:[{message:{content:'{"insert":"text"}'}}]});
	});
	for (const provider of ['openai','ollama']) {
		await connect({provider,name:'tab',key:'k'}, new AbortController().signal, s=>s, undefined, undefined, undefined, true)([{role:'user',content:'complete'}]);
	}
	assert.deepEqual(seen,[['tab',192,undefined],['tab',undefined,192]]);
});
