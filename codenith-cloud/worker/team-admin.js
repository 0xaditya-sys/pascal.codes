// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { managed, configured, tokenHash } from './enterprise.js';
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
export const pruneAudit=db=>query(db,`DELETE FROM team_audit WHERE created<?
	-86400000*(SELECT audit_days FROM teams WHERE id=team_audit.team)`,Date.now()).run();

function endpoints(env,team) {
	const result=new Map();
	try {
		const servers=JSON.parse(env.TEAM_MCP||'{}')[team]||{};
		for (const [alias,server] of Object.entries(servers)) {
			if (server?.managed!==true || !/^[\w-]{1,64}$/.test(alias)) { continue; }
			const url=new URL(server.url);
			if (url.protocol==='https:' && !url.username && !url.password && !url.hash) { result.set(alias,url.href); }
		}
	} catch { /* Ignore unconfigured endpoints. */ }
	return result;
}

export async function teamAdmin(db,user,input,{json,check,models,env,random,protect}) {
	const team=String(input.team??'');
	const row=await query(db,`SELECT allowed_models,policy_version,audit_days,allow_tools,allow_invites,allow_sharing,
		scim_hash IS NOT NULL AS provisioned FROM teams WHERE id=? AND owner=?`,team,user).first();
	check(row,'Only the team owner can manage team policy.',403);
	const policy={allowed:JSON.parse(row.allowed_models),version:row.policy_version,days:row.audit_days,
		tools:!!row.allow_tools,invites:!!row.allow_invites && !managed(env),sharing:!!row.allow_sharing,
		sso:configured(env),provisioned:!!row.provisioned};
	if (input.action==='teamPolicy') {
		const secrets=(await query(db,'SELECT alias,updated FROM team_secrets WHERE team=?',team).all()).results;
		return json({...policy,models,secrets,aliases:env.TEAM_SECRET_KEY?[...endpoints(env,team).keys()]:[]});
	}
	if (input.action==='teamDirectoryKey') {
		check(configured(env) && typeof input.revoke==='boolean','Configure Access first.');
		const token=input.revoke?null:random();
		const result=await query(db,'UPDATE teams SET scim_hash=? WHERE id=? AND owner=?',token?await tokenHash(token):null,team,user).run();
		check(result.meta.changes,'Team unavailable.',404);
		return json({token});
	}
	if (input.action==='teamSecret') {
		const {alias,value}=input;
		check(typeof alias==='string' && /^[\w-]{1,64}$/.test(alias),'Invalid endpoint.');
		if (value===null) {
			const deleted=await query(db,'DELETE FROM team_secrets WHERE team=? AND alias=?',team,alias).run();
			check(deleted.meta.changes,'No credential for this server.',404);
		} else {
			const url=endpoints(env,team).get(alias);
			check(url && env.TEAM_SECRET_KEY,'Enable managed credentials on this endpoint.',403);
			check(typeof value==='string' && /^[!-~]{1,4096}$/.test(value),'Use a nonempty bearer token.');
			const sealed=await protect({GITHUB_TOKEN_KEY:env.TEAM_SECRET_KEY},team,[alias,url],value);
			await query(db,`INSERT INTO team_secrets(team,alias,sealed,updated) VALUES(?,?,?,?)
				ON CONFLICT(team,alias) DO UPDATE SET sealed=excluded.sealed,updated=excluded.updated`,team,alias,sealed,Date.now()).run();
		}
		return json({saved:true});
	}
	if (input.action==='teamPrivacy') {
		const {days,sharing,tools,invites,version}=input;
		check(Number.isInteger(days) && days>=1 && days<=365 && [sharing,tools,invites].every(v=>typeof v==='boolean'),'Choose a retention from 1 to 365 days and set each permission.');
		check(version===policy.version,'Refresh team controls.',409);
		const saved=await query(db,`UPDATE teams SET audit_days=?,allow_sharing=?,allow_tools=?,allow_invites=?,policy_version=policy_version+1
			WHERE id=? AND owner=? AND policy_version=?`,days,+sharing,+tools,+(invites&&!managed(env)),team,user,version).run();
		check(saved.meta.changes,'Refresh team controls.',409);
		return json({version:version+1});
	}
	if (input.action==='teamReport') {
		const counts=await query(db,`SELECT count(*) AS members,count(CASE WHEN role='editor' THEN 1 END) AS editors,
			(SELECT count(*) FROM team_projects WHERE team=?) AS projects,
			(SELECT count(*) FROM team_members WHERE team=? AND code_hash IS NOT NULL AND expires>?) AS invitations,
			(SELECT count(*) FROM directory_users WHERE team=? AND active=1) AS provisionedUsers
			FROM team_members WHERE team=? AND code_hash IS NULL`,team,team,Date.now(),team,team).first();
		const tasks=(await query(db,'SELECT status,count(*) AS total FROM team_tasks WHERE team=? GROUP BY status',team).all()).results;
		const billing=await query(db,`SELECT a.state,a.period,a.budget,p.used,p.ends FROM billing_accounts a
			LEFT JOIN billing_periods p ON p.account=a.id AND p.period=a.period WHERE a.team=?`,team).first();
		const reservations=(await query(db,`SELECT detail AS model,count(*) AS requests FROM team_audit
			WHERE team=? AND event='model.reserved' AND created>=? GROUP BY detail`,team,Date.now()-policy.days*86400000).all()).results;
		return json({team,generated:Date.now(),policy,counts,tasks,billing,reservations});
	}
	if (input.action==='teamPolicySave') {
		const list=input.allowed;
		check(list===null || (Array.isArray(list) && list.every(id=>models.includes(id)) && new Set(list).size===list.length),'Choose available model IDs.');
		check(input.version===row.policy_version,'The policy changed. Reopen team controls.',409);
		const config=list===null?null:JSON.stringify([...list].sort());
		check(config!==row.allowed_models,'No policy changes.');
		const saved=await query(db,`UPDATE teams SET allowed_models=?,policy_version=policy_version+1
			WHERE id=? AND owner=? AND policy_version=?`,config,team,user,input.version).run();
		check(saved.meta.changes===1,'The policy changed. Reopen team controls.',409);
		return json({version:input.version+1});
	}
	const after=input.after??0;
	check(Number.isSafeInteger(after)&&after>=0,'Invalid audit cursor.');
	await pruneAudit(db);
	const rows=(await query(db,`SELECT id,event,subject,detail,created FROM team_audit
		WHERE team=? AND owner=? AND id>? AND created>=? ORDER BY id LIMIT 101`,team,user,after,Date.now()-policy.days*86400000).all()).results;
	return json({events:rows.slice(0,100),next:rows.length===101?rows[99].id:null});
}

