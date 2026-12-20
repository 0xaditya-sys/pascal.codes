// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Team files are explicit copies. No shared operation acts on a personal workspace.
import { configuration, enforce, resolveSettings, runTool } from './team-config.js';
const sql=(db,statement,...args)=>db.prepare(statement).bind(...args);
const access=`SELECT 'owner' AS id, 'Team owner' AS label, 'owner' AS role FROM teams WHERE id=? AND owner=?
	UNION ALL SELECT id,label,role FROM team_members WHERE team=? AND owner=? AND code_hash IS NULL`;
const membership=(team,user)=>[team,user,team,user];
const active=`EXISTS(SELECT 1 FROM (${access}) WHERE id=? AND role=?)`;
const pathsFor=(files,focus)=>focus?[focus]:Object.keys(files);

export async function collaborate(db,user,input,{json,requireValue:check,validate,agent,env,protect}) {
	const {action}=input, team=String(input.team??''), task=String(input.task??'');
	const member=await sql(db,access,...membership(team,user)).first();
	check(member,'Team unavailable.',404);
	const owner=member.role==='owner';
	const proof=[...membership(team,user),member.id,member.role];
	const current=async()=>check(await sql(db,'SELECT 1 WHERE '+active,...proof).first(),'Membership changed.',403);
	const changed=result=>{
		check(result.meta.changes===1,'Changed in another session or access revoked. Refresh and try again.',409);
		return json({ok:true});
	};
	const project=String(input.project??'');
	if (action==='teamConfig' || action==='teamConfigure') {
		return configuration(db,input,team,project,owner,{json,check,current});
	}
	if (action==='teamShare') {
		check(owner && input.confirm===true,'The team owner must confirm sharing.',403);
		check(typeof input.name==='string' && input.name.trim() && input.name.length<=64,'Name the shared project.');
		const space=await sql(db,'SELECT files FROM spaces WHERE id=? AND owner=? AND rev=?',String(input.space),user,input.rev??-1).first();
		check(space,'Save and reopen the source workspace before sharing.',409);
		const files=JSON.parse(space.files);
		check(Array.isArray(input.paths) && input.paths.every(p=>typeof p==='string' && Object.hasOwn(files,p)),'Select saved files.');
		const copy=validate(Object.fromEntries(input.paths.map(p=>[p,files[p]])));
		const id=crypto.randomUUID();
		const saved=await sql(db,`INSERT OR IGNORE INTO team_projects(id,owner,team,name,files,created)
			SELECT ?,?,?,?,?,? WHERE ${active} AND (SELECT count(*) FROM team_projects WHERE team=?)<10 AND EXISTS(SELECT 1 FROM teams WHERE id=? AND allow_sharing=1)
			AND EXISTS(SELECT 1 FROM spaces WHERE owner=? AND id=? AND rev=?)`,
			id,user,team,input.name.trim(),copy,Date.now(),...proof,team,team,user,input.space,input.rev).run();
		check(saved.meta.changes,'Check sharing policy, project name, source revision and ten-project limit.',409);
		return json({id},201);
	}
	if (action==='teamProject') {
		const row=await sql(db,'SELECT id,name,rev,files,memory,memory_rev FROM team_projects WHERE team=? AND id=? AND '+active,team,project,...proof).first();
		check(row,'Shared project unavailable.',404);
		return json({...row,files:JSON.parse(row.files)});
	}
	if (action==='teamMemory' || action==='teamHistory') {
		check(owner,'Only the team owner can manage project memory.',403);
		const item=await sql(db,'SELECT memory,memory_rev FROM team_projects WHERE id=? AND team=? AND '+active,project,team,...proof).first();
		check(item,'Shared project unavailable.',404);
		if (action==='teamHistory') {
			const history=await sql(db,'SELECT version,body,replaced FROM project_history WHERE project=? AND owner=? ORDER BY version DESC',project,user).all();
			await current();
			return json({...item,history:history.results});
		}
		check(input.version===item.memory_rev,'Project memory changed. Reopen it before saving.',409);
		let body=input.body;
		if (input.operation==='delete') {
			check(input.confirm===true,'Confirm removal of project memory and its history.');
			body='';
		} else if (input.operation==='restore') {
			check(Number.isSafeInteger(input.restore),'Choose a saved version.');
			const old=await sql(db,'SELECT body FROM project_history WHERE project=? AND owner=? AND version=?',project,user,input.restore).first();
			check(old,'Version unavailable.',404);
			body=old.body;
		} else {
			check(input.operation==='save' && typeof body==='string' && body.trim() && !body.includes('\0') && body.length<=4000,
				'Write up to 4,000 characters or use Delete.');
			body=body.trim();
		}
		check(body!==item.memory,'No changes to save.');
		return changed(await sql(db,`UPDATE team_projects SET memory=?,memory_rev=memory_rev+1
			WHERE team=? AND id=? AND memory_rev=? AND ${active}`,body,team,project,input.version,...proof).run());
	}
	if (action==='teamUnshare') {
		check(owner && input.confirm===true,'Owner confirmation required.',403);
		return changed(await sql(db,'DELETE FROM team_projects WHERE team=? AND id=? AND rev=? AND '+active,
			team,project,input.rev??-1,...proof).run());
	}
	if (action==='teamDetail' && member.role!=='viewer') { await advanceTeam(db,agent,task,team); }
	const row=await sql(db,`SELECT t.id,t.title,t.assignee,t.reviewer,t.version,t.status,t.project,t.base_rev,t.mode,t.focus,t.cursor,
		t.author_id,t.proposal,t.report,p.files,p.rev,p.name,p.memory,p.memory_rev,t.skill,
		g.config AS parentConfig,p.config AS localConfig,g.config_rev AS parentRev,p.config_rev AS localRev
		FROM team_tasks t JOIN teams g ON g.id=t.team LEFT JOIN team_projects p ON p.id=t.project AND p.team=t.team
		WHERE t.id=? AND t.team=? AND ${active}`,task,team,...proof).first();
	check(row,'Task unavailable.',404);
	const files=row.files ? JSON.parse(row.files) : {};
	const policy=resolveSettings(JSON.parse(row.parentConfig),JSON.parse(row.localConfig||'[]'));
	delete row.parentConfig;
	delete row.localConfig;
	if (action==='teamDetail') {
		const comments=await sql(db,'SELECT id,author,body,created FROM team_comments WHERE team=? AND task=? ORDER BY created,rowid',team,task).all();
		await current();
		return json({...row,policy,files,proposal:JSON.parse(row.proposal),comments:comments.results,me:member.id,role:member.role});
	}
	check(member.role!=='viewer','Viewers have read-only access.',403);
	if (action==='teamComment') {
		check(typeof input.body==='string' && input.body.trim() && input.body.length<=2000,'Write up to 2,000 characters.');
		return changed(await sql(db,`INSERT INTO team_comments(id,team,task,owner,author,body,created)
			SELECT ?,?,?,?,?,?,? WHERE ${active} AND (SELECT count(*) FROM team_comments WHERE task=?)<100
			AND EXISTS(SELECT 1 FROM team_tasks WHERE id=? AND team=?)`,
			crypto.randomUUID(),team,task,user,member.label,input.body.trim(),Date.now(),...proof,task,task,team).run());
	}
	check(row.version===input.version,'Task changed. Refresh the task.',409);
	const write=async(fields,values,condition='1',extra=[])=>changed(await sql(db,`UPDATE team_tasks SET ${fields},version=version+1
		WHERE id=? AND team=? AND version=? AND ${active} AND ${condition}`,...values,task,team,row.version,...proof,...extra).run());
	const editor=`EXISTS(SELECT 1 FROM team_members WHERE team=? AND id=? AND role='editor' AND code_hash IS NULL)`;
	if (action==='teamAssign') {
		check(owner,'Only the owner assigns work or transfers review.',403);
		const assignee=input.assignee??null, reviewer=input.reviewer??'owner', target=project||null;
		check((assignee===null || typeof assignee==='string') && typeof reviewer==='string','Choose an active member.');
		check(assignee!==reviewer,'Choose a reviewer other than the assigned editor.');
		check(row.status!=='approved' && (!row.project || row.project===target),'Create a new task to switch projects.',409);
		return write(`assignee=?,reviewer=?,project=?,status=CASE WHEN status='running' AND assignee IS NOT ? THEN 'paused' ELSE status END`,
			[assignee,reviewer,target,assignee],
			`(? IS NULL OR ${editor}) AND (?='owner' OR ${editor}) AND (? IS NULL OR EXISTS(SELECT 1 FROM team_projects WHERE team=? AND id=?))`,
			[assignee,team,assignee,reviewer,team,reviewer,target,team,target]);
	}
	check(row.project && row.rev,'Attach a shared project first.',409);
	const atRevision='EXISTS(SELECT 1 FROM team_projects WHERE id=? AND team=? AND rev=?)';
	const revision=[row.project,team,row.rev];
	if (action==='teamReview') {
		check(member.id===row.reviewer,'Only the assigned reviewer can decide.',403);
		check(input.decision!=='approved' || member.id!==row.author_id,'Transfer review to a different teammate first.',403);
		check(row.status==='review' && row.base_rev===row.rev,'The proposal is stale. Restart the task.',409);
		check(['approved','changes'].includes(input.decision),'Choose approve or request changes.');
		if (input.decision==='approved') {
			enforce(policy,'approval',row.mode,{...files,...JSON.parse(row.proposal)},check);
		}
		return write('status=?',[input.decision],atRevision,revision);
	}
	check(owner || row.assignee===member.id,'Only the assignee or owner can steer this task.',403);
	check(row.status!=='approved','This task is complete.',409);
	if (action==='teamTool') {
		const selected=policy.skills.find(s=>s.id===row.skill);
		const allowed=row.skill?(selected?.tools||[]):policy.tools;
		let credential;
		const authorize=async()=>{
			check(!await sql(db,'SELECT 1 FROM incident_holds WHERE owner=? OR owner=(SELECT owner FROM teams WHERE id=?)',user,team).first(),'Incident hold in effect.',409);
			const settings=await sql(db,`SELECT t.allow_tools,s.sealed FROM teams t LEFT JOIN team_secrets s
				ON s.team=t.id AND s.alias=? WHERE t.id=?`,credential?.alias||'',team).first();
			check(settings?.allow_tools && (!credential || settings.sealed===credential.sealed),'Tool access disabled or credential changed.',403);
			await current();
			check(await sql(db,'SELECT 1 FROM team_tasks WHERE team=? AND id=? AND version=? AND project=?',team,task,row.version,row.project).first(),
				'Task permissions or tool selection changed.',409);
		};
		const unlock=async(alias,url)=>{
			credential=await sql(db,'SELECT alias,sealed FROM team_secrets WHERE team=? AND alias=?',team,alias).first();
			check(credential && env.TEAM_SECRET_KEY,'Configure the team tool credential.',403);
			try { return await protect({GITHUB_TOKEN_KEY:env.TEAM_SECRET_KEY},team,[alias,url],credential.sealed,true); }
			catch { check(false,'Rotate the team credential for this endpoint.',503); }
		};
		const output=await runTool(env,team,input,allowed,authorize,check,unlock);
		return json({output});
	}
	if (action==='teamPropose') {
		enforce(policy,'start','edit',files,check);
		check(['draft','changes','cancelled','stale'].includes(row.status) && input.rev===row.rev,'Refresh the project first.',409);
		check(typeof input.path==='string' && Object.hasOwn(files,input.path) && typeof input.text==='string' && input.text!==files[input.path],'Edit a shared file first.');
		const proposal=validate({...files,[input.path]:input.text});
		return write("status='review',skill=NULL,author_id=?,base_rev=?,proposal=?,mode='edit',focus=?,cursor=1,report='Manual edit ready for review.'",
			[member.id,row.rev,proposal,input.path],atRevision,revision);
	}
	check(action==='teamSteer','Unknown team operation.');
	const command=input.command;
	if (!['pause','cancel'].includes(command)) {
		check(!await sql(db,'SELECT 1 FROM incident_holds WHERE owner=? OR owner=(SELECT owner FROM teams WHERE id=?)',user,team).first(),'Incident hold in effect.',409);
	}
	if (command==='pause' || command==='resume' || command==='cancel') {
		check(command==='pause'?row.status==='running':command==='resume'?row.status==='paused':['running','paused'].includes(row.status),'Task state changed.',409);
		if (command==='resume') { check(row.rev===row.base_rev,'Project changed. Restart the task.',409); }
		const status={pause:'paused',resume:'running',cancel:'cancelled'}[command];
		return write("status=?,next_step=?,proposal=CASE WHEN ?='cancelled' THEN '{}' ELSE proposal END",[status,Date.now()+2500,status]);
	}
	check(command==='start' || (command==='redirect' && ['running','paused'].includes(row.status)),'Start a run or redirect a live run.');
	check(command!=='start' || !['running','paused','review'].includes(row.status) || row.base_rev!==row.rev,'Finish or redirect the active run.',409);
	check(input.rev===row.rev,'Shared files changed. Refresh the project.',409);
	const {focus=null}=input;
	const skill=input.skill?policy.skills.find(s=>s.id===input.skill):null;
	check(!input.skill || skill,'Skill unavailable.',409);
	const mode=skill?.mode??input.mode;
	enforce(policy,'start',mode,files,check);
	check(['audit','tidy'].includes(mode) && (focus===null || (typeof focus==='string' && Object.hasOwn(files,focus))),'Choose an audit or cleanup and a saved path.');
	return write(`status='running',skill=?,author_id=?,mode=?,focus=?,base_rev=?,cursor=0,proposal='{}',report='',next_step=?`,
		[skill?.id??null,member.id,mode,focus,row.rev,Date.now()+3500],atRevision,revision);
}

