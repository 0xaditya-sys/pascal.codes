/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { canRestore } = require('../../out/vs/platform/codenith/common/codenith.js');
const { EditReview } = require('../../out/vs/platform/codenith/common/review.js');
const { loadSessions, saveSessions } = require('../../out/vs/platform/codenith/common/sessionHistory.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

function fixture(edits = [], root = '/project') {
	const turn = { mode: 'agent', prompt: 'rename', steps: [], answer: 'Review', edits };
	const current = { id: 'active', root, when: 12, title: 'Rename', turns: [turn] };
	const history = { current, threads: [current], root, mode: 'agent' };
	const reviews = new WeakMap();
	return { history, turn, reviews, save: running => saveSessions(history, reviews, running, 'Interrupted') };
}

const change = { path: 'example.ts', state: 'pending', before: 'before', after: 'after' };

test('reopen two accepted files, restore only the unchanged one, and preserve a later manual edit', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'codenith restart '));
	const channel = new CodenithChannel();
	ctx.after(async () => {
		channel.dispose();
		await rm(root, { recursive: true, force: true });
	});
	const attachments = ['a.ts', 'b.ts'];
	const original = '\uFEFFoldApi();\r\n';
	for (const path of attachments) { await writeFile(join(root, path), original); }
	const { edits } = await channel.call('window', 'task', {
		root, requestId: 'replace', prompt: 'replace "oldApi" with "newApi"', history: [], plan: false,
		attachments, selection: '', model: { provider: 'local', name: 'Local Tools' }
	});
	assert.equal(edits.length, 2);
	for (const edit of edits) {
		await writeFile(join(root, edit.path), edit.after);
		edit.state = 'applied';
	}
	const snapshot = fixture(edits, root).save();
	await writeFile(join(root, 'b.ts'), 'manual edit');
	const history = loadSessions(snapshot, [root], new WeakMap());
	const recovered = history.current.turns[0].edits;
	assert.equal(recovered.length, 2);
	for (const edit of recovered) {
		const { path, text } = await channel.call('window', 'check', { root, path: edit.path });
		if (canRestore(edit, text, undefined, false)) {
			await writeFile(path, edit.before);
			edit.state = 'restored';
		}
	}
	assert.equal(await readFile(join(root, 'a.ts'), 'utf8'), original);
	assert.equal(await readFile(join(root, 'b.ts'), 'utf8'), 'manual edit');
	const again = loadSessions(saveSessions(history, new WeakMap()), [root], new WeakMap());
	assert.deepEqual(again.current.turns[0].edits.map(e => e.path), ['b.ts']);
	await writeFile(join(root, '.codenithignore'), 'b.ts');
	await assert.rejects(channel.call('window', 'check', { root, path: 'b.ts' }), /excluded/);
});

test('resume a saved plan, active folder, mode, and hunk choices without reselecting unchecked lines', () => {
	const edit = { ...change, before: 'one\nkeep\ntwo', after: 'ONE\nkeep\nTWO' };
	const { history, reviews, save } = fixture([edit]);
	history.mode = 'debug';
	history.current.turns.unshift({ mode: 'plan', prompt: 'plan', steps: [], answer: 'Revised plan', edits: [] });
	const review = new EditReview(edit);
	review.choose(1, false);
	reviews.set(edit, review);
	const reopened = new WeakMap();
	const result = loadSessions(save(), ['/other', history.root], reopened);
	assert.equal(result.current, result.threads[0]);
	assert.equal(result.mode, 'debug');
	assert.equal(result.root, history.root);
	assert.equal(result.current.turns[0].answer, 'Revised plan');
	const restored = reopened.get(result.current.turns[1].edits[0]);
	assert.equal(restored.candidate(), 'ONE\nkeep\ntwo');
	assert.deepEqual(restored.preview().map(h => h.chosen), [true, false]);
	assert.equal(loadSessions(save(), ['/other'], reopened).threads.length, 0);
	history.current = undefined;
	assert.equal(loadSessions(save(), [history.root], reopened).current, undefined);
});

test('unfinished work is inert and drops streamed drafts, check output, recommendations, keys and permissions', () => {
	const { history, turn, save } = fixture([{ ...change, after: 'partial edit' }]);
	Object.assign(turn, { draft: 'log', check: { output: 'secret' }, recommendation: 'npm test', approved: true, model: { key: 'key' } });
	history.current.token = 'credential';
	const snapshot = save(history.current);
	for (const value of ['partial edit', 'log', 'secret', 'npm test', 'approved', 'key', 'credential']) {
		assert.equal(snapshot.includes(value), false);
	}
	const reopened = loadSessions(snapshot, [history.root], new WeakMap()).current.turns[0];
	assert.deepEqual(reopened.steps, ['Interrupted']);
	assert.deepEqual(reopened.edits, []);
	assert.equal(reopened.answer, '');
	assert.doesNotMatch(save(), /secret|credential|approved|npm test/);
});

