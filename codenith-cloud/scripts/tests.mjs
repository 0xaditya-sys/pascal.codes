import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './test-db.mjs';
import worker from '../worker/index.js';

function fixture(ctx) {
	const db = database();
	const pending = [];
	ctx.after(async()=>{ await Promise.allSettled(pending); db.close(); });
	const env = { DB: db };
	const call = async (input, id='me', origin='https://example.test') => {
		const options = { headers: { 'Content-Type':'application/json', origin } };
		if (id) { options.headers['oai-authenticated-user-id'] = id; }
		if (input) { Object.assign(options,{method:'POST',body:JSON.stringify(input)}); }
		const response = await worker.fetch(new Request('https://example.test/api', options), env, { waitUntil:p=>pending.push(p) });
		return { status:response.status, ...await response.json() };
	};
	const create = async()=> (await call({action:'create',name:'Test',files:{'app.js':'// TODO update   \n'}})).id;
	return { call, create, pending, env };
}
test('requires a gateway identity, validates origins and isolates workspace reads and mutations', async ctx=>{
	const { call, create } = fixture(ctx);
	assert.equal((await call(null,'')).status,401);
	assert.equal((await call({action:'create'},'me','https://other.test')).status,403);
	const space = await create();
	assert.ok(space);
	assert.equal((await call(null,'other')).spaces.length,0);
	for (const action of ['save','delete','run','apply','cancel']) {
		assert.equal((await call({action,space,rev:1},'other')).status,404);
	}
	assert.equal((await call({action:'save',space,rev:1,files:{'.env':'private'}})).status,400);
	assert.equal((await call({action:'save',space,rev:1,files:{'app.js':'x'.repeat(50000)}})).status,400);
});
test('jobs survive the submission response and edits require explicit approval of a current revision', async ctx=>{
	const { call,create,pending }=fixture(ctx);
	const space = await create();
	const job = await call({action:'run',space,rev:1,kind:'tidy'});
	assert.equal(job.status,202);
	await Promise.all(pending);
	const state = await call();
	assert.equal(state.jobs[0].status,'completed');
	assert.equal(state.space.files['app.js'],'// TODO update   \n');
	assert.equal(state.jobs[0].changes['app.js'],'// TODO update\n');
	assert.equal((await call({action:'apply',space,rev:1,job:job.id})).rev,2);
	assert.equal((await call({action:'apply',space,rev:2,job:job.id})).status,409);
	assert.equal((await call({action:'save',space,rev:1,files:{'file':'bad'}})).status,409);
	await call({action:'run',space,rev:2,kind:'audit'});
	await Promise.all(pending);
	assert.ok((await call()).jobs.some(job=>job.report.includes('app.js:1')));
	const replace=await call({action:'run',space,rev:2,kind:'replace',from:'TODO',to:'DONE'});
	await Promise.all(pending);
	assert.equal((await call({action:'apply',space,rev:2,job:replace.id})).rev,3);
	assert.equal((await call()).space.files['app.js'],'// DONE update\n');
	assert.equal((await call({action:'delete',space,rev:3})).status,200);
	assert.deepEqual((await call()).spaces,[]);
});
test('a cancelled model task cannot publish a late result',async ctx=>{
	const { call,create,env,pending }=fixture(ctx);
	const space=await create();
	assert.equal((await call({action:'run',space,rev:1,kind:'gemini',task:'Check'})).status,409);
	env.GEMINI_API_KEY='fixture'; env.GEMINI_MODEL='fixture';
	let release;
	const hold=new Promise(resolve=>release=resolve);
	ctx.mock.method(globalThis,'fetch',async()=>{ await hold; return Response.json({choices:[{message:{content:JSON.stringify({report:'OK', changes:{'app.js':'bad'}})}}]}); });
	const job = await call({action:'run',space,rev:1,kind:'gemini',task:'Change it'});
	const stopped=await call({action:'cancel',space,job:job.id});
	release();
	assert.equal(stopped.status,200);
	await Promise.all(pending);
	const result=await call();
	assert.equal(result.jobs[0].status,'cancelled');
	assert.deepEqual(result.jobs[0].changes,{});
	assert.ok(!JSON.stringify(result).includes('fixture'));
});

test('public GitHub imports are opt-in drafts that do not alter saved files or forward credentials', async ctx=>{
	const { call, create } = fixture(ctx);
	const space = await create();
	const input = { action:'github',space,repo:'owner/example',path:'src/app file.js',ref:'fix/test' };
	const content = 'const label = "✦";\r\n';
	const sha = 'f'.repeat(40);
	const body = { type:'file',path:input.path,encoding:'base64',content:Buffer.from(content).toString('base64'),size:Buffer.byteLength(content),sha };
	const get = ctx.mock.method(globalThis,'fetch',async (url,options)=>{
		assert.equal(url.href,'https://api.github.com/repos/owner/example/contents/src/app%20file.js?ref=fix%2Ftest');
		assert.equal(options.redirect,'error');
		assert.deepEqual(Object.keys(options.headers),['Accept','User-Agent']);
		return Response.json(body);
	});
	assert.equal((await call(input,'other')).status,404);
	for (const bad of [{repo:'localhost:443/test'},{repo:'org/..'},{path:'a/../b'},{path:'private.key'},{ref:'main#fragment'}]) {
		assert.equal((await call({...input,...bad})).status,400);
	}
	assert.equal(get.mock.callCount(),0);
	assert.deepEqual(await call(input),{status:200,text:content,path:input.path,sha});
	const state = await call();
	assert.deepEqual(state.space.files,{'app.js':'// TODO update   \n'});
	assert.equal(state.space.rev,1);
	for (const change of [{type:'dir'},{size:51000},{content:'AA==',size:1},{path:'elsewhere'}]) {
		get.mock.mockImplementation(async()=>Response.json({...body,...change}));
		assert.equal((await call(input)).status,400);
	}
	get.mock.mockImplementation(async()=>new Response('a'.repeat(97000)));
	assert.equal((await call(input)).status,413);
	get.mock.mockImplementation(async()=>new Response('',{status:403}));
	assert.equal((await call(input)).status,429);
});