// Each checkpoint processes one file. A newer command, revocation or another worker wins by version.
export async function advanceTeam(db,agent,task=null,team=null) {
	const now=Date.now();
	const ready=await sql(db,`SELECT t.id,t.version,t.mode,t.focus,t.cursor,t.report,t.proposal,t.base_rev,p.files,p.rev
		FROM team_tasks t JOIN team_projects p ON t.project=p.id AND p.team=t.team
		WHERE t.status='running' AND t.next_step<=? AND (? IS NULL OR t.id=?) AND (? IS NULL OR t.team=?) ORDER BY t.next_step LIMIT 12`,now,task,task,team,team).all();
	for (const row of ready.results) {
		const files=JSON.parse(row.files);
		const paths=pathsFor(files,row.focus);
		const path=paths[row.cursor];
		let proposal=JSON.parse(row.proposal), report=row.report, status='stale';
		if (row.rev===row.base_rev && path && Object.hasOwn(files,path)) {
			const result=await agent({kind:row.mode},{[path]:files[path]});
			report=(report+path+' · '+result.report+'\n').slice(0,16000);
			if (Object.keys(result.changes).length) { proposal={...files,...proposal,...result.changes}; }
			status=row.cursor+1===paths.length?'review':'running';
		}
		await sql(db,`UPDATE team_tasks SET proposal=?,report=?,status=?,cursor=cursor+1,version=version+1,next_step=?
			WHERE id=? AND version=? AND status='running'`,JSON.stringify(proposal),report,status,now+2000,row.id,row.version).run();
	}
}
