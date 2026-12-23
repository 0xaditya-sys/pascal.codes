/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, mkdir, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { CodeLookup } = require('../../out/vs/platform/codenith/electron-main/codeLookup.js');

async function fixture(ctx) {
	const root=await mkdtemp(join(tmpdir(),'lookup-'));
	ctx.after(()=>rm(root,{recursive:true,force:true}));
	return { root, write:(path,text)=>writeFile(join(root,path),text) };
}
test('local exact and regex search update only changed documents and stop on invalid or cancelled input',async ctx=>{
	const {root,write}=await fixture(ctx);
	const index=new CodeLookup();
	await write('one.ts','// test\r\nfind.name()');
	await write('two.ts','find_name()');
	const run=(term,regex=false,signal=new AbortController().signal)=>index.query(root,['one.ts','two.ts'],term,regex,signal,String);
	const result=await run('find.name');
	assert.equal(result.refreshed,2);
	assert.equal(result.hits.length,1);
	assert.equal(result.hits[0].line,2);
	const warm=await run('find[._]name',true);
	assert.equal(warm.refreshed,0);
	assert.equal(warm.hits.length,2);
	await write('one.ts','// replaced');
	assert.equal((await run('find')).refreshed,1);
	await assert.rejects(run('(',true));
	await assert.rejects(run('find',true,AbortSignal.abort()));
	await assert.rejects(run('a'.repeat(257)));
	await write('two.ts','a'.repeat(40000)+'!');
	await assert.rejects(run('^(a+)+$',true),/timed out/);
	await write('two.ts','find_name()');
	await write('.gitignore','two.ts');
	assert.equal((await run('find')).hits.length,0);
});

test('scoped and description rules, manual references, compact history, revocation and offline search',async ctx=>{
	const {CodenithChannel}=require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
	const {root,write}=await fixture(ctx);
	const channel=new CodenithChannel();
	ctx.after(()=>channel.dispose());
	for(const dir of ['pkg/ui','other','.cursor/rules']) await mkdir(join(root,dir),{recursive:true});
	await write('AGENTS.md','Root policy');
	await write('pkg/AGENTS.md','Parent policy');
	await write('pkg/ui/AGENTS.md','Child policy');
	await write('other/AGENTS.md','Unrelated policy');
	await write('pkg/ui/card.ts','export const Card = 100;');
	await write('.cursor/rules/db.mdc','---\ndescription: schema migrations\n---\nMigration policy');
	await write('.cursor/rules/api.mdc','---\nalwaysApply: false\n---\nExplicit policy');
	await write('.cursor/rules/skip.mdc','---\ndescription: schema migrations\nglobs: "*.py"\n---\nWrong path');
	let input,requests=0;
	ctx.mock.method(globalThis,'fetch',async(_,options)=>{
		requests++;
		input=JSON.parse(JSON.parse(options.body).messages[1].content);
		return Response.json({choices:[{message:{content:'{"action":"finish","message":"ok"}'}}]});
	});
	const history=Array.from({length:9},(_,i)=>({prompt:'old'+i,answer:'context',sources:[{path:i===1?'missing.ts':'pkg/ui/card.ts',line:1}]}));
	const run=prompt=>channel.call('main','task',{root,prompt,model:{provider:'ollama',name:'fixture'},requestId:'lookup',plan:false,attachments:['pkg/ui/card.ts'],history,selection:''});
	assert.match((await run('/exact Card')).answer,/card\.ts:1/);
	assert.match((await run('/regex C.rd')).answer,/card\.ts:1/);
	assert.equal(requests,0);
	const turn=await run('Review schema migrations @rule:api');
	for (const value of ['Parent policy','Child policy','Root policy','Migration policy','Explicit policy']) assert.ok(input.projectRules.includes(value));
	assert.ok(input.projectRules.indexOf('Parent policy')<input.projectRules.indexOf('Child policy'));
	assert.doesNotMatch(input.projectRules,/Wrong path|Unrelated/);
	assert.equal(input.earlier.length,4);
	assert.doesNotMatch(JSON.stringify(input.earlier),/old1/);
	assert.ok(turn.steps.some(x=>x.includes('(description)')));
	await write('.codenithignore','pkg/ui/AGENTS.md\n');
	await run('inspect component');
	assert.doesNotMatch(input.projectRules,/Child policy|Migration policy|Explicit policy/);
});
