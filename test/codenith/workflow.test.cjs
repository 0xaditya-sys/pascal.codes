/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile, symlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { canRestore } = require('../../out/vs/platform/codenith/common/codenith.js');
const { verify } = require('../../out/vs/platform/codenith/electron-main/verification.js');
const { runTask, source, listFiles } = require('../../out/vs/platform/codenith/electron-main/agent.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');

const t = (message, ...values) => message.replace(/\{(\d+)\}/g, (_, n) => values[n]);

async function fixture(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'codenith workspace '));
	const channel = new CodenithChannel();
	ctx.after(async () => {
		channel.dispose();
		await rm(root, { recursive: true, force: true });
	});
	await mkdir(join(root, 'src'));
	await writeFile(join(root, 'src/index.js'), 'const mode = "old";');
	return { channel, root, signal: new AbortController().signal, t, progress() {}, selection: '', attachments: [], history: [],
		plan: false, turn: { prompt: 'Update the app', steps: [], answer: '', edits: [] } };
}

test('ignore rules apply to scans, nested files, new paths, negations and other rule families', async ctx => {
	const { root, signal } = await fixture(ctx);
	for (const [path, body] of Object.entries({
		'.gitignore': '*.log\n/private/\n', '.cursorignore': 'src/*.js\n!src/index.js\n',
		'.codenithignore': 'src/private.js\n', 'src/.cursorignore': '!private.js\nnested.ts\n',
		'src/private.js': 'PRIVATE', 'src/nested.ts': 'PRIVATE', 'src/trace.log': 'PRIVATE',
		'src/another.js': 'PRIVATE', 'public.md': 'readable'
	})) { await writeFile(join(root, path), body); }
	assert.deepEqual(await listFiles(root, signal), ['public.md', 'src/index.js']);
	for (const path of ['src/private.js', 'src/nested.ts', 'src/trace.log', 'src/another.js', 'private/new.ts']) {
		await assert.rejects(source(root, path, t), /excluded/);
	}
});

test('ignore files cannot redirect the rule loader via symlinks', { skip: process.platform === 'win32' }, async ctx => {
	const { root, signal } = await fixture(ctx);
	await symlink(join(root, 'src/index.js'), join(root, '.gitignore'));
	await assert.rejects(listFiles(root, signal), /safely/);
});

test('direct attachments, selection, Tab and edit checks fail closed after a rule change', async ctx => {
	const { root, channel } = await fixture(ctx);
	const path = 'src/index.js';
	assert.deepEqual(await channel.call('workbench', 'list', { root }), [path]);
	await writeFile(join(root, '.codenithignore'), 'src/');
	const model = { provider: 'ollama', name: 'mock' };
	const mock = ctx.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected request'); });
	await assert.rejects(channel.call('workbench', 'task', {
		root, requestId: 'test', model, prompt: 'What is this?', selection: 'canary', attachments: [path], history: []
	}), /excluded/);
	await assert.rejects(channel.call('workbench', 'inline', { root, model, before: 'canary', after: '', path }), /excluded/);
	await assert.rejects(channel.call('workbench', 'check', { root, path }), /excluded/);
	assert.equal(mock.mock.calls.length, 0);
});

test('whole project search and direct read never give the model ignored content', async ctx => {
	const task = await fixture(ctx);
	await writeFile(join(task.root, '.gitignore'), '*.log');
	await writeFile(join(task.root, 'data.log'), 'PRIVATE_CANARY');
	const actions = [{ action: 'search', query: 'PRIVATE' }, { action: 'read', path: 'data.log' }, { action: 'finish', message: 'done' }];
	task.complete = async messages => {
		assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_CANARY/);
		return JSON.stringify(actions.shift());
	};
	await runTask(task);
	assert.equal(task.turn.answer, 'done');
});

test('eligible AGENTS.md conventions are bounded, and an ignored rule file stays private', async ctx => {
	const task = await fixture(ctx);
	await writeFile(join(task.root, 'AGENTS.md'), 'Prefer existing utilities.' + ' '.repeat(8000));
	let instructions;
	task.complete = async messages => {
		instructions = JSON.parse(messages[1].content).projectRules;
		return '{"action":"finish","message":"done"}';
	};
	await runTask(task);
	assert.equal(instructions.length, 6000);
	assert.match(instructions, /utilities/);
	await writeFile(join(task.root, '.cursorignore'), 'AGENTS.md');
	await runTask(task);
	assert.equal(instructions, undefined);
});

