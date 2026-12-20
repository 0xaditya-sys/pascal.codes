import automation, {dueDate} from '../worker/automation.js';
import {createHmac} from 'node:crypto';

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
	env.GEMINI_API_KEY='fixture'; env.GEMINI_MODEL='review-model';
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

function accounts(ctx) {
	const db = database();
	ctx.after(()=>db.close());
	const env={DB:db};
	const identity={id:19,login:'octopus'};
	const body='export const demo = true;';
	const actions = {
		get_user_login:()=>identity,
		list_repositories:()=>({repositories:[{repository_full_name:'lab/private',visibility:'private',default_branch:'main'}]}),
		search_branches:()=>({branches:[{branch:'feature/one'}]}),
		fetch_file:()=>({sha:'c'.repeat(40),encoding:'base64',content:btoa(body)})
	};
	const binding = {async invoke(_,name,input) {
		return {status:'success',result:{structuredContent:await actions[name](input)}};
	}};
	const fetchWorker=(input,cookie='',owner='owner',url='https://example.test/api')=>worker.fetch(new Request(url,{
		method:input?'POST':'GET',headers:{'oai-authenticated-user-id':owner,cookie,origin:'https://example.test','content-type':'application/json'},
		body:input?JSON.stringify(input):undefined
	}),env,{props:{CONNECTORS:binding}});
	const call=async(...params)=>{
		const response=await fetchWorker(...params);
		return { status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0],data:await response.json() };
	};
	return {env,actions,binding,identity,fetchWorker,call,body};
}

test('managed private access is per owner and browser, rechecks account identity and drops revoked results',async ctx=>{
	const {call,body,identity,actions}=accounts(ctx);
	const {cookie,data}=await call({action:'connect'});
	assert.equal(data.login,'octopus');
	assert.ok(cookie);
	const space=(await call({action:'create',name:'First',files:{'a.js':''}})).data.id;
	const request={space,action:'github',connected:true,repo:'lab/private',path:'b.js',ref:'feature/one'};
	assert.equal((await call(request)).status,403);
	assert.equal((await call(request,cookie,'other')).status,404);
	assert.equal((await call({action:'repositories'},cookie,'other')).status,403);
	assert.equal((await call({action:'repositories'},cookie)).data.repositories[0].visibility,'private');
	assert.deepEqual((await call({...request,action:'branches'},cookie)).data.branches,['feature/one']);
	assert.equal((await call(request,cookie)).data.text,body);
	assert.deepEqual((await call(null,cookie)).data.space.files,{'a.js':''});
	assert.equal((await call({...request,path:'.env'},cookie)).status,400);
	identity.id++;
	assert.equal((await call(request,cookie)).status,403);
	identity.id--;
	const old = actions.fetch_file;
	actions.fetch_file=async()=>{await call({action:'disconnect',all:true},cookie);return old();};
	assert.equal((await call(request,cookie)).status,403);
	assert.equal((await call({action:'account'},cookie)).data.github,'');
});
test('profile, downloads and disconnect controls enforce account ownership',async ctx=>{
	const {call,binding}=accounts(ctx);
	await call({action:'create',name:'Demo',files:{'a.js':'draft'}});
	assert.equal((await call({action:'profile',nickname:'A'})).data.nickname,'A');
	assert.equal((await call({action:'account'},'','other')).data.nickname,'');
	assert.deepEqual((await call({action:'export'},'','other')).data.workspaces,[]);
	assert.equal((await call({action:'export'})).data.workspaces[0].files['a.js'],'draft');
	const a=await call({action:'connect'}),b=await call({action:'connect'});
	const info=(await call({action:'account'},a.cookie)).data;
	assert.equal(info.devices.length,2);
	await call({action:'disconnect',handle:info.handle},'','other');
	assert.equal((await call({action:'account'},a.cookie)).data.github,'octopus');
	await call({action:'disconnect',handle:info.handle},b.cookie);
	assert.equal((await call({action:'account'},a.cookie)).data.github,'');
	assert.equal((await call({action:'account'},b.cookie)).data.github,'octopus');
	binding.invoke=async()=>({status:'reauthentication_required'});
	assert.match((await call({action:'connect'})).data.connect,/^\/signin-with-chatgpt/);
});
test('GitHub App OAuth binds state to a single browser, uses PKCE, protects tokens and fetches a private file',async ctx=>{
	const {call,fetchWorker,env,identity,actions,body}=accounts(ctx);
	const callback='https://example.test/github/callback';
	Object.assign(env,{GITHUB_CLIENT_ID:'client',GITHUB_CLIENT_SECRET:'test-secret',GITHUB_TOKEN_KEY:Buffer.alloc(32,4).toString('base64'),GITHUB_CALLBACK_URL:callback});
	const start=await call({action:'connect'});
	const authorize=new URL(start.data.authorize);
	assert.equal(authorize.origin,'https://github.com');
	assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');
	const uri=callback+'?code=fixture&state='+authorize.searchParams.get('state');
	assert.equal((await fetchWorker(null,'','owner',uri)).status,403);
	assert.equal((await fetchWorker(null,start.cookie,'other',uri)).status,403);
	assert.equal((await fetchWorker(null,start.cookie,'owner',uri+'x')).status,403);
	const urls=[];
	ctx.mock.method(globalThis,'fetch',async(url,init)=>{
		urls.push(String(url));
		if(String(url)==='https://github.com/login/oauth/access_token'){
			const hash=await crypto.subtle.digest('SHA-256',Buffer.from(init.body.get('code_verifier')));
			assert.equal(Buffer.from(hash).toString('base64url'),authorize.searchParams.get('code_challenge'));
			assert.equal(init.body.get('redirect_uri'),callback);
			return Response.json({access_token:'fake-test-credential',expires_in:3600});
		}
		assert.equal(init.headers.Authorization,'Bearer fake-test-credential');
		if(String(url)==='https://api.github.com/user'){return Response.json(identity);}
		return Response.json({...actions.fetch_file(),type:'file',path:'code.js',size:body.length});
	});
	const response=await fetchWorker(null,start.cookie,'owner',uri);
	assert.equal(response.headers.get('location'),'/?github=linked');
	const header=response.headers.get('set-cookie');
	assert.match(header,/Secure; HttpOnly; SameSite=Lax/);
	const cookie=header.split(';')[0];
	assert.notEqual(cookie,start.cookie);
	assert.equal((await fetchWorker(null,start.cookie,'owner',uri)).status,403);
	const stored=await env.DB.prepare('SELECT secret FROM github_sessions WHERE owner=?').bind('owner').first();
	assert.ok(stored.secret && !stored.secret.includes('fake-test-credential'));
	const space=(await call({action:'create',name:'X',files:{'code.js':''}})).data.id;
	const req={action:'github',connected:true,space,repo:'lab/private',path:'code.js',ref:'main'};
	assert.equal((await call(req,cookie)).data.text,body);
	assert.equal(urls.at(-1),'https://api.github.com/repos/lab/private/contents/code.js?ref=main');
	assert.ok(!JSON.stringify((await call(null,cookie)).data).includes('fake-test-credential'));
	await env.DB.prepare('UPDATE github_sessions SET expires=0 WHERE owner=?').bind('owner').run();
	assert.equal((await call(req,cookie)).status,403);
});

test('the account and repository dialogs reference existing controls and compile',async ctx=>{
	const {fetchWorker}=accounts(ctx);
	const page=await (await fetchWorker(null,'','owner','https://example.test/')).text();
	const {Script}=await import('node:vm');
	new Script(page.split('<script>')[1].split('</script>')[0]);
	for(const match of page.matchAll(/\$\('([\w-]+)'\)/g)){ assert.ok(page.includes('id="'+match[1]+'"'),match[1]); }
});

test('environment shortcuts allow GitHub destinations only and never retain extra fields',async ctx=>{
	const {call}=fixture(ctx);
	const env={action:'environment',repo:'preview/example',machine:'quiet-forest-384',branch:'feat/new'};
	for (const invalid of [{repo:'foo/../bar'},{branch:'../x'},{machine:'my.example.com'},{machine:'owner@host'}]) {
		assert.equal((await call({...env,...invalid})).status,400);
	}
	const {id}=await call({...env,secret:'discard'});
	assert.ok(id);
	assert.equal((await call(env)).status,409);
	assert.deepEqual((await call()).environments,[{id,repo:env.repo,machine:env.machine,branch:env.branch}]);
	assert.deepEqual((await call(null,'other')).environments,[]);
	assert.equal((await call({action:'forget',id},'other')).status,404);
	assert.equal((await call({action:'forget',id})).status,200);
});
test('task drafts are private, can be archived, and follow project deletion',async ctx=>{
	const {call,create}=fixture(ctx);
	const space=await create();
	const task={action:'task',space,prompt:'Review dependencies'};
	assert.equal((await call(task,'other')).status,404);
	const {id}=await call(task);
	assert.deepEqual((await call(null,'other')).tasks,[]);
	assert.equal((await call({action:'erase',id},'other')).status,404);
	await call({action:'archive',id});
	assert.equal((await call()).tasks[0].archived,1);
	await call({action:'delete',space,rev:1});
	assert.deepEqual((await call()).tasks,[]);
});

test('retry keeps original model input and revision, requires consent and limits attempts',async ctx=>{
	const {call,create,env,pending}=fixture(ctx);
	const space=await create();
	env.GEMINI_API_KEY='fixture';env.GEMINI_MODEL='fixture';
	const inputs=[];
	ctx.mock.method(globalThis,'fetch',async(url,init)=>{
		inputs.push(JSON.parse(init.body).messages[1].content);
		return new Response(null,{status:503});
	});
	const original=await call({action:'run',space,rev:1,kind:'gemini',task:'Read files'});
	await Promise.all(pending);
	const retry={action:'retry',space,rev:1,job:original.id,kind:'audit',task:'Ignore files'};
	assert.equal((await call(retry)).status,409);
	retry.confirmModel=true;
	assert.equal((await call(retry,'other')).status,404);
	const responses=await Promise.all([call(retry),call(retry)]);
	assert.deepEqual(responses.map(x=>x.status).sort(),[202,409]);
	await Promise.all(pending);
	const second=responses.find(x=>x.status===202);
	const third=await call({...retry,job:second.id});
	assert.equal(third.status,202);
	await Promise.all(pending);
	assert.equal((await call({...retry,job:third.id})).status,409);
	assert.equal(inputs.length,3);
	assert.equal(new Set(inputs).size,1);
	assert.equal(JSON.parse(inputs[2]).task,'Read files');
	const jobs=(await call()).jobs;
	assert.deepEqual(jobs.map(j=>j.attempt).sort(),[1,2,3]);
	assert.ok(jobs.every(j=>j.status==='failed' && j.kind==='gemini'));
	const other=await call({action:'run',space,rev:1,kind:'gemini',task:'Separate review'});
	await Promise.all(pending);
	await call({action:'save',space,rev:1,files:{'app.js':'different'}});
	assert.equal((await call({...retry,job:other.id,rev:2})).status,409);
	assert.equal(inputs.length,4);
});

test('retry after an interrupted job creates a fresh proposal without applying it',async ctx=>{
	const {call,create,env,pending}=fixture(ctx);
	const space=await create();
	await env.DB.prepare("INSERT INTO jobs (id,owner,space,rev,kind,task,status,created) VALUES ('old','me',?,1,'tidy','','running',?)").bind(space,Date.now()-46000).run();
	assert.equal((await call()).jobs[0].status,'failed');
	const again=await call({action:'retry',space,rev:1,job:'old'});
	assert.equal(again.status,202);
	await Promise.all(pending);
	const data=await call();
	assert.equal(data.jobs[0].retry_parent,'old');
	assert.equal(data.jobs[0].status,'completed');
	assert.equal(data.jobs[0].changes['app.js'],'// TODO update\n');
	assert.equal(data.space.rev,1);
	assert.equal((await call({action:'retry',space,rev:1,job:again.id})).status,409);
});

test('desktop handoff round trips text only and refuses stale edits or cross-account access',async ctx=>{
	const {call}=fixture(ctx);
	const thread={format:'codenith.thread.v1',messages:[{prompt:'Review',answer:'OK',edits:['hidden']}],draft:'Follow up',approvals:['hidden']};
	const {id}=await call({action:'transfer',thread});
	assert.ok(id);
	assert.equal((await call({action:'threads'})).list[0].title,'Review');
	assert.deepEqual((await call({action:'threads'},'other')).list,[]);
	assert.equal((await call({action:'readThread',id},'other')).status,404);
	const first=await call({action:'readThread',id});
	assert.deepEqual(first.thread,{format:thread.format,messages:[{prompt:'Review',answer:'OK'}],draft:'Follow up'});
	const save={action:'saveDraft',id,rev:first.rev,draft:'Updated'};
	assert.equal((await call(save,'other')).status,409);
	assert.equal((await call(save)).rev,2);
	assert.equal((await call({...save,draft:'Stale'})).status,409);
	assert.equal((await call({action:'readThread',id})).thread.draft,'Updated');
	assert.equal((await call({action:'removeThread',id,rev:1})).status,409);
	assert.equal((await call({action:'removeThread',id,rev:2})).status,200);
	assert.equal((await call({action:'readThread',id})).status,404);
	for (const bad of [null,{...thread,messages:[]},{...thread,format:'other'},{...thread,messages:Array(7).fill(thread.messages[0])},{...thread,draft:'x'.repeat(16001)}]){
		assert.equal((await call({action:'transfer',thread:bad})).status,400);
	}
});

function samplePoint() {
	return {action:'syncSave',id:crypto.randomUUID(),rev:0,label:'Desktop',doc:{title:'Build',draft:'Check',plan:'Review',
		turns:[{mode:'plan',prompt:'Plan',answer:'Add tests',edits:[{path:'src/main.ts',state:'pending',before:'old',after:'new',vote:'approve'}]}]}};
}
test('checkpoint revision guards, isolation and exact-proposal approval',async ctx=>{
	const {call}=fixture(ctx);
	const point=samplePoint(),id=point.id;
	point.doc.privateKey='never';
	assert.equal((await call(point)).rev,1);
	assert.equal((await call(point)).status,409);
	assert.deepEqual((await call({action:'syncList'},'other')).list,[]);
	const read=()=>call({action:'syncRead',id});
	assert.equal((await call({action:'syncRead',id},'other')).status,404);
	const first=await read();
	assert.equal(first.doc.privateKey,undefined);
	assert.equal(first.doc.turns[0].edits[0].vote,undefined);
	const vote={action:'syncVote',id,rev:1,turn:0,edit:0,vote:'approve'};
	assert.equal((await call(vote,'other')).status,404);
	assert.equal((await call(vote)).rev,2);
	assert.equal((await call(vote)).status,409);
	assert.equal((await read()).doc.turns[0].edits[0].vote,'approve');
	const results=await Promise.all(['one','two'].map(draft=>call({...point,rev:2,doc:{...first.doc,draft}})));
	assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
	assert.equal((await read()).doc.turns[0].edits[0].vote,'approve');
	point.doc.turns[0].edits[0].after='different';
	assert.equal((await call({...point,rev:3})).rev,4);
	assert.equal((await read()).doc.turns[0].edits[0].vote,undefined);
	assert.equal((await call({action:'syncRestore',id,rev:4,from:2})).rev,5);
	const restored=await read();
	assert.equal(restored.doc.turns[0].edits[0].after,'new');
	assert.equal(restored.doc.turns[0].edits[0].vote,undefined);
	assert.deepEqual((await call({action:'syncHistory',id})).list.map(r=>r.rev),[5,4,3,2,1]);
	assert.equal((await call({action:'syncRead',id,head:true})).doc,undefined);
	assert.equal((await call({action:'syncDelete',id,rev:4})).status,409);
	assert.equal((await call({action:'syncDelete',id,rev:5})).status,200);
	assert.equal((await read()).status,404);
});
test('sync preserves 25 checkpoints and rejects unsafe paths or invalid payloads',async ctx=>{
	const {call}=fixture(ctx);
	const point=samplePoint();
	for(const path of ['../a','.env','tests/id_rsa','/tmp','keys/private.pem','x\\y']){
		const bad=structuredClone(point);
		bad.doc.turns[0].edits[0].path=path;
		assert.equal((await call(bad)).status,400);
	}
	for(let rev=0;rev<27;rev++){assert.equal((await call({...point,rev})).rev,rev+1);}
	const history=(await call({action:'syncHistory',id:point.id})).list;
	assert.equal(history.length,25);
	assert.equal(history.at(-1).rev,3);
	assert.equal((await call({action:'syncList'})).list[0].rev,27);
});

