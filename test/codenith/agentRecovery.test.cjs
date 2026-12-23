/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,writeFile,readFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {loadSessions,saveSessions}=require('../../out/vs/platform/codenith/common/sessionHistory.js');
const {goalScore}=require('../../out/vs/platform/codenith/common/checkGoals.js');
const {canRestore,checks}=require('../../out/vs/platform/codenith/common/codenith.js');

test('100 interrupted local checkpoints preserve review boundaries without storing approvals, drafts or check output',()=>{
	for(let i=0;i<100;i++){
		const edit={path:'file'+i+'.ts',before:'initial',after:'result'+i,state:'pending'};
		const turn={mode:'agent',prompt:'Fix typo',answer:'temporary',steps:['Read file'],journal:[edit],edits:[],
			sources:[{path:edit.path,line:2}],check:{output:'private-log'},draft:'partial draft',tools:['sensitive-tool']};
		const session={id:'case'+i,title:'journal',when:i,root:'project',turns:[turn]};
		const data=saveSessions({mode:'agent',threads:[session],current:session,root:session.root},new WeakMap(),session,'Interrupted');
		assert.doesNotMatch(data,/private-log|temporary|partial draft|sensitive-tool/);
		const recovered=loadSessions(data,['project'],new WeakMap()).current.turns[0];
		assert.equal(recovered.interrupted,true);
		assert.deepEqual(recovered.sources,turn.sources);
		assert.deepEqual(recovered.edits,[edit]);
		assert.equal(recovered.steps.at(-1),'Interrupted');
		assert.equal(loadSessions(data,['different'],new WeakMap()).threads.length,0);
		const applied={...edit,state:'applied'};
		assert.ok(canRestore(applied,edit.before,edit.after,true));
		assert.equal(canRestore(applied,edit.after,edit.after+' manual',true),false);
		assert.equal(canRestore(applied,edit.after+' manual',edit.after,false),false);
	}
});

test('project goals rank only existing approved commands',()=>{
	const choose=goal=>[...checks].sort((a,b)=>goalScore(goal,b)-goalScore(goal,a))[0];
	assert.equal(choose('run node tests with coverage'),'node --test --experimental-test-coverage');
	assert.equal(choose('check typescript types'),'npm run typecheck');
	assert.equal(choose('execute Rust tests'),'cargo test');
	assert.ok(checks.includes(choose('not an actual command')));
});

if (!process.env.CODENITH_PURE_TEST) {
	test('a server write followed by a provider interruption leaves an unapplied snapshot, no disk mutation or tool replay',async ctx=>{
		const {CodenithChannel}=require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
		const root=await mkdtemp(join(tmpdir(),'recovery-'));
		const channel=new CodenithChannel();
		const snapshots=[];
		const sub=channel.listen('recovery','progress','demo')(update=>{if(update.journal) snapshots.push(structuredClone(update.journal));});
		ctx.after(async()=>{sub.dispose();channel.dispose();await rm(root,{recursive:true,force:true});});
		await writeFile(join(root,'file.ts'),'start');
		let count=0;
		ctx.mock.method(globalThis,'fetch',async()=>{
			const content=++count===1?JSON.stringify({action:'replace',path:'file.ts',oldText:'start',newText:'end'}):'not valid json';
			return Response.json({choices:[{message:{content}}]});
		});
		await assert.rejects(channel.call('recovery','task',{root,requestId:'demo',prompt:'update',attachments:['file.ts'],
			history:[],selection:'',plan:false,model:{provider:'ollama',name:'fixture'}}));
		assert.equal(count,2);
		assert.deepEqual(snapshots,[[{path:'file.ts',before:'start',after:'end',state:'pending'}]]);
		assert.equal(await readFile(join(root,'file.ts'),'utf8'),'start');
	});

	test('runtime coverage isolates a reproducible failure and confirms a proposed repair without overwriting the source',async ctx=>{
		const {verify}=require('../../out/vs/platform/codenith/electron-main/verification.js');
		const root=await mkdtemp(join(tmpdir(),'debug-check-'));
		ctx.after(()=>rm(root,{recursive:true,force:true}));
		const code='module.exports=()=>2;';
		await writeFile(join(root,'answer.cjs'),code);
		await writeFile(join(root,'answer.test.cjs'),"require('node:assert/strict').equal(require('./answer.cjs')(),3);");
		const command='node --test --experimental-test-coverage';
		const signal=AbortSignal.timeout(60000);
		const failure=await verify(root,command,signal);
		assert.equal(failure.exitCode,1);
		assert.match(failure.output,/answer\.test\.cjs/);
		if(process.env.CODENITH_DOCKER_TEST==='1'){
			const trial=[{path:'answer.cjs',state:'pending',before:code,after:'module.exports=()=>3;'}];
			const result=await verify(root,command,signal,30000,undefined,trial);
			assert.equal(result.exitCode,0,result.output);
			assert.equal(result.trial,true);
			assert.match(result.output,/coverage/i);
		}
		assert.equal(await readFile(join(root,'answer.cjs'),'utf8'),code);
	});
}