for (const mode of ['ask', 'plan']) {
	test(mode + ' stays read-only even when a provider proposes writes and checks', async ctx => {
		const task = await fixture(ctx);
		task[mode] = true;
		const actions = [{ action: 'write', path: 'new.js', content: 'oops' }, { action: 'finish', message: 'done', check: 'npm test' }];
		task.complete = async () => JSON.stringify(actions.shift());
		await runTask(task);
		assert.deepEqual(task.turn.edits, []);
		assert.equal(task.turn.recommendation, undefined);
	});
}

test('only fixed check commands are eligible, even if a model suggests shell text', async ctx => {
	const task = await fixture(ctx);
	for (const command of ['npm test && echo invalid', 'node --test\n', 'echo invalid', 'npm run arbitrary']) {
		task.complete = async () => JSON.stringify({ action: 'finish', message: 'done', check: command });
		await runTask(task);
		assert.equal(task.turn.recommendation, undefined);
		await assert.rejects(task.channel.call('workbench', 'verify', { root: task.root, command }), /Unsupported/);
	}
});

test('a real failing test, approved output, two reviewable changes and a passing rerun', async ctx => {
	const task = await fixture(ctx);
	const { root, channel } = task;
	const check = () => channel.call('workbench', 'verify', { root, command: 'node --test' });
	await writeFile(join(root, 'a.cjs'), 'module.exports = 1;');
	await writeFile(join(root, 'b.cjs'), 'module.exports = 2;');
	await writeFile(join(root, 'app.test.cjs'), 'require("node:assert/strict").deepEqual([require("./a.cjs"),require("./b.cjs")], [3,4]);');
	task.check = await check();
	assert.equal(task.check.exitCode, 1);
	assert.match(task.check.output, /app\.test\.cjs/);
	const actions = ['a.cjs', 'b.cjs'].flatMap((path, i) => [
		{ action: 'read', path },
		{ action: 'replace', path, oldText: String(i + 1), newText: String(i + 3) }
	]);
	task.complete = async messages => {
		assert.equal(JSON.parse(messages[1].content).verification.exitCode, 1);
		return JSON.stringify(actions.shift() ?? { action: 'finish', message: 'Review changes', check: 'node --test' });
	};
	await runTask(task);
	assert.equal(task.turn.recommendation, 'node --test');
	assert.equal(task.turn.edits.length, 2);
	for (const edit of task.turn.edits) {
		assert.equal(edit.state, 'pending');
		assert.equal(await readFile(join(root, edit.path), 'utf8'), edit.before);
		await writeFile(join(root, edit.path), edit.after);
	}
	assert.equal((await check()).exitCode, 0);
});

test('timeout and cancellation stop active checks', async ctx => {
	const { root, channel, signal } = await fixture(ctx);
	await writeFile(join(root, 'slow.test.cjs'), 'setInterval(()=>{},1000)');
	await assert.rejects(verify(root, 'node --test', signal, 150), /timed out/);
	const token = new CancellationTokenSource();
	const pending = channel.call('window', 'verify', { root, command: 'node --test' }, token.token);
	setTimeout(() => token.cancel(), 200);
	await assert.rejects(pending, { name: 'AbortError' });
	token.dispose();
});

test('checkpoint restore protects both the disk and the open editor buffer', () => {
	const edit = { state: 'applied', before: 'before', after: 'after' };
	assert.ok(canRestore(edit, 'before', 'after', true));
	assert.ok(canRestore(edit, 'after', 'after', false));
	assert.equal(canRestore(edit, 'external', 'after', true), false);
	assert.equal(canRestore(edit, 'after', 'manual edit', true), false);
	assert.equal(canRestore(edit, null, 'after', true), false);
	assert.equal(canRestore({ ...edit, state: 'rejected' }, 'after', 'after', false), false);
	const created = { ...edit, before: null };
	assert.ok(canRestore(created, 'after', undefined, false));
	assert.equal(canRestore(created, 'after', 'unsaved', true), false);
	assert.equal(canRestore(created, 'external', undefined, false), false);
});

test('mentions send bounded context and allow replacements only on fully attached files', async ctx => {
	const task = await fixture(ctx);
	const path = 'src/index.js';
	await writeFile(join(task.root, 'large.js'), 'X'.repeat(9000));
	task.attachments = [path, 'large.js'];
	const actions = [
		{ action: 'replace', path, oldText: 'old', newText: 'new' },
		{ action: 'write', path: 'large.js', content: 'truncated' },
		{ action: 'finish', message: 'Ready' }
	];
	task.complete = async messages => {
		const { attachedCode } = JSON.parse(messages[1].content);
		assert.match(attachedCode[0].text, /old/);
		assert.equal(attachedCode[1].text.length, 4000);
		return JSON.stringify(actions.shift());
	};
	await runTask(task);
	assert.deepEqual(task.turn.edits.map(edit => edit.path), [path]);
});

