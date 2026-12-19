/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';

const { review } = require('./review-pr.cjs');
const { model, fingerprint, patchLines, validate } = require('./review-model.cjs');
const marker = /^<!-- codenith:v1 ([a-f0-9]{40}) ([a-z-]+) ([a-f0-9]{64}) ([a-f0-9]{64}|-) -->$/;
const fields = 'id path line isResolved isOutdated viewerCanResolve comments(first:1){totalCount nodes{body author{__typename login}}}';
function identify(thread){
	const root=thread.comments?.nodes?.[0];
	if(root?.author?.__typename!=='Bot' || !['github-actions','github-actions[bot]'].includes(root.author.login)){return;}
	const match=marker.exec(root.body.split('\n')[0]);
	if(!match){return;}
	const [,head,rule,anchor,fix]=match;
	return {head,rule,anchor,fix};
}
function body(f,head){
	const fix=f.replacement?.trim()?fingerprint(f.replacement):'-';
	const lines=['<!-- codenith:v1 '+[head,f.rule,f.anchor,fix].join(' ')+' -->',
		'**Codenith · '+f.severity+' · '+f.rule+'**','',
		// Do not render model text as links, mentions, images or task instructions.
		'~~~text', f.reason.replaceAll('~','～').replaceAll('@','＠'), '~~~',
		'','Evidence','~~~text', f.evidence.replaceAll('~','～'), '~~~'];
	if(f.replacement!==undefined && !f.replacement.includes('\x60\x60\x60')){
		lines.push('','\x60\x60\x60suggestion',f.replacement,'\x60\x60\x60');
	}
	return lines.join('\n');
}

// Recompute rules and verify the model artifact against the current right side.
// The reporting job cannot choose API endpoints, issue numbers or thread IDs.
function accepted(report, current, files){
	if(report.head!==current.head || report.base!==current.base || !Array.isArray(report.findings) ||
		report.analysis?.model!==model || !Array.isArray(report.analysis.covered)){throw Error('Unverified review artifact.');}
	const findings=[...current.findings];
	for(const item of report.findings){
		if(!item.rule?.startsWith('model-')){continue;}
		const file=files.get(item.path);
		const source=file?.added.get(item.line);
		if(!file?.complete || !validate({...item,category:item.rule.slice(6)},source) || item.anchor!==fingerprint(source)){
			throw Error('Finding does not match the reviewed code.');
		}
		if(!findings.some(f=>f.path===item.path && f.line===item.line)){
			findings.push({...item,evidence:source.trim()});
		}
	}
	return findings.filter(f=>f.evidence && !/[\r\n]/.test(f.evidence));
}

function canResolve(thread,report,current,files,findings){
	const old=identify(thread);
	if(!old || old.head===current.head || thread.isResolved || !thread.isOutdated ||
		!thread.viewerCanResolve || thread.comments.totalCount!==1 || current.missing || current.skipped ||
		report.analysis.failed!==0){return false;}
	const file=files.get(thread.path);
	if(file?.status==='removed'){return true;}
	if(!file?.complete || file.status==='renamed' || !report.analysis.covered.includes(thread.path)){return false;}
	if(findings.some(f=>f.path===thread.path && (f.rule===old.rule || f.anchor===old.anchor))){return false;}
	const additions=[...file.added.values()].map(fingerprint);
	if(additions.includes(old.anchor)){return false;}
	// The model going silent is insufficient. Require the suggested replacement
	// in the new diff, or a removed debugger statement with a clean rule pass.
	return old.fix!=='-' ? additions.includes(old.fix) : old.rule==='debugger';
}