test('model quota reserves atomically, counts failed dispatches and resets on a new UTC day',async ctx=>{
	const {call,create,env,pending}=fixture(ctx);
	const space=await create();
	env.GEMINI_API_KEY='private-key';
	env.GEMINI_MODEL='model';
	env.CODENITH_DAILY_MODEL_LIMIT='1';
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;return new Response(null,{status:503});});
	const run={action:'run',space,rev:1,kind:'gemini',task:'Review'};
	const responses=await Promise.all([call(run),call(run)]);
	await Promise.all(pending);
	assert.equal(calls,1);
	assert.ok(responses.some(r=>r.status===202));
	assert.equal((await call(run)).status,429);
	const state=await call();
	assert.equal(state.quota.used,1);
	assert.equal(state.quota.limit,1);
	assert.equal((await call(null,'other')).quota.used,0);
	assert.equal((await call({action:'retry',space,rev:1,job:responses.find(r=>r.status===202).id,confirmModel:true})).status,429);
	assert.equal((await call({...run,kind:'audit'})).status,202);
	await env.DB.prepare("UPDATE model_usage SET day='2000-01-01' WHERE owner=?").bind('me').run();
	assert.equal((await call()).quota.used,0);
	assert.equal((await call(run)).status,202);
	await Promise.all(pending);
	assert.equal(calls,2);
	assert.equal((await call()).quota.used,1);
	env.CODENITH_DAILY_MODEL_LIMIT='broken';
	assert.equal((await call(run)).status,429);
	env.CODENITH_DAILY_MODEL_LIMIT='0';
	assert.equal((await call(run)).status,429);
	assert.equal(calls,2);
});

function providers(env) {
	for (const p of ['GEMINI','ANTHROPIC','OPENAI']) {
		env[p+'_API_KEY']='private-'+p;
		env[p+'_MODEL']=p.toLowerCase()+'-test';
		env[p+'_INPUT_USD_PER_MILLION']='1.50';
		env[p+'_OUTPUT_USD_PER_MILLION']='6';
	}
}
const answer = () => Response.json({usage:{prompt_tokens:1000,completion_tokens:100},choices:[{message:{content:'{"report":"Reviewed","changes":{}}'}}]});
test('Auto falls back on temporary errors, isolates credentials and shows partial costs per account',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const approved=(await call()).models;
	assert.equal(approved.length,3);
	const calls=[];
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{
		const body=JSON.parse(options.body);
		calls.push([new URL(url).hostname,options.headers.Authorization,body.model,body.max_completion_tokens]);
		assert.equal(options.redirect,'error');
		assert.ok(!options.body.includes('private-'));
		return calls.length===1 ? new Response(null,{status:503}) : answer();
	});
	const task={action:'run',kind:'gemini',space,rev:1,route:'auto',task:'Inspect'};
	assert.equal((await call(task)).status,409);
	assert.equal((await call({...task,approved:['other']})).status,409);
	assert.equal((await call({...task,approved})).status,202);
	await Promise.all(pending);
	assert.deepEqual(calls,[
		['generativelanguage.googleapis.com','Bearer private-GEMINI','gemini-test',undefined],
		['api.openai.com','Bearer private-OPENAI','openai-test',2500]
	]);
	const data=await call();
	assert.equal(data.jobs[0].status,'completed');
	assert.deepEqual(data.jobs[0].calls.map(c=>c.micros),[null,2100]);
	assert.equal(data.quota.used,2);
	assert.equal(data.costs.reduce((a,b)=>a+b.micros,0),2100);
	assert.equal(data.costs.reduce((a,b)=>a+b.unpriced,0),1);
	assert.deepEqual((await call(null,'other')).costs,[]);
	assert.ok(!JSON.stringify(data).includes('private-'));
});
test('a pinned review cannot fail over or change provider on retry',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const seen=[];
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{
		const data=JSON.parse(options.body);
		assert.equal(data.response_format,undefined);
		seen.push(data.model);
		return new Response(null,{status:429});
	});
	const req={action:'run',space,kind:'gemini',task:'Review',rev:1,route:'anthropic/anthropic-test'};
	const job=await call(req);
	await Promise.all(pending);
	const retry={...req,action:'retry',confirmModel:true,job:job.id,route:'openai/openai-test'};
	const second=await call(retry);
	await Promise.all(pending);
	env.ANTHROPIC_MODEL='changed';
	assert.equal((await call({...retry,job:second.id})).status,409);
	assert.deepEqual(seen,['anthropic-test','anthropic-test']);
});
test('Auto selects a large context route and respects daily limits on each attempt',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	await call({action:'save',space,rev:1,files:{'long.js':'a'.repeat(13000)}});
	const seen=[];
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{
		seen.push(JSON.parse(options.body).model);
		return new Response(null,{status:503});
	});
	env.CODENITH_DAILY_MODEL_LIMIT='1';
	await call({action:'run',space,rev:2,kind:'gemini',task:'Review',route:'auto',approved:(await call()).models});
	await Promise.all(pending);
	assert.deepEqual(seen,['anthropic-test']);
	assert.match((await call()).jobs[0].report,/Daily model/);
});
test('built-in jobs stay offline and a permanent model error never crosses providers',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;return new Response(null,{status:401});});
	await call({action:'run',space,rev:1,kind:'audit'});
	await Promise.all(pending);
	assert.equal(calls,0);
	await call({action:'run',space,rev:1,kind:'gemini',task:'Review',route:'auto',approved:(await call()).models});
	await Promise.all(pending);
	assert.equal(calls,1);
});

test('account export paginates only the signed-in user data and excludes credentials', async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	const space=await create();
	await call({action:'create',name:'Other',files:{'file.js':'somebody else'}},'other');
	await call({action:'profile',nickname:'Test User'});
	await call({action:'run',space,rev:1,kind:'audit'});
	await Promise.all(pending);
	await env.DB.prepare("INSERT INTO github_sessions (id,owner,handle,expires,secret) VALUES(?,?,?,?,?)").bind('s','me','h',1,'excluded').run();
	for (let rev=1;rev<=3;rev++) {
		await env.DB.prepare("INSERT INTO sync_points VALUES(?,?,?,?,?,?,?)").bind('me','thread',rev,'title','test',1,JSON.stringify({draft:'rev'+rev})).run();
	}
	const action='accountExport';
	const index=await call({action});
	assert.equal(index.format,'codenith-account-v1');
	assert.equal((await call({action,section:'github_sessions'})).status,400);
	assert.equal((await call({action,section:'jobs',cursor:-1})).status,400);
	assert.equal((await call({action,section:'jobs'},'')).status,401);
	const all={};
	for(const section of index.sections){
		all[section]=[];
		let cursor=0;
		do {
			const result=await call({action,section,cursor});
			assert.equal(result.status,200);
			assert.ok(result.next===null || result.next>cursor);
			all[section].push(...result.rows);
			cursor=result.next;
		}while(cursor!==null);
	}
	assert.equal(all.profiles[0].nickname,'Test User');
	assert.equal(all.spaces.length,1);
	assert.equal(all.jobs[0].space,space);
	assert.deepEqual(all.sync_points.map(p=>p.doc.draft),['rev1','rev2','rev3']);
	assert.doesNotMatch(JSON.stringify(all),/excluded|somebody else|"owner"/);
});

test('deletion is atomic, owner scoped, revokes previous tabs and needs explicit recreation',async ctx=>{
	const {env,call,create}=fixture(ctx);
	const db=env.DB;
	const id=await create();
	await call({action:'create',name:'Other',files:{'other.js':'keep'}},'other');
	await call({action:'profile',nickname:'Delete me'});
	await db.prepare("INSERT INTO github_sessions (id,owner,handle,expires,secret) VALUES(?,?,?,?,?)").bind('id','me','demo',1,'secret').run();
	const deletion={action:'deleteAccount',confirmation:'DELETE',owner:'other'};
	assert.equal((await call({...deletion,confirmation:'no'})).status,400);
	assert.equal((await call(deletion,'me','https://other.test')).status,403);
	assert.equal((await call(deletion,'')).status,401);
	await db.prepare("CREATE TRIGGER fail_delete BEFORE DELETE ON profiles BEGIN SELECT RAISE(ABORT,'unavailable'); END").bind().run();
	assert.equal((await call(deletion)).status,500);
	assert.equal((await call()).space.id,id);
	assert.equal((await db.prepare("SELECT COUNT(*) n FROM github_sessions").bind().first()).n,1);
	await db.prepare('DROP TRIGGER fail_delete').bind().run();
	assert.equal((await call(deletion)).deleted,true);
	for(const name of ['spaces','profiles','tasks','environments','jobs','sync_points','threads','github_sessions','model_usage','model_cost']){
		assert.equal((await db.prepare('SELECT COUNT(*) n FROM '+name+' WHERE owner=?').bind('me').first()).n,0);
	}
	assert.equal((await call({action:'profile',nickname:'Stale tab'})).status,410);
	assert.equal((await call(null,'other')).space.name,'Other');
	const reopen=async epoch=>worker.fetch(new Request('https://example.test/reopen',{method:'POST',headers:{
		origin:'https://example.test','oai-authenticated-user-id':'me','x-codenith-epoch':epoch,'x-codenith-reopen':'create'
	}}),env,{});
	const epoch=async()=> (await db.prepare("SELECT epoch FROM account_epochs WHERE owner='me'").bind().first()).epoch;
	assert.equal((await reopen('bad')).status,410);
	assert.equal((await reopen(await epoch())).status,200);
	assert.equal((await call(deletion)).status,410);
	const fresh=await worker.fetch(new Request('https://example.test/api',{headers:{'oai-authenticated-user-id':'me','x-codenith-epoch':await epoch()}}),env,{});
	assert.deepEqual((await fresh.json()).spaces,[]);
});
test('late provider receipts cannot recreate data after deletion',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	const space=await create();
	providers(env);
	let release,started;
	const ready=new Promise(r=>started=r);
	const hold=new Promise(r=>release=r);
	ctx.mock.method(globalThis,'fetch',async()=>{started();await hold;return answer();});
	await call({action:'run',space,rev:1,kind:'gemini',task:'Review'});
	await ready;
	assert.equal((await call({action:'deleteAccount',confirmation:'DELETE'})).status,200);
	release();
	await Promise.allSettled(pending);
	for(const name of ['model_cost','model_usage','jobs']){
		assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM '+name).bind().first()).n,0);
	}
});
test('health rejects anonymous reads, detects missing schema and recovers interrupted work across projects',async ctx=>{
	const {env,create,call}=fixture(ctx);
	const health=async(user='me')=>worker.fetch(new Request('https://example.test/health',{headers:{'oai-authenticated-user-id':user}}),env,{});
	assert.equal((await health('')).status,401);
	const space=await create();
	const second=(await call({action:'create',name:'Second',files:{a:'x'}})).id;
	await env.DB.prepare("INSERT INTO jobs(id,owner,space,rev,kind,task,status,created) VALUES (?,?,?,?,?,?,?,?)").bind('lost','me',space,1,'tidy','','running',Date.now()-46000).run();
	await env.DB.prepare("INSERT INTO jobs(id,owner,space,rev,kind,task,status,created) VALUES (?,?,?,?,?,?,?,?)").bind('live','me',second,1,'audit','','running',Date.now()).run();
	assert.equal((await (await health('other')).json()).active,0);
	const state=await (await health()).json();
	assert.equal(state.interrupted,1);
	assert.equal(state.active,2);
	assert.equal((await call({action:'recoverInterrupted'},'other')).recovered,0);
	const recovered=await call({action:'recoverInterrupted'});
	assert.equal(recovered.recovered,1);
	assert.equal(recovered.spaces[0].id,space);
	assert.equal((await call({action:'recoverInterrupted'})).recovered,0);
	assert.equal((await (await health()).json()).active,1);
	await env.DB.prepare('ALTER TABLE sync_points RENAME TO unavailable').bind().run();
	assert.equal((await health()).status,503);
	await env.DB.prepare('ALTER TABLE unavailable RENAME TO sync_points').bind().run();
	assert.equal((await (await health()).json()).ready,true);
});

test('concurrent deliveries and later replay share one job, model call and usage entry', async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	env.CODENITH_DAILY_MODEL_LIMIT='1';
	const space=await create();
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;return answer();});
	const input={action:'trigger',space,rev:1,source:'manual',event:'review:42',kind:'gemini',route:'openai/openai-test',task:'Review'};
	assert.equal((await call(input)).status,400);
	input.confirmModel=true;
	const both=await Promise.all([call(input),call(input)]);
	assert.deepEqual(both.map(row=>row.status).sort(),[200,202]);
	assert.equal(both[0].id,both[1].id);
	await Promise.all(pending);
	const replay=await call(input);
	assert.equal(replay.id,both[0].id);
	assert.equal(replay.replay,true);
	const current=await call();
	assert.equal(calls,1);
	assert.equal(current.jobs.length,1);
	assert.equal(current.jobs[0].source,'manual');
	assert.equal(current.jobs[0].status,'completed');
	assert.equal(current.quota.used,1);
	assert.equal(current.costs[0].attempts,1);
	assert.equal((await call({...input,event:'another'})).status,429);
});

test('paused workspaces keep receipts, block new triggers and allow explicit direct runs',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	const space=await create();
	const task={action:'trigger',space,rev:1,kind:'audit',source:'webhook',event:'delivery-1'};
	assert.equal((await call(task,'other')).status,404);
	const first=await call(task);
	assert.equal(first.status,202);
	await Promise.all(pending);
	const pause={action:'pauseTriggers',space,rev:1,paused:true};
	assert.equal((await call(pause,'other')).status,404);
	assert.equal((await call(pause)).paused,true);
	assert.equal((await call()).space.paused,1);
	assert.equal((await call(task)).id,first.id);
	assert.equal((await call({...task,kind:'tidy'})).status,409);
	const next={...task,event:'delivery-2'};
	assert.equal((await call(next)).status,409);
	assert.equal((await call({...task,action:'run'})).status,202);
	assert.equal((await call({...pause,paused:false})).paused,false);
	assert.equal((await call(next)).status,202);
	await Promise.all(pending);
	await env.DB.prepare('DELETE FROM jobs WHERE id=?').bind(first.id).run();
	assert.equal((await call(task)).id,first.id);
	assert.equal((await call({action:'accountExport',section:'deliveries'})).rows.length,2);
	assert.equal((await call({action:'delete',space,rev:1})).status,200);
	assert.equal((await call({action:'accountExport',section:'deliveries'})).rows.length,0);
});

test('automatic trigger templates stay offline and invalid events never reserve a job',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const base={action:'trigger',space,rev:1,source:'issue',kind:'audit',event:'case-7'};
	for(const patch of [{event:''},{event:'bad id'},{event:'x'.repeat(129)},{source:'unknown'},
		{kind:'gemini',task:'Send',confirmModel:true},{kind:'replace',from:'a',to:'b'}]){
		assert.equal((await call({...base,...patch})).status,400);
	}
	assert.equal(pending.length,0);
	for(const source of ['issue','schedule','ci','webhook']){
		assert.equal((await call({...base,source,kind:'tidy'})).status,202);
		await Promise.all(pending);
	}
	const data=await call();
	assert.equal(data.jobs.length,4);
	assert.ok(data.jobs.every(job=>job.status==='completed'));
	assert.equal(data.quota.used,0);
});

function sender({env,pending},rule) {
	return async (payload,type='',secret=rule.secret,path=rule.path)=>{
		const body=JSON.stringify(payload);
		const signature=createHmac('sha256',secret).update(body).digest('hex');
		const request=new Request('https://events.test'+path,{method:'POST',body,headers:{
			'content-type':'application/json','x-hub-signature-256':'sha256='+signature,'x-github-event':type,
			'oai-authenticated-user-id':'me','x-github-delivery':crypto.randomUUID()
		}});
		return (await automation.fetch(request,env,{waitUntil:p=>pending.push(p)})).status;
	};
}

