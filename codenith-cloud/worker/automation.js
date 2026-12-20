import { scim } from "./enterprise.js";
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Public Worker entry point. Never forward an HTTP request to the private dashboard.
import { receiveCommand, flushReplies, checkConnections } from './integrations.js';
import { pruneAudit } from './team-admin.js';
import { deliver, stepTeams, jobAPI } from './index.js';

const minute=60000;
const reply=status=>new Response(null,{status});
const validId=value=>Number.isSafeInteger(value) && value>0;
const encoder=new TextEncoder();

async function receive(request,env,ctx) {
	const match=/^\/hooks\/([a-f0-9-]{36})$/.exec(new URL(request.url).pathname);
	if (!match || request.method!=='POST') { return reply(404); }
	const header=request.headers.get('x-hub-signature-256') || '';

	if (request.headers.get('content-type')?.split(';')[0]!=='application/json' || !request.body) { return reply(415); }
	const limit=256*1024;
	if (Number(request.headers.get('content-length'))>limit) { return reply(413); }
	const rule=await env.DB.prepare("SELECT * FROM subscriptions WHERE id=? AND source!='schedule'").bind(match[1]).first();
	if (!rule) { return reply(401); }
	const integrated=['github','slack','linear','jira','teams'].includes(rule.source);
	if (!integrated && (!rule.secret || !/^sha256=[a-f0-9]{64}$/.test(header))) { return reply(401); }
	const buffer=new Uint8Array(limit);
	let length=0;
	for await (const chunk of request.body) {
		if (length+chunk.length>limit) { return reply(413); }
		buffer.set(chunk,length);
		length+=chunk.length;
	}
	const raw=buffer.subarray(0,length);
	if (integrated) { return receiveCommand(request,raw,rule,env,ctx); }
	const key=await crypto.subtle.importKey('raw',encoder.encode(rule.secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
	const signature=Uint8Array.from(header.slice(7).match(/../g),pair=>parseInt(pair,16));
	if (!await crypto.subtle.verify('HMAC',key,signature,raw)) { return reply(401); }
	let data;
	try { data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
	catch { return reply(400); }
	if (!data || typeof data!=='object' || Array.isArray(data)) { return reply(400); }
	// Bind deduplication to signed fields. GitHub delivery headers are not signed.
	let event, issueUrl=null;
	if (rule.source==='webhook') {
		if (typeof data.id!=='string' || !/^[a-zA-Z0-9_.:-]{1,80}$/.test(data.id) ||
			!Number.isSafeInteger(data.timestamp) || Math.abs(Date.now()-data.timestamp)>5*minute) { return reply(400); }
		event=data.id;
	} else {
		if (typeof data.repository?.full_name!=='string' || data.repository.full_name.toLowerCase()!==rule.repository) { return reply(403); }
		const type=request.headers.get('x-github-event');
		if (rule.delegate_id!=null) {
			const {issue,comment,sender}=data;
			if (type!=='issue_comment' || data.action!=='created' || issue?.pull_request || issue?.state!=='open' ||
				!validId(issue?.number) || !validId(comment?.id) || comment.body!=='/codenith '+rule.kind) { return reply(204); }
			if (sender?.type!=='User' || comment.user?.type!=='User' || sender.id!==rule.delegate_id ||
				comment.user.id!==rule.delegate_id || !['OWNER','MEMBER','COLLABORATOR'].includes(comment.author_association)) {
				return reply(403);
			}
			const timestamp=Date.parse(comment.created_at);
			if (!Number.isFinite(timestamp) || Math.abs(Date.now()-timestamp)>15*minute) { return reply(400); }
			event='comment:'+comment.id;
			issueUrl='https://github.com/'+rule.repository+'/issues/'+issue.number+'#issuecomment-'+comment.id;
		} else if (rule.source==='issue' && type==='issues' && data.action==='opened' && validId(data.issue?.id) && !data.issue.pull_request) {
			event=String(data.issue.id);
		} else if (rule.source==='ci' && type==='workflow_run' && data.action==='completed' && data.workflow_run?.conclusion==='failure'
			&& validId(data.workflow_run.id) && validId(data.workflow_run.run_attempt)) {
			event=data.workflow_run.id+':'+data.workflow_run.run_attempt;
		} else { return reply(204); }
	}
	const result=await deliver(env,ctx,rule,event,issueUrl);
	return reply(result.status);
}

// Use local calendar dates for receipts so the repeated hour runs at most once.
// A nonexistent wall time is skipped. Catch up a maximum of fifteen minutes.
export function dueDate(rule,until) {
	const format=new Intl.DateTimeFormat('en-CA',{timeZone:rule.zone,year:'numeric',month:'2-digit',day:'2-digit',
		hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
	for (let time=until; time>Math.max(rule.checked,until-15*minute); time-=minute) {
		const local=Object.fromEntries(format.formatToParts(time).map(p=>[p.type,p.value]));
		if (local.hour+':'+local.minute===rule.clock) { return [local.year,local.month,local.day].join('-'); }
	}
}

async function scheduled(controller,env,ctx) {
	const until=Math.floor(controller.scheduledTime/minute)*minute;
	const rows=await env.DB.prepare(`SELECT r.* FROM subscriptions r JOIN spaces s ON s.id=r.space AND s.owner=r.owner
		WHERE r.source='schedule' AND r.checked<? AND s.paused=0 AND NOT EXISTS(SELECT 1 FROM incident_holds WHERE owner=r.owner) ORDER BY r.checked,r.id LIMIT 80`).bind(until).all();
	let failed=false;
	for (const rule of rows.results) {
		try {
			const date=dueDate(rule,until);
			if (date) { await deliver(env,ctx,rule,date); }
			await env.DB.prepare('UPDATE subscriptions SET checked=? WHERE id=? AND checked=?').bind(until,rule.id,rule.checked).run();
		} catch (error) {
			// Do not advance a failed delivery. The next tick retries within the catch-up window.
			if (!(error instanceof Response && [409,410].includes(error.status))) { failed=true; }
		}
	}
	if (failed) { throw Error('Some scheduled checks could not be delivered.'); }
}

export default {
	async scheduled(controller,env,ctx) {
		await Promise.all([scheduled(controller,env,ctx),flushReplies(env),checkConnections(env),stepTeams(env.DB),pruneAudit(env.DB),
			env.DB.prepare('DELETE FROM live_apps WHERE expires<=?').bind(Date.now()).run(),
			env.DB.prepare('DELETE FROM push_devices WHERE expires<=?').bind(Date.now()).run()]);
	},
	async fetch(request,env,ctx) {
		if (new URL(request.url).pathname.startsWith("/scim/")) {
			try { return await scim(request,env); } catch { return reply(503); }
		}
		if (new URL(request.url).pathname.startsWith('/v1/')) {
			try { return await jobAPI(request,env,ctx); }
			catch (error) { return error instanceof Response ? error : reply(503); }
		}
		try { return await receive(request,env,ctx); }
		catch (error) { return reply(error instanceof Response ? error.status : 503); }
	}
};
