/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { runApplyHook } = require('../../out/vs/platform/codenith/common/applyHook.js');
const { localPreview } = require('../../out/vs/platform/codenith/common/preview.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { isolatedCheck } = require('../../out/vs/platform/codenith/electron-main/isolatedCheck.js');
const { verify } = require('../../out/vs/platform/codenith/electron-main/verification.js');
const { runTask } = require('../../out/vs/platform/codenith/electron-main/agent.js');

async function fixture(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'codenith project '));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	await writeFile(join(root, 'app.cjs'), 'module.exports = false;');
	await writeFile(join(root, 'app.test.cjs'), [
		"const fs = require('node:fs'), assert = require('node:assert/strict');",
		"assert.equal(fs.existsSync('.env'),false);",
		"assert.equal(fs.existsSync('private.txt'),false);",
		"assert.equal(require('node:os').networkInterfaces().eth0,undefined);",
		"assert.notEqual(process.getuid(),0);",
		"fs.writeFileSync('marker','test ran');",
		"assert.equal(require('./app.cjs'),true,'button must be enabled');"
	].join('\n'));
	await writeFile(join(root, '.env'), 'secret');
	await writeFile(join(root, 'private.txt'), 'secret');
	await writeFile(join(root, '.codenithignore'), 'private.txt');
	return { root, signal: new AbortController().signal, edit: { path: 'app.cjs', before: 'module.exports = false;', after: 'module.exports = true;', state: 'pending' } };
}

test('offline trial stages chosen proposals without giving the runtime a project or home mount', async ctx => {
	const { root, signal, edit } = await fixture(ctx);
	let staged;
	const check = await isolatedCheck(root, 'node --test', [edit], signal, async (tool, args, dir) => {
		assert.equal(tool, 'docker');
		for (const flag of ['--network=none', '--pull=never', '--user=65534:65534', '--read-only', '--security-opt=no-new-privileges', '--cap-drop=ALL']) {
			assert.ok(args.includes(flag));
		}
		assert.ok(!args.join(' ').includes(root));
		assert.deepEqual(args.slice(-2), ['node', '--test']);
		staged = join(dir, 'input');
		assert.deepEqual((await readdir(staged)).sort(), ['app.cjs', 'app.test.cjs']);
		assert.equal(await readFile(join(staged, 'app.cjs'), 'utf8'), edit.after);
		return { command: 'node --test', exitCode: 0, output: 'ok' };
	});
	assert.ok(check.trial && check.isolated);
	await assert.rejects(readdir(staged), { code: 'ENOENT' });
	assert.equal(await readFile(join(root, edit.path), 'utf8'), edit.before);
});

test('invalid commands, stale changes, ignored files and cancellations cannot start an isolated trial', async ctx => {
	const { root, signal, edit } = await fixture(ctx);
	const never = async () => assert.fail('unexpected launch');
	await assert.rejects(verify(root, 'node --test; echo unsafe', signal, 100, undefined, []), /Unsupported/);
	for (const override of [{ before: 'stale' }, { state: 'applied' }, { path: 'private.txt' }, { path: '../app.cjs' }]) {
		await assert.rejects(isolatedCheck(root, 'node --test', [{ ...edit, ...override }], signal, never), /changed|allowed|excluded/);
	}
	await assert.rejects(isolatedCheck(root, 'node --test', [], AbortSignal.abort(), never), { name: 'AbortError' });
});

test('interactive preview only accepts loopback HTTP without credentials', () => {
	for (const address of ['file:///tmp/page', 'https://localhost.example.com/', 'http://localhost@evil.example', 'http://x:y@localhost', 'javascript:1', 'bad']) {
		assert.equal(localPreview(address), undefined);
	}
	assert.equal(localPreview('http://127.0.0.1:3000/test').origin, 'http://127.0.0.1:3000');
	assert.equal(localPreview('https://localhost:8080/').port, '8080');
});

test('inspection sessions are separated by window and disposed on close', async () => {
	const disposed = [];
	let created = 0;
	const channel = new CodenithChannel(() => {
		const id = ++created;
		return { run: async () => id, dispose: () => disposed.push(id) };
	});
	const capture = (window, action = 'open') => channel.call(window, 'preview', { root: '/project', preview: { action, url: 'http://localhost/' } });
	assert.equal(await capture('one'), 1);
	assert.equal(await capture('two'), 2);
	assert.equal(await capture('one', 'click'), 1);
	await capture('one', 'close');
	assert.deepEqual(disposed, [1]);
	channel.dispose();
	assert.deepEqual(disposed, [1, 2]);
});

test('before-apply hook requires a successful isolated trial of the exact reviewed text', async ctx => {
	const { edit } = await fixture(ctx);
	const success = { command: 'node --test', exitCode: 0, isolated: true, trial: true };
	const selected = 'module.exports = true; // selected';
	assert.equal(await runApplyHook(success.command, edit, selected, async (command, trial) => {
		assert.equal(command, success.command);
		assert.deepEqual(trial, { ...edit, after: selected });
		return success;
	}), true);
	assert.notEqual(edit.after, selected);
	for (const result of [undefined, { exitCode: 0 }, { ...success, exitCode: 1 }, { ...success, exitCode: null },
		{ ...success, trial: false }, { ...success, isolated: false }, { ...success, command: 'npm test' }]) {
		assert.equal(await runApplyHook(success.command, edit, selected, async () => result), false);
	}
	assert.equal(await runApplyHook('custom command', edit, selected, assert.fail), false);
	assert.equal(await runApplyHook(success.command, { ...edit, state: 'rejected' }, selected, assert.fail), false);
	assert.equal(await runApplyHook(success.command, edit, edit.before, assert.fail), false);
});

if (process.env.CODENITH_DOCKER_TEST === '1') {
	test('before-apply hook blocks a failing file and passes a repair in a real container', async ctx => {
		const { root, signal, edit } = await fixture(ctx);
		const run = (command, trial) => verify(root, command, signal, 60000, undefined, [trial]);
		assert.equal(await runApplyHook('node --test', edit, 'module.exports = null;', run), false);
		assert.equal(await runApplyHook('node --test', edit, edit.after, run), true);
		assert.equal(await readFile(join(root, edit.path), 'utf8'), edit.before);
		await assert.rejects(readFile(join(root, 'marker')), { code: 'ENOENT' });
	});

	test('real Docker repair loop fails, tests a model proposal offline and leaves source and test output untouched', async ctx => {
		const { root, signal, edit } = await fixture(ctx);
		const check = await verify(root, 'node --test', signal, 60000, undefined, []);
		assert.match(check.output, /button must be enabled/);
		assert.equal(check.exitCode, 1);
		const turn = { prompt: 'Repair this failure', steps: [], answer: '', edits: [] };
		const actions = [{ action: 'read', path: edit.path }, { action: 'replace', path: edit.path, oldText: 'false', newText: 'true' }, { action: 'finish', message: 'review' }];
		await runTask({ root, signal, check, turn, history: [], attachments: [], selection: '', plan: false, t: s => s, progress() {},
			complete: async messages => {
				assert.equal(JSON.parse(messages[1].content).verification.output, check.output);
				return JSON.stringify(actions.shift());
			} });
		assert.deepEqual(turn.edits, [edit]);
		const trial = await verify(root, check.command, signal, 60000, undefined, turn.edits);
		assert.equal(trial.exitCode, 0, trial.output);
		assert.ok(trial.isolated && trial.trial);
		assert.equal(await readFile(join(root, edit.path), 'utf8'), edit.before);
		await assert.rejects(readFile(join(root, 'marker')), { code: 'ENOENT' });
	});
}