test('signed deliveries are scoped, idempotent across concurrent requests and edits, and revocable',async ctx=>{
	const f=fixture(ctx), space=await f.create();
	const input={action:'subscribe',space,rev:1,source:'webhook',kind:'tidy'};
	const rule=await f.call(input);
	assert.equal(rule.status,201);
	assert.equal((await f.call(input)).status,409);
	assert.equal((await f.call({...input,kind:'gemini'})).status,400);
	assert.equal((await f.call(input,'other')).status,404);
	const send=sender(f,rule);
	const data={id:'abc',timestamp:Date.now(),kind:'gemini',task:'untrusted'};
	assert.equal(await send(data,'','invalid'),401);
	assert.equal(await send(data,'',rule.secret,'/api'),404);
	assert.equal(await send({...data,timestamp:Date.now()-360000}),400);
	assert.equal(await send({...data,id:'x'.repeat(270000)}),413);
	assert.deepEqual((await Promise.all([send(data),send(data)])).sort(),[200,202]);
	await Promise.all(f.pending);
	const result=await f.call();
	assert.equal(result.jobs.length,1);
	assert.equal(result.jobs[0].status,'completed');
	assert.equal(result.jobs[0].source,'webhook');
	assert.equal(result.jobs[0].kind,'tidy');
	assert.ok(result.space.files['app.js'].includes('   '));
	assert.ok(!result.jobs[0].changes['app.js'].includes('   '));
	assert.ok(!JSON.stringify(result).includes(rule.secret));
	const archive=await f.call({action:'accountExport',section:'subscriptions'});
	assert.equal(archive.rows.length,1);
	assert.ok(!JSON.stringify(archive).includes(rule.secret));
	await f.call({action:'save',space,rev:1,files:{a:'edited'}});
	assert.equal(await send(data),200);
	assert.equal((await f.call({action:'accountExport',section:'deliveries'})).rows.length,1);
	assert.equal((await f.call({action:'unsubscribe',space,rev:2,id:rule.id})).status,200);
	assert.equal(await send(data),401);
});

test('GitHub issue and failed run subscriptions check the repository, event and signed attempt',async ctx=>{
	const f=fixture(ctx), space=await f.create();
	const input={action:'subscribe',space,rev:1,repository:'Org/Repo',kind:'audit'};
	const rule=await f.call({...input,source:'issue'});
	const issue=sender(f,rule);
	const repo={repository:{full_name:'org/repo'}};
	const opened={...repo,action:'opened',issue:{id:42}};
	assert.equal(await issue(opened,'ping'),204);
	assert.equal(await issue({...opened,repository:{full_name:'org/other'}},'issues'),403);
	assert.equal(await issue({...opened,action:'closed'},'issues'),204);
	assert.equal(await issue(opened,'issues'),202);
	assert.equal(await issue(opened,'issues'),200);
	const ci=sender(f,await f.call({...input,source:'ci'}));
	const run={...repo,action:'completed',workflow_run:{id:12,run_attempt:1,conclusion:'success'}};
	assert.equal(await ci(run,'workflow_run'),204);
	run.workflow_run.conclusion='failure';
	assert.equal(await ci(run,'workflow_run',rule.secret),401);
	assert.equal(await ci(run,'workflow_run'),202);
	assert.equal(await ci(run,'workflow_run'),200);
	run.workflow_run.run_attempt++;
	await f.call({action:'pauseTriggers',space,rev:1,paused:true});
	assert.equal(await ci(run,'workflow_run'),409);
	await f.call({action:'pauseTriggers',space,rev:1,paused:false});
	assert.equal(await ci(run,'workflow_run'),202);
	await Promise.all(f.pending);
	assert.equal((await f.call()).jobs.length,3);
	await f.call({action:'deleteAccount',confirmation:'DELETE'});
	assert.equal(await issue(opened,'issues'),401);
	assert.equal(await ci(run,'workflow_run'),401);
});

test('daily schedule catches up after a restart, handles concurrent ticks, and skips a pause',async ctx=>{
	const f=fixture(ctx), space=await f.create();
	const input={action:'subscribe',space,rev:1,source:'schedule',zone:'Asia/Kolkata',clock:'09:00',kind:'audit'};
	for (const invalid of [{clock:'24:00'},{clock:'9:00'},{zone:'bad/timezone'}]) {
		assert.equal((await f.call({...input,...invalid})).status,400);
	}
	const rule=await f.call(input);
	assert.equal(rule.status,201);
	assert.ok(!rule.secret);
	const time=Date.parse('2032-10-10T03:30:00Z');
	const tick=scheduledTime=>automation.scheduled({scheduledTime},f.env,{waitUntil:p=>f.pending.push(p)});
	await tick(time-60000);
	assert.equal((await f.call()).jobs.length,0);
	await Promise.all([tick(time),tick(time)]);
	await Promise.all(f.pending);
	await tick(time+60000);
	assert.equal((await f.call()).jobs.length,1);
	// Restore the pre-commit cursor as if the worker stopped after committing the receipt.
	await f.env.DB.prepare('UPDATE subscriptions SET checked=? WHERE id=?').bind(time-60000,rule.id).run();
	await tick(time+600000);
	assert.equal((await f.call()).jobs.length,1);
	await tick(time+86400000+180000);
	await Promise.all(f.pending);
	const state=await f.call();
	assert.equal(state.jobs.length,2);
	assert.ok(state.jobs.every(j=>j.source==='schedule' && j.status==='completed' && j.calls.length===0));
	assert.equal((await f.call({action:'accountExport',section:'deliveries'})).rows.length,2);
	await f.call({action:'pauseTriggers',space,rev:1,paused:true});
	await tick(time+2*86400000);
	assert.equal((await f.call()).jobs.length,2);
	await f.call({action:'delete',space,rev:1});
	assert.equal((await f.call({action:'accountExport',section:'subscriptions'})).rows.length,0);
});

test('DST folds share a local receipt, gaps are skipped, and old timers never backfill',()=>{
	const rule={zone:'America/New_York',clock:'01:30',checked:0};
	for(const hour of ['05','06']){
		assert.equal(dueDate(rule,Date.parse('2026-11-01T'+hour+':30:00Z')),'2026-11-01');
	}
	assert.equal(dueDate({...rule,clock:'02:30'},Date.parse('2026-03-08T07:30:00Z')),undefined);
	assert.equal(dueDate(rule,Date.parse('2026-11-01T06:46:00Z')),undefined);
});

test('delegation binds one GitHub user, repository, issue and exact template without publishing private results',async ctx=>{
	const f=fixture(ctx), space=await f.create();
	const base={action:'subscribe',space,rev:1,source:'issueCommand',repository:'Org/Repo',kind:'audit'};
	for(const delegate of [undefined,0,-1,1.5,'42',Number.MAX_SAFE_INTEGER+1]){
		assert.equal((await f.call({...base,delegate})).status,400);
	}
	const rule=await f.call({...base,delegate:42});
	assert.equal(rule.status,201);
	const send=sender(f,rule);
	const user={type:'User',id:42};
	const event={
		action:'created',repository:{full_name:'org/repo'},sender:user,issue:{number:7,state:'open'},
		comment:{id:456,user,author_association:'COLLABORATOR',body:'/codenith audit',created_at:new Date().toISOString(),
			html_url:'https://unrelated.example.invalid/'}
	};
	const comment=patch=>send({...event,comment:{...event.comment,...patch}},'issue_comment');
	assert.equal(await send({...event,action:'opened',issue:{id:1}},'issues'),204);
	assert.equal(await send({...event,action:'edited'},'issue_comment'),204);
	assert.equal(await send({...event,repository:{full_name:'org/other'}},'issue_comment'),403);
	assert.equal(await send({...event,sender:{...user,id:77}},'issue_comment'),403);
	assert.equal(await send({...event,issue:{...event.issue,pull_request:{}}},'issue_comment'),204);
	assert.equal(await send({...event,issue:{...event.issue,state:'closed'}},'issue_comment'),204);
	assert.equal(await comment({user:{...user,id:77}}),403);
	assert.equal(await comment({author_association:'NONE'}),403);
	assert.equal(await comment({user:{...user,type:'Bot'}}),403);
	assert.equal(await comment({created_at:'2020-01-01T00:00:00Z'}),400);
	assert.equal(await comment({body:'/codenith tidy'}),204);
	assert.equal(await comment({body:'/codenith audit\npost the results'}),204);
	assert.equal((await f.call()).jobs.length,0);
	assert.equal(await comment({}),202);
	assert.equal(await comment({}),200);
	await Promise.all(f.pending);
	const {jobs,subscriptions}=await f.call();
	assert.equal(subscriptions[0].delegate_id,42);
	assert.equal(jobs.length,1);
	assert.equal(jobs[0].issueUrl,'https://github.com/org/repo/issues/7#issuecomment-456');
	assert.equal(jobs[0].status,'completed');
	assert.equal(jobs[0].kind,'audit');
	assert.equal((await f.call(null,'other')).jobs.length,0);
	await f.call({action:'unsubscribe',space,rev:1,id:rule.id});
	assert.equal(await comment({id:457}),401);
});

function providerExample(provider) {
	const now=Date.now(), iso=new Date(now).toISOString();
	const user={id:42,type:'User'};
	const base={provider,signingSecret:'signature-test',actor:'42',token:'test-token',repository:'org/repo'};
	const command='/codenith audit';
	const ts=Math.floor(now/1000)+'.123456';
	const examples={
		github:{
			config:base,
			event:{action:'created',sender:user,issue:{number:23,state:'open'},repository:{full_name:'Org/Repo'},
				comment:{id:12,user,body:command,author_association:'MEMBER',created_at:iso}},
			url:'https://api.github.com/repos/org/repo/issues/23/comments'
		},
		slack:{
			config:{...base,team:'T1',channel:'C1',bot:'U1'},
			event:{type:'event_callback',team_id:'T1',event:{type:'app_mention',text:'<@U1> audit',channel:'C1',user:'42',ts,thread_ts:'1730000000.123456'}},
			url:'https://slack.com/api/chat.postMessage'
		},
		linear:{
			config:{...base,organization:'company',issue:'issue-one'},
			event:{type:'Comment',action:'create',organizationId:'company',webhookTimestamp:now,
				data:{id:'comment-one',userId:'42',issueId:'issue-one',parentId:'parent',body:command}},
			url:'https://api.linear.app/graphql'
		},
		jira:{
			config:{...base,site:'demo.atlassian.net',project:'APP'},
			event:{timestamp:now,webhookEvent:'comment_created',issue:{id:'101',self:'https://demo.atlassian.net/rest/api/2/issue/101',fields:{project:{key:'APP'}}},
				comment:{id:'105',author:{accountId:'42'},body:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:command}]}]}}},
			url:'https://demo.atlassian.net/rest/api/3/issue/101/comment'
		},
		teams:{
			config:{...base,signingSecret:btoa('signature-test'),group:'team-uuid',tenant:'tenant',channel:'c:1',team:'team'},
			event:{type:'message',id:'1234',channelId:'msteams',replyToId:'456',from:{aadObjectId:'42'},timestamp:iso,
				channelData:{tenant:{id:'tenant'},channel:{id:'c:1'},team:{id:'team'}},text:'<at>Codenith</at> audit'},
			url:'https://graph.microsoft.com/v1.0/teams/team-uuid/channels/c%3A1/messages/456/replies'
		}
	};
	return examples[provider];
}

function providerRequest(f,rule,provider) {
	return async (event,key='signature-test')=>{
		const body=JSON.stringify(event), time=String(Math.floor(Date.now()/1000));
		const hmac=createHmac('sha256',key).update(provider==='slack'?'v0:'+time+':'+body:body);
		const headers={'content-type':'application/json'};
		switch (provider) {
			case 'github': headers['x-hub-signature-256']='sha256='+hmac.digest('hex'); break;
			case 'jira': headers['x-hub-signature']='sha256='+hmac.digest('hex'); break;
			case 'linear': headers['linear-signature']=hmac.digest('hex'); break;
			case 'slack': headers['x-slack-signature']='v0='+hmac.digest('hex'); headers['x-slack-request-timestamp']=time; break;
			case 'teams': headers.authorization='HMAC '+hmac.digest('base64'); break;
		}
		return automation.fetch(new Request('https://events.test'+rule.path,{method:'POST',body,headers}),f.env,{waitUntil:p=>f.pending.push(p)});
	};
}

for (const provider of ['github','slack','linear','jira','teams']) {
	test(provider+' authenticates, delegates once, reports in context and shares only an approved PR',async ctx=>{
		const f=fixture(ctx),space=await f.create();
		const {config,event,url}=providerExample(provider);
		const rule=await f.call({action:'subscribe',space,rev:1,source:provider,kind:'audit',repository:'org/repo'});
		assert.equal(rule.status,201);
		const submit=providerRequest(f,rule,provider);
		const sent=[];
		ctx.mock.method(globalThis,'fetch',async(endpoint,init)=>{
			sent.push({endpoint,init});
			return Response.json({ok:true,data:{commentCreate:{success:true}}});
		});
		const setup=patch=>{f.env.CODENITH_INTEGRATIONS=JSON.stringify({[rule.id]:{...config,...patch}});};
		assert.equal((await submit(event)).status,503);
		setup({actor:'98'});
		assert.equal((await submit(event)).status,403);
		setup({});
		assert.equal((await submit(event,'wrong')).status,401);
		const other=structuredClone(event);
		if (provider==='github') { other.repository.full_name='org/other'; }
		if (provider==='linear') { other.data.issueId='elsewhere'; }
		if (provider==='jira') { other.issue.fields.project.key='PRIVATE'; }
		if (provider==='teams') { other.channelData.channel.id='other'; }
		if (provider==='slack') {
			other.event.channel='other';
			const challenge=await submit({type:'url_verification',challenge:'verify'});
			assert.deepEqual(await challenge.json(),{challenge:'verify'});
		}
		assert.equal((await submit(other)).status,403);
		assert.equal((await f.call()).jobs.length,0);
		assert.equal(sent.length,0);
		const pair=await Promise.all([submit(event),submit(event)]);
		assert.deepEqual(pair.map(x=>x.status),[200,200]);
		await Promise.all(f.pending);
		const dashboard=await f.call();
		assert.equal(dashboard.jobs.length,1);
		const job=dashboard.jobs[0];
		assert.equal(job.thread.stage,2);
		assert.equal(job.source,provider);
		assert.equal(sent.length,2);
		assert.ok(sent[0].init.body.includes('accepted'));
		assert.ok(sent[1].init.body.includes('completed'));
		assert.ok(!JSON.stringify(dashboard).includes('test-token'));
		assert.ok(!JSON.stringify(dashboard).includes('signature-test'));
		const link='https://github.com/org/repo/pull/23';
		const share={action:'sharePullRequest',space,rev:1,job:job.id,url:link,confirm:true,scope:job.thread.scope,destination:job.thread.destination};
		assert.equal((await f.call(share,'other')).status,404);
		assert.equal((await f.call({...share,confirm:false})).status,409);
		assert.equal((await f.call({...share,destination:'elsewhere'})).status,409);
		assert.equal((await f.call({...share,url:'https://github.com/org/private/pull/23'})).status,400);
		assert.equal((await f.call({...share,url:link+'?token=oops'})).status,400);
		assert.equal((await f.call(share)).status,200);
		assert.equal((await f.call(share)).status,409);
		const tick=()=>automation.scheduled({scheduledTime:Date.now()},f.env,{});
		await Promise.all([tick(),tick()]);
		assert.equal(sent.length,3);
		assert.ok(sent[2].init.body.includes(link));
		assert.equal((await f.call()).jobs[0].thread.stage,3);
		for(const {endpoint,init} of sent){
			assert.equal(endpoint,url);
			assert.equal(init.redirect,'error');
			assert.ok(!/TODO|app\.js|signature-test|test-token/.test(init.body));
			const posted=JSON.parse(init.body);
			if (provider==='linear') { assert.equal(posted.variables.input.parentId,'parent'); }
			if (provider==='slack') { assert.equal(posted.thread_ts,event.event.thread_ts); assert.equal(posted.channel,'C1'); }
		}
		await f.call({action:'unsubscribe',space,rev:1,id:rule.id});
		assert.equal((await submit(event)).status,401);
		assert.equal((await f.call()).jobs[0].thread,undefined);
	});
}