test('repeating an observation switches to a single final response without another read', async ctx => {
	const task = await fixture(ctx);
	task.ask = true;
	let calls = 0;
	task.complete = async messages => {
		if (++calls <= 2) { return '{"action":"read","path":"src/index.js"}'; }
		assert.match(messages[0].content, /No more tool calls/);
		assert.equal(JSON.parse(messages.at(-1).content).result.text, 'const mode = "old";');
		return '{"action":"finish","message":"old"}';
	};
	await runTask(task);
	assert.equal(task.turn.answer, 'old');
	assert.equal(calls, 3);
	assert.equal(task.turn.steps.filter(step => step.includes('Read')).length, 1);
});

test('duplicate writes end with a single pending proposal', async ctx => {
	const task = await fixture(ctx);
	task.attachments = ['src/index.js'];
	let calls = 0;
	task.complete = async () => {
		calls++;
		return '{"action":"write","path":"src/index.js","content":"updated"}';
	};
	await runTask(task);
	assert.equal(calls, 2);
	assert.equal(task.turn.edits.length, 1);
	assert.equal(task.turn.edits[0].state, 'pending');
	assert.equal(task.turn.edits[0].after, 'updated');
	assert.equal(task.turn.steps.filter(step => step.includes('Prepared')).length, 1);
});

test('whole-file writes require contiguous reads, including the tail of a large file', async ctx => {
	const task = await fixture(ctx);
	const path = 'large.js';
	const original = 'x'.repeat(32001);
	await writeFile(join(task.root, path), original);
	const actions = [
		{ action: 'read', path }, { action: 'read', path, offset: 17000 },
		{ action: 'write', path, content: 'truncated' },
		{ action: 'read', path, offset: 16000 }, { action: 'read', path, offset: 32000 },
		{ action: 'write', path, content: 'complete' }, { action: 'finish', message: 'Ready' }
	];
	task.complete = async () => JSON.stringify(actions.shift());
	await runTask(task);
	assert.deepEqual(task.turn.steps.filter(step => step.includes('Prepared')), ['Prepared large.js']);
	assert.equal(task.turn.edits[0].before, original);
	assert.equal(task.turn.edits[0].after, 'complete');
});

test('selection edits target the selected occurrence, preserving the BOM and adjacent code', async ctx => {
	const task = await fixture(ctx);
	const path = 'src/index.js';
	const original = '\uFEFFconst a = "old";\r\nconst b = "old";\r\n';
	await writeFile(join(task.root, path), original);
	task.attachments = [path];
	task.selection = 'old';
	task.editOffset = original.lastIndexOf('old') - 1;
	task.complete = async messages => {
		const { selection, before, after } = JSON.parse(messages[1].content);
		assert.equal(selection, 'old');
		assert.ok(before.endsWith('const b = "'));
		assert.equal(after, '";\r\n');
		return '{"replacement":"new"}';
	};
	await runTask(task);
	assert.equal(task.turn.edits[0].after, '\uFEFFconst a = "old";\r\nconst b = "new";\r\n');
	assert.equal(task.turn.edits[0].state, 'pending');
	assert.equal(await readFile(join(task.root, path), 'utf8'), original);
});

test('a stale, excluded or read-only edit selection never reaches the model', async ctx => {
	const task = await fixture(ctx);
	task.attachments = ['src/index.js'];
	task.selection = 'old';
	task.editOffset = 0;
	task.complete = async () => assert.fail('unexpected request');
	await assert.rejects(runTask(task), /changed/);
	task.editOffset = 14;
	task.ask = true;
	await assert.rejects(runTask(task), /not allowed/);
	task.ask = false;
	await writeFile(join(task.root, '.gitignore'), 'src/');
	await assert.rejects(runTask(task), /excluded/);
});

test('Local Tools can replace only the selected occurrence', async ctx => {
	const task = await fixture(ctx);
	task.attachments = ['src/index.js'];
	task.selection = 'old';
	task.editOffset = 14;
	task.turn.prompt = 'replace "old" with "new"';
	await writeFile(join(task.root, 'src/index.js'), 'const mode = "old"; // old');
	await runTask(task);
	assert.equal(task.turn.edits[0].after, 'const mode = "new"; // old');
});

