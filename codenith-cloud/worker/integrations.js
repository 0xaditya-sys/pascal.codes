// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// This module is deployed only to the automation worker. The dashboard never receives tokens.
import { deliver } from './index.js';

const encode=text=>new TextEncoder().encode(text);
const reply=status=>new Response(null,{status});
const check=(ok,status=403)=>{ if (!ok) { throw reply(status); } };
const numeric=value=>Number.isSafeInteger(value) && value>0;
const digits=value=>typeof value==='string' && /^[1-9]\d{0,20}$/.test(value);
const identifier=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const timestamp=value=>typeof value==='string' && /^\d{10,12}\.\d{6}$/.test(value);
const fresh=(value,window=300000)=>check(Number.isSafeInteger(value) && Math.abs(Date.now()-value)<=window,400);
const base64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));

function configuration(env,rule) {
	const config=JSON.parse(env.CODENITH_INTEGRATIONS || '{}')[rule.id];
	check(config?.provider===rule.source && config.repository===rule.repository,503);
	for (const key of ['actor','signingSecret','token']) {
		check(typeof config[key]==='string' && config[key].trim().length>0,503);
	}
	const fields={
		github:[], slack:['team','channel','bot'], linear:['organization','issue'],
		jira:['site','project'], teams:['tenant','team','channel','group']
	}[rule.source];
	check(fields && fields.every(k=>typeof config[k]==='string' && config[k].length>0 && config[k].length<200),503);
	if (rule.source==='jira') { check(/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/.test(config.site),503); }
	// Token rotation may resume deliveries. A changed destination or actor must never inherit old messages.
	const scope=JSON.stringify([rule.source,rule.repository,config.actor,...fields.map(k=>config[k])]);
	return {config,scope};
}

async function authenticate(headers,raw,c) {
	let secret=encode(c.signingSecret), signature, bytes=raw;
	if (c.provider==='teams') {
		const match=/^HMAC ([A-Za-z0-9+/]{43}=)$/i.exec(headers.get('authorization') || '');
		check(match,401);
		secret=base64(c.signingSecret);
		signature=base64(match[1]);
	} else {
		let hex;
		if (c.provider==='slack') {
			const time=headers.get('x-slack-request-timestamp');
			check(/^\d{10}$/.test(time),401);
			fresh(Number(time)*1000);
			const prefix=encode('v0:'+time+':');
			bytes=new Uint8Array(prefix.length+raw.length);
			bytes.set(prefix);
			bytes.set(raw,prefix.length);
			hex=/^v0=([a-f0-9]{64})$/.exec(headers.get('x-slack-signature') || '')?.[1];
		} else if (c.provider==='linear') {
			hex=headers.get('linear-signature');
		} else {
			const header=c.provider==='jira'?'x-hub-signature':'x-hub-signature-256';
			hex=/^sha256=([a-f0-9]{64})$/.exec(headers.get(header) || '')?.[1];
		}
		check(/^[a-f0-9]{64}$/.test(hex),401);
		signature=Uint8Array.from(hex.match(/../g),pair=>parseInt(pair,16));
	}
	const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['verify']);
	check(await crypto.subtle.verify('HMAC',key,signature,bytes),401);
}