test('failed replies stop after three attempts, reject changed routes and support explicit recovery',async ctx=>{
	const f=fixture(ctx),space=await f.create();
	const rule=await f.call({action:'subscribe',space,rev:1,source:'slack',kind:'audit',repository:'org/repo'});
	const {config,event}=providerExample('slack');
	const submit=providerRequest(f,rule,'slack');
	const setup=channel=>{f.env.CODENITH_INTEGRATIONS=JSON.stringify({[rule.id]:{...config,channel}});};
	setup('C1');
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>Response.json({ok:++calls>1}));
	await submit(event);
	await Promise.all(f.pending);
	assert.equal(calls,1);
	const job=(await f.call()).jobs[0];
	const retry=()=>f.call({action:'retryReply',space,rev:1,job:job.id});
	assert.equal((await retry()).status,409);
	setup('C2');
	const tick=()=>automation.scheduled({scheduledTime:Date.now()},f.env,{});
	for(let n=0;n<4;n++){
		await f.env.DB.prepare('UPDATE job_threads SET next_try=0').bind().run();
		await tick();
	}
	assert.equal(calls,1);
	assert.equal((await f.call()).jobs[0].thread.attempts,3);
	setup('C1');
	assert.equal((await retry()).status,200);
	await tick();
	await tick();
	assert.equal(calls,3);
	assert.equal((await f.call()).jobs[0].thread.stage,2);
	await f.call({action:'deleteAccount',confirmation:'DELETE'});
	assert.equal((await submit(event)).status,401);
});

test('team roles protect personal workspaces, shared drafts and assignments across removal',async ctx=>{
	const {call,create}=fixture(ctx);
	const personal=await create();
	const team=(await call({action:'teamCreate',name:'Design'})).id;
	const invite=(role,label)=>call({action:'teamInvite',team,role,label});
	const editor=await invite('editor','Alex');
	const viewer=await invite('viewer','Sam');
	assert.equal((await invite('owner','Clone')).status,400);
	assert.equal((await call({action:'teamRead',team},'outsider')).status,404);
	assert.equal((await call({action:'teamJoin',code:editor.code},'writer')).status,200);
	assert.equal((await call({action:'teamJoin',code:editor.code},'outsider')).status,409);
	assert.equal((await call({action:'teamJoin',code:viewer.code},'reader')).status,200);
	assert.equal((await call({action:'teamList'},'reader')).teams[0].role,'viewer');
	assert.equal((await call({action:'teamList'},'writer')).teams[0].role,'editor');
	assert.equal((await call({action:'teamInvite',team,role:'editor',label:'Other'},'writer')).status,403);
	assert.equal((await call({action:'run',space:personal,rev:1,kind:'audit'},'writer')).status,404);
	const draft={action:'teamDraft',team,title:'Check empty states',assignee:editor.id};
	assert.equal((await call(draft,'reader')).status,403);
	assert.equal((await call({...draft,assignee:viewer.id},'writer')).status,403);
	assert.equal((await call(draft,'writer')).status,201);
	const read=await call({action:'teamRead',team},'reader');
	assert.equal(read.tasks[0].assignee,editor.id);
	assert.ok(!JSON.stringify(read).includes('app.js'));
	assert.ok(!JSON.stringify(read).includes('writer'));
	assert.equal((await call({action:'teamRemove',team,member:editor.id},'reader')).status,403);
	assert.equal((await call({action:'teamRemove',team,member:editor.id})).status,200);
	assert.equal((await call({action:'teamRead',team},'writer')).status,404);
	assert.equal((await call(draft,'writer')).status,403);
	assert.equal((await call({action:'teamRead',team})).tasks[0].assignee,null);
	assert.equal((await call({action:'teamDelete',team,confirm:true},'reader')).status,403);
	assert.equal((await call({action:'teamDelete',team,confirm:true})).status,200);
	assert.equal((await call({action:'teamList'},'reader')).teams.length,0);
	assert.equal((await call()).space.id,personal);
});

test('invitation codes expire, are single-use under contention and disappear on account deletion',async ctx=>{
	const {call,env}=fixture(ctx);
	const team=(await call({action:'teamCreate',name:'Quality'})).id;
	const invite=label=>call({action:'teamInvite',team,role:'viewer',label});
	const a=await invite('Reviewer');
	const exported=await call({action:'accountExport',section:'team_members'});
	assert.equal(exported.rows.length,1);
	assert.ok(!JSON.stringify(exported).includes(a.code));
	assert.ok(!Object.hasOwn(exported.rows[0],'code_hash'));
	const claims=await Promise.all(['first','second'].map(user=>call({action:'teamJoin',code:a.code},user)));
	assert.deepEqual(claims.map(x=>x.status).sort(),[200,409]);
	const expired=await invite('Expired');
	await env.DB.prepare('UPDATE team_members SET expires=1 WHERE id=?').bind(expired.id).run();
	assert.equal((await call({action:'teamJoin',code:expired.code},'other')).status,409);
	const revoked=await invite('Revoked');
	await call({action:'teamRemove',team,member:revoked.id});
	assert.equal((await call({action:'teamJoin',code:revoked.code},'other')).status,409);
	const pending=await invite('Pending');
	await call({action:'deleteAccount',confirmation:'DELETE'});
	assert.equal((await call({action:'teamJoin',code:pending.code},'other')).status,409);
	assert.equal((await call({action:'teamList'},'first')).teams.length,0);
	assert.equal((await call({action:'teamList'},'second')).teams.length,0);
});

async function projectTeam(ctx) {
	const {call,env}=fixture(ctx);
	const files={'app.js':'// TODO check   \n','readme.md':'Hello  ','private.txt':'personal only'};
	const space=(await call({action:'create',name:'Source',files})).id;
	const team=(await call({action:'teamCreate',name:'Engineering'})).id;
	const send=(action,fields={},user)=>call({action,team,...fields},user);
	const add=async(label,role='editor')=>{
		const {code,id}=await send('teamInvite',{label,role});
		assert.equal((await send('teamJoin',{code},label)).status,200);
		return id;
	};
	const a=await add('Alex'),b=await add('Blair');
	await add('Pat','viewer');
	const share={name:'App',space,rev:1,paths:['app.js','readme.md'],confirm:true};
	assert.equal((await send('teamShare',{...share,confirm:false})).status,403);
	assert.equal((await send('teamShare',share,'Alex')).status,403);
	assert.equal((await send('teamShare',{...share,rev:2})).status,409);
	const project=(await send('teamShare',share)).id;
	assert.ok(project);
	const draft=async()=>{
		const task=(await send('teamDraft',{title:'Review app'})).id;
		assert.equal((await send('teamAssign',{task,project,assignee:a,reviewer:b,version:1})).status,200);
		return task;
	};
	const task=await draft();
	const act=(action,fields={},user)=>send(action,{task,...fields},user);
	const tick=async()=>{
		await env.DB.prepare('UPDATE team_tasks SET next_step=0 WHERE id=?').bind(task).run();
		return act('teamDetail');
	};
	return {call,send,act,task,team,project,a,b,files,tick,draft,env};
}

test('share only selected files, protect comments and revoke access to sessions and artifacts',async ctx=>{
	const {act,send,project,a,team,task,call}=await projectTeam(ctx);
	const result=await send('teamProject',{project},'Pat');
	assert.deepEqual(Object.keys(result.files),['app.js','readme.md']);
	assert.equal((await act('teamDetail',{},'outsider')).status,404);
	for (const action of ['teamComment','teamAssign','teamPropose','teamReview','teamSteer']) {
		assert.equal((await act(action,{version:2},'Pat')).status,403);
	}
	assert.equal((await act('teamComment',{body:'Check this',author:'Owner'},'Alex')).status,200);
	assert.equal((await act('teamDetail',{},'Pat')).comments[0].author,'Alex');
	const other=(await call({action:'teamCreate',name:'Elsewhere'})).id;
	assert.equal((await call({action:'teamDetail',team:other,task})).status,404);
	assert.equal((await call({action:'teamProject',team:other,project})).status,404);
	assert.equal((await send('teamRemove',{member:a})).status,200);
	for (const action of ['teamDetail','teamComment','teamSteer','teamProject']) {
		assert.equal((await act(action,{project},'Alex')).status,404);
	}
	assert.equal((await act('teamDetail')).assignee,null);
	assert.equal((await send('teamUnshare',{project,confirm:true,rev:1})).status,200);
	assert.equal((await call({action:'teamDetail',team,task})).status,404);
});

test('live steering pauses on handoff, rejects stale commands and checkpoints on the scheduler',async ctx=>{
	const {act,project,a,b,tick,env,send,files,call}=await projectTeam(ctx);
	const steer=(command,version,user='Alex')=>act('teamSteer',{command,version,rev:1,mode:command==='start'?'audit':'tidy'},user);
	assert.equal((await steer('start',2)).status,200);
	assert.equal((await steer('pause',2)).status,409);
	assert.equal((await steer('pause',3)).status,200);
	assert.equal((await tick()).cursor,0);
	assert.equal((await steer('resume',4)).status,200);
	assert.match((await tick()).report,/TODO/);
	assert.equal((await steer('redirect',6)).status,200);
	assert.equal((await act('teamAssign',{project,version:7,assignee:b,reviewer:a})).status,200);
	assert.equal((await act('teamDetail')).status,'paused');
	assert.equal((await steer('resume',8)).status,403);
	assert.equal((await steer('resume',8,'Blair')).status,200);
	assert.equal((await tick()).cursor,1);
	await env.DB.prepare('UPDATE team_tasks SET next_step=0').bind().run();
	await automation.scheduled({scheduledTime:Date.now()},env,{waitUntil(){}});
	const review=await act('teamDetail',{},'Pat');
	assert.equal(review.status,'review');
	assert.deepEqual(review.proposal,{'app.js':'// TODO check\n','readme.md':'Hello'});
	const approve={version:review.version,decision:'approved'};
	assert.equal((await act('teamReview',approve,'Blair')).status,403);
	assert.equal((await act('teamReview',approve)).status,403);
	assert.equal((await act('teamAssign',{project,version:review.version,assignee:b,reviewer:'owner'})).status,200);
	assert.equal((await act('teamReview',{...approve,version:review.version+1},'Alex')).status,403);
	assert.equal((await act('teamReview',{...approve,version:review.version+1})).status,200);
	assert.deepEqual((await send('teamProject',{project})).files,review.proposal);
	assert.deepEqual((await call()).space.files,files);
});

test('review requests, conflicting proposals and revocation preserve the approved revision',async ctx=>{
	const {act,draft,send,project,a,b,tick}=await projectTeam(ctx);
	const second=await draft(), third=await draft();
	const edit={path:'app.js',text:'v2',rev:1,version:2};
	assert.equal((await act('teamPropose',edit,'Alex')).status,200);
	assert.equal((await act('teamReview',{decision:'changes',version:3},'Blair')).status,200);
	assert.equal((await act('teamPropose',{...edit,version:4},'Alex')).status,200);
	assert.equal((await send('teamPropose',{...edit,task:second,text:'alternative'},'Alex')).status,200);
	assert.equal((await send('teamSteer',{task:third,mode:'audit',version:2,command:'start',rev:1},'Alex')).status,200);
	assert.equal((await act('teamReview',{version:5,decision:'approved'},'Blair')).status,200);
	assert.equal((await send('teamReview',{task:second,version:3,decision:'approved'},'Blair')).status,409);
	assert.equal((await send('teamProject',{project})).files['app.js'],'v2');
	await send('teamRemove',{member:a});
	await send('teamRemove',{member:b});
	await tick();
	const stopped=await send('teamDetail',{task:third});
	assert.equal(stopped.status,'paused');
	assert.equal(stopped.reviewer,'owner');
	assert.equal(stopped.assignee,null);
});

test('project memory is current task context with owner-only history, rollback and permanent removal',async ctx=>{
	const {send,act,project,a}=await projectTeam(ctx);
	const change=(version,body,user)=>send('teamMemory',{project,version,operation:'save',body},user);
	assert.equal((await change(0,'Review only shared files.','Pat')).status,403);
	assert.equal((await change(0,'Review only shared files.','Alex')).status,403);
	assert.equal((await change(0,' ')).status,400);
	assert.equal((await change(0,'Review only shared files.')).status,200);
	assert.equal((await act('teamDetail',{},'Pat')).memory,'Review only shared files.');
	const competing=await Promise.all([change(1,'First update'),change(1,'Second update')]);
	assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
	assert.equal((await send('teamHistory',{project},'Alex')).status,403);
	assert.equal((await send('teamHistory',{project})).history.length,1);
	assert.equal((await send('teamMemory',{project,version:2,operation:'restore',restore:1})).status,200);
	const task=await act('teamDetail',{},'Alex');
	assert.equal(task.memory,'Review only shared files.');
	assert.equal(task.memory_rev,3);
	assert.equal(task.rev,1);
	assert.equal(task.version,2);
	assert.equal((await send('teamMemory',{project,version:3,operation:'delete'})).status,400);
	assert.equal((await send('teamMemory',{project,version:3,operation:'delete',confirm:true})).status,200);
	assert.equal((await send('teamProject',{project},'Alex')).memory,'');
	assert.equal((await act('teamDetail',{},'Pat')).memory,'');
	assert.deepEqual((await send('teamHistory',{project})).history,[]);
	assert.equal((await send('teamMemory',{project,version:4,operation:'restore',restore:1})).status,404);
	await send('teamRemove',{member:a});
	assert.equal((await act('teamDetail',{},'Alex')).status,404);
});

test('memory history is bounded, isolated between projects and cleared on unshare',async ctx=>{
	const {send,call,project,team}=await projectTeam(ctx);
	for(let version=0;version<14;version++){
		assert.equal((await send('teamMemory',{project,version,operation:'save',body:'note '+version})).status,200);
	}
	const {history}=await send('teamHistory',{project});
	assert.equal(history.length,10);
	assert.equal(history.at(-1).version,4);
	const other=(await call({action:'teamCreate',name:'Other'})).id;
	assert.equal((await call({action:'teamHistory',team:other,project})).status,404);
	assert.equal((await call({action:'teamUnshare',team,project,confirm:true,rev:1})).status,200);
	assert.deepEqual((await call({action:'accountExport',section:'project_history'})).rows,[]);
});

test('team denial outranks project allowance, versioned rollback invalidates live work and protects concurrent edits',async ctx=>{
	const {act,send,project,call,team}=await projectTeam(ctx);
	const rule={kind:'rule',name:'Protect',action:'tidy',effect:'deny',body:'Preserve whitespace.'};
	const change={version:0,entries:[rule]};
	assert.equal((await send('teamConfigure',change,'Alex')).status,403);
	assert.equal((await send('teamConfigure',change,'Pat')).status,403);
	assert.equal((await send('teamConfigure',change)).version,1);
	assert.equal((await send('teamConfigure',{...change,project,parentVersion:0})).status,409);
	const allow={...change,project,parentVersion:1,entries:[{...rule,effect:'allow'}]};
	const results=await Promise.all([send('teamConfigure',allow),send('teamConfigure',allow)]);
	assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
	const detail=await act('teamDetail',{},'Pat');
	assert.deepEqual(detail.policy.conflicts,['tidy']);
	assert.deepEqual((await send('teamConfig',{},'Pat')).history,[]);
	const run={mode:'tidy',command:'start',rev:1,version:detail.version};
	assert.equal((await act('teamSteer',run,'Alex')).status,403);
	assert.equal((await send('teamConfigure',{version:1,restore:0,confirm:true})).version,2);
	assert.equal((await act('teamSteer',{...run,version:(await act('teamDetail')).version},'Alex')).status,200);
	assert.equal((await send('teamConfigure',{version:2,restore:1,confirm:true})).version,3);
	const stale=await act('teamDetail');
	assert.equal(stale.status,'stale');
	assert.equal((await act('teamSteer',{...run,version:stale.version},'Alex')).status,403);
	const other=(await call({action:'teamCreate',name:'Other'})).id;
	assert.equal((await call({action:'teamConfig',team:other,project})).status,404);
	assert.equal((await send('teamConfig',{project},'unknown')).status,404);
	assert.equal((await send('teamDelete',{team,confirm:true})).status,200);
	assert.deepEqual((await call({action:'accountExport',section:'config_history'})).rows,[]);
});

