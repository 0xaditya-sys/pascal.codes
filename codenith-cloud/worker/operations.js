// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
const clock=()=>Date.now();
const integrated="source IN ('github','slack','linear','jira','teams')";

export async function operations(db,user,input,{json,check,rawDB,guard,validate,digest}) {
	const now=clock();
	if (input.action==='incidentStatus') {
		const timeline=(await query(db,'SELECT id,active,created FROM incident_events WHERE owner=? ORDER BY id DESC LIMIT 20',user).all()).results;
		return json({timeline});
	}
	if (input.action==='incidentChange') {
		const {version,active}=input;
		check(input.confirm===true && typeof active==='boolean' && Number.isSafeInteger(version),'Confirm incident response.');
		const saved=await query(db,`INSERT INTO incident_events(owner,active,created)
			SELECT ?,?,? WHERE ?=COALESCE((SELECT MAX(id) FROM incident_events WHERE owner=?),0)
			AND ?<>EXISTS(SELECT 1 FROM incident_holds WHERE owner=?)`,user,+active,now,version,user,+active,user).run();
		check(saved.meta.changes===1,'Incident state changed. Refresh before continuing.',409);
		return json({active});
	}
	if (input.action==='integrationHealth') {
		if (input.probe===true) {
			check(input.confirm===true,'Confirm read-only provider requests.');
			await query(db,`UPDATE subscriptions SET probe_requested=? WHERE owner=? AND ${integrated}
				AND probe_requested<=probe_checked AND probe_checked<? AND NOT EXISTS(SELECT 1 FROM incident_holds WHERE owner=?)`,
				now,user,now-60000,user).run();
		}
		const checks=(await query(db,`SELECT s.source,s.repository,s.probe_checked AS checked,s.probe_result AS result,
			s.probe_requested>s.probe_checked AS queued,sp.name AS workspace,
			(SELECT COUNT(*) FROM job_threads WHERE subscription=s.id AND attempts>=3) AS exhausted
			FROM subscriptions s JOIN spaces sp ON sp.id=s.space AND sp.owner=s.owner
			WHERE s.owner=? AND s.${integrated} ORDER BY s.source,s.id`,user).all()).results;
		return json({checks});
	}
	if (input.action==='reconcileUsage') {
		// Only the account owner can compare shared totals. Never disclose member identity or prompts.
		const periods=(await query(db,`SELECT * FROM (WITH periods AS (
			SELECT account,period FROM billing_periods WHERE owner=?
			UNION SELECT id,period FROM billing_accounts WHERE owner=? AND period>0
			UNION SELECT m.billing_id,m.period FROM model_attempts m JOIN billing_accounts a ON a.id=m.billing_id WHERE a.owner=?
		)
		SELECT a.team,a.mode,x.period,p.invoice,p.used,p.erased,
			count(m.job) AS retained,count(CASE WHEN m.outcome IN ('pending','unconfirmed') THEN 1 END) AS uncertain,
			count(CASE WHEN m.ordinal>1 THEN 1 END) AS additionalAttempts,
			count(CASE WHEN m.outcome GLOB '2[0-9][0-9]' THEN 1 END) AS successful,
			count(CASE WHEN m.outcome GLOB '[45][0-9][0-9]' THEN 1 END) AS failed,
			count(CASE WHEN j.status='cancelled' THEN 1 END) AS cancelledJobsAttempts
			FROM periods x JOIN billing_accounts a ON a.id=x.account AND a.owner=?
			LEFT JOIN billing_periods p ON p.account=x.account AND p.period=x.period
			LEFT JOIN model_attempts m ON m.billing_id=x.account AND m.period=x.period
			LEFT JOIN jobs j ON j.id=m.job AND j.owner=m.owner
			GROUP BY x.account,x.period ORDER BY x.period DESC,x.account)`,user,user,user,user).all()).results;
		for (const p of periods) {
			p.difference=p.used===null?null:p.used-p.erased-p.retained;
			p.status=p.used===null?'missing':p.difference?'mismatch':p.uncertain?'unconfirmed':'matched';
		}
		return json({checked:now,periods});
	}
	if (input.action==='backupTeam') {
		const team=String(input.team??'');
		const [owner,projects,tasks]=await rawDB.batch([
			query(rawDB,'SELECT name FROM teams WHERE owner=? AND id=?',user,team),
			query(rawDB,'SELECT name,files,memory FROM team_projects WHERE owner=? AND team=? ORDER BY id',user,team),
			query(rawDB,`SELECT t.title,p.name AS project FROM team_tasks t JOIN teams a ON a.id=t.team
				LEFT JOIN team_projects p ON p.id=t.project AND p.team=t.team WHERE a.owner=? AND a.id=? AND t.status<>'approved' ORDER BY t.id`,user,team)
		]);
		check(owner.results.length,'Only the owner can back up the team.',403);
		const data={name:owner.results[0].name,projects:projects.results.map(p=>({...p,files:JSON.parse(p.files)})),drafts:tasks.results};
		return json({format:'codenith-team-v1',data,sha256:await digest(JSON.stringify(data))});
	}
	if (input.action==='restoreTeam') {
		const {archive,name}=input,data=archive?.data;
		const valid=(s,n)=>typeof s==='string' && s.trim() && s.length<=n && !/[\x00-\x1f]/.test(s);
		check(input.confirm===true && valid(name,64) && archive?.format==='codenith-team-v1' && data &&
			archive.sha256===await digest(JSON.stringify(data)),'Check the backup, confirmation and name.');
		check(Array.isArray(data.projects) && data.projects.length<=10 && Array.isArray(data.drafts) && data.drafts.length<=100,'Invalid team backup.');
		const team=crypto.randomUUID(),ids=new Map();
		const batch=[guard(),query(rawDB,`INSERT INTO teams(id,name,owner,created,allow_tools,allow_sharing,allow_invites,allowed_models)
			SELECT ?,?,?,?,0,0,0,'[]' WHERE (SELECT COUNT(*) FROM teams WHERE owner=?)<10`,team,name.trim(),user,now,user)];
		for (const p of data.projects) {
			check(valid(p?.name,64) && !ids.has(p.name) && typeof p.memory==='string' && p.memory.length<=4000 && !p.memory.includes('\0'),'Invalid project.');
			const id=crypto.randomUUID();
			ids.set(p.name,id);
			batch.push(query(rawDB,'INSERT INTO team_projects(id,owner,team,name,files,memory,created) VALUES(?,?,?,?,?,?,?)',
				id,user,team,p.name,validate(p.files),p.memory,now));
		}
		const drafts=data.drafts.map(d=>{
			check(valid(d?.title,240) && (d.project===null || ids.has(d.project)),'Invalid draft.');
			return {id:crypto.randomUUID(),title:d.title,project:ids.get(d.project)??null};
		});
		batch.push(query(rawDB,`INSERT INTO team_tasks(id,team,owner,title,project,created)
			SELECT value->>'id',?,?,value->>'title',value->>'project',? FROM json_each(?)`,team,user,now,JSON.stringify(drafts)));
		batch.push(query(rawDB,`INSERT INTO team_audit(owner,team,event,subject,created) VALUES(?,?,'team.restored','owner',?)`,user,team,now));
		try { await rawDB.batch(batch); }
		catch { check(false,'No copy created. Check for a duplicate team name, capacity or changed account.',409); }
		return json({team},201);
	}
	check(false,'Unknown operation.');
}

