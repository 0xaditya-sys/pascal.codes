/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {byRelevance,changedIdentifier,destinations,rewritePrefix,RenameTracker} = require('../../out/vs/platform/codenith/common/nextEdit.js');

test('Cross-file replay across five languages and both line endings', () => {
	for (const ext of ['ts','js','py','rs','go']) {
		for (const eol of ['\n','\r\n']) {
			for(let i=0;i<50;i++) {
				const from='fetchValue'+i,to='loadValue'+i;
				const change=changedIdentifier(from+'(id)',to+'(id)');
				assert.deepEqual(change,{from,to});
				const lines=['# '+from, '// '+from, from+'Old()', '  '+from+'(id)', 'return '+from];
				const original=lines.join(eol);
				const hits=destinations(change,'caller.'+ext,original,'api.'+ext,1).sort(byRelevance);
				assert.equal(hits.length,2);
				assert.equal(hits[0].line,4);
				assert.equal(hits[0].column,3);
				assert.equal(hits[0].original,lines[3]);
				assert.equal(hits[0].original.replace(from,to),'  '+to+'(id)');
			}
		}
	}
});

test('Windows composition retains the selected symbol through deletion and each typed character',()=>{
	const tracker=new RenameTracker();
	const line=name=>'export function '+name+'() {}';
	let before=line('oldApi'),when=100;
	for(const fragment of ['','n','ne','nex','next','nextA','nextAp','nextApi']){
		const after=line(fragment);
		const rename=tracker.update(1,before,after,when++);
		if(fragment.length>1){
			assert.deepEqual(rename,{from:'oldApi',to:fragment});
			assert.equal(destinations(rename,'a.ts','oldApi();\r\n','api.ts',0)[0].column,1);
		} else assert.equal(rename,undefined);
		before=after;
	}
	assert.deepEqual(tracker.update(1,before,line('finalApi'),4000),{from:'nextApi',to:'finalApi'});
	tracker.clear();
	assert.deepEqual(tracker.update(2,line('second'),line('third'),4100),{from:'second',to:'third'});
});

test('Reject unrelated, ambiguous and stale edits',()=>{
	for(const pair of [['a(x)','b(y)'],['old()','new[]'],['left + right','left'],['ok','ok']]) {
		assert.equal(changedIdentifier(...pair),undefined);
	}
	assert.equal(rewritePrefix('x.y','return x.y',false),true);
	for(const bad of [null,42,'x','x\ny',' '.repeat(501)]) assert.equal(rewritePrefix(bad,'return x.y',false),false);
	assert.equal(rewritePrefix('x.y','return x.y',true),false);
});

if (!process.env.CODENITH_PURE_TEST) {
	test('IPC checks exclusions, inferred imports, conflicting exports, cancellation and exact rewrites', async ctx=>{
		const {CodenithChannel}=require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
		const {mkdtemp,writeFile,rm}=require('node:fs/promises');
		const {tmpdir}=require('node:os');
		const {join}=require('node:path');
		const root=await mkdtemp(join(tmpdir(),'prediction-'));
		const channel=new CodenithChannel();
		ctx.after(async()=>{channel.dispose();await rm(root,{recursive:true,force:true});});
		const write=(file,value)=>writeFile(join(root,file),value);
		await write('main.ts','runOld()');
		await write('caller.ts','runOld(x)');
		await write('ignored.ts','runOld(x)');
		await write('.gitignore','ignored.ts');
		await write('module.ts','export function runNew() {}');
		const query={root,path:'main.ts',rename:{from:'runOld',to:'runNew'}};
		const hits=await channel.call('main','destinations',query);
		assert.deepEqual(hits.map(hit=>hit.path),['caller.ts']);
		const {CancellationToken}=require('../../out/vs/base/common/cancellation.js');
		await assert.rejects(channel.call('main','destinations',query,CancellationToken.Cancelled));
		const reply={prefix:'run',replace:'Old()',insert:'runNew()'};
		ctx.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:JSON.stringify(reply)}}]}));
		const suggest=()=>channel.call('main','inline',{root,path:'main.ts',before:'run',after:'Old()',model:{provider:'ollama',name:'fixture'}});
		const value=await suggest();
		assert.equal(value.prefix,'run');
		assert.equal(value.statement,"import { runNew } from './module';");
		await write('second.ts','export const runNew = () => 1;');
		assert.equal((await suggest()).statement,undefined);
		reply.prefix='stale';
		assert.equal(await suggest(),'');
	});
}