test('a JavaScript model replacement does not duplicate an adjacent terminator', async ctx => {
	const task = await fixture(ctx);
	task.attachments = ['src/index.js'];
	task.selection = 'mode = "old"';
	task.editOffset = 6;
	task.complete = async () => JSON.stringify({ replacement: 'mode = "new";' });
	await runTask(task);
	assert.equal(task.turn.edits[0].after, 'const mode = "new";');
});

test('a model cannot declare pending edits approved or saved', async ctx => {
	const task = await fixture(ctx);
	const path = 'src/index.js';
	task.attachments = [path];
	const actions = [
		{ action: 'replace', path, oldText: 'old', newText: 'new' },
		{ action: 'finish', message: 'Approved and written. Tests passed.', check: 'node --test' }
	];
	task.complete = async () => JSON.stringify(actions.shift());
	await runTask(task);
	assert.match(task.turn.answer, /Review the proposed/);
	assert.doesNotMatch(task.turn.answer, /Approved|written|passed/);
	assert.equal(task.turn.recommendation, 'node --test');
	assert.equal(task.turn.edits[0].state, 'pending');
	assert.equal(await readFile(join(task.root, path), 'utf8'), task.turn.edits[0].before);
});

test('Debug diagnoses failures without file edits and can only recommend a permitted check', async ctx => {
	const task = await fixture(ctx);
	task.debug = true;
	task.check = { command: 'node --test', exitCode: 1, output: 'expected true' };
	const events = [
		{ action: 'write', path: 'invented.js', content: 'no' },
		{ action: 'read', path: 'src/index.js' },
		{ action: 'replace', path: 'src/index.js', oldText: 'old', newText: 'new' },
		{ action: 'finish', message: 'Mismatch in the fixture.', check: 'node --test' }
	];
	task.complete = async messages => {
		assert.match(messages[0].content, /Diagnose the failure/);
		assert.equal(JSON.parse(messages[1].content).verification.output, 'expected true');
		return JSON.stringify(events.shift());
	};
	await runTask(task);
	assert.deepEqual(task.turn.edits, []);
	assert.equal(task.turn.recommendation, 'node --test');
	assert.equal(await readFile(join(task.root, 'src/index.js'), 'utf8'), 'const mode = "old";');
	assert.equal(await source(task.root, 'invented.js', t), null);
	task.turn = { prompt: 'again', steps: [], edits: [], answer: '' };
	task.complete = async () => JSON.stringify({ action: 'finish', message: 'guess', check: 'node --test && echo extra' });
	await runTask(task);
	assert.equal(task.turn.recommendation, undefined);
});

test('only Agent and Debug permit user-approved checks', () => {
	const { canRunChecks } = require('../../out/vs/platform/codenith/common/codenith.js');
	for (const mode of ['agent', 'debug']) { assert.equal(canRunChecks(mode), true); }
	for (const mode of ['ask', 'plan', 'unknown']) { assert.equal(canRunChecks(mode), false); }
});

test('check output arrives on its own request before exit, stripped of terminal controls and bounded', async ctx => {
	const { root, channel } = await fixture(ctx);
	const chunks = [], other = [];
	let active = true;
	const output = channel.listen('window', 'progress', 'mine')(event => {
		assert.equal(active, true);
		chunks.push(event.draft);
		if (event.draft.includes('ready') && !require('node:fs').existsSync(join(root, 'released'))) {
			require('node:fs').writeFileSync(join(root, 'released'), 'ok');
		}
	});
	const unrelated = channel.listen('window', 'progress', 'other')(event => other.push(event));
	ctx.after(() => { output.dispose(); unrelated.dispose(); });
	await writeFile(join(root, 'live.test.cjs'), [
		"const fs = require('node:fs');",
		"console.log('\\x1b[31mready\\x1b[0m');",
		"const timer = setTimeout(() => process.exit(2), 5000);",
		"const poll = setInterval(() => { if (fs.existsSync('released')) { clearInterval(poll); clearTimeout(timer); console.log('x'.repeat(9000) + ' done'); } }, 30);"
	].join('\n'));
	const result = await channel.call('window', 'verify', { root, command: 'node --test', progressId: 'mine' });
	active = false;
	assert.equal(result.exitCode, 0);
	assert.ok(chunks.some(text => text.includes('ready')));
	assert.ok(chunks.every(text => text.length <= 8000 && !text.includes('\x1b')));
	assert.match(result.output, /done/);
	assert.ok(result.output.length <= 8000);
	assert.deepEqual(other, []);
});