test('rejecting, undoing and deleting threads remove stored file contents', () => {
	const { history, save } = fixture([{ ...change, state: 'rejected', after: 'rejected text' },
		{ ...change, state: 'restored', after: 'undone text' }, { ...change, before: null, after: 'created text', state: 'applied' }]);
	assert.doesNotMatch(save(), /rejected text|undone text/);
	const created = loadSessions(save(), [history.root], new WeakMap()).current.turns[0].edits[0];
	assert.equal(created.before, null);
	assert.equal(canRestore(created, 'created text', undefined, false), true);
	assert.equal(canRestore(created, 'created text', 'manual change', true), false);
	history.current = undefined;
	history.threads.length = 0;
	assert.doesNotMatch(save(), /created text/);
});

test('legacy summaries migrate without permissions, invalid paths or malformed selections', () => {
	const { history, save } = fixture([change]);
	const read = raw => loadSessions(raw, [history.root], new WeakMap());
	assert.equal(read(JSON.stringify(history.threads)).threads[0].turns[0].edits.length, 0);
	for (const raw of ['{', 'null', '{"version":4,"threads":[]}', '[null]']) {
		assert.deepEqual(read(raw).threads, []);
	}
	for (const invalid of [{ path: '../file' }, { path: '.env' }, { state: 'approved' }, { omitted: [3] }, { after: 9 }]) {
		const data = JSON.parse(save());
		Object.assign(data.threads[0].turns[0].edits[0], invalid);
		const turn = read(JSON.stringify(data)).current.turns[0];
		assert.deepEqual(turn.edits, []);
		assert.equal(turn.expired, true);
	}
});

test('the checkpoint budget keeps whole proposals ahead of older accepted edits', () => {
	const large = Array.from({ length: 9 }, (_, i) => ({
		path: i + '.js', before: 'a'.repeat(262144), after: 'b'.repeat(262144), state: 'applied'
	}));
	const { history, save } = fixture([...large, change]);
	const turn = loadSessions(save(), [history.root], new WeakMap()).current.turns[0];
	assert.equal(turn.expired, true);
	assert.equal(turn.edits.length, 8);
	assert.deepEqual(turn.edits.at(-1), change);
	assert.ok(turn.edits.slice(0, -1).every(edit => edit.after.length === 262144));
});

test('a new SSH review can become active before insertion into an empty or short thread list', () => {
	for (const count of [0, 1, 12, 39, 40]) {
		const { history, save } = fixture([{ ...change, before: 'saved on disk', after: 'server update' }]);
		history.current.title = 'SSH changes · example.ts';
		history.threads = Array.from({ length: count }, (_, i) => ({ ...history.current, id: 'previous-' + i, turns: [] }));
		const reopened = loadSessions(save(), [history.root], new WeakMap());
		assert.equal(reopened.threads.length, Math.min(40, count + 1));
		assert.equal(reopened.current.id, history.current.id);
		assert.equal(reopened.current.turns[0].edits[0].after, 'server update');
		assert.equal(reopened.current.turns[0].edits[0].state, 'pending');
		assert.equal(history.threads.length, count);
	}
});

test('bounded history keeps the selected older thread and only its last 14 turns', () => {
	const { history, turn, save } = fixture();
	history.current.turns = Array.from({ length: 18 }, (_, i) => ({ ...turn, prompt: String(i) }));
	for (let i = 0; i < 42; i++) { history.threads.unshift({ ...history.current, id: 'thread' + i, turns: [] }); }
	const reopened = loadSessions(save(), [history.root], new WeakMap());
	assert.equal(reopened.threads.length, 40);
	assert.equal(reopened.current.turns.length, 14);
	assert.equal(reopened.current.turns[0].prompt, '4');
});

test('recovery keeps comparison thread references without persisting extra model fields', () => {
	const root = '/project';
	const turn = { prompt: 'Explain', steps: [], answer: 'Open either thread', mode: 'ask', edits: [], comparison: ['a', 'b'], key: 'dummy-secret' };
	const parent = { id: 'main', root, when: 1, title: 'Compare', turns: [turn] };
	const children = ['a', 'b'].map(id => ({ ...parent, id, parentId: parent.id, turns: [{ ...turn, comparison: undefined, answer: id }] }));
	const raw = saveSessions({ current: parent, root, threads: [parent, ...children], mode: 'agent' }, new WeakMap(), undefined, 'Stopped');
	assert.doesNotMatch(raw, /dummy-secret/);
	const restored = loadSessions(raw, [root], new WeakMap());
	assert.deepEqual(restored.current.turns[0].comparison, ['a', 'b']);
	assert.equal(restored.threads[1].parentId, parent.id);
	const invalid = JSON.parse(raw);
	invalid.threads[0].turns[0].comparison = [{ key: 'x' }, 'b'];
	assert.equal(loadSessions(JSON.stringify(invalid), [root], new WeakMap()).current.turns[0].comparison, undefined);
});
