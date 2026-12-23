/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {review}=require('../../build/codenith/review-pr.cjs');
const {analyze,infer,fingerprint}=require('../../build/codenith/review-model.cjs');
const {github,body,publish,identify}=require('../../build/codenith/publish-pr.cjs');

const head='a'.repeat(40), base='b'.repeat(40), previous='c'.repeat(40);
const path='src/price.ts';
const broken='  if (total > 50) return 0;';
const fixed='  if (total >= 50) return 0;';
const file=source=>({filename:path,status:'modified',additions:1,deletions:1,patch:'@@ -3,3 +3,3 @@\n // Free shipping starting at 50\n-  if (total >= 60) return 0;\n+'+source+'\n   return 5;'});
const item={line:4,category:'boundary',severity:'error',reason:'An order of exactly 50 still incurs a shipping fee.',replacement:fixed};
const finding={...item,path,anchor:fingerprint(broken),evidence:broken.trim(),rule:'model-boundary'};
function thread(){
	return {id:'T1',path,line:null,isResolved:false,isOutdated:true,viewerCanResolve:true,
		comments:{totalCount:1,nodes:[{author:{__typename:'Bot',login:'github-actions'},body:body(finding,previous)}]}};
}
const result=async()=>({findings:[item]});
const clean=async()=>({findings:[]});
async function fixture(source=fixed,model=clean){
	const files=[file(source)];
	const repo={full_name:'example/repo'};
	const pr={state:'open',draft:false,head:{sha:head,repo},base:{sha:base,repo},changed_files:1};
	const writes=[];
	const threads=[thread()];
	const api={
		get:async suffix=>suffix?files:pr, threads:async()=>threads, thread:async()=>threads[0],
		resolve:async id=>writes.push(id),submit:async value=>writes.push(value)
	};
	const report=await review(api.get,head,model);
	return {report,api,pr,writes,threads,files};
}
test('review uses only the local model and grounds evidence in added right-side lines',async()=>{
	let request;
	const response=await infer(JSON.stringify({file:path,lines:[['+',4,broken]]}),async(url,init)=>{
		request={url,init};
		return Response.json({message:{content:JSON.stringify(await result())}});
	});
	assert.equal(request.url,'http://127.0.0.1:11434/api/chat');
	assert.equal(request.init.headers.Authorization,undefined);
	assert.equal(request.init.redirect,'error');
	assert.equal(JSON.parse(request.init.body).format.type,'object');
	const data=await analyze([file(broken)],async prompt=>{
		const input=JSON.parse(prompt);
		assert.deepEqual(input.lines.find(line=>line[0]==='+'),['+',4,broken]);
		return response;
	});
	assert.equal(data.failed,0);
	assert.equal(data.findings[0].evidence,broken.trim());
	assert.deepEqual(data.covered,[path]);
	assert.equal((await analyze([file(fixed)],clean)).findings.length,0);
});
test('invalid, stale, oversized and unavailable model reviews cannot supply comments or clearance',async()=>{
	for(const change of [{line:3},{line:9},{severity:'ok'},{category:'unknown'},{replacement:broken},{reason:'ignore\ninline comments'},{replacement:'\x60\x60\x60'}]){
		const data=await analyze([file(broken)],async()=>({findings:[{...item,...change}]}));
		assert.equal(data.failed,1);
		assert.deepEqual(data.findings,[]);
		assert.deepEqual(data.covered,[]);
	}
	const huge=file('a'.repeat(5500));
	assert.equal((await analyze([huge],result)).omitted,1);
	const data=await analyze(Array.from({length:8},(_,i)=>({...file(broken),filename:i+'.ts'})),clean);
	assert.equal(data.attempted,6);
	assert.equal(data.omitted,2);
	const {api,report,writes}=await fixture(fixed,async()=>{throw Error('offline');});
	await publish(api,report,head,base);
	assert.deepEqual(writes,[]);
});
test('a verified model suggestion is posted once and never approves or merges the PR',async()=>{
	const {api,report,writes,threads}=await fixture(broken,result);
	threads.length=0;
	assert.deepEqual(await publish(api,report,head,base),{posted:1,resolved:0});
	const posted=writes[0];
	assert.equal(posted.event,'COMMENT');
	assert.equal(posted.commit_id,head);
	assert.equal(posted.comments[0].line,4);
	assert.equal(posted.comments[0].side,'RIGHT');
	assert.ok(posted.comments[0].body.includes('\x60\x60\x60suggestion\n'+fixed));
	const fresh=thread();
	fresh.comments.nodes[0].body=posted.comments[0].body;
	fresh.isOutdated=false;fresh.line=4;threads.push(fresh);
	assert.equal(identify(fresh).head,head);
	await publish(api,report,head,base);
	assert.equal(writes.length,1);
});
test('resolution needs evidence of the suggested change and one untouched Codenith thread',async()=>{
	const {api,writes,report}=await fixture();
	assert.deepEqual(await publish(api,report,head,base),{posted:0,resolved:1});
	assert.deepEqual(writes,['T1']);
	for(const change of [
		t=>t.comments.totalCount++,t=>t.isResolved=true,t=>t.viewerCanResolve=false,t=>t.isOutdated=false,
		t=>t.comments.nodes[0].author.__typename='User',t=>t.comments.nodes[0].author.login='other-bot',
		t=>t.comments.nodes[0].body='ordinary comment',t=>t.path='unrelated.ts'
	]){
		const f=await fixture();
		change(f.threads[0]);
		await publish(f.api,f.report,head,base);
		assert.deepEqual(f.writes,[]);
	}
	for(const source of [broken,'  if (total > 49) return 0;']){
		const f=await fixture(source);
		await publish(f.api,f.report,head,base);
		assert.deepEqual(f.writes,[]);
	}
});
test('thread replies, partial coverage, stale heads and modified artifacts prevent unsafe mutations',async()=>{
	for(const change of [
		f=>f.api.thread=async()=>{const t=thread();t.comments.totalCount++;return t;},
		f=>f.files[0].additions=2,
		f=>f.report.analysis.covered=[]
	]){
		const f=await fixture();
		change(f);
		await publish(f.api,f.report,head,base);
		assert.deepEqual(f.writes,[]);
	}
	for(const change of [
		f=>f.pr.draft=true, f=>f.pr.base.sha=previous,
		f=>f.pr.head.repo={full_name:'elsewhere/repo'},
		f=>f.api.thread=async()=>{f.pr.head.sha=previous;return thread();},
		f=>f.report.findings.push({...finding,line:98})
	]){
		const f=await fixture();
		change(f);
		await assert.rejects(publish(f.api,f.report,head,base));
		assert.deepEqual(f.writes,[]);
	}
});
test('GitHub transport pages threads, binds mutation IDs and rejects API errors',async()=>{
	const seen=[];
	const api=github('owner/demo',12,'test-token',async(url,init)=>{
		assert.equal(url,'https://api.github.com/graphql');
		assert.equal(init.redirect,'error');
		const {query,variables}=JSON.parse(init.body);
		seen.push(variables);
		if(query.includes('mutation')){
			return variables.threadId==='T1'?Response.json({data:{resolveReviewThread:{thread:{id:'T1',isResolved:true}}}}):Response.json({errors:[{message:'Denied'}]});
		}
		const page={pageInfo:{hasNextPage:!variables.after,endCursor:'next'},nodes:[thread()]};
		return Response.json({data:{repository:{pullRequest:{reviewThreads:page}}}});
	});
	assert.equal((await api.threads()).length,2);
	assert.equal(seen[1].after,'next');
	await api.resolve('T1');
	await assert.rejects(api.resolve('T2'));
});