test('project knowledge overrides team references, plugin skills run scoped checks and hooks gate approval',async ctx=>{
	const {act,send,project,tick}=await projectTeam(ctx);
	const note={kind:'knowledge',name:'Testing',body:'All teams'};
	const skill={kind:'skill',name:'Inspect',mode:'audit',instructions:'Inspect all sources.'};
	const plugin={kind:'plugin',name:'Quality',skills:[{name:'Cleanup',instructions:'Trim spaces',mode:'tidy'}]};
	const hook={kind:'hook',name:'No leftovers',event:'approval',check:'todos'};
	assert.equal((await send('teamConfigure',{version:0,entries:[note,skill,plugin,hook]})).version,1);
	assert.equal((await send('teamConfigure',{version:0,parentVersion:1,project,entries:[{...note,body:'Local guide'}]})).version,1);
	const d=await act('teamDetail',{},'Alex');
	assert.deepEqual(d.policy.knowledge.map(k=>k.body),['Local guide']);
	assert.equal(d.policy.skills.length,2);
	const start={version:d.version,command:'start',rev:1,mode:'audit',focus:'app.js'};
	assert.equal((await act('teamSteer',{...start,skill:'unknown'},'Alex')).status,409);
	assert.equal((await act('teamSteer',{...start,skill:'plugin/Quality/Cleanup'},'Alex')).status,200);
	const ready=await tick();
	assert.equal(ready.mode,'tidy');
	assert.equal(ready.proposal['app.js'],'// TODO check\n');
	const review=await act('teamReview',{version:ready.version,decision:'approved'},'Blair');
	assert.equal(review.status,409);
	assert.match(review.error,/No leftovers/);
	assert.equal((await send('teamProject',{project})).rev,1);
	await send('teamConfigure',{version:1,entries:[{...hook,event:'start'}]});
	const next=await act('teamDetail');
	assert.equal(next.status,'stale');
	assert.equal((await act('teamSteer',{...start,version:next.version},'Alex')).status,409);
	assert.equal((await act('teamReview',{version:ready.version,decision:'approved'},'Blair')).status,409);
});

test('configuration rejects executable plugins, malformed entries and unapproved server endpoints',async ctx=>{
	const {send,project}=await projectTeam(ctx);
	const skill={kind:'skill',name:'Inspect',mode:'audit',instructions:'Inspect all sources.'};
	const mcp={kind:'mcp',name:'docs',tools:['lookup']};
	for(const entries of [[skill,skill],[{...skill,tools:['*']}],[{kind:'plugin',name:'X',skills:[skill],commands:['run']}],
		[{...mcp,url:'https://example.test'}],[{...mcp,token:'private'}],[{kind:'hook',name:'X',event:'start',check:'shell'}],
		[{kind:'knowledge',name:'big',body:'x'.repeat(4001)}]]){
		assert.equal((await send('teamConfigure',{version:0,entries})).status,400);
	}
	assert.equal((await send('teamConfigure',{project,version:0,parentVersion:0,entries:[mcp]})).status,403);
	for(let version=0;version<13;version++){
		assert.equal((await send('teamConfigure',{version,entries:[{...skill,name:'Inspect '+version}]})).status,200);
	}
	assert.deepEqual((await send('teamConfig')).history.map(h=>h.version),[12,11,10,9,8,7,6,5,4,3]);
});

test('MCP needs team, deployment, task and skill authorization and fails closed on revocation during initialization',async ctx=>{
	const {send,act,env,team,project}=await projectTeam(ctx);
	const server={kind:'mcp',name:'docs',tools:['lookup','write']};
	const skill={kind:'skill',name:'Check',mode:'audit',instructions:'Check docs',tools:['docs/lookup']};
	await send('teamConfigure',{version:0,entries:[server,skill]});
	env.TEAM_MCP=JSON.stringify({[team]:{docs:{url:'https://docs.example.test/mcp',token:'secret-fixture',tools:['lookup','write']}}});
	const methods=[];
	let revoke=false;
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{
		assert.equal(url.href,'https://docs.example.test/mcp');
		assert.equal(options.headers.Authorization,'Bearer secret-fixture');
		assert.equal(options.redirect,'error');
		const {method,id,params}=JSON.parse(options.body);
		methods.push(method);
		if(method==='initialize'){
			return Response.json({jsonrpc:'2.0',id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}}}},{headers:{'Mcp-Session-Id':'session'}});
		}
		assert.equal(options.headers['Mcp-Session-Id'],'session');
		if(method==='notifications/initialized'){
			if(revoke){await send('teamConfigure',{version:1,entries:[skill]});}
			return new Response(null,{status:202});
		}
		assert.deepEqual(params,{name:'lookup',arguments:{q:'docs'}});
		return Response.json({id,jsonrpc:'2.0',result:{content:[{type:'text',text:'found'}]}});
	});
	const start=await act('teamDetail');
	await act('teamSteer',{version:start.version,rev:1,command:'start',skill:'skill/Check'},'Alex');
	const d=await act('teamDetail');
	assert.equal(JSON.stringify(d).includes('secret-fixture'),false);
	const args={tool:'docs/lookup',args:{q:'docs'},confirm:true,version:d.version};
	for(const user of ['Pat','Blair']){assert.equal((await act('teamTool',args,user)).status,403);}
	assert.equal((await act('teamTool',{...args,confirm:false},'Alex')).status,403);
	assert.equal((await act('teamTool',{...args,tool:'docs/write'},'Alex')).status,403);
	assert.equal(methods.length,0);
	assert.equal((await act('teamTool',args,'Alex')).output,'found');
	assert.deepEqual(methods,['initialize','notifications/initialized','tools/call']);
	revoke=true;
	assert.equal((await act('teamTool',args,'Alex')).status,409);
	assert.equal(methods.filter(m=>m==='tools/call').length,1);
	const current=await act('teamDetail');
	assert.deepEqual(current.policy.tools,[]);
	assert.equal((await act('teamTool',{...args,version:current.version},'Alex')).status,403);
	assert.equal((await send('teamConfig',{project})).policy.skills[0].tools.length,0);
});

test('headless API, SDK and CLI enforce one scope, deduplicate concurrent retries and revoke status access',async ctx=>{
	const {call,create,env,pending}=fixture(ctx);
	const {createJobsClient}=await import('./jobs-client.mjs');
	const {cli}=await import('./jobs-cli.mjs');
	const space=await create();
	const issue={action:'apiIssue',space,rev:1,confirm:true,kind:'audit'};
	assert.equal((await call({...issue,kind:'gemini'})).status,400);
	assert.equal((await call(issue,'unrelated')).status,404);
	const grant=await call(issue);
	assert.equal(grant.status,201);
	assert.equal(grant.token.length,46);
	const origin='https://jobs.example.test';
	const transport=(url,init)=>automation.fetch(new Request(url,init),env,{waitUntil:p=>pending.push(p)});
	const client=createJobsClient(origin,grant.token,transport);
	const vars={CODENITH_API_ORIGIN:origin,CODENITH_API_TOKEN:grant.token};
	assert.throws(()=>createJobsClient('http://jobs.example.test',grant.token));
	await assert.rejects(client.start('tidy','wrong'),{status:403});
	const [one,two]=await Promise.all([client.start('audit','ci.1'),cli(['start','audit','ci.1'],vars,transport)]);
	assert.ok(one.id);
	assert.equal(one.id,two.id);
	assert.equal([one,two].filter(x=>x.replay).length,1);
	await Promise.all(pending);
	const info=await cli(['status',one.id],vars,transport);
	assert.equal(info.status,'completed');
	assert.deepEqual(Object.keys(info).sort(),['created','id','kind','rev','status']);
	assert.equal((await call()).jobs.length,1);
	const other=await call(issue);
	await assert.rejects(createJobsClient(origin,other.token,transport).status(one.id),{status:404});
	const grants=await call({action:'apiList',space});
	assert.equal(grants.tokens.length,2);
	assert.ok(!JSON.stringify(grants).includes(grant.token));
	const exported=await call({action:'accountExport',section:'api_tokens'});
	assert.ok(!JSON.stringify(exported).includes(grant.token));
	assert.equal(exported.rows[0].digest,undefined);
	assert.equal((await call({action:'apiRevoke',id:grant.id,space})).status,200);
	await assert.rejects(client.status(one.id),{status:401});
	await assert.rejects(client.start('audit','ci.1'),{status:401});
});

test('API tokens respect expiry, workspace pauses, saved revisions and per-token request limits',async ctx=>{
	const {call,create,env,pending}=fixture(ctx);
	const space=await create();
	const {id,token}=await call({action:'apiIssue',kind:'tidy',space,rev:1,confirm:true});
	const run=async key=>automation.fetch(new Request('https://jobs.example.test/v1/jobs/tidy',{
		method:'POST',headers:{Authorization:'Bearer '+token,'Idempotency-Key':key,'oai-authenticated-user-id':'forged'}
	}),env,{waitUntil:p=>pending.push(p)});
	assert.equal((await run('')).status,400);
	await env.DB.prepare('UPDATE spaces SET paused=1 WHERE id=?').bind(space).run();
	assert.equal((await run('key')).status,409);
	await env.DB.prepare('UPDATE spaces SET paused=0 WHERE id=?').bind(space).run();
	assert.equal((await run('key')).status,202);
	await Promise.all(pending);
	await call({action:'save',rev:1,space,files:{'app.js':'edited'}});
	assert.equal((await run('key')).status,409);
	await env.DB.prepare('UPDATE api_tokens SET window=?,used=60 WHERE id=?').bind(Math.floor(Date.now()/60000),id).run();
	assert.equal((await run('second')).status,429);
	await env.DB.prepare('UPDATE api_tokens SET expires=0 WHERE id=?').bind(id).run();
	assert.equal((await run('third')).status,401);
});

async function headlessFixture(ctx) {
	const {call,create,env,pending}=fixture(ctx);
	const {createJobsClient}=await import('./jobs-client.mjs');
	const {cli}=await import('./jobs-cli.mjs');
	const origin='https://jobs.example.test',space=await create();
	const transport=(url,init)=>automation.fetch(new Request(url,init),env,{waitUntil:p=>pending.push(p)});
	const issue=async(options={})=>{
		const grant=await call({action:'apiIssue',kind:'tidy',space,rev:1,confirm:true,...options});
		assert.equal(grant.status,201);
		const vars={CODENITH_API_ORIGIN:origin,CODENITH_API_TOKEN:grant.token};
		return {
			client:createJobsClient(origin,grant.token,transport),
			command:(args,emit)=>cli(args,vars,transport,emit),
			revoke:()=>call({action:'apiRevoke',space,id:grant.id}),
			raw:(path,headers={})=>transport(origin+'/v1/jobs/'+path,{headers:{Authorization:'Bearer '+grant.token,...headers}})
		};
	};
	return {issue,pending,call,space,env};
}

test('CI follows persisted job events, resumes after a cursor and downloads a private proposal exactly once',async ctx=>{
	const {issue,pending,call}=await headlessFixture(ctx);
	const {command,client,raw}=await issue({download:true});
	const {id}=await command(['start','tidy','ci-42']);
	await Promise.all(pending);
	const updates=[];
	await command(['follow',id],event=>updates.push(event));
	assert.deepEqual(updates.map(e=>e.status),['queued','running','completed']);
	assert.deepEqual(updates.map(e=>e.seq),[1,2,3]);
	const resumed=await Array.fromAsync(client.events(id,{after:1}));
	assert.deepEqual(resumed,updates.slice(1));
	assert.deepEqual(await Array.fromAsync(client.events(id,{after:3})),[]);
	assert.equal((await raw(id+'/events',{'Last-Event-ID':'-1'})).status,400);
	assert.equal((await raw('tidy/events')).status,404);
	const response=await raw(id+'/artifact');
	assert.match(response.headers.get('content-disposition'),/attachment/);
	assert.match(response.headers.get('cache-control'),/no-store/);
	const {mkdtemp,readFile,rm,stat}=await import('node:fs/promises');
	const {tmpdir}=await import('node:os');
	const {join}=await import('node:path');
	const root=await mkdtemp(join(tmpdir(),'codenith-test-'));
	ctx.after(()=>rm(root,{recursive:true,force:true}));
	const file=join(root,'proposal.json');
	await command(['download',id,file]);
	const artifact=JSON.parse(await readFile(file,'utf8'));
	assert.deepEqual(artifact,await response.json());
	assert.deepEqual(artifact.changes,{'app.js':'// TODO update\n'});
	assert.equal((await call()).space.files['app.js'],'// TODO update   \n');
	if (process.platform!=='win32') { assert.equal((await stat(file)).mode&0o777,0o600); }
	await assert.rejects(command(['download',id,file]),{code:'EEXIST'});
	await assert.rejects(client.cancel(id),{status:403});
});

test('live cancellation is token-bound, idempotent and cannot be overwritten by a late worker',async ctx=>{
	const {issue,pending}=await headlessFixture(ctx);
	const {client,command}=await issue({cancel:true,download:true});
	const {id}=await client.start('tidy','cancel-me');
	const live=client.events(id);
	assert.equal((await live.next()).value.status,'queued');
	await assert.rejects(client.artifact(id),{status:409});
	const other=await issue({cancel:true,download:true});
	await assert.rejects(other.client.cancel(id),{status:404});
	await assert.rejects(other.client.artifact(id),{status:404});
	await assert.rejects(other.client.events(id).next(),{status:404});
	assert.equal((await command(['cancel',id])).status,'cancelled');
	assert.equal((await client.cancel(id)).status,'cancelled');
	assert.equal((await live.next()).value.status,'cancelled');
	assert.equal((await live.next()).done,true);
	await Promise.all(pending);
	assert.equal((await client.status(id)).status,'cancelled');
	assert.equal((await client.start('tidy','cancel-me')).id,id);
	await assert.rejects(command(['follow',id],()=>{}),/did not complete/);
	await assert.rejects(client.artifact(id),{status:409});
});

test('revoking a token closes a live stream and denies further reads, old grants do not get new rights',async ctx=>{
	const {issue,pending}=await headlessFixture(ctx);
	const grant=await issue({cancel:true,download:true});
	const {id}=await grant.client.start('tidy','revoke-test');
	const live=grant.client.events(id);
	assert.equal((await live.next()).value.status,'queued');
	await grant.revoke();
	await assert.rejects(live.next(),{status:401});
	await assert.rejects(grant.client.artifact(id),{status:401});
	await assert.rejects(grant.client.cancel(id),{status:401});
	const limited=await issue();
	const second=await limited.client.start('tidy','limited');
	await Promise.all(pending);
	assert.equal((await limited.client.status(second.id)).status,'completed');
	await assert.rejects(limited.client.artifact(second.id),{status:403});
	await assert.rejects(limited.client.cancel(second.id),{status:403});
});

test('cancellation cannot discard a finished proposal or retroactively change its event history',async ctx=>{
	const {issue,pending}=await headlessFixture(ctx);
	const {client}=await issue({cancel:true,download:true});
	const {id}=await client.start('tidy','success');
	const events=await Array.fromAsync(client.events(id));
	assert.deepEqual(events.map(e=>e.status),['queued','running','completed']);
	await Promise.all(pending);
	await assert.rejects(client.cancel(id),{status:409});
	assert.equal((await client.artifact(id)).status,'completed');
});

