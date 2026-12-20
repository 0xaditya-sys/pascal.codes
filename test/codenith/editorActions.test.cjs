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
