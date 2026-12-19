/* Licensed under the MIT License. See License.txt in the project root. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {ThreadRelay}=require('../../out/vs/platform/codenith/electron-main/threadRelay.js');
const {threadSnapshot,restoredTurns,syncDirection,validateShared}=require('../../out/vs/platform/codenith/common/threadSync.js');

test('thread transfer preserves plans and proposals without tool permissions or restoration rights',()=>{
	const turn={prompt:'plan',answer:'fix',mode:'plan',steps:['private'],edits:[
		{path:'file.js',before:'a',after:'b',state:'pending'},
		{path:'new.js',before:null,after:'c',state:'applied'}
	]};
	const votes=new WeakMap([[turn.edits[0],'approve']]);
	const doc=threadSnapshot({title:'Demo',root:'/private',turns:[turn,{...turn,check:{output:'private'}}]},'draft','test it',votes);
	assert.equal(JSON.stringify(doc).includes('private'),false);
	const restored=restoredTurns(doc,votes);
	assert.equal(restored.length,1);
	assert.equal(restored[0].edits[1].state,'restored');
	assert.equal(restored[0].edits[0].state,'pending');
	assert.equal(votes.get(restored[0].edits[0]),'approve');
	assert.equal(doc.plan,'test it');
	assert.equal(restored[0].mode,'plan');
	doc.turns[0].edits[0].path='../outside';
	assert.throws(()=>validateShared(doc));
	assert.deepEqual([syncDirection(false,2,2),syncDirection(true,2,2),syncDirection(false,2,3),syncDirection(true,2,3)],['idle','upload','download','conflict']);
});
test('loopback relay is owner, origin and token bound and has no file execution API',async ctx=>{
	const relay=new ThreadRelay();
	ctx.after(()=>relay.dispose());
	const origin='https://workspace.chatgpt.site';
	await assert.rejects(relay.call('win',{relay:'open',origin:'https://example.org'}));
	const fragment=await relay.call('win',{relay:'open',origin});
	const [port,secret]=fragment.slice(5).split('.');
	const send=(body,site=origin,key=secret)=>fetch('http://127.0.0.1:'+port+'/',{method:'POST',headers:{origin:site,authorization:'Bearer '+key},body:JSON.stringify(body)});
	assert.equal((await send({},'https://other.chatgpt.site')).status,403);
	assert.equal((await send({},origin,'wrong')).status,403);
	await assert.rejects(relay.call('other',{relay:'call',body:{action:'syncList'}}));
	await assert.rejects(relay.call('win',{relay:'call',body:{action:'run'}}));
	const response=relay.call('win',{relay:'call',body:{action:'syncList'}});
	const request=await (await send({})).json();
	assert.equal(request.body.action,'syncList');
	assert.equal((await (await send({id:'unknown'})).json()).id,request.id);
	await send({id:request.id,value:{list:[]}});
	assert.deepEqual(await response,{list:[]});
	const pending=assert.rejects(relay.call('win',{relay:'call',body:{action:'syncHistory'}}),/disconnected/);
	await relay.call('win',{relay:'stop'});
	await pending;
});
