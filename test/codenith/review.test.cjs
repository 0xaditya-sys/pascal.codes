/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, rm, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { EditReview, nextPending, replacementRange } = require('../../out/vs/platform/codenith/common/review.js');
const { canRestore } = require('../../out/vs/platform/codenith/common/codenith.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

test('three-file API rename supports partial acceptance, cyclic navigation and protected undo', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'codenith rename '));
	const channel = new CodenithChannel();
	ctx.after(async () => {
		channel.dispose();
		await rm(root, { recursive: true, force: true });
	});
	const attachments = ['api.ts', 'a.ts', 'b.ts'];
	const original = '\uFEFFexport function oldApi() {}\r\n// keep me\r\n// oldApi';
	await writeFile(join(root, attachments[0]), original);
	for (const path of attachments.slice(1)) { await writeFile(join(root, path), 'oldApi();\n'); }
	const { edits } = await channel.call('window', 'task', {
		root, requestId: 'rename', prompt: 'replace "oldApi" with "newApi"', history: [], plan: false,
		attachments, selection: '', model: { provider: 'local', name: 'Local Tools' }
	});
	assert.equal(edits.length, 3);
	const first = nextPending(edits);
	const review = new EditReview(first);
	assert.deepEqual(review.preview().map(h => h.line), [1, 3]);
	assert.equal(review.candidate(), first.after);
	review.choose(1, false);
	const accepted = review.candidate();
	assert.equal(accepted, original.replace('oldApi', 'newApi'));
	assert.equal(await readFile(join(root, first.path), 'utf8'), original);
	assert.equal(nextPending(edits, edits[2]), first);
	Object.assign(first, { after: accepted, state: 'applied' });
	const buffer = accepted.slice(1); // The text model keeps the BOM outside its value.
	assert.ok(canRestore(first, original, buffer, true));
	assert.ok(!canRestore(first, original, buffer + '\r\n// later work', true));
	assert.equal(nextPending(edits, first), edits[1]);
	edits[1].state = 'rejected';
	assert.equal(nextPending(edits, first), edits[2]);
	edits[2].state = 'applied';
	assert.equal(nextPending(edits, edits[2]), undefined);
});

test('insertions, deletions and missing final newlines are selectable without shifting offsets', () => {
	const before = 'a\nb\nc\nd\ne';
	const after = 'new\na\nb\nd\ne';
	const review = new EditReview({ before, after });
	assert.equal(review.preview().length, 2);
	for (const index of [-1, 2, 0.5]) { review.choose(index, false); }
	assert.equal(review.version, 0);
	review.choose(0, false);
	assert.equal(review.candidate(), 'a\nb\nd\ne');
	review.choose(1, false);
	assert.equal(review.candidate(), before);
	review.choose(0, true);
	assert.equal(review.candidate(), 'new\n' + before);
	review.choose(1, true);
	assert.equal(review.candidate(), after);
});

test('new files and large rewrites remain reviewable as one file', () => {
	for (const before of [null, 'a\n'.repeat(2000)]) {
		const after = 'b\n'.repeat(2000);
		const review = new EditReview({ before, after });
		assert.deepEqual(review.preview(), []);
		assert.equal(review.candidate(), after);
	}
});

test('in-place replacements keep adjacent code, CRLF and non-BMP characters intact', () => {
	assert.deepEqual(replacementRange('f(old);', 'f(new);'), { start: 2, end: 5, text: 'new' });
	for (const [a, b] of [['a😀b', 'a😁b'], ['a\r\nb', 'a\nb'], ['x', ''], ['', 'foo'], ['f(x)', 'f(x, y)']]) {
		const { start, end, text } = replacementRange(a, b);
		assert.ok(text.isWellFormed());
		assert.equal(a.slice(0, start) + text + a.slice(end), b);
	}
});
