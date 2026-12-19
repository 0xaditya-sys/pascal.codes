/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webHandoff } = require('../../out/vs/platform/codenith/common/webHandoff.js');

test('clipboard handoff is bounded to six exchanges and excludes commands, source files and tool metadata', () => {
	const turns = Array.from({ length: 8 }, (_, i) => ({
		prompt: 'prompt ' + i, answer: 'answer ' + i, model: { key: 'do-not-export' },
		edits: [{ after: 'do-not-export' }], steps: ['do-not-export'], draft: 'do-not-export'
	}));
	turns.push({ prompt: 'do-not-export', answer: 'check', check: { output: 'test' } }, { prompt: 'do-not-export', answer: '' });
	const text = webHandoff(turns);
	assert.ok(!text.includes('do-not-export'));
	const saved = JSON.parse(text);
	assert.equal(saved.format, 'codenith.thread.v1');
	assert.equal(saved.messages.length, 6);
	assert.deepEqual(saved.messages[0], { prompt: 'prompt 2', answer: 'answer 2' });
	assert.equal(webHandoff([]), undefined);
	assert.equal(JSON.parse(webHandoff([{ prompt: 'x', answer: 'y'.repeat(20000) }])).messages[0].answer.length, 12000);
});
