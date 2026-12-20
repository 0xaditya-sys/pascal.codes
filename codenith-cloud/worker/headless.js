// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Only the identity-protected dashboard issues tokens. The public worker never accepts an owner header.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
export async function tokens(db,user,current,input,{json,requireValue:check,digest,random}) {
	const now=Date.now(),space=current.id;
	if (input.action==='apiList') {
		const list=await query(db,'SELECT id,kind,created,expires FROM api_tokens WHERE owner=? AND space=? AND expires>? ORDER BY created DESC',user,space,now).all();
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
	const saved=await query(db,`INSERT INTO api_tokens(id,digest,owner,space,kind,created,expires)
		SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM spaces WHERE owner=? AND id=? AND rev=?)
		AND (SELECT COUNT(*) FROM api_tokens WHERE owner=? AND space=?)<8`,
		id,await digest(token),user,space,input.kind,now,expires,user,space,current.rev,user,space).run();
	check(saved.meta.changes,'Refresh the workspace or remove one of its eight tokens.',409);
	return json({id,token,expires},201);
}

export async function headless(request,env,ctx,{json,requireValue:check,digest,submit}) {
	const url=new URL(request.url);
	const path=/^\/v1\/jobs\/(audit|tidy|[a-f0-9-]{36})$/.exec(url.pathname);
	check(path && !url.search,'Unknown endpoint.',404);
	const start=path[1]==='audit' || path[1]==='tidy';
	check(request.method===(start?'POST':'GET'),'Method unavailable.',405);
	check(!request.body,'Pass an empty request body.');
	const auth=/^Bearer (cn_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'');
	check(auth,'Provide a valid token.',401);
	const hash=await digest(auth[1]),db=env.DB,now=Date.now(),minute=Math.floor(now/60000);
	const token=await query(db,`UPDATE api_tokens SET used=CASE WHEN window=? THEN used+1 ELSE 1 END,window=?
		WHERE digest=? AND expires>? AND (window<>? OR used<60) RETURNING id,owner,space,kind`,minute,minute,hash,now,minute).first();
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
	const row=await query(db,`SELECT j.id,j.kind,j.status,j.created,j.rev FROM jobs j
		JOIN deliveries d ON d.job=j.id AND d.owner=j.owner AND d.space=j.space
		JOIN api_tokens k ON k.owner=j.owner AND k.space=j.space AND k.kind=j.kind
		WHERE k.id=? AND k.expires>? AND j.id=? AND d.source='api' AND substr(d.event,1,37)=k.id||'/'`,
		token.id,Date.now(),path[1]).first();
	check(row,'Job unavailable.',404);
	return json(row);
}
