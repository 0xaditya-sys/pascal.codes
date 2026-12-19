/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CancellationToken, CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');
const { reviewTool, toolArguments } = require('../../out/vs/platform/codenith/common/toolContext.js');
const { collectContext } = require('../../out/vs/platform/codenith/electron-main/context.js');

const review = {
	name: 'MCP · fixture · sample', current: () => true,
	confirmCall: async () => true, confirmAttachment: async () => true,
	invoke: async () => ({ content: [{ type: 'text', text: 'sample' }] })
};

test('MCP requires an explicit bounded JSON object, including nested property checks', () => {
	for (const value of ['[]', 'null', 'true', '', '{', '{"nested":{"__proto__":1}}', '{"n":1e999}', JSON.stringify({ x: 'a'.repeat(4000) })]) {
		assert.equal(toolArguments(value), undefined);
	}
	assert.deepEqual(toolArguments('{"sort":["a",3,true]}'), { sort: ['a',3,true] });
});

test('declining a call or losing the original server connection prevents invocation', async () => {
	for (const stale of [false, true]) {
		let live = true;
		const result = await reviewTool('{}', {
			...review, current: () => live, confirmCall: async () => { live = !stale; return stale; },
			invoke: async () => assert.fail('unexpected tool call')
		}, CancellationToken.None);
		assert.equal(result, undefined);
	}
});

test('a declined attachment or a cancelled call does not expose tool results', async () => {
	for (const cancel of [true, false]) {
		const source = new CancellationTokenSource();
		const result = await reviewTool('{}', {
			...review,
			invoke: async (args, token) => {
				assert.deepEqual(args, {});
				assert.equal(token, source.token);
				if (cancel) { source.cancel(); }
				return review.invoke();
			},
			confirmAttachment: async () => { assert.equal(cancel, false); return false; }
		}, source.token);
		assert.equal(result, undefined);
		source.dispose();
	}
});

test('MCP preview and next-turn context include the exact same bounded text and no binary blocks', async () => {
	const events = [];
	const item = await reviewTool('{ "sample": true }', {
		...review,
		confirmCall: async raw => { events.push('confirm'); assert.equal(raw, '{"sample":true}'); return true; },
		invoke: async args => {
			events.push('invoke');
			assert.deepEqual(args, { sample: true });
			return { content: [{ type: 'image', data: 'secret' }, { type: 'text', text: 'one' }, { type: 'text', text: 'x'.repeat(4200) }] };
		},
		confirmAttachment: async text => { events.push(text); return true; }
	}, CancellationToken.None);
	assert.equal(item.kind, 'mcp');
	assert.equal(item.text, 'one\n' + 'x'.repeat(3996));
	assert.deepEqual(events, ['confirm','invoke',item.text]);
	const context = await collectContext('.', [], [item], {}, new AbortController().signal, s => s);
	assert.deepEqual(context.notes, [{ name: item.name, text: item.text }]);
	assert.deepEqual(context.images, []);
});

test('MCP tool errors and non-text results are never attached', async () => {
	for (const result of [{ isError: true, content: [{ type: 'text', text: 'error' }] }, { content: [{ type: 'audio' }] }]) {
		await assert.rejects(reviewTool('{}', {
			...review, invoke: async () => result, confirmAttachment: async () => assert.fail('unexpected attachment')
		}, CancellationToken.None), /reported an error|no text/);
	}
});