export const adminScript=String.raw`
async function openControls(team){
 const alive=beginWork('Team controls · '+team.name);
 const note=text=>{$('workNote').textContent=text;};
 try{
  const info=await request({action:'teamPolicy',team:team.id});
  if(!alive()){return;}
  bodyWork.append(el('h2','Allowed models'),el('p','This policy applies to jobs using this team’s allowance. Removing an approved route cancels affected live jobs.'));
  function toggle(label,checked){
   const box=el('input',''),line=el('label','');
   box.type='checkbox';box.checked=checked;
   line.append(box,' '+label);bodyWork.append(line);
   return box;
  }
  const inherit=toggle('Allow all configured models',info.allowed===null);
  const choices=info.models.map(id=>[id,toggle(id,info.allowed?.includes(id)??true)]);
  inherit.onchange=()=>{for(const [,box] of choices){box.disabled=inherit.checked;}};
  inherit.onchange();
  bodyWork.append(button('Save model policy',async()=>{
   const allowed=inherit.checked?null:choices.filter(([,box])=>box.checked).map(([id])=>id);
   if(allowed?.length===0 && !confirm('Block all team-funded model requests?')){return;}
   try{
    await request({action:'teamPolicySave',team:team.id,version:info.version,allowed});
    if(alive()){work.close();}
   }catch(error){if(alive()){note(error.message);}}
  }));
  bodyWork.append(el('h2','Audit history'),el('p','Last '+info.days+' days of membership, privacy, credential, model policy and team-funded events. The export contains membership IDs and model IDs.'));
  const exportButton=button('Export audit log',async()=>{
   exportButton.disabled=true;
   try{
    let after=0;
    const lines=[];
    do{
     const page=await request({action:'teamAudit',team:team.id,after});
     if(!alive()){return;}
     for(const entry of page.events){lines.push(JSON.stringify(entry)+'\n');}
     after=page.next;
    }while(after!==null);
    const link=el('a','Audit');
    link.href=URL.createObjectURL(new Blob(lines,{type:'application/x-ndjson'}));
    link.download='team-audit-'+team.id+'.ndjson';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    note('Exported '+lines.length+' events.');
   }catch(error){if(alive()){note(error.message);}}
   finally{exportButton.disabled=false;}
  });
  bodyWork.append(exportButton);
  bodyWork.append(el('h2','Team backup'),el('p','Includes shared files, project memory and open task titles. Store privately. Restore in Account.'));
  bodyWork.append(button('Download team backup',async()=>{
   try{
    const archive=await request({action:'backupTeam',team:team.id});
    if(alive()){saveReport('codenith-team-'+team.id+'.json',archive);}
   }catch(error){if(alive()){note(error.message);}}
  }));
  bodyWork.append(el('h2','Privacy and retention'));
  const sharing=toggle('Allow new shared project copies',info.sharing);
  const tools=toggle('Allow remote MCP requests',info.tools);
  const invites=toggle('Allow invitations',info.invites);
  invites.disabled=info.sso;
  const days=el('input',''),label=el('label','Audit retention in days ');
  days.type='number';days.min=1;days.max=365;days.value=info.days;
  label.append(days);
  bodyWork.append(label,button('Save privacy settings',async()=>{
   if((Number(days.value)<info.days || (info.invites&&!invites.checked)) && !confirm('This permanently removes expired audit events and any disabled invitations. Continue?')){return;}
   try{
    await request({action:'teamPrivacy',team:team.id,version:info.version,days:Number(days.value),sharing:sharing.checked,tools:tools.checked,invites:invites.checked});
    if(alive()){work.close();}
   }catch(error){if(alive()){note(error.message);}}
  }));
  bodyWork.append(el('h2','Admin report'),el('p','Download counts for membership, projects, tasks and model requests with the latest budget and policy.'));
  bodyWork.append(button('Download admin report',async()=>{
   try{
    const report=await request({action:'teamReport',team:team.id});
    if(!alive()){return;}
    const link=el('a','Admin report');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    link.download='team-report-'+team.id+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
   }catch(error){if(alive()){note(error.message);}}
  }));
  bodyWork.append(el('h2','Directory and secrets'),el('p',info.sso?'Access SSO · SCIM path /scim/v2/'+team.id:'Configure Cloudflare Access on both workers to enable managed sign-in and SCIM.'));
  if(info.sso){
   const token=el('textarea','');
   token.readOnly=true;token.hidden=true;token.setAttribute('aria-label','New SCIM token');
   work.addEventListener('close',()=>{token.value='';},{once:true});
   async function rotate(revoke){
    if(!confirm('Invalidate the current provisioning token? Existing memberships will remain.')){return;}
    try{
     const result=await request({action:'teamDirectoryKey',team:team.id,revoke});
     if(!alive()){return;}
     token.value=result.token||'';token.hidden=revoke;
     note(revoke?'Token revoked.':'Copy this token now. It cannot be recovered.');
     if(!revoke){token.select();}
    }catch(error){if(alive()){note(error.message);}}
   }
   bodyWork.append(button(info.provisioned?'Rotate SCIM token':'Create SCIM token',()=>rotate(false)),button('Revoke SCIM token',()=>rotate(true)),token);
  }
  if(!info.aliases.length){bodyWork.append(el('p','No managed MCP endpoints configured.'));}
  for(const alias of new Set([...info.aliases,...info.secrets.map(s=>s.alias)])){
   const saved=info.secrets.find(s=>s.alias===alias);
   const input=el('input','');
   input.type='password';input.autocomplete='new-password';input.placeholder='New bearer token';
   input.setAttribute('aria-label',alias+' bearer token');
   work.addEventListener('close',()=>{input.value='';},{once:true});
   async function save(value){
    if(value===null&&!confirm('Remove the saved token for '+alias+'?')){return;}
    try{
     await request({action:'teamSecret',team:team.id,alias,value});
     if(alive()){work.close();}
    }catch(error){if(alive()){note(error.message);}}
    finally{input.value='';}
   }
   bodyWork.append(el('p',alias+(saved?' · Updated '+new Date(saved.updated).toLocaleString():' · No credential')));
   if(info.aliases.includes(alias)){bodyWork.append(input,button('Save credential',()=>save(input.value)));}
   if(saved){bodyWork.append(button('Remove credential',()=>save(null)));}
  }

 }catch(error){if(alive()){note(error.message);}}
}
`;
