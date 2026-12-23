/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EditReview, nextPending, reviewStops, undoCandidate, replacementRange} = require('../../out/vs/platform/codenith/common/review.js');

test('jump in both directions, wrapping over closed files and accounting for inserted lines', () => {
	const edits=['pending','rejected','pending','applied'].map((state,i)=>({state,path:String(i)}));
	assert.equal(nextPending(edits,undefined,-1),edits[2]);
	assert.equal(nextPending(edits,edits[2],-1),edits[0]);
	assert.equal(nextPending(edits,edits[0],-1),edits[2]);
	assert.equal(nextPending(edits,edits[2]),edits[0]);
	assert.equal(nextPending([],undefined,-1),undefined);
	assert.deepEqual(reviewStops('one\ntwo\nthree\n','a\nb\none\ntwo\nnew\n'),[1,5]);
	assert.deepEqual(reviewStops('one\ntwo\nthree','one\ntwo'),[2]);
});

test('adjacent replacement lines can be accepted independently, including CRLF and UTF-16', () => {
	const before='const x = 1;\r\nconst y = 2;\r\n// 🙂';
	const after='const x = 3;\r\nconst y = 4;\r\n// 🙂';
	const review=new EditReview({before,after});
	assert.deepEqual(review.preview().map(h=>h.line),[1,2]);
	review.choose(0,false);
	assert.equal(review.candidate(),before.replace('2','4'));
	review.choose(1,false);
	assert.equal(review.candidate(),before);
	review.choose(0,true);
	assert.equal(review.candidate(),before.replace('1','3'));
});

test('selective undo keeps later disjoint manual changes and refuses overlaps or file deletion', () => {
	const edit={state:'applied',before:'zero\nold\nkeep\nend\n',after:'zero\nnew\nkeep\nend\n'};
	assert.equal(undoCandidate(edit,'zero\nnew\nkeep\nmanual\n'),'zero\nold\nkeep\nmanual\n');
	assert.equal(undoCandidate(edit,'zero\nconflict\nkeep\nend\n'),undefined);
	assert.equal(undoCandidate({...edit,before:null},edit.after),undefined);
	assert.equal(undoCandidate({...edit,state:'pending'},edit.after),undefined);
	assert.equal(undoCandidate(edit,edit.before),undefined);
	for (let i=0;i<100;i++) {
		const current='manual '+i+'\n'+edit.after;
		const target=undoCandidate(edit,current);
		const change=replacementRange(current,target);
		assert.equal(current.slice(0,change.start)+change.text+current.slice(change.end),'manual '+i+'\n'+edit.before);
	}
});

const { FollowUps } = require('../../out/vs/platform/codenith/common/followUps.js');

test('queued Agent messages run in order and stale actions cannot consume another message', () => {
	const queue = new FollowUps();
	const session = { id: 'a' };
	queue.begin(session, 'first', false);
	assert.equal(queue.add(session, 'first', '  Check auth  ', 'second'), true);
	assert.equal(queue.add(session, 'first', 'Duplicate from the dock', 'stale'), false);
	assert.equal(queue.add(session, 'second', 'Remove this', 'third'), true);
	assert.equal(queue.add(session, 'third', 'Summarize', 'fourth'), true);
	queue.remove(session, 'second');
	assert.equal(queue.take(session, 'second'), undefined);
	assert.equal(queue.finish(session, true), 'Check auth');
	assert.equal(queue.finish(session, true), undefined);
	queue.begin(session, 'next', true);
	assert.equal(queue.finish(session, true), 'Summarize');
	assert.deepEqual(queue.list(session), []);
});