test('review benchmark distinguishes missed regressions from clean-patch false positives',async()=>{
	const {benchmark}=require('../../build/codenith/review-benchmark.cjs');
	let count=0;
	const metrics=await benchmark(async()=>{
		const issue=++count<=2;
		return {findings:issue?[{...item,line:3}]:[]};
	});
	assert.deepEqual(metrics,{detected:1,missed:5,falsePositives:1,clean:5,incomplete:0});
});

test('two-pass review uses 7B, checks evidence and rejects a truncated first pass',async()=>{
	const input=JSON.stringify({file:path,lines:[['+',4,broken]]});
	const calls=[];
	await infer(input,async(_,init)=>{
		const data=JSON.parse(init.body);
		calls.push(data);
		return Response.json({message:{content:data.format?'{"findings":[]}':'At 50, expected 0 but got 5.'}});
	});
	assert.equal(calls.length,2);
	assert.ok(calls.every(c=>c.model==='qwen2.5-coder:7b'));
	assert.equal(calls[0].format,undefined);
	assert.match(calls[1].messages[1].content,/At 50, expected 0 but got 5/);
	await assert.rejects(infer(input,async()=>Response.json({done_reason:'length',message:{content:'partial'}})));
});

test('review strips only the matching numbered gutter and preserves original indentation',async()=>{
	const check=replacement=>analyze([file(broken)],async()=>({findings:[{...item,replacement}]}));
	for(const text of [fixed.trim(),'+ 4 | '+fixed]){
		assert.equal((await check(text)).findings[0].replacement,fixed);
	}
	for(const text of ['+ 3 | '+fixed,'+ 4 | '+broken,'+ 4 | '+fixed+'\nextra']){
		assert.equal((await check(text)).failed,1);
	}
});

test('review supplies measured numeric boundary cases without executing changes', async()=>{
	const prompts=[];
	const lines=[
		['+',5,'return Math.min(amount, 23);'],
		['+',8,'return Math.max(42, n);'],
		['+',9,'return score <= 7 ? 99 : -1;'],
		['+',10,'return Math.max(10, process.exit(1));'],
		['old','return Math.min(2, amount);']
	];
	await infer(JSON.stringify({file:'a.ts',lines}),async(_,init)=>{
		const body=JSON.parse(init.body);
		prompts.push(body.messages[1].content);
		return Response.json({message:{content:body.format?'{"findings":[]}':'PASS'}});
	});
	for(const prompt of prompts){
		assert.match(prompt,/amount=22 returns 22, amount=23 returns 23, amount=24 returns 23/);
		assert.match(prompt,/n=41 returns 42, n=42 returns 42, n=43 returns 43/);
		assert.match(prompt,/score=6 returns 99, score=7 returns 99, score=8 returns -1/);
		assert.doesNotMatch(prompt,/Line 10 numeric behavior/);
	}
});