function command(data,c,kind) {
	const expected='/codenith '+kind;
	switch (c.provider) {
		case 'github': {
			const {issue,comment,sender}=data;
			if (data.action!=='created' || issue?.pull_request || issue?.state!=='open' || comment?.body!==expected) { return; }
			check(data.repository?.full_name?.toLowerCase()===c.repository && numeric(issue.number) && numeric(comment.id));
			check(sender?.type==='User' && comment.user?.type==='User' && numeric(sender.id) && sender.id===comment.user.id &&
				String(sender.id)===c.actor && ['OWNER','MEMBER','COLLABORATOR'].includes(comment.author_association));
			fresh(Date.parse(comment.created_at));
			return {event:String(comment.id),destination:String(issue.number),issueUrl:'https://github.com/'+c.repository+'/issues/'+issue.number+'#issuecomment-'+comment.id};
		}
		case 'slack': {
			const e=data.event;
			if (data.type!=='event_callback' || e?.type!=='app_mention' || e.bot_id || e.subtype ||
				![kind,expected].some(cmd=>e.text==='<@'+c.bot+'> '+cmd)) { return; }
			check(data.team_id===c.team && e.channel===c.channel && e.user===c.actor && !data.is_ext_shared_channel);
			check(timestamp(e.ts) && timestamp(e.thread_ts??e.ts));
			fresh(Math.floor(Number(e.ts)*1000));
			return {event:e.ts,destination:e.thread_ts??e.ts};
		}
		case 'linear': {
			const row=data.data;
			if (data.type!=='Comment' || data.action!=='create' || row?.body!==expected || row.botActor) { return; }
			check(data.organizationId===c.organization && row.issueId===c.issue && row.userId===c.actor && (!data.actor || data.actor.id===c.actor));
			check(identifier(row.id) && identifier(row.parentId??row.id));
			fresh(data.webhookTimestamp,60000);
			return {event:row.id,destination:row.parentId??row.id};
		}
		case 'jira': {
			const {issue,comment}=data;
			const body=comment?.body;
			const text=typeof body==='string'?body:body?.type==='doc' && body.content?.length===1 &&
				body.content[0].type==='paragraph' && body.content[0].content?.length===1 && body.content[0].content[0].type==='text' &&
				body.content[0].content[0].text;
			if (data.webhookEvent!=='comment_created' || text!==expected) { return; }
			check(comment.author?.accountId===c.actor && !comment.visibility && comment.jsdPublic!==false && !comment.jsdInternal);
			check(digits(comment.id) && digits(issue?.id) && issue.fields?.project?.key===c.project &&
				typeof issue.self==='string' && issue.self.startsWith('https://'+c.site+'/rest/api/'));
			fresh(data.timestamp);
			return {event:comment.id,destination:issue.id};
		}
		case 'teams': {
			const channel=data.channelData;
			if (data.type!=='message' || data.channelId!=='msteams' || typeof data.text!=='string') { return; }
			const text=data.text.replace(/^<at>[^<>]{1,100}<\/at>\s*/i,'').trim();
			if (text!==expected && text!==kind) { return; }
			check(data.from?.aadObjectId===c.actor && channel?.tenant?.id===c.tenant &&
				(channel.team?.id??channel.teamsTeamId)===c.team && (channel.channel?.id??channel.teamsChannelId)===c.channel);
			const root=data.replyToId??/;messageid=(\d+)$/.exec(data.conversation?.id || '')?.[1]??data.id;
			check(digits(data.id) && digits(root));
			fresh(Date.parse(data.timestamp));
			return {event:data.id,destination:root};
		}
	}
}

export async function receiveCommand(request,raw,rule,env,ctx) {
	const {config,scope}=configuration(env,rule);
	await authenticate(request.headers,raw,config);
	let data;
	try { data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
	catch { return reply(400); }
	check(data && typeof data==='object' && !Array.isArray(data),400);
	if (rule.source==='slack' && data.type==='url_verification' && typeof data.challenge==='string') {
		return Response.json({challenge:data.challenge});
	}
	const match=command(data,config,rule.kind);
	if (!match) { return reply(204); }
	const pending=[];
	const result=await deliver(env,{waitUntil:promise=>pending.push(promise)},rule,match.event,match.issueUrl,{destination:match.destination,scope});
	if (result.status===202) {
		const {id}=await result.json();
		ctx.waitUntil((async()=>{
			await Promise.allSettled([...pending,flushReplies(env,id)]);
			await flushReplies(env,id);
		})());
	}
	if (rule.source==='teams') { return Response.json({type:'message',text:result.status===202?'Codenith accepted the request.':'Codenith already received this request.'}); }
	return reply(200);
}

async function send(c,to,text) {
	let url,body,authorization='Bearer '+c.token;
	switch (c.provider) {
		case 'github':
			url='https://api.github.com/repos/'+c.repository+'/issues/'+to+'/comments';
			body={body:text};
			break;
		case 'slack':
			url='https://slack.com/api/chat.postMessage';
			body={channel:c.channel,thread_ts:to,text,unfurl_links:false,unfurl_media:false};
			break;
		case 'linear':
			url='https://api.linear.app/graphql';
			authorization=c.token;
			body={query:'mutation Reply($input: CommentCreateInput!) { commentCreate(input: $input) { success } }',
				variables:{input:{issueId:c.issue,parentId:to,body:text}}};
			break;
		case 'jira':
			url='https://'+c.site+'/rest/api/3/issue/'+to+'/comment';
			authorization='Basic '+c.token;
			body={body:{type:'doc',version:1,content:[{type:'paragraph',content:[{type:'text',text}]}]}};
			break;
		case 'teams':
			url='https://graph.microsoft.com/v1.0/teams/'+encodeURIComponent(c.group)+'/channels/'+encodeURIComponent(c.channel)+'/messages/'+to+'/replies';
			body={body:{contentType:'text',content:text}};
			break;
		default: throw Error('Unknown integration.');
	}
	const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
		headers:{Authorization:authorization,'Content-Type':'application/json','User-Agent':'Codenith-Cloud'},body:JSON.stringify(body)});
	if (!response.ok) { throw Error('Reply rejected.'); }
	if (c.provider==='slack' && (await response.json()).ok!==true) { throw Error('Slack rejected reply.'); }
	if (c.provider==='linear') {
		const value=await response.json();
		if (value.errors?.length || value.data?.commentCreate?.success!==true) { throw Error('Linear rejected reply.'); }
	}
}