test('paused follow-ups survive cancellation or review and require an explicit resume', () => {
	const queue = new FollowUps();
	const session = { id: 'a' };
	const other = { id: 'b' };
	queue.begin(session, 'token', false);
	assert.equal(queue.add(other, 'token', 'Wrong thread', 'b'), false);
	queue.add(session, 'token', 'Inspect', 'next');
	queue.add(session, 'next', 'Summarize', 'end');
	assert.equal(queue.finish(session, false), undefined);
	queue.begin(session, 'unrelated', false);
	assert.equal(queue.finish(session, true), undefined);
	assert.equal(queue.take(other, 'token'), undefined);
	assert.equal(queue.take(session, 'token'), 'Inspect');
	queue.begin(session, 'resumed', true);
	queue.pause();
	assert.equal(queue.finish(session, true), undefined);
	assert.equal(queue.take(session, 'next'), 'Summarize');
});

test('Agent queue is bounded, text only and does not queue shell check commands', () => {
	const queue = new FollowUps();
	const session = { id: 'a' };
	queue.begin(session, '0', false);
	for (const value of ['   ', 'x'.repeat(16001), ' /test node --test', '/isolate', '/TEST\ncommand']) {
		assert.equal(queue.add(session, '0', value, '1'), false);
	}
	for (let i = 0; i < 6; i++) {
		assert.equal(queue.add(session, String(i), 'message ' + i, String(i + 1)), i < 5);
	}
	assert.equal(queue.list(session).length, 5);
});

test('Agent diff shows complete selected ranges and adjusts line numbers after insertions', () => {
	const { reviewRanges } = require('../../out/vs/platform/codenith/common/review.js');
	const original = 'first\r\nkeep\r\nold';
	const extra = 'x'.repeat(320);
	const updated = 'first\r\n' + extra + '\r\nkeep\r\nnew';
	assert.deepEqual(reviewRanges(original, updated), [
		{ line: 2, modified: 2, removed: '', added: extra + '\r\n' },
		{ line: 3, modified: 4, removed: 'old', added: 'new' }
	]);
	const review = new EditReview({ before: original, after: updated });
	review.choose(0, false);
	assert.deepEqual(reviewRanges(original, review.candidate()), [{ line: 3, modified: 3, removed: 'old', added: 'new' }]);
	assert.deepEqual(reviewRanges(original, original), []);
	assert.deepEqual(reviewRanges(null, 'new'), [{ line: 1, modified: 1, removed: '', added: 'new' }]);
});

test('checkpoint names survive a reload and branch without replaying actions or inheriting later turns', () => {
	const { checkpointBranch, saveSessions, loadSessions } = require('../../out/vs/platform/codenith/common/sessionHistory.js');
	const turn = { mode: 'agent', prompt: 'Review', answer: 'Done', steps: [], checkpoint: 'Before rename',
		edits: [{ path: 'a.ts', before: 'a', after: 'b', state: 'applied' }], check: { output: 'local' }, workerOutcome: 'completed' };
	const session = { root: '/project', id: 'source', title: 'Rename', when: 1, turns: [turn, { ...turn, checkpoint: undefined, answer: 'later' }] };
	const raw = saveSessions({ threads: [session], current: session, mode: 'agent', root: session.root }, new WeakMap(), undefined, 'Stopped');
	const restored = loadSessions(raw, [session.root], new WeakMap()).current;
	assert.equal(restored.turns[0].workerOutcome, 'completed');
	assert.equal(checkpointBranch(restored, 1, 'fork', 2), undefined);
	const fork = checkpointBranch(restored, 0, 'fork', 2);
	assert.equal(fork.title, 'Before rename');
	assert.equal(fork.turns.length, 1);
	assert.equal(fork.turns[0].answer, 'Done');
	assert.equal(fork.turns[0].check, undefined);
	assert.deepEqual(fork.turns[0].edits, []);
	assert.equal(restored.turns[0].edits[0].state, 'applied');
	assert.equal(loadSessions(raw, ['/other'], new WeakMap()).current, undefined);
});

