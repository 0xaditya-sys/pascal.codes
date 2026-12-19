/* Copyright (c) Microsoft Corporation. Licensed under the MIT License. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
let options, initial, advance, patch, recover, draft, config, proposal;
const path = 'codenith-web/index.html';
const env = { AGENT_FILES:path, AGENT_TASK:'Rename title', GITHUB_SHA:'a'.repeat(40), GITHUB_RUN_ID:'100', GITHUB_REPOSITORY:'owner/repo',
	GITHUB_EVENT_NAME:'workflow_dispatch', APPROVED:'true', GITHUB_REF:'refs/heads/main' };

const source = () => '<title>Old</title>';
require('node:test').before(async()=>{
	({options,initial,advance,patch,recover}=await import('../../scripts/codenith-autonomous.mjs'));
	({draft}=await import('../../scripts/codenith-draft.mjs'));
	config=options(env);
	proposal={ ...config, round:2, changed:{[path]:'<title>New</title>'} };
});
test('agent plans, repairs after browser failure, resumes, and rechecks a recovered proposal', async()=>{
	const deps = {
		source,
		generate:async state=>({
			plan:'Rename title',
			edits:[{path,find:state.round===1?'Old':'Bad',replace:state.round===1?'Bad':'New'}],done:true
		}),
		verify:async files=>({ok:files[path]===proposal.changed[path],feedback:'Wrong title'})
	};
	const one=await advance(initial(config,source),deps);
	assert.equal(one.ready,false);
	assert.equal(one.log[0].message,'Wrong title');
	const two=await advance(recover(config,[{...one,sha:'other',round:3},one],source),deps);
	assert.equal(two.ready,true);
	assert.equal(two.files[path],proposal.changed[path]);
	const restored=recover(config,[two,one],source);
	assert.equal(restored.ready,false);
	assert.equal((await advance(restored,{...deps,generate:assert.fail})).ready,true);
	assert.equal((await advance(restored,{...deps,verify:async()=>({ok:false})})).ready,false);
});
test('agent rejects unapproved paths, ambiguous replacements and invalid recovery',async()=>{
	for (const name of ['../x','.github/workflows/action.yml','scripts/codenith-draft.mjs','.env','constructor']) {
		assert.throws(()=>options({...env,AGENT_FILES:name}));
		assert.throws(()=>patch({[path]:'ok'},[{path:name,find:'ok',replace:'no'}]));
	}
	const files={[path]:'ok ok'};
	assert.throws(()=>patch(files,[{path,find:'ok',replace:'no'}]));
	assert.equal(files[path],'ok ok');
	assert.equal(recover(config,[{...initial(config,source),round:3,files:{bad:'x'}}],source).round,0);
	const next=await advance({...initial(config,source),round:5},{generate:assert.fail,verify:assert.fail,source});
	assert.equal(next.ready,false);
	assert.match(next.log[0].message,/limit/);
});
function github() {
	const calls=[];
	const state={calls,ref:null,pr:null,base:config.sha};
	state.api=async (url,data)=>{
		calls.push([url,data]);
		if(url.startsWith('pulls?')){return state.pr?[state.pr]:[];}
		if(url==='git/ref/heads/main'){return {object:{sha:state.base}};}
		if(url==='git/ref/heads/codenith/agent-100'){return state.ref;}
		if(url==='git/commits/'+config.sha){return {tree:{sha:'base-tree'}};}
		if(url==='git/commits/change'){return {tree:{sha:'new-tree'},parents:[{sha:config.sha}]};}
		if(url==='git/trees'){assert.equal(data.tree[0].content,proposal.changed[path]);return {sha:'new-tree'};}
		if(url==='git/commits'){assert.deepEqual(data.parents,[config.sha]);return {sha:'change'};}
		if(url==='git/refs'){assert.equal(data.ref,'refs/heads/codenith/agent-100');state.ref={object:{sha:data.sha}};return {};}
		if(url==='pulls'){
			assert.equal(data.draft,true);
			assert.equal(data.base,'main');
			state.pr={html_url:'https://github.com/owner/repo/pull/1'};
			if(state.lost){throw Error('Connection lost after creation');}
			return state.pr;
		}
		assert.fail(url);
	};
	return state;
}
test('approved draft is idempotent after an interrupted push or lost response',async()=>{
	for (const pushed of [true,false]) {
		const state=github();
		if(pushed){state.ref={object:{sha:'change'}};}
		state.lost=true;
		const url=await draft(env,proposal,state.api);
		assert.equal(await draft(env,proposal,state.api),url);
		assert.equal(state.calls.filter(([url])=>url==='pulls').length,1);
		assert.equal(state.calls.filter(([url])=>url==='git/refs').length,pushed?0:1);
	}
});
test('publication fails closed for missing consent, stale base, revoked access or altered scope',async()=>{
	const state=github();
	await assert.rejects(draft({...env,APPROVED:'false'},proposal,state.api));
	await assert.rejects(draft({...env,GITHUB_REF:'refs/heads/test'},proposal,state.api));
	await assert.rejects(draft(env,{...proposal,run:'101'},state.api));
	await assert.rejects(draft(env,{...proposal,changed:{'README.md':'unapproved'}},state.api));
	await assert.rejects(draft(env,proposal,async()=>{throw Error('403');}),/403/);
	state.base='moved';
	await assert.rejects(draft(env,proposal,state.api),/changed/);
	assert.ok(state.calls.every(([,data])=>!data));
});
test('verification, retry and PR permissions stay separate',()=>{
	const workflow=readFileSync('.github/workflows/codenith-autonomous.yml','utf8');
	const [agent,publish]=workflow.split('\n  draft:\n');
	assert.doesNotMatch(agent,/contents: write|pull-requests: write/);
	assert.match(agent,/persist-credentials: false/);
	assert.equal(agent.match(/node scripts\/codenith-autonomous.mjs\n/g).length,5);
	assert.match(publish,/success\(\) && inputs.draft/);
	assert.match(publish,/needs: agent/);
});