export const operationsScript=String.raw`
function saveReport(name,report){
 const link=el('a','Download');
 link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
 link.download=name;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
$('supportFile').onclick=()=>manage(async()=>{
 const report=await request({action:'supportSnapshot'});
 saveReport('codenith-support.json',report);
});
async function showIncident(){
 const {timeline}=await request({action:'incidentStatus'});
 const active=!!timeline[0]?.active;
 const toggle=button(active?'Resolve incident':'Start incident hold',()=>manage(async()=>{
  if(!confirm(active?'Resume job intake and pending replies? Verify queued destinations and provider grants first. Cancelled jobs will stay cancelled.':'Cancel running jobs and hold new work and outbound replies?')){return;}
  await request({action:'incidentChange',confirm:true,version:timeline[0]?.id??0,active:!active});
  await showIncident();
 }));
 $('incidentView').replaceChildren(el('p',active?'Incident hold active':'No active hold'),toggle);
 for(const event of timeline){
  $('incidentView').append(el('p',(event.active?'Opened':'Resolved')+' · '+new Date(event.created).toLocaleString()));
 }
}
$('incidentCheck').onclick=()=>manage(showIncident);
function connections(probe){
 return manage(async()=>{
  if(probe&&!confirm('Check configured providers using the automation worker’s credentials?')){return;}
  const {checks}=await request({action:'integrationHealth',probe,confirm:probe});
  $('connectionResults').replaceChildren(...checks.map(c=>el('p',c.workspace+' · '+c.source+' · '+c.repository+' · '+
   (c.queued?'queued':c.checked?c.result+' · '+new Date(c.checked).toLocaleString():'unchecked')+' · '+c.exhausted+' exhausted replies')));
  if(!checks.length){$('connectionResults').textContent='No reply subscriptions configured.';}
 });
}
$('probeConnections').onclick=()=>connections(true);
$('readConnections').onclick=()=>connections(false);
$('usageReport').onclick=()=>manage(async()=>{
 const report=await request({action:'reconcileUsage'});
 $('usageSummary').textContent=report.periods.length+' periods · '+report.periods.filter(p=>p.status!=='matched').length+' need review';
 saveReport('codenith-reconciliation.json',report);
});
$('restoreTeam').onclick=()=>manage(async()=>{
 $('restoreTeamNote').textContent='';
 const file=$('teamArchive').files[0],name=$('restoreName').value.trim();
 if(!file || file.size>3000000 || !name){throw Error('Choose a team backup and a new team name.');}
 let archive;
 try{archive=JSON.parse(await file.text());}catch{throw Error('Choose a valid team backup.');}
 if(!confirm('Restore this trusted backup to a new private team?')){return;}
 await request({action:'restoreTeam',archive,name,confirm:true});
 $('teamArchive').value='';$('restoreName').value='';
 $('restoreTeamNote').textContent='Restored '+name+'. Review the new team in Teams.';
});
$('settings').addEventListener('close',()=>{
 for(const id of ['incidentView','connectionResults','restoreTeamNote','usageSummary']){$(id).replaceChildren();}
 $('teamArchive').value='';$('restoreName').value='';
});
`;