// A short lease prevents simultaneous HTTP delivery and cron ticks from sending the same stage.
// Keep only provider routing IDs, the current stage, and an explicitly approved link.
export async function flushReplies(env,job=null) {
	const db=env.DB, now=Date.now();
	const rows=await db.prepare(`SELECT t.*,s.id,s.source,s.repository,j.status,j.kind
		FROM job_threads t JOIN subscriptions s ON s.id=t.subscription AND s.owner=t.owner AND s.space=t.space
		JOIN jobs j ON j.id=t.job AND j.owner=t.owner AND j.space=t.space
		WHERE (? IS NULL OR t.job=?) AND t.next_try<=? AND t.attempts<3 AND NOT EXISTS(SELECT 1 FROM incident_holds WHERE owner=t.owner)
		AND (t.stage=0 OR (t.stage=1 AND j.status IN ('completed','failed','cancelled'))
		 OR (t.stage=2 AND t.approved_pr IS NOT NULL AND j.status='completed'))
		ORDER BY t.next_try,t.job LIMIT 8`).bind(job,job,now).all();
	for (const row of rows.results) {
		const lease=Date.now()+60000;
		const claimed=await db.prepare(`UPDATE job_threads SET next_try=?,attempts=attempts+1
			WHERE job=? AND stage=? AND attempts=? AND next_try=? AND NOT EXISTS(SELECT 1 FROM incident_holds WHERE owner=job_threads.owner)`).bind(lease,row.job,row.stage,row.attempts,row.next_try).run();
		if (!claimed.meta.changes) { continue; }
		try {
			const {config,scope}=configuration(env,row);
			check(scope===row.scope);
			const text=row.stage===0?'Codenith accepted the '+row.kind+' task.':
				row.stage===1?'Codenith '+row.kind+' task '+row.status+'.':'Codenith · Approved pull request '+row.approved_pr;
			await send(config,row.destination,text);
		} catch {
			// Do not log provider responses, credentials, or private context. The next tick can retry.
			continue;
		}
		await db.prepare('UPDATE job_threads SET stage=stage+1,attempts=0,next_try=0 WHERE job=? AND stage=? AND next_try=?')
			.bind(row.job,row.stage,lease).run();
	}
}

// Run explicit read-only checks here so the private dashboard never needs provider tokens.
async function probe(env,row) {
	let config;
	try { config=configuration(env,row).config; } catch { return 'configuration'; }
	const c=config;
	const headers={Authorization:'Bearer '+c.token,'User-Agent':'Codenith-Cloud'};
	let url,body,valid;
	switch (c.provider) {
		case 'github':
			url='https://api.github.com/repos/'+c.repository;
			valid=v=>v.full_name?.toLowerCase()===c.repository;
			break;
		case 'slack':
			url='https://slack.com/api/auth.test';
			body='';
			valid=v=>v.ok===true && v.team_id===c.team;
			break;
		case 'linear':
			url='https://api.linear.app/graphql';
			headers.Authorization=c.token;
			headers['Content-Type']='application/json';
			body=JSON.stringify({query:'query CheckConnection { viewer { organization { id } } }'});
			valid=v=>!v.errors?.length && v.data?.viewer?.organization?.id===c.organization;
			break;
		case 'jira':
			url='https://'+c.site+'/rest/api/3/myself';
			headers.Authorization='Basic '+c.token;
			valid=v=>!!v.accountId && v.active!==false;
			break;
		case 'teams':
			url='https://graph.microsoft.com/v1.0/teams/'+encodeURIComponent(c.group)+'/channels/'+encodeURIComponent(c.channel);
			valid=v=>v.id===c.channel;
			break;
	}
	try {
		const response=await fetch(url,{headers,body,method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(5000)});
		if (!response.ok) {
			await response.body?.cancel();
			return [401,403].includes(response.status)?'denied':response.status===429?'rate limited':'unavailable';
		}
		return valid(await response.json())?'verified':'check identity or permissions';
	} catch { return 'unavailable'; }
}

export async function checkConnections(env) {
	const now=Date.now();
	const rows=await env.DB.prepare(`SELECT id,source,repository,probe_requested FROM subscriptions s
		WHERE probe_requested>probe_checked AND NOT EXISTS(SELECT 1 FROM incident_holds WHERE owner=s.owner)
		ORDER BY probe_requested,id LIMIT 5`).bind().all();
	await Promise.all(rows.results.map(async row=>{
		const result=await probe(env,row);
		await env.DB.prepare(`UPDATE subscriptions SET probe_checked=?,probe_result=?
			WHERE id=? AND probe_requested=? AND probe_checked<probe_requested`)
			.bind(Math.max(now,row.probe_requested),result,row.id,row.probe_requested).run();
	}));
}