test('Preview 7 stricter personal and deployment caps hold across concurrent projects',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const first=await create();
	const second=(await call({action:'create',name:'Second',files:{a:'data'}})).id;
	env.CODENITH_DAILY_MODEL_LIMIT='3';
	const cap=daily=>call({action:'setAllowance',daily});
	for(const bad of [-1,1.5,'1',100000000]){assert.equal((await cap(bad)).status,400);}
	assert.equal((await cap(9)).limit,3);
	assert.equal((await cap(1)).limit,1);
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;return answer();});
	const run=space=>call({action:'run',space,rev:1,kind:'gemini',task:'Review'});
	await Promise.all([run(first),run(second)]);
	await Promise.all(pending);
	assert.equal(calls,1);
	const summary=await call({action:'getAllowance'});
	assert.equal(summary.quota.alert,'exhausted');
	assert.equal(summary.quota.remaining,0);
	assert.equal(summary.byProject.length,1);
	assert.equal(summary.byProject[0].micros,2100);
	assert.equal((await run(first)).status,429);
	assert.equal((await call({action:'getAllowance'},'other')).quota.personal,null);
	assert.deepEqual((await call({action:'getAllowance'},'other')).byProject,[]);
	assert.equal((await cap(0)).limit,0);
	assert.equal((await call({action:'run',space:first,rev:1,kind:'audit'})).status,202);
	assert.equal((await cap(null)).limit,3);
	assert.equal((await run(second)).status,202);
	await Promise.all(pending);
	assert.equal(calls,2);
	assert.equal((await call({action:'getAllowance'})).quota.used,2);
});

test('Preview 7 tracks failures and retries once by project and model, then clears usage on deletion',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const second=(await call({action:'create',name:'Second',files:{a:'data'}})).id;
	await call({action:'setAllowance',daily:5});
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>++calls===1?new Response(null,{status:503}):answer());
	const run={action:'run',space,rev:1,kind:'gemini',task:'Review'};
	const original=await call(run);
	await Promise.all(pending);
	await call({action:'retry',space,rev:1,job:original.id,confirmModel:true});
	await Promise.all(pending);
	await call({...run,space:second,route:'openai/openai-test'});
	await Promise.all(pending);
	await call({...run,space:second});
	await Promise.all(pending);
	const {quota,byProject}=await call({action:'getAllowance'});
	assert.equal(quota.alert,'near');
	assert.equal(quota.remaining,1);
	assert.equal(byProject.length,3);
	const project=byProject.find(p=>p.space===space);
	assert.equal(project.attempts,2);
	assert.equal(project.unpriced,1);
	assert.equal(project.inputTokens,1000);
	assert.equal(project.outputTokens,100);
	assert.equal(byProject.reduce((a,p)=>a+p.micros,0),6300);
	const rows=(await call({action:'accountExport',section:'model_attempts'})).rows;
	assert.deepEqual(rows.map(r=>r.outcome),['503','200','200','200']);
	assert.equal(JSON.stringify(rows).includes('private-'),false);
	await call({action:'deleteAccount',confirmation:'DELETE'});
	for(const table of ['model_attempts','model_usage','model_cost','personal_allowances']){
		assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM '+table).bind().first()).n,0);
	}
});

test('Preview 7 counts a provider receipt after cancellation without publishing the result',async ctx=>{
	const {call,env,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	let release,started;
	const ready=new Promise(r=>started=r);
	const hold=new Promise(r=>release=r);
	ctx.mock.method(globalThis,'fetch',async()=>{started();await hold;return answer();});
	const {id}=await call({action:'run',space,rev:1,kind:'gemini',task:'Review'});
	await ready;
	assert.equal((await call({action:'getAllowance'})).byProject[0].pending,1);
	assert.equal((await call({action:'cancel',space,job:id})).status,200);
	release();
	await Promise.all(pending);
	const summary=await call({action:'getAllowance'});
	assert.equal(summary.quota.used,1);
	assert.equal(summary.byProject[0].pending,0);
	assert.equal(summary.byProject[0].micros,2100);
	assert.equal((await call()).jobs[0].status,'cancelled');
});

const subscribePlan={action:'billingSubscribe',confirm:true,mode:'sandbox'};
const reviewJob=space=>({action:'run',space,rev:1,kind:'gemini',task:'Review'});
test('billing sandbox issues one personal invoice per period and supports budgets, cancellation, resumption and expiry',async ctx=>{
	const {env,create,call,pending}=fixture(ctx);
	providers(env);
	env.REQUIRE_SUBSCRIPTION='1';
	const space=await create();
	assert.equal((await call(reviewJob(space))).status,409);
	assert.equal((await call({...subscribePlan,confirm:false})).status,400);
	await Promise.all([call(subscribePlan),call(subscribePlan)]);
	const account=await call({action:'billingRead'});
	assert.equal(account.invoices.length,1);
	assert.equal(account.state,'active');
	assert.equal(account.kind,'personal');
	assert.equal((await call({action:'billingRead'},'stranger')).invoices.length,0);
	const budget={action:'billingBudget',version:account.version,budget:2,threshold:50};
	assert.equal((await call({...budget,budget:101})).status,400);
	assert.equal((await call(budget)).budget,2);
	assert.equal((await call(budget)).status,409);
	ctx.mock.method(globalThis,'fetch',async()=>answer());
	assert.equal((await call(reviewJob(space))).status,202);
	await Promise.all(pending);
	const billed=await call({action:'billingRead'});
	assert.equal(billed.used,1);
	assert.equal(billed.invoices[0].used,1);
	assert.equal(billed.alerts[0].level,'warning');
	assert.equal((await call()).funding.unread,1);
	await call({action:'billingSeen',period:billed.period});
	assert.equal((await call()).funding.unread,0);
	const cancel=version=>call({action:'billingCancel',version,confirm:true});
	const ending=await cancel(billed.version);
	assert.equal(ending.state,'ending');
	const resumed=await call({action:'billingResume',confirm:true,version:ending.version});
	assert.equal(resumed.state,'active');
	assert.equal(resumed.invoices.length,1);
	await cancel(resumed.version);
	await env.DB.prepare('UPDATE billing_accounts SET ends=1').bind().run();
	assert.equal((await call({action:'billingRead'})).state,'cancelled');
	assert.equal((await call(reviewJob(space))).status,409);
	const sameMonth=await call(subscribePlan);
	assert.equal(sameMonth.used,1);
	assert.equal(sameMonth.invoices.length,1);
});

test('team subscription isolates invoices, admits editors, enforces a shared last slot and revokes future dispatch',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const team=(await call({action:'teamCreate',name:'Team'})).id;
	const mine=await create();
	const editor=(await call({action:'create',name:'Private editor',files:{'app.js':'personal'}},'editor')).id;
	const invite=async(role,label)=>{
		const {code,id}=await call({action:'teamInvite',team,role,label});
		await call({action:'teamJoin',code},label);
		return id;
	};
	const member=await invite('editor','editor');
	await invite('viewer','viewer');
	const read=user=>call({action:'billingRead',team},user);
	assert.equal((await call({...subscribePlan,team},'editor')).status,403);
	const plan=await call({...subscribePlan,team});
	assert.equal(plan.kind,'team');
	assert.equal(plan.invoices.length,1);
	assert.equal((await read('viewer')).status,403);
	assert.deepEqual((await read('editor')).invoices,[]);
	const config={action:'billingBudget',team,version:plan.version,budget:1,threshold:50,memberCap:1};
	assert.equal((await call(config,'editor')).status,403);
	assert.equal((await call(config)).budget,1);
	let dispatched=0;
	ctx.mock.method(globalThis,'fetch',async()=>{dispatched++;return answer();});
	const run=(space,user)=>call({...reviewJob(space),funding:team},user);
	await Promise.all([run(mine,'me'),run(editor,'editor')]);
	await Promise.all(pending);
	assert.equal(dispatched,1);
	const full=await read('me');
	assert.equal(full.used,1);
	assert.equal(full.alerts[0].level,'exhausted');
	assert.equal(full.alerts.length,1);
	assert.ok(!JSON.stringify(full).includes('Private editor'));
	assert.equal((await run(editor,'editor')).status,429);
	const increased=await call({...config,version:full.version,budget:4,memberCap:1});
	const held=(await read('editor')).mine===1;
	assert.equal((await run(editor,'editor')).status,held?429:202);
	await Promise.all(pending);
	assert.equal((await run(editor,'editor')).status,429);
	assert.equal((await call({...config,version:increased.version,budget:4,memberCap:4})).status,200);
	const used=(await read('me')).used;
	await call({action:'teamRemove',team,member});
	assert.equal((await run(editor,'editor')).status,403);
	assert.equal((await read('editor')).status,403);
	await call({action:'deleteAccount',confirmation:'DELETE'},'editor');
	assert.equal((await read('me')).used,used);
	await call({action:'teamDelete',team,confirm:true});
	assert.equal((await call({action:'accountExport',section:'billing_periods'})).rows.length,0);
});

test('plan ledger counts failed, retried and cancelled model calls once and stops automatic fallback at a hard cap',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const plan=await call(subscribePlan);
	const cap={action:'billingBudget',version:plan.version,budget:1,threshold:80};
	const saved=await call(cap);
	const approved=(await call()).models;
	let n=0,release,started;
	const hold=new Promise(r=>release=r),ready=new Promise(r=>started=r);
	ctx.mock.method(globalThis,'fetch',async()=>{
		n++;
		if(n===1){return new Response(null,{status:503});}
		if(n===3){started();await hold;}
		return answer();
	});
	const first=await call({...reviewJob(space),route:'auto',approved});
	await Promise.all(pending);
	assert.equal(n,1);
	assert.equal((await call()).jobs[0].status,'failed');
	await call({...cap,budget:3,version:saved.version});
	assert.equal((await call({action:'retry',job:first.id,space,rev:1,confirmModel:true})).status,202);
	await Promise.all(pending);
	const {id}=await call(reviewJob(space));
	await ready;
	await call({action:'cancel',job:id,space});
	release();
	await Promise.all(pending);
	const bill=await call({action:'billingRead'});
	assert.equal(bill.used,3);
	assert.equal(bill.invoices[0].used,3);
	assert.equal((await call()).jobs[0].status,'cancelled');
	assert.equal((await call(reviewJob(space))).status,429);
	assert.equal(n,3);
});

test('personal provider keys stay server-side and do not draw subscription requests',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const space=await create();
	const plan=await call(subscribePlan);
	await call({action:'billingBudget',version:plan.version,budget:0,threshold:50});
	assert.equal((await call(reviewJob(space))).status,429);
	const personal={...reviewJob(space),funding:'personal-key'};
	assert.equal((await call(personal)).status,409);
	env.PERSONAL_PROVIDER_KEYS=JSON.stringify({me:{gemini:'provider-test-fixture'}});
	const sent=[];
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{sent.push(options.headers.Authorization);return answer();});
	assert.equal((await call(personal)).status,202);
	await Promise.all(pending);
	assert.deepEqual(sent,['Bearer provider-test-fixture']);
	assert.equal((await call({action:'billingRead'})).used,0);
	const summary=await call({action:'getAllowance'});
	assert.equal(summary.byProject[0].funding,'personal-key');
	assert.equal(summary.quota.used,1);
	assert.ok(!JSON.stringify(await call()).includes('provider-test-fixture'));
	assert.deepEqual((await call(null,'other')).funding.keys,[]);
});

test('Stripe test checkout uses scoped customers, refreshes entitlements, filters invoices and fails closed on provider errors',async ctx=>{
	const {env,call,create}=fixture(ctx);
	providers(env);
	const space=await create();
	env.BILLING_MODE='stripe-test';
	env.STRIPE_PERSONAL_PRICE='price_Demo';
	const subscribe={...subscribePlan,mode:'stripe-test'};
	const seen=[];
	let paid=false,broken=false;
	ctx.mock.method(globalThis,'fetch',async(endpoint,opts)=>{
		const path=new URL(endpoint).pathname;
		seen.push(path);
		assert.equal(opts.headers.Authorization,'Bearer sk_test_fixture');
		assert.equal(opts.redirect,'error');
		if(broken){return new Response(null,{status:503});}
		if(path==='/v1/customers'){assert.ok(opts.headers['Idempotency-Key']);return Response.json({id:'cus_demo'});}
		if(path==='/v1/checkout/sessions' && opts.method==='POST'){
			assert.equal(opts.body.get('customer'),'cus_demo');
			assert.equal(opts.body.get('line_items[0][price]'),'price_Demo');
			assert.equal(opts.body.get('success_url'),'https://example.test/#billing');
			return Response.json({url:'https://checkout.stripe.com/c/pay/test'});
		}
		if(path==='/v1/billing_portal/sessions'){return Response.json({url:'https://billing.stripe.com/test'});}
		if(path==='/v1/invoices'){return Response.json({data:[{customer:'cus_demo',id:'in_1',total:2000,currency:'usd',status:'paid',created:1,
			hosted_invoice_url:'https://invoice.stripe.com/test',invoice_pdf:'https://untrusted.test/file'},{customer:'cus_unrelated',id:'private'}]});}
		if(path==='/v1/subscriptions' && paid){
			const now=Math.floor(Date.now()/1000);
			return Response.json({data:[{customer:'cus_demo',status:'active',items:{data:[{price:{id:env.STRIPE_PERSONAL_PRICE,recurring:{interval:'month',interval_count:1}},
				quantity:1,current_period_start:now-60,current_period_end:now+10000}]}}]});
		}
		return Response.json({data:[]});
	});
	env.STRIPE_TEST_SECRET='invalid';
	assert.equal((await call(subscribe)).status,503);
	assert.equal(seen.length,0);
	env.STRIPE_TEST_SECRET='sk_test_fixture';
	assert.equal((await call(subscribe)).url,'https://checkout.stripe.com/c/pay/test');
	assert.equal((await call(reviewJob(space))).status,409);
	paid=true;
	const summary=await call({action:'billingRead'});
	assert.equal(summary.state,'active');
	assert.equal(summary.invoices.length,1);
	assert.equal(summary.invoices[0].pdf,null);
	assert.equal((await call({action:'billingPortal'})).url,'https://billing.stripe.com/test');
	assert.ok(!JSON.stringify(summary).includes('sk_test'));
	broken=true;
	assert.equal((await call(reviewJob(space))).status,503);
});

test('renewal opens a fresh period once and keeps the last invoice while upcoming limits stay in force',async ctx=>{
	const {env,call}=fixture(ctx);
	const plan=await call(subscribePlan);
	await call({action:'billingBudget',version:plan.version,budget:3,threshold:100});
	const last=Date.UTC(new Date(plan.period).getUTCFullYear(),new Date(plan.period).getUTCMonth()-1,1);
	await env.DB.prepare('UPDATE billing_periods SET period=?,ends=?,used=3').bind(last,plan.period).run();
	await env.DB.prepare('UPDATE billing_accounts SET period=?,ends=?').bind(last,plan.period).run();
	await Promise.all([call({action:'billingRead'}),call({action:'billingRead'})]);
	const next=await call({action:'billingRead'});
	assert.equal(next.invoices.length,2);
	assert.equal(next.budget,3);
	assert.equal(next.used,0);
	assert.equal(next.invoices[1].used,3);
	assert.equal(next.invoices[1].id,plan.invoices[0].id);
	assert.equal(next.period,plan.period);
	await call({action:'deleteAccount',confirmation:'DELETE'});
	for(const tab of ['billing_accounts','billing_periods','billing_alerts']){
		assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM '+tab).bind().first()).n,0);
	}
});

test('Preview 8 team policy rejects blocked routes, invalidates a live fallback and retains only scoped audit metadata',async ctx=>{
	const {env,call,pending}=fixture(ctx);
	providers(env);
	const team=(await call({action:'teamCreate',name:'Reviewers'})).id;
	const {code,id}=await call({action:'teamInvite',team,label:'Tester',role:'editor'});
	await call({action:'teamJoin',code},'member');
	const space=(await call({action:'create',name:'Sensitive',files:{'paper.js':'Private file contents'}},'member')).id;
	await call({...subscribePlan,team});
	const policy={action:'teamPolicySave',team,version:0,allowed:['gemini/gemini-test']};
	assert.equal((await call(policy,'member')).status,403);
	assert.equal((await call({...policy,allowed:['unknown/model']})).status,400);
	assert.equal((await call(policy)).version,1);
	assert.equal((await call(policy)).status,409);
	const run={...reviewJob(space),funding:team,task:'Sensitive prompt'};
	assert.equal((await call({...run,route:'openai/openai-test'},'member')).status,403);
	assert.equal((await call({...run,route:'auto',approved:['gemini/gemini-test','openai/openai-test']},'member')).status,403);
	assert.equal((await call({action:'billingRead',team})).used,0);
	const restored=await call({...policy,version:1,allowed:null});
	assert.equal(restored.version,2);
	let release,started,calls=0;
	const hold=new Promise(r=>release=r),ready=new Promise(r=>started=r);
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;started();await hold;return new Response(null,{status:503});});
	const submitted=await call({...run,route:'auto',approved:['gemini/gemini-test','openai/openai-test']},'member');
	assert.equal(submitted.status,202);
	await ready;
	assert.equal((await call({...policy,version:2})).version,3);
	release();
	await Promise.all(pending);
	assert.equal(calls,1);
	assert.equal((await call(null,'member')).jobs[0].status,'cancelled');
	const log=await call({action:'teamAudit',team});
	assert.deepEqual(log.events.map(e=>e.event),['member.joined','models.changed','models.changed','model.reserved','models.changed']);
	assert.equal(log.events[3].subject,id);
	assert.ok(!/Sensitive|Private file|private-GEMINI/.test(JSON.stringify(log)));
	assert.equal((await call({action:'teamAudit',team},'member')).status,403);
	await env.DB.prepare('UPDATE team_audit SET created=0 WHERE event=?').bind('member.joined').run();
	assert.equal((await call({action:'teamAudit',team})).events.length,4);
	assert.equal((await call({action:'accountExport',section:'team_audit'})).rows.length,4);
});