test('inspector accepts only bounded device presets and explicit rotation', () => {
	const { previewDimensions } = require('../../out/vs/platform/codenith/common/preview.js');
	assert.deepEqual(previewDimensions('phone', false), { width: 390, height: 844 });
	assert.deepEqual(previewDimensions('tablet', true), { width: 1024, height: 768 });
	assert.deepEqual(previewDimensions('desktop', true), { width: 720, height: 1024 });
	for (const size of ['constructor', '__proto__', undefined, [], { width: 50000 }]) {
		assert.deepEqual(previewDimensions(size, 'true'), { width: 1024, height: 720 });
	}
});

test('visual style validation admits only bounded numbers and literal colors', () => {
	const { visualStyle, previewPng } = require('../../out/vs/platform/codenith/common/preview.js');
	assert.deepEqual(visualStyle('padding', '12'), ['padding', '12px']);
	assert.deepEqual(visualStyle('background-color', '#123abc'), ['background-color', '#123abc']);
	for (const value of ['color:red', '500', '0.1', 'url(x)', '-2', 10, null]) { assert.equal(visualStyle('margin', value), undefined); }
	assert.equal(visualStyle('font-size', '0'), undefined);
	assert.equal(visualStyle('background', '#123abc'), undefined);
	assert.equal(previewPng('data:image/png;base64,iVBORw0KGgo' + 'a'.repeat(2800000)), false);
});

const {normalizeAppearance, editorPreferences} = require('../../out/vs/platform/codenith/common/preferences.js');
test('profile migration bounds custom colors, typography, layout and interaction flags', () => {
	const colors = {background:'#fafafa',foreground:'#222222',accent:'#004400'};
	const look = {theme:'custom',colors,wide:true,chord:true,font:'editor',size:16,compact:true,reducedMotion:true};
	assert.deepEqual(normalizeAppearance({...look,debug:true,colors:{...colors,url:'file:'}}),look);
	for (const accent of ['#bbbbbb','#222','url(file:)',null,['#123456'],'var(--x)']) {
		assert.deepEqual(normalizeAppearance({theme:'custom',colors:{...colors,accent},size:80,font:'url()',wide:1}),normalizeAppearance());
	}
	assert.equal(normalizeAppearance({theme:'paper'}).theme,'paper');
});

test('VS Code settings migration ignores executable, private and malformed preferences', () => {
	const settings = {'editor.fontFamily':"'Fira Code', Consolas",'editor.tabSize':2,'editor.minimap.enabled':false,'editor.wordWrap':'bounded'};
	const forbidden = {'editor.fontSize':800,'editor.fontFamily':'url(example)','window.zoomLevel':-999,'editor.wordWrap':true,
		'editor.tabSize':1.5,'workbench.colorCustomizations':{},'security.workspace.trust.enabled':false,'editor.insertSpaces':'true',
		'git.path':'path','terminal.integrated.env.windows':{},'provider.secret':'token','tasks':[]};
	for (const value of [null, [], 1, 'bad', forbidden]) { assert.deepEqual(editorPreferences(value),[]); }
	assert.deepEqual(editorPreferences({...settings,'git.path':'path'}),Object.entries(settings).map(([label,value])=>({label,value})));
});

test('appearance migration bounds accents and keeps custom colors independent', () => {
	for (const accent of ['white','blue','teal','slate','amber','rose']) {
		assert.equal(normalizeAppearance({accent}).accent, accent);
	}
	for (const accent of ['forest','violet','constructor','__proto__','slate;url(x)',true,null]) {
		assert.equal(normalizeAppearance({accent}).accent, undefined);
	}
	assert.equal(normalizeAppearance({separateEditor:true}).separateEditor,true);
	const {lightAppearance} = require('../../out/vs/platform/codenith/common/preferences.js');
	assert.equal(lightAppearance(normalizeAppearance({theme:'paper'})),true);
	assert.equal(lightAppearance(normalizeAppearance({theme:'custom',colors:{background:'#ffffff',foreground:'#242424',accent:'#442288'}})),true);
	assert.equal(lightAppearance(normalizeAppearance({theme:'midnight'})),false);
});
