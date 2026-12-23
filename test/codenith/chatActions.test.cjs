// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chatMatches, chatTitle, chatMarkdown, forkChat } = require('../../out/vs/platform/codenith/common/chatActions.js');
function fixture() {
	return { id:'original', root:'private-root', title:'My thread', when:1, parentId:'agent', turns:[
		{prompt:'What does Login do?',answer:'Check credentials',checkpoint:'Original idea',steps:['private-output'],
			sources:[{path:'login.ts',line:9}],edits:[{path:'login.ts',after:'unsaved-change'}]},
		{prompt:'Second question',answer:'Answer\n```js\nfetch();\n```',steps:[],edits:[]}
	]};
}
test('fork copies through the requested message and preserves citations without inheriting approvals',()=>{
	const source=fixture();
	const fork=forkChat(source,0,'copy',2);
	assert.equal(fork.turns.length,1);
	assert.equal(fork.parentId,undefined);
	assert.equal(fork.turns[0].answer,source.turns[0].answer);
	assert.deepEqual(fork.turns[0].steps,[]);
	assert.deepEqual(fork.turns[0].edits,[]);
	fork.turns[0].sources[0].line=4;
	assert.equal(source.turns[0].sources[0].line,9);
	for(const invalid of [-1,0.5,undefined,2])assert.equal(forkChat(source,invalid,'x',2),undefined);
});
test('search returns older turns, checkpoints and titles with a bounded snippet',()=>{
	const threads=[fixture()];
	for(const q of ['LOGIN','credentials','original IDEA']) assert.equal(chatMatches(threads,q)[0].index,0);
	assert.equal(chatMatches(threads,'my thread')[0].index,1);
	assert.deepEqual(chatMatches(threads,'private-output'),[]);
	assert.equal(chatMatches(threads,'',1).length,1);
	assert.equal(chatMatches(threads,'question')[0].id,'original');
});
test('export preserves code blocks and excludes unreviewed patches and tool logs',()=>{
	const markdown=chatMarkdown(fixture());
	assert.match(markdown,/login.ts#9/);
	assert.ok(markdown.includes('```js\nfetch();\n```'));
	assert.doesNotMatch(markdown,/private-output|unsaved-change|private-root/);
	assert.equal(chatTitle('  New\nname\t'),'New name');
	assert.equal(chatTitle('a'.repeat(120)).length,100);
});
