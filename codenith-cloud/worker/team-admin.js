// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
const cutoff=()=>Date.now()-30*86400000;
export const pruneAudit=db=>query(db,'DELETE FROM team_audit WHERE created<?',cutoff()).run();

export async function teamAdmin(db,user,input,{json,check,models}) {
	const team=String(input.team??'');
	const row=await query(db,'SELECT allowed_models,policy_version FROM teams WHERE id=? AND owner=?',team,user).first();
	check(row,'Only the team owner can manage team policy.',403);
	if (input.action==='teamPolicy') {
		return json({models,allowed:JSON.parse(row.allowed_models),version:row.policy_version});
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
		WHERE team=? AND owner=? AND id>? AND created>=? ORDER BY id LIMIT 101`,team,user,after,cutoff()).all()).results;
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
  bodyWork.append(el('h2','Audit history'),el('p','Last 30 days of member changes, model policies and team-funded attempts. The export contains membership IDs and model IDs.'));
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
 }catch(error){if(alive()){note(error.message);}}
}
`;