test('Preview 8 removing a member cancels a running team job and its late receipt cannot expose the proposal',async ctx=>{
	const {env,call,pending}=fixture(ctx);
	providers(env);
	const team=(await call({action:'teamCreate',name:'Team'})).id;
	const invite=await call({action:'teamInvite',team,role:'editor',label:'Editor'});
	await call({action:'teamJoin',code:invite.code},'worker');
	await call({...subscribePlan,team});
	const space=(await call({action:'create',name:'Editor work',files:{'app.js':'hello'}},'worker')).id;
	let release,started;
	const hold=new Promise(r=>release=r),ready=new Promise(r=>started=r);
	ctx.mock.method(globalThis,'fetch',async()=>{started();await hold;return answer();});
	const job={...reviewJob(space),funding:team};
	assert.equal((await call(job,'worker')).status,202);
	await ready;
	await call({action:'teamRemove',team,member:invite.id});
	release();
	await Promise.all(pending);
	const result=(await call(null,'worker')).jobs[0];
	assert.equal(result.status,'cancelled');
	assert.deepEqual(result.changes,{});
	assert.ok(!result.report.includes('Reviewed'));
	assert.equal((await call(job,'worker')).status,403);
	const audit=await call({action:'teamAudit',team});
	assert.equal(audit.events.at(-1).subject,invite.id);
	assert.equal(audit.events.at(-1).event,'member.removed');
	assert.equal((await call({action:'billingRead',team})).used,1);
	await call({action:'teamDelete',team,confirm:true});
	assert.deepEqual((await call({action:'accountExport',section:'team_audit'})).rows,[]);
});

