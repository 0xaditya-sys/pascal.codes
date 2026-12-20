// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Only the identity-protected dashboard issues tokens. The public worker never accepts an owner header.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
export async function tokens(db,user,current,input,{json,requireValue:check,digest,random}) {
	const now=Date.now(),space=current.id;
	if (input.action==='apiList') {
		const list=await query(db,'SELECT id,kind,created,expires,can_cancel,can_download FROM api_tokens WHERE owner=? AND space=? AND expires>? ORDER BY created DESC',user,space,now).all();
		return json({tokens:list.results});
	}
	if (input.action==='apiRevoke') {
		const removed=await query(db,'DELETE FROM api_tokens WHERE id=? AND owner=? AND space=?',String(input.id),user,space).run();
		check(removed.meta.changes,'Token unavailable.',404);
		return json({removed:true});
	}
	check(input.confirm===true && ['audit','tidy'].includes(input.kind),'Confirm a saved-file operation.');
	const id=crypto.randomUUID(), token='cn_'+random(),expires=now+86400000;
	await query(db,'DELETE FROM api_tokens WHERE owner=? AND expires<=?',user,now).run();
	const saved=await query(db,`INSERT INTO api_tokens(id,digest,owner,space,kind,created,expires,can_cancel,can_download)
		SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM spaces WHERE owner=? AND id=? AND rev=?)
		AND (SELECT COUNT(*) FROM api_tokens WHERE owner=? AND space=?)<8`,
		id,await digest(token),user,space,input.kind,now,expires,Number(input.cancel===true),Number(input.download===true),user,space,current.rev,user,space).run();
	check(saved.meta.changes,'Refresh the workspace or remove one of its eight tokens.',409);
	return json({id,token,expires},201);
}

export async function headless(request,env,ctx,{json,requireValue:check,digest,submit}) {
	const url=new URL(request.url);
	const path=/^\/v1\/jobs\/(audit|tidy|[a-f0-9-]{36})(?:\/(events|cancel|artifact))?$/.exec(url.pathname);
	check(path && !url.search,'Unknown endpoint.',404);
	const start=path[1]==='audit' || path[1]==='tidy';
	const action=path[2];
	check(!start || !action,'Unknown endpoint.',404);
	check(request.method===(start || action==='cancel'?'POST':'GET'),'Method unavailable.',405);
	check(!request.body,'Pass an empty request body.');
	const auth=/^Bearer (cn_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'');
	check(auth,'Provide a valid token.',401);
	const hash=await digest(auth[1]),db=env.DB,now=Date.now(),minute=Math.floor(now/60000);
	const token=await query(db,`UPDATE api_tokens SET used=CASE WHEN window=? THEN used+1 ELSE 1 END,window=?
		WHERE digest=? AND expires>? AND (window<>? OR used<60) RETURNING id,owner,space,kind,can_cancel,can_download`,minute,minute,hash,now,minute).first();
	if (!token) {
		const active=await query(db,'SELECT 1 FROM api_tokens WHERE digest=? AND expires>?',hash,now).first();
		check(!active,'Token request limit reached.',429);
		return json({error:'Provide a valid token.'},401);
	}
	if (start) {
		check(token.kind===path[1],'Operation outside token scope.',403);
		const key=request.headers.get('idempotency-key');
		check(key && /^[A-Za-z0-9_.:-]{1,96}$/.test(key),'Provide a stable Idempotency-Key.');
		return submit(env,ctx,token,key);
	}
	const id=path[1];
	// Bind every operation, including each streaming read, to the exact token that submitted the job.
	const condition=`FROM jobs j JOIN deliveries d ON d.job=j.id AND d.owner=j.owner AND d.space=j.space
		JOIN api_tokens k ON k.owner=j.owner AND k.space=j.space AND k.kind=j.kind
		WHERE k.id=? AND k.expires>? AND j.id=? AND d.source='api' AND substr(d.event,1,37)=k.id||'/'`;
	const params=()=>[token.id,Date.now(),id];
	if (action==='cancel') {
		check(token.can_cancel,'Cancellation was not granted.',403);
		const stopped=await query(db,`UPDATE jobs SET status='cancelled',report='Cancelled. Results discarded.',changes='{}'
			WHERE id IN (SELECT j.id ${condition} AND k.can_cancel=1) AND status IN ('queued','running')`,...params()).run();
		if (stopped.meta.changes) { return json({id,status:'cancelled'}); }
		const existing=await query(db,'SELECT j.status '+condition,...params()).first();
		check(existing,'Job unavailable.',404);
		check(existing.status==='cancelled','Job already finished.',409);
		return json({id,status:'cancelled'});
	}
	const metadata='j.id,j.kind,j.status,j.created,j.rev';
	if (action==='artifact') {
		check(token.can_download,'Artifact access was not granted.',403);
		const row=await query(db,'SELECT '+metadata+',j.report,j.changes '+condition+' AND k.can_download=1',...params()).first();
		check(row,'Job unavailable.',404);
		check(row.status==='completed','Artifacts require a completed job.',409);
		const response=json({...row,changes:JSON.parse(row.changes)});
		response.headers.set('Content-Disposition','attachment; filename="codenith-'+id+'.json"');
		return response;
	}
	const row=await query(db,'SELECT '+metadata+' '+condition,...params()).first();
	check(row,'Job unavailable.',404);
	if (action!=='events') { return json(row); }
	const after=request.headers.get('last-event-id')??'0';
	check(/^\d{1,9}$/.test(after),'Invalid event cursor.');
	const read=cursor=>query(db,`SELECT seq,status,created FROM api_events
		WHERE job IN (SELECT j.id ${condition}) AND seq>? ORDER BY seq`,...params(),cursor).all();
	return eventStream(request,id,Number(after),read,async()=>query(db,'SELECT j.status '+condition,...params()).first());
}

function eventStream(request,id,cursor,read,current) {
	const encoder=new TextEncoder();
	const deadline=Date.now()+10000;
	let stopped=false;
	const body=new ReadableStream({
		async pull(controller) {
			while (!stopped && !request.signal.aborted && Date.now()<deadline) {
				const {results}=await read(cursor);
				if (stopped) { return; }
				if (results.length) {
					let frames='';
					for (const event of results) {
						cursor=event.seq;
						frames+='id: '+cursor+'\nevent: job\ndata: '+JSON.stringify({id,...event})+'\n\n';
					}
					controller.enqueue(encoder.encode(frames));
					if (!['queued','running'].includes(results.at(-1).status)) { controller.close(); }
					return;
				}
				const job=await current();
				if (stopped) { return; }
				if (!job) { break; }
				if (!['queued','running'].includes(job.status)) {
					// A terminal transition may have committed between the event and status reads.
					if ((await read(cursor)).results.length) { continue; }
					break;
				}
				await new Promise(resolve=>setTimeout(resolve,650));
			}
			if (!stopped) { controller.close(); }
		},
		cancel() { stopped=true; }
	});
	return new Response(body,{headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store, no-transform','X-Content-Type-Options':'nosniff'}});
}
