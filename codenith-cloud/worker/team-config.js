// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const namePattern=/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/;
const toolPattern=/^[A-Za-z0-9_.-]{1,80}$/;
const text=(v,n=4000)=>typeof v==='string' && v.trim().length>0 && v.length<=n && !v.includes('\0');
const unique=values=>new Set(values).size===values.length;
const object=value=>value && typeof value==='object' && !Array.isArray(value);
const key=item=>item.kind+'/'+item.name.toLowerCase();
const size=v=>new TextEncoder().encode(JSON.stringify(v)).length;

// Reconstruct each record so credentials, arbitrary commands and unknown options cannot hitch a ride.
export function normalize(items,check) {
	check(Array.isArray(items) && items.length<=40 && size(items)<=32768,'Use at most 40 entries and 32 KiB per scope.');
	const named=item=>{
		check(object(item) && text(item.name,48) && namePattern.test(item.name.trim()),'Use a short name starting with a letter or number.');
		return item.name.trim();
	};
	const skill=item=>{
		const name=named(item);
		check(text(item.instructions) && ['audit','tidy'].includes(item.mode??'audit'),'Each skill needs instructions and an audit or tidy operation.');
		const tools=item.tools??[];
		check(Array.isArray(tools) && tools.length<=20 && unique(tools) && tools.every(t=>typeof t==='string' && t.split('/').length===2 && t.split('/').every(p=>toolPattern.test(p))),'Use server/tool names for skills.');
		return {name,mode:item.mode??'audit',instructions:item.instructions.trim(),tools};
	};
	const result=items.map(item=>{
		const name=named(item),kind=item.kind;
		const base={kind,name};
		switch(kind) {
			case 'rule':
				check(text(item.body) && ['guide','audit','tidy','edit','mcp'].includes(item.action) &&
					['allow','deny'].includes(item.effect),'Choose a rule action and effect and describe it.');
				return {...base,body:item.body.trim(),action:item.action,effect:item.effect};
			case 'knowledge':
				check(text(item.body),'Enter up to 4,000 characters of reference text.');
				return {...base,body:item.body.trim()};
			case 'hook':
				check(['start','approval'].includes(item.event) && ['conflicts','todos','whitespace'].includes(item.check),'Select a supported hook and check.');
				return {...base,event:item.event,check:item.check};
			case 'skill': return {kind,...skill(item)};
			case 'plugin': {
				check(Array.isArray(item.skills) && item.skills.length && item.skills.length<=12 && !item.commands,'Supply 1–12 skills without executable commands.');
				const skills=item.skills.map(skill);
				check(unique(skills.map(s=>s.name.toLowerCase())),'Duplicate plugin skill.');
				return {...base,skills};
			}
			case 'mcp':
				check(toolPattern.test(name) && Array.isArray(item.tools) && item.tools.length && item.tools.length<=20 &&
					unique(item.tools) && item.tools.every(t=>typeof t==='string' && toolPattern.test(t)) &&
					Object.keys(item).every(k=>['name','tools','kind'].includes(k)),'Register a server alias and exact tool names only.');
				return {...base,tools:item.tools};
			default: check(false,'Unknown configuration type.');
		}
	});
	check(unique(result.map(key)) && size(result)<=32768,'Each kind needs distinct names and the saved configuration must fit 32 KiB.');
	return result;
}

export function resolveSettings(parent,local) {
	const catalog=new Map(),rules=[],hooks=[],blocked=new Set();
	for (const [scope,entries] of [['team',parent],['project',local]]) {
		for (const item of entries) {
			const entry={...item,scope};
			if (item.kind==='rule') {
				rules.push(entry);
				if (item.effect==='deny' && item.action!=='guide') { blocked.add(item.action); }
			} else if (item.kind==='hook') { hooks.push(entry); }
			else { catalog.set(key(item),entry); }
		}
	}
	const knowledge=[],skills=[],tools=[];
	for (const item of catalog.values()) {
		if (item.kind==='knowledge') { knowledge.push(item); }
		if (item.kind==='skill') { skills.push({...item,id:'skill/'+item.name}); }
		if (item.kind==='plugin') {
			for (const skill of item.skills) { skills.push({...skill,id:'plugin/'+item.name+'/'+skill.name,scope:item.scope}); }
		}
		if (item.kind==='mcp' && !blocked.has('mcp')) {
			// A project can narrow the team allowlist, never register or resurrect a tool.
			const server=parent.find(p=>p.kind==='mcp' && p.name===item.name);
			for (const tool of item.tools) { if (server?.tools.includes(tool)) { tools.push(item.name+'/'+tool); } }
		}
	}
	for (const skill of skills) { skill.tools=skill.tools.filter(t=>tools.includes(t)); }
	const conflicts=[...blocked].filter(action=>rules.some(r=>r.action===action && r.effect==='allow'));
	return {rules,hooks,knowledge,skills,tools,blocked:[...blocked],conflicts};
}

export function enforce(policy,event,mode,files,check) {
	check(!policy.blocked.includes(mode),'Shared rules block '+mode+'.',403);
	const checks={conflicts:/^(?:<<<<<<<|=======|>>>>>>>)/m,todos:/\b(?:TODO|FIXME)\b/i,whitespace:/[ \t]+\r?$/m};
	for (const hook of policy.hooks) {
		if (hook.event!==event) { continue; }
		const path=Object.keys(files).find(p=>checks[hook.check].test(files[p]));
		check(!path,'Hook “'+hook.name+'” blocked '+event+' in '+path+' ('+hook.check+').',409);
	}
}