async function publish(api,report,head,base){
	const revision=async()=>{
		const pr=await api.get('');
		if(pr.draft || pr.state!=='open'||pr.head.sha!==head||pr.base.sha!==base ||
			!pr.head.repo || pr.head.repo.full_name!==pr.base.repo.full_name){
			throw Error('PR changed or is ineligible for publication.');
		}
	};
	await revision();
	const files=new Map();
	const current=await review(api.get,head,undefined,rows=>{
		for(const file of rows){files.set(file.filename,{status:file.status,...patchLines(file)});}
	});
	if(current.base!==base){throw Error('Base changed before publication.');}
	const findings=accepted(report,current,files);
	const threads=await api.threads();
	const comments=[];
	for(const f of findings){
		if(comments.length>=8){break;}
		if(!files.get(f.path)?.complete || !files.get(f.path).added.has(f.line)){continue;}
		if(threads.some(thread=>{
			const old=identify(thread);
			return old && thread.path===f.path && old.rule===f.rule && old.anchor===f.anchor &&
				(thread.line===f.line || thread.isOutdated || old.head===head);
		})){continue;}
		comments.push({path:f.path,line:f.line,side:'RIGHT',body:body(f,head)});
	}
	if(comments.length){
		await revision();
		await api.submit({commit_id:head,event:'COMMENT',body:'Codenith review · '+head.slice(0,12)+' · Verify suggested edits before applying.',comments});
	}
	let resolved=0;
	for(const thread of threads.filter(t=>canResolve(t,report,current,files,findings)).slice(0,20)){
		const now=await api.thread(thread.id);
		if(!now || now.id!==thread.id || now.path!==thread.path ||
			now.comments.nodes[0]?.body!==thread.comments.nodes[0].body ||
			!canResolve(now,report,current,files,findings)){continue;}
		await revision();
		await api.resolve(thread.id);
		resolved++;
	}
	return {posted:comments.length,resolved};
}

function github(repo,number,token,transport=fetch){
	const [owner,name]=repo.split('/');
	const path='/repos/'+repo+'/pulls/'+number;
	async function request(target,payload){
		const response=await transport('https://api.github.com'+target,{
			method:payload?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(20000),
			headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'},
			body:payload?JSON.stringify(payload):undefined
		});
		if(!response.ok){throw Error('GitHub review operation failed ('+response.status+').');}
		return response.json();
	}
	async function graph(query,variables){
		const result=await request('/graphql',{query,variables});
		if(result.errors?.length || !result.data){throw Error('GitHub review thread access failed. Check workflow permissions.');}
		return result.data;
	}
	return {
		get:suffix=>request(path+suffix),
		submit:review=>request(path+'/reviews',review),
		async threads(){
			const threads=[];
			let after=null;
			for(let page=0;page<20;page++){
				const result=await graph('query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:50,after:$after){pageInfo{hasNextPage endCursor} nodes{'+fields+'}}}}}',
					{owner,name,number,after});
				const data=result.repository.pullRequest.reviewThreads;
				threads.push(...data.nodes);
				if(!data.pageInfo.hasNextPage){return threads;}
				after=data.pageInfo.endCursor;
			}
			throw Error('Review history too large to reconcile safely.');
		},
		async thread(id){
			return (await graph('query($id:ID!){node(id:$id){... on PullRequestReviewThread{'+fields+'}}}',{id})).node;
		},
		async resolve(threadId){
			const result=await graph('mutation($threadId:ID!){resolveReviewThread(input:{threadId:$threadId}){thread{id isResolved}}}',{threadId});
			const done=result.resolveReviewThread?.thread;
			if(!done?.isResolved || done.id!==threadId){throw Error('GitHub did not confirm resolution.');}
		}
	};
}
async function run(){
	const {GITHUB_REPOSITORY,GITHUB_TOKEN,PR_NUMBER,PR_HEAD,PR_BASE}=process.env;
	if(!/^\d+$/.test(PR_NUMBER) || ![PR_HEAD,PR_BASE].every(s=>/^[a-f0-9]{40}$/.test(s)) || !GITHUB_TOKEN){throw Error('Invalid review input.');}
	const report=JSON.parse(require('node:fs').readFileSync('report/codenith-review.json','utf8'));
	const result=await publish(github(GITHUB_REPOSITORY,Number(PR_NUMBER),GITHUB_TOKEN),report,PR_HEAD,PR_BASE);
	console.log('Codenith posted %d comments and resolved %d obsolete threads.',result.posted,result.resolved);
}
module.exports={publish,github,body,canResolve,identify};
if(require.main===module){run().catch(error=>{console.error(error.message);process.exitCode=1;});}
