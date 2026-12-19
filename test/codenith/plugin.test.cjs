/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { readPlugin, loadLibrary } = require('../../out/vs/platform/codenith/common/skills.js');
const { runPlugin } = require('../../out/vs/platform/codenith/electron-main/pluginHost.js');
const plugin = readPlugin(JSON.stringify(require('../../examples/text.codenith.json')));
const { wasm } = plugin.commands[0];
const invoke = (module, input = 'abc') => runPlugin({ wasm: module, input }, new AbortController().signal);
const endless = Buffer.concat([Buffer.from(wasm, 'base64').subarray(0, 47), Buffer.from('0a0b01090003400c000b41000b', 'hex')]).toString('base64');

test('third-party text bundle runs on approved UTF-8 input and survives library restore', async () => {
	assert.deepEqual(loadLibrary(JSON.stringify([{ plugin, enabled: true }]))[0].plugin, plugin);
	assert.equal(await invoke(wasm, 'abc Z! 世界'), 'ABC Z! 世界');
	assert.equal(await invoke(wasm, 'new'), 'NEW');
});

test('native imports, invalid modules, bad manifests and excess input fail closed', async () => {
	const bytes = Buffer.from(wasm, 'base64');
	bytes.write('sys', bytes.indexOf('env'));
	await assert.rejects(invoke(bytes.toString('base64')), /env.memory/);
	await assert.rejects(invoke('invalid'), /env.memory/);
	await assert.rejects(invoke(wasm, 'é'.repeat(2001)), /env.memory/);
	assert.throws(() => readPlugin(JSON.stringify({ ...plugin, commands: [{ name: 'bad', wasm, script: 'unexpected' }] })), /Invalid plugin/);
});

test('cancelling a running worker does not stop the host', async ctx => {
	const channel = new CodenithChannel();
	const token = new CancellationTokenSource();
	ctx.after(() => { channel.dispose(); token.dispose(); });
	const work = channel.call('plugin', 'runPlugin', { input: 'text', wasm: endless }, token.token);
	token.cancel();
	await assert.rejects(work, { name: 'AbortError' });
	assert.equal(await channel.call('plugin', 'runPlugin', { input: 'next', wasm }), 'NEXT');
});

test('an unresponsive command is terminated by its deadline', async () => {
	await assert.rejects(invoke(endless), /two-second/);
});