export async function configuration(db,input,team,project,owner,{json,check,current}) {
	const query=(statement,...args)=>db.prepare(statement).bind(...args);
	const row=await query(`SELECT t.config AS parent,t.config_rev AS parent_rev,p.config,p.config_rev,p.id
		FROM teams t LEFT JOIN team_projects p ON p.team=t.id AND p.id=? WHERE t.id=?`,project,team).first();
	check(row && (!project || row.id),'Project unavailable.',404);
	const parent=JSON.parse(row.parent),entries=project?JSON.parse(row.config):parent;
	const version=project?row.config_rev:row.parent_rev;
	if (input.action==='teamConfig') {
		const history=owner?(await query('SELECT version,body,replaced FROM config_history WHERE team=? AND project IS ? ORDER BY version DESC',team,project||null).all()).results:[];
		await current();
		return json({entries,version,parentVersion:row.parent_rev,history,policy:resolveSettings(parent,project?entries:[])});
	}
	check(owner,'Only the owner can change shared settings.',403);
	check(input.version===version && (!project || input.parentVersion===row.parent_rev),'Configuration changed. Reopen before saving.',409);
	let items=input.entries;
	if (input.restore!==undefined) {
		check(Number.isSafeInteger(input.restore) && input.confirm===true,'Confirm the version to restore.');
		const previous=await query('SELECT body FROM config_history WHERE team=? AND project IS ? AND version=?',team,project||null,input.restore).first();
		check(previous,'Version unavailable.',404);
		items=JSON.parse(previous.body);
	}
	const next=normalize(items,check);
	if (project) {
		for (const entry of next.filter(e=>e.kind==='mcp')) {
			const server=parent.find(s=>s.kind==='mcp' && s.name===entry.name);
			check(server && entry.tools.every(t=>server.tools.includes(t)),'Only tools registered by this team can be selected.',403);
		}
	}
	const body=JSON.stringify(next);
	check(body!==JSON.stringify(entries),'No configuration changes.');
	const result=project ? await query(`UPDATE team_projects SET config=?,config_rev=config_rev+1
		WHERE id=? AND team=? AND config_rev=? AND EXISTS(SELECT 1 FROM teams WHERE id=? AND config_rev=?)`,
		body,project,team,version,team,row.parent_rev).run() :
		await query('UPDATE teams SET config=?,config_rev=config_rev+1 WHERE id=? AND config_rev=?',body,team,version).run();
	check(result.meta.changes===1,'Concurrent change. Reopen before saving.',409);
	return json({version:version+1});
}

// Use only operator-provisioned endpoints. Calls are explicit and results are transient.
export async function runTool(env,team,input,allowed,authorize,check,unlock) {
	check(input.confirm===true && typeof input.tool==='string' && allowed.includes(input.tool),'Tool unavailable or unconfirmed.',403);
	check(object(input.args) && size(input.args)<=8192,'Use a JSON object up to 8 KiB.');
	const [alias,name]=input.tool.split('/');
	let server;
	try { server=JSON.parse(env.TEAM_MCP||'{}')[team]?.[alias]; } catch {}
	check(server && Array.isArray(server.tools) && server.tools.includes(name),'Tool is not enabled for this team on this deployment.',403);
	let url;
	try { url=new URL(server.url); } catch {}
	check(url?.protocol==='https:' && !url.username && !url.password && !url.hash,'Check the server deployment.',503);
	const protocolVersion='2025-06-18';
	const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
	if (server.managed===true) { headers.Authorization='Bearer '+await unlock(alias,url.href); }
	else if (server.token) { headers.Authorization='Bearer '+server.token; }
	await authorize();
	const signal=AbortSignal.timeout(15000);
	async function rpc(method,params,id) {
		const response=await fetch(url,{method:'POST',headers,redirect:'error',signal,body:JSON.stringify({jsonrpc:'2.0',method,params,id})});
		if (!response.ok) { throw Error(); }
		if (!id) { if (response.status!==202) { throw Error(); } return; }
		if (!response.headers.get('content-type')?.startsWith('application/json')) { throw Error(); }
		const session=response.headers.get('mcp-session-id');
		if (id===1 && session) { headers['Mcp-Session-Id']=session; }
		let length=0,body='';
		const decoder=new TextDecoder();
		for await (const chunk of response.body) {
			length+=chunk.byteLength;
			if (length>131072) { throw Error(); }
			body+=decoder.decode(chunk,{stream:true});
		}
		const packet=JSON.parse(body+decoder.decode());
		if (packet.jsonrpc!=='2.0' || packet.id!==id || packet.error || !packet.result) { throw Error(); }
		return packet.result;
	}
	try {
		const init=await rpc('initialize',{protocolVersion,capabilities:{},clientInfo:{name:'Codenith Cloud',version:'0.9.0'}},1);
		if (init.protocolVersion!==protocolVersion || !init.capabilities?.tools) { throw Error(); }
		headers['MCP-Protocol-Version']=protocolVersion;
		await authorize();
		await rpc('notifications/initialized',{});
		await authorize();
		const result=await rpc('tools/call',{name,arguments:input.args},2);
		await authorize();
		if (result.isError || !Array.isArray(result.content)) { throw Error(); }
		return result.content.filter(p=>p.type==='text' && typeof p.text==='string').map(p=>p.text).join('\n').slice(0,8000);
	} catch (error) {
		if (error instanceof Response) { throw error; }
		check(false,'MCP call failed. Check the server before retrying. A remote action may have completed.',502);
	}
}