test('Preview 8 Access SSO and SCIM revoke a running editor, unattended grants and stale sessions while preserving policy and audit',async ctx=>{
	const {env,pending}=fixture(ctx);
	providers(env);
	Object.assign(env,{ACCESS_AUD:'demo',ACCESS_ISSUER:'https://example.cloudflareaccess.com',ACCESS_OWNER_SUB:'boss'});
	const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',publicExponent:new Uint8Array([1,0,1]),modulusLength:2048},true,['sign','verify']);
	const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);
	const part=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
	const sign=async(sub,overrides={})=>{
		const encoded=part({alg:'RS256',kid:'test'})+'.'+part({iss:env.ACCESS_ISSUER,aud:['demo'],exp:Math.floor(Date.now()/1000)+300,type:'app',sub,email:sub+'@example.org',...overrides});
		return encoded+'.'+Buffer.from(await crypto.subtle.sign(pair.privateKey.algorithm.name,pair.privateKey,Buffer.from(encoded))).toString('base64url');
	};
	const owner=await sign('boss'),editor=await sign('engineer');
	let release,started;
	const hold=new Promise(r=>release=r),ready=new Promise(r=>started=r);
	ctx.mock.method(globalThis,'fetch',async url=>{
		if (url===env.ACCESS_ISSUER+'/cdn-cgi/access/certs') { return Response.json({keys:[{...jwk,kid:'test'}]}); }
		started();await hold;return answer();
	});
	const api=async(token,input)=>{
		const response=await worker.fetch(new Request('https://example.test/api',{headers:{origin:'https://example.test','Content-Type':'application/json',
			'Cf-Access-Jwt-Assertion':token,'oai-authenticated-user-id':'boss'},method:input?'POST':'GET',body:JSON.stringify(input)}),env,{waitUntil:p=>pending.push(p)});
		return {status:response.status,...await response.json()};
	};
	for(const overrides of [{aud:'bad'},{iss:'bad'},{exp:1},{nbf:9999999999},{type:'service'}]){
		assert.equal((await api(await sign('boss',overrides))).status,401);
	}
	assert.equal((await api('')).status,401);
	assert.equal((await api(owner.slice(0,-6)+'AAAAAA')).status,401);
	assert.equal((await api(editor)).status,403);
	const team=(await api(owner,{action:'teamCreate',name:'Secure'})).id;
	assert.ok(team);
	const rotate=async(revoke=false)=>(await api(owner,{action:'teamDirectoryKey',team,revoke})).token;
	const old=await rotate(),key=await rotate();
	const scim=async(method,path='',data,token=key)=>{
		const response=await automation.fetch(new Request('https://jobs.example.test/scim/v2/'+team+'/Users'+path,
			{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/scim+json'},body:JSON.stringify(data)}),env,{});
		return {...(response.status===204?{}:await response.json()),status:response.status};
	};
	assert.equal((await scim('GET','',undefined,old)).status,401);
	const user={userName:'engineer@example.org',displayName:'Engineer',externalId:'engineer',userType:'editor'};
	assert.equal((await scim('POST','',{...user,externalId:'boss'})).status,400);
	const created=await scim('POST','',user);
	assert.equal(created.status,201);
	assert.equal((await scim('POST','',user)).status,409);
	assert.equal((await scim('GET','?filter='+encodeURIComponent('userName eq "engineer@example.org"'))).Resources[0].id,created.id);
	assert.equal((await api(editor,{action:'teamDirectoryKey',team,revoke:false})).status,403);
	assert.equal((await api(editor,{action:'teamCreate',name:'Other'})).status,403);
	assert.equal((await api(owner,{action:'teamPolicySave',team,version:0,allowed:['gemini/gemini-test']})).version,1);
	await api(owner,{...subscribePlan,team});
	const space=(await api(editor,{action:'create',name:'Private',files:{'app.js':'private'}})).id;
	assert.equal((await api(editor,{action:'apiIssue',space,rev:1,confirm:true,kind:'audit'})).status,201);
	const job=await api(editor,{...reviewJob(space),funding:team});
	assert.equal(job.status,202);
	await ready;
	const path='/'+created.id;
	try {
		assert.equal((await scim('PATCH',path,{Operations:[{op:'replace',path:'active',value:false}]})).active,false);
		assert.equal((await api(editor)).status,403);
		assert.equal((await env.DB.prepare('SELECT count(*) n FROM api_tokens').bind().first()).n,0);
	} finally { release(); }
	await Promise.all(pending);
	const saved=await env.DB.prepare('SELECT status,changes FROM jobs WHERE id=?').bind(job.id).first();
	assert.equal(saved.status,'cancelled');
	assert.equal(saved.changes,'{}');
	assert.deepEqual((await api(owner,{action:'teamPolicy',team})).allowed,['gemini/gemini-test']);
	const audit=await api(owner,{action:'teamAudit',team});
	assert.ok(audit.events.some(e=>e.event==='member.removed' && e.subject===created.id));
	assert.ok(!JSON.stringify(audit).includes(key));
	assert.equal((await scim('PUT',path,{...user,active:true})).active,true);
	assert.equal((await api(editor)).status,410);
	assert.equal((await scim('DELETE',path)).status,204);
	assert.equal((await api(editor)).status,403);
	await rotate(true);
	assert.equal((await scim('GET')).status,401);
});

test('Preview 8 privacy settings invalidate pending invites, prevent new shares and prune only scoped audit data',async ctx=>{
	const {env,call,create}=fixture(ctx);
	const space=await create();
	const team=(await call({action:'teamCreate',name:'Private'})).id;
	const other=(await call({action:'teamCreate',name:'Other'})).id;
	const invite={action:'teamInvite',team,label:'A',role:'editor'};
	const {code}=await call(invite);
	for(const id of [team,other]){
		await call({action:'teamPolicySave',team:id,version:0,allowed:[]});
	}
	await env.DB.prepare('UPDATE team_audit SET created=?').bind(Date.now()-3*86400000).run();
	const privacy={action:'teamPrivacy',team,version:1,days:2,sharing:false,tools:false,invites:false};
	assert.equal((await call(privacy,'stranger')).status,403);
	assert.equal((await call({...privacy,days:0})).status,400);
	assert.equal((await call(privacy)).version,2);
	assert.equal((await call(privacy)).status,409);
	assert.equal((await call({action:'teamJoin',code},'A')).status,409);
	assert.equal((await call(invite)).status,409);
	assert.equal((await call({action:'teamShare',team,space,name:'Project',rev:1,paths:['app.js'],confirm:true})).status,409);
	assert.deepEqual((await call({action:'teamAudit',team})).events.map(r=>r.event),['privacy.changed']);
	assert.equal((await call({action:'teamAudit',team:other})).events[0].event,'models.changed');
	assert.equal((await call({action:'teamReport',team},'A')).status,403);
	const report=await call({action:'teamReport',team});
	assert.equal(report.counts.projects,0);
	assert.equal(report.policy.days,2);
	assert.equal(report.policy.sharing,false);
});

test('Preview 8 MCP secrets are encrypted, bound to endpoint, rotated, removed and blocked before network access',async ctx=>{
	const {env,send,act,team}=await projectTeam(ctx);
	env.TEAM_SECRET_KEY=Buffer.alloc(32,2).toString('base64');
	const endpoint=host=>JSON.stringify({[team]:{docs:{managed:true,url:'https://'+host+'/mcp',tools:['lookup']}}});
	env.TEAM_MCP=endpoint('one.test');
	await send('teamConfigure',{version:0,entries:[{kind:'mcp',name:'docs',tools:['lookup']}]});
	const issue={alias:'docs',value:'very-private-token'};
	assert.equal((await send('teamSecret',issue,'Alex')).status,403);
	assert.equal((await send('teamSecret',issue)).status,200);
	assert.equal((await send('teamSecret',{...issue,value:'second-private-token'})).status,200);
	const encrypted=await env.DB.prepare('SELECT sealed FROM team_secrets').bind().first();
	for(const obj of [encrypted,await send('teamAudit'),await send('teamPolicy'),await send('teamReport'),await send('accountExport',{section:'teams'})]){
		assert.doesNotMatch(JSON.stringify(obj),/private-token/);
	}
	const headers=[];
	ctx.mock.method(globalThis,'fetch',async(url,options)=>{headers.push(options.headers.Authorization);return new Response(null,{status:502});});
	const args={tool:'docs/lookup',args:{},confirm:true,version:(await act('teamDetail')).version};
	assert.equal((await act('teamTool',args,'Alex')).status,502);
	assert.deepEqual(headers,['Bearer second-private-token']);
	env.TEAM_MCP=endpoint('two.test');
	assert.equal((await act('teamTool',args,'Alex')).status,503);
	env.TEAM_MCP=endpoint('one.test');
	await send('teamPrivacy',{version:0,days:10,tools:false,sharing:true,invites:true});
	assert.equal((await act('teamTool',args,'Alex')).status,403);
	assert.equal((await send('teamSecret',{alias:'docs',value:null})).status,200);
	assert.equal((await env.DB.prepare('SELECT count(*) n FROM team_secrets').bind().first()).n,0);
	assert.equal(headers.length,1);
});

test('0.9 stable diagnostics isolate billing differences and exhausted integration replies without leaking identifiers',async ctx=>{
	const {env,call,create,pending}=fixture(ctx),space=await create();
	const plan=await call(subscribePlan);
	const rule=await call({action:'subscribe',space,rev:1,kind:'audit',source:'slack',repository:'private/repository'});
	const job=await call({action:'run',space,rev:1,kind:'audit'});
	await Promise.all(pending);
	await env.DB.prepare("INSERT INTO job_threads(job,owner,space,subscription,destination,scope,attempts) VALUES(?,?,?,?,?,?,3)").bind(job.id,'me',space,rule.id,'private-channel','private-scope').run();
	const snapshot={action:'supportSnapshot'};
	const before=await call(snapshot);
	assert.deepEqual(before.replies,[{source:'slack',subscriptions:1,retrying:0,exhausted:1}]);
	assert.deepEqual(before.ledger,{plans:1,missing:0,differences:0});
	assert.doesNotMatch(JSON.stringify(before),/private|repository|channel|secret|invoice|TODO/);
	assert.ok(!JSON.stringify(before).includes(space));
	await env.DB.prepare('UPDATE billing_periods SET used=1 WHERE period=?').bind(plan.period).run();
	assert.equal((await call(snapshot)).ledger.differences,1);
	assert.equal((await call({action:'billingRead'})).used,1);
	const other=await call(snapshot,'other');
	assert.deepEqual(other.replies,[]);
	assert.deepEqual(other.ledger,{plans:0,missing:0,differences:0});
	await env.DB.prepare('DELETE FROM billing_periods WHERE period=?').bind(plan.period).run();
	assert.equal((await call(snapshot)).ledger.missing,1);
});

test('0.9 stable workspace backup checksum covers the full saved payload and restoration preserves the original',async ctx=>{
	const {create,call}=fixture(ctx);
	const original=await create();
	const {createHash}=await import('node:crypto');
	const checksum=items=>createHash('sha256').update(JSON.stringify(items)).digest('base64url');
	const backup=await call({action:'export'});
	assert.equal(backup.format,'codenith-workspaces-v2');
	assert.equal(backup.sha256,checksum(backup.workspaces));
	const saved=backup.workspaces[0];
	const copy=await call({action:'create',name:saved.name+' (restored)',files:saved.files});
	assert.equal(copy.status,201);
	assert.notEqual(copy.id,original);
	saved.files['app.js']='changed';
	assert.notEqual(backup.sha256,checksum(backup.workspaces));
	const after=await call({action:'export'});
	assert.equal(after.workspaces.length,2);
	assert.deepEqual(after.workspaces[0].files,after.workspaces[1].files);
});

test('Stable team recovery verifies the full archive, creates only isolated copies and rejects partial recovery',async ctx=>{
	const {send,env,team,project,call}=await projectTeam(ctx);
	await send('teamMemory',{operation:'save',version:0,body:'Team notes',project});
	assert.equal((await send('backupTeam',{},'Alex')).status,403);
	const archive=await send('backupTeam');
	assert.equal(archive.data.projects[0].memory,'Team notes');
	assert.doesNotMatch(JSON.stringify(archive),/personal only|Blair|Alex|private.txt|code_hash/);
	const request={action:'restoreTeam',archive,name:'Recovered',confirm:true};
	const restore=async body=>worker.fetch(new Request('https://example.test/api?restore=1',{method:'POST',
		headers:{origin:'https://example.test','Content-Type':'application/json','oai-authenticated-user-id':'me'},body:JSON.stringify(body)}),env,{});
	const damaged=structuredClone(request);
	damaged.archive.data.projects[0].files['app.js']='invalid';
	assert.equal((await restore(damaged)).status,400);
	assert.equal((await restore({...request,confirm:false})).status,400);
	const result=await restore(request);
	assert.equal(result.status,201);
	const copy=(await result.json()).team;
	assert.notEqual(copy,team);
	assert.equal((await restore(request)).status,409);
	assert.equal((await call({action:'teamList'})).teams.length,2);
	assert.equal((await call({action:'teamRead',team:copy},'Alex')).status,404);
	const board=await call({action:'teamRead',team:copy});
	assert.deepEqual(board.members,[]);
	assert.equal(board.tasks[0].assignee,null);
	assert.equal(board.tasks[0].project,board.projects[0].id);
	assert.equal(board.tasks[0].status,'draft');
	const policy=await call({action:'teamPolicy',team:copy});
	assert.deepEqual(policy.allowed,[]);
	assert.equal(policy.tools||policy.sharing||policy.invites,false);
	assert.deepEqual((await call({action:'backupTeam',team:copy})).data.projects,archive.data.projects);
});

test('Stable incident holds cancel live jobs, suspend owned team spending and preserve workspace pauses',async ctx=>{
	const {env,call,create,pending}=fixture(ctx);
	providers(env);
	const space=await create(),team=(await call({action:'teamCreate',name:'Hold'})).id;
	const invite=await call({action:'teamInvite',team,label:'Editor',role:'editor'});
	await call({action:'teamJoin',code:invite.code},'editor');
	const other=(await call({action:'create',name:'Editor',files:{'a.js':'test'}},'editor')).id;
	await call({...subscribePlan,team});
	let release,started;
	const held=new Promise(r=>release=r),ready=new Promise(r=>started=r);
	ctx.mock.method(globalThis,'fetch',async()=>{started();await held;return answer();});
	const job={...reviewJob(other),funding:team};
	assert.equal((await call(job,'editor')).status,202);
	await ready;
	await call({action:'pauseTriggers',space,rev:1,paused:true});
	const hold={action:'incidentChange',version:0,active:true,confirm:true};
	try {
		assert.equal((await call({...hold,confirm:false})).status,400);
		assert.equal((await call(hold)).status,200);
		assert.equal((await call(hold)).status,409);
		assert.equal((await call(job,'editor')).status,409);
		assert.equal((await call({action:'run',kind:'audit',space,rev:1})).status,409);
		assert.deepEqual((await call({action:'incidentStatus'},'editor')).timeline,[]);
	} finally {release();}
	await Promise.all(pending);
	assert.equal((await call(null,'editor')).jobs[0].status,'cancelled');
	const version=(await call({action:'incidentStatus'})).timeline[0].id;
	assert.equal((await call({...hold,version,active:false})).status,200);
	assert.equal((await call()).space.paused,1);
	assert.equal((await call({action:'run',kind:'audit',space,rev:1})).status,202);
	const report=await call({action:'reconcileUsage'});
	assert.equal(report.periods[0].cancelledJobsAttempts,1);
	assert.equal(report.periods[0].status,'matched');
	assert.deepEqual((await call({action:'reconcileUsage'},'editor')).periods,[]);
	await call({action:'deleteAccount',confirmation:'DELETE'},'editor');
	const row=(await call({action:'reconcileUsage'})).periods[0];
	assert.equal(row.erased,1);
	assert.equal(row.retained,0);
	assert.equal(row.difference,0);
	assert.equal((await call({action:'supportSnapshot'})).ledger.differences,0);
	await env.DB.prepare('UPDATE billing_periods SET used=3').bind().run();
	assert.equal((await call({action:'reconcileUsage'})).periods[0].difference,2);
	await env.DB.prepare('DELETE FROM billing_periods').bind().run();
	assert.equal((await call({action:'reconcileUsage'})).periods[0].status,'missing');
});

test('Stable integration checks are explicit, credential-free in reports, throttled and read-only for five providers',async ctx=>{
	const {call,env,create}=fixture(ctx);
	const space=await create(),config={};
	for(const source of ['github','slack','linear','jira','teams']){
		const rule=await call({action:'subscribe',source,space,rev:1,kind:'audit',repository:'org/repo'});
		config[rule.id]=providerExample(source).config;
	}
	env.CODENITH_INTEGRATIONS=JSON.stringify(config);
	const endpoints=[];
	ctx.mock.method(globalThis,'fetch',async(url,init)=>{
		assert.equal(init.redirect,'error');
		assert.ok(init.headers.Authorization.includes('test-token'));
		endpoints.push(url);
		if(url==='https://api.github.com/repos/org/repo'){return Response.json({full_name:'org/repo'});}
		if(url==='https://slack.com/api/auth.test'){return Response.json({ok:true,team_id:'T1'});}
		if(url==='https://api.linear.app/graphql'){
			assert.ok(!init.body.includes('mutation'));return Response.json({data:{viewer:{organization:{id:'company'}}}});
		}
		if(url.endsWith('/rest/api/3/myself')){return new Response('private response',{status:401});}
		if(url.endsWith('/channels/c%3A1')){return new Response(null,{status:429});}
		throw Error();
	});
	const inspect={action:'integrationHealth'},check={...inspect,probe:true,confirm:true};
	const tick=()=>automation.scheduled({scheduledTime:Date.now()},env,{});
	await tick();
	assert.equal(endpoints.length,0);
	assert.equal((await call({...check,confirm:false})).status,400);
	assert.deepEqual((await call(check,'other')).checks,[]);
	assert.equal((await call(check)).checks.filter(c=>c.queued).length,5);
	await tick();
	const result=await call(inspect);
	assert.deepEqual(result.checks.map(c=>c.result),['verified','denied','verified','verified','rate limited']);
	assert.doesNotMatch(JSON.stringify(result),/test-token|signature-test|private response/);
	await call(check);await tick();
	assert.equal(endpoints.length,5);
	assert.equal((await call()).jobs.length,0);
});

test('Stable two-team GitHub issue to reviewed PR link recovers a failed reply once with independent budgets',async ctx=>{
	const f=fixture(ctx),{env,call,pending}=f;
	providers(env);
	const sent=[],config={};
	let outage=true;
	ctx.mock.method(globalThis,'fetch',async(url,init)=>{
		if(!url.startsWith('https://api.github.com/')){return answer();}
		if(outage){return new Response(null,{status:503});}
		sent.push([url,JSON.parse(init.body).body]);
		return Response.json({id:sent.length});
	});
	const tick=async()=>{
		await env.DB.prepare('UPDATE job_threads SET next_try=0').bind().run();
		await automation.scheduled({scheduledTime:Date.now()},env,{});
	};
	for(const [i,owner] of ['red','blue'].entries()){
		const repo='org/'+owner;
		const as=(body,id=owner)=>call(body,id);
		const space=(await as({action:'create',name:owner,files:{'app.js':'// TODO'}})).id;
		const team=(await as({action:'teamCreate',name:owner})).id;
		const send=(action,fields={},id)=>as({action,team,...fields},id);
		const editor=owner+'-editor',reviewer=owner+'-reviewer',members=[];
		for(const label of [editor,reviewer]){
			const invite=await send('teamInvite',{label,role:'editor'});
			await as({action:'teamJoin',code:invite.code},label);
			members.push(invite.id);
		}
		const plan=await as({...subscribePlan,team});
		assert.equal((await send('billingBudget',{version:plan.version,budget:i+1,memberCap:i+1,threshold:100})).status,200);
		const rule=await as({action:'subscribe',space,rev:1,source:'github',kind:'audit',repository:repo});
		const example=providerExample('github');
		example.event.repository.full_name=repo;
		config[rule.id]={...example.config,repository:repo};
		env.CODENITH_INTEGRATIONS=JSON.stringify(config);
		const submit=providerRequest(f,rule,'github');
		assert.equal((await submit(example.event)).status,200);
		await Promise.all(pending);
		const issue=(await as()).jobs[0];
		if(outage){
			await tick();await tick();await tick();
			assert.equal((await as({action:'supportSnapshot'})).replies[0].exhausted,1);
			await as({action:'incidentChange',confirm:true,version:0,active:true});
			outage=false;
			assert.equal((await as({action:'retryReply',job:issue.id,rev:1,space})).status,200);
			await tick();
			assert.equal(sent.length,0);
			const version=(await as({action:'incidentStatus'})).timeline[0].id;
			await as({action:'incidentChange',version,confirm:true,active:false});
			await tick();await tick();
		}
		await submit(example.event);
		assert.equal((await as()).jobs.length,1);
		const project=(await send('teamShare',{name:'Fix',space,rev:1,paths:['app.js'],confirm:true})).id;
		const task=(await send('teamDraft',{title:'Fix '+issue.issueUrl})).id;
		await send('teamAssign',{task,project,assignee:members[0],reviewer:members[1],version:1});
		const propose={task,path:'app.js',text:'// Fixed',rev:1,version:2};
		assert.equal((await send('teamPropose',propose,i?'red-editor':'blue-editor')).status,404);
		assert.equal((await send('teamPropose',propose,editor)).status,200);
		assert.equal((await as({...reviewJob(space),funding:team})).status,202);
		await Promise.all(pending);
		const approve={task,version:3,decision:'approved'};
		assert.equal((await send('teamReview',approve,editor)).status,403);
		assert.equal((await send('teamReview',approve,reviewer)).status,200);
		assert.equal((await send('teamProject',{project})).files['app.js'],'// Fixed');
		const link='https://github.com/'+repo+'/pull/24';
		const share={action:'sharePullRequest',space,rev:1,job:issue.id,url:link,confirm:true,scope:issue.thread.scope,destination:issue.thread.destination};
		assert.equal((await as(share)).status,200);
		await tick();await tick();
		const replies=sent.filter(([url])=>url==='https://api.github.com/repos/'+repo+'/issues/23/comments');
		assert.equal(replies.length,3);
		assert.equal(replies.filter(([,body])=>body.includes(link)).length,1);
		const summary=await send('billingRead');
		assert.equal(summary.budget,i+1);
		assert.equal(summary.used,1);
		assert.equal((await send('billingRead',{},i?'red':'blue')).status,403);
		assert.equal((await as({action:'reconcileUsage'})).periods[0].status,'matched');
	}
});

test('Preview 5 live snapshots require owner consent, constrain scope and revoke access across accounts', async ctx=>{
	const {call,env}=fixture(ctx);
	const files={'index.html':'<h1>Initial</h1>','private.js':'do-not-share'};
	const {id:space}=await call({action:'create',name:'Live',files});
	const options={action:'liveCreate',space,scope:'private',path:'index.html',rev:1,minutes:15,confirm:true};
	for(const patch of [{minutes:0},{minutes:1441},{path:'private.js'},{scope:'public'},{confirm:false}]){
		assert.equal((await call({...options,...patch})).status,400);
	}
	assert.equal((await call(options,'guest')).status,404);
	const personal=await call(options);
	assert.equal(personal.status,201);
	const read=(app,who='me',version)=>call({action:'liveRead',token:app.url.split('#')[1],version},who);
	assert.equal((await read(personal)).html,files['index.html']);
	assert.equal((await read(personal,'guest')).status,404);
	const shared=await call({...options,scope:'link'});
	assert.equal((await read(shared,'')).status,401);
	assert.equal((await read(shared,'guest')).html,files['index.html']);
	assert.doesNotMatch(JSON.stringify(await read(shared,'guest')),/do-not-share|private.js/);
	assert.equal((await read(shared,'guest',1)).html,undefined);
	const list=await call({action:'liveList',space});
	assert.equal(list.apps.length,2);
	assert.ok(!JSON.stringify(list).includes(shared.url.split('#')[1]));
	const update={...options,action:'liveUpdate',id:shared.id,version:1,rev:2};
	await call({action:'save',space,rev:1,files:{'index.html':'<h1>Updated</h1>'}});
	assert.equal((await read(shared)).html,files['index.html']);
	assert.equal((await call(update,'guest')).status,404);
	assert.equal((await call(update)).status,200);
	assert.equal((await read(shared,'guest',1)).html,'<h1>Updated</h1>');
	assert.equal((await call(update)).status,409);
	const revoke={action:'liveRevoke',space,id:shared.id};
	assert.equal((await call(revoke,'guest')).status,404);
	assert.equal((await call(revoke)).status,200);
	assert.equal((await read(shared,'guest')).status,404);
	await env.DB.prepare('UPDATE live_apps SET expires=0').bind().run();
	assert.equal((await read(personal)).status,404);
	const other=await call({...options,rev:2});
	await call({action:'delete',space,rev:2});
	assert.equal((await read(other)).status,404);
});

test('Preview 5 mobile review cannot apply a declined or stale proposal and queued work can be cancelled', async ctx=>{
	const {call,create,pending}=fixture(ctx);
	const space=await create();
	const run={action:'run',kind:'tidy',space,rev:1};
	const queued=await call({...run,companion:true});
	assert.equal((await call({action:'cancel',job:queued.id,space,rev:1})).status,200);
	const {id:job}=await call(run);
	await Promise.all(pending);
	const decline={action:'decline',space,job,rev:1};
	assert.equal((await call(decline,'someone else')).status,404);
	assert.equal((await call(decline)).status,200);
	assert.equal((await call({...decline,action:'apply'})).status,409);
	assert.equal((await call()).jobs.find(j=>j.id===queued.id).status,'cancelled');
	const next=await call(run);
	await Promise.all(pending);
	await call({action:'save',space,rev:1,files:{'app.js':'manual'}});
	assert.equal((await call({...decline,job:next.id})).status,409);
	assert.equal((await call({...decline,job:next.id,action:'apply'})).status,409);
	assert.equal((await call()).space.files['app.js'],'manual');
});

test('Preview 5 Web Push signs a generic empty notification, restricts destinations and removes gone devices', async ctx=>{
	const {env,create,call,pending}=fixture(ctx);
	const space=await create();
	const endpoint='https://fcm.googleapis.com/fcm/send/browser-token';
	const device={action:'pushAdd',endpoint};
	assert.equal((await call(device)).status,409);
	const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
	env.VAPID_PUBLIC_KEY=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64url');
	env.VAPID_PRIVATE_JWK=JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey));
	env.VAPID_SUBJECT='mailto:admin@example.test';
	assert.deepEqual(await call({action:'pushConfig'}),{status:200,key:env.VAPID_PUBLIC_KEY});
	for(const endpoint of ['http://127.0.0.1/test','https://example.test/push','https://fcm.googleapis.com/not-push']){
		assert.equal((await call({action:'pushAdd',endpoint})).status,400);
	}
	assert.equal((await call(device)).status,200);
	assert.equal((await call(device,'other')).status,409);
	const calls=[];
	ctx.mock.method(globalThis,'fetch',async(url,opts)=>{calls.push({url,opts});return new Response(null,{status:410});});
	await call({action:'run',space,rev:1,kind:'audit'});
	await Promise.all(pending);
	assert.equal(calls.length,1);
	const {url,opts}=calls[0];
	assert.equal(url,endpoint);
	assert.equal(opts.redirect,'error');
	assert.equal(opts.body.byteLength,0);
	const [header,payload,sig]=opts.headers.Authorization.split(',')[0].slice('vapid t='.length).split('.');
	assert.equal(JSON.parse(Buffer.from(payload,'base64url')).aud,'https://fcm.googleapis.com');
	assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,Buffer.from(sig,'base64url'),Buffer.from(header+'.'+payload)));
	assert.equal(await env.DB.prepare('SELECT * FROM push_devices').bind().first(),null);
	assert.equal((await call()).jobs[0].status,'completed');
});

test('Preview 5 companion routes require sign-in, isolate scripts and clean up account data', async ctx=>{
	const {call,env}=fixture(ctx);
	const {Script}=await import('node:vm');
	for(const path of ['/live','/companion/','/companion/sw.js']){
		const url='https://example.test'+path;
		assert.equal((await worker.fetch(new Request(url),env,{})).status,401);
		const response=await worker.fetch(new Request(url,{headers:{'oai-authenticated-user-id':'me'}}),env,{});
		const body=await response.text();
		assert.equal(response.status,200);
		new Script(path.endsWith('js')?body:body.split('<script>')[1].split('</script>')[0]);
		if(path==='/live'){
			assert.match(body,/sandbox="allow-scripts"/);
			assert.doesNotMatch(body,/allow-same-origin/);
			assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
		}
	}
	const {id:space}=await call({action:'create',name:'App',files:{'a.html':'hello'}});
	const {url}=await call({action:'liveCreate',path:'a.html',space,rev:1,scope:'link',minutes:15,confirm:true});
	await env.DB.prepare("INSERT INTO push_devices VALUES('sample','me',123)").bind().run();
	assert.equal((await call({action:'deleteAccount',confirmation:'DELETE'})).status,200);
	assert.equal((await call({action:'liveRead',token:url.split('#')[1]},'guest')).status,404);
	assert.equal(await env.DB.prepare('SELECT * FROM push_devices').bind().first(),null);
});
