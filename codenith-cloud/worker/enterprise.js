// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
const bytes=text=>new TextEncoder().encode(text);
const hash=async text=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(text)))));
const principal=async(env,sub)=>'access:'+await hash(JSON.stringify([env.ACCESS_ISSUER,sub]));
export const managed=env=>['ACCESS_ISSUER','ACCESS_AUD','ACCESS_OWNER_SUB'].some(key=>env[key]!==undefined);
export const configured=env=>/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER)
	&& !!env.ACCESS_AUD && !!env.ACCESS_OWNER_SUB;

function decode(value) {
	if (!/^[\w-]+$/.test(value)) { throw Error(); }
	return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
}
const parse=value=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(value)));

// Pin the keys endpoint to the deployment. Never use a token-supplied URL.
export async function identity(request,env) {
	const token=request.headers.get('Cf-Access-Jwt-Assertion');
	if (!configured(env) || !token || token.length>16384) { return null; }
	try {
		const parts=token.split('.');
		if (parts.length!==3) { return null; }
		const [header,payload,signature]=parts,meta=parse(header);
		if (meta.alg!=='RS256' || typeof meta.kid!=='string' || !meta.kid || meta.crit) { return null; }
		const response=await fetch(env.ACCESS_ISSUER+'/cdn-cgi/access/certs',{redirect:'error',signal:AbortSignal.timeout(5000)});
		if (!response.ok) { return null; }
		const jwk=(await response.json()).keys.find(k=>k.kid===meta.kid && k.kty==='RSA');
		const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
		if (!await crypto.subtle.verify(key.algorithm.name,key,decode(signature),bytes(header+'.'+payload))) { return null; }
		const data=parse(payload),now=Math.floor(Date.now()/1000);
		if (data.iss!==env.ACCESS_ISSUER || data.type!=='app' || ![data.aud].flat().includes(env.ACCESS_AUD)
			|| !Number.isSafeInteger(data.exp) || data.exp<=now
			|| (data.nbf!==undefined && (!Number.isSafeInteger(data.nbf) || data.nbf>now))
			|| typeof data.email!=='string' || !data.email || typeof data.sub!=='string' || !data.sub) { return null; }
		return {user:await principal(env,data.sub),owner:data.sub===env.ACCESS_OWNER_SUB,email:data.email};
	} catch { return null; }
}

const schema='urn:ietf:params:scim:schemas:core:2.0:';
const message='urn:ietf:params:scim:api:messages:2.0:';
const send=(body,status=200,extra={})=>Response.json(body,{status,headers:{'Content-Type':'application/scim+json','Cache-Control':'no-store',...extra}});
const fail=(status,detail)=>send({schemas:[message+'Error'],status:String(status),detail},status);
const valid=(s,n)=>typeof s==='string' && s.trim()===s && s.length>0 && s.length<=n && !/[\x00-\x1f]/.test(s);
export async function scim(request,env) {
	const url=new URL(request.url);
	const route=/^\/scim\/v2\/([a-f0-9-]{36})\/(Users|ServiceProviderConfig)(?:\/([a-f0-9-]{36}))?\/?$/.exec(url.pathname);
	if (!route || !configured(env)) { return fail(404,'Directory unavailable.'); }
	const [,team,kind,id]=route,method=request.method;
	const token=/^Bearer ([\w-]{43})$/i.exec(request.headers.get('authorization')||'')?.[1];
	const db=env.DB;
	const proof=[team,await principal(env,env.ACCESS_OWNER_SUB),await hash(token||'')];
	const grant='EXISTS(SELECT 1 FROM teams WHERE id=? AND owner=? AND scim_hash=?)';
	if (!token || !await query(db,'SELECT 1 WHERE '+grant,...proof).first()) { return fail(401,'Invalid directory credential.'); }
	if (kind==='ServiceProviderConfig' && method==='GET' && !id) {
		return send({schemas:[schema+kind],patch:{supported:true},filter:{supported:true,maxResults:100},
			bulk:{supported:false,maxOperations:0,maxPayloadSize:0},changePassword:{supported:false},
			sort:{supported:false},etag:{supported:false},authenticationSchemes:[{type:'oauthbearertoken',name:'Bearer',description:'Team provisioning token'}]});
	}
	if (kind!=='Users') { return fail(405,'Unsupported operation.'); }
	const root=url.origin+'/scim/v2/'+team+'/Users/';
	const resource=r=>({schemas:[schema+'User'],id:r.id,externalId:r.external_id,userName:r.username,displayName:r.label,userType:r.role,
		active:!!r.active,meta:{resourceType:'User',location:root+r.id}});
	const select='SELECT * FROM directory_users WHERE team=? AND '+grant;
	const scope=[team,...proof],unavailable=()=>fail(404,'User unavailable.');
	if (method==='GET' && !id) {
		const filter=url.searchParams.get('filter');
		const match=/^(userName|externalId) eq "([^"\\]+)"$/i.exec(filter);
		if (filter!==null && !match) { return fail(400,'Use userName eq or externalId eq.'); }
		const start=Number(url.searchParams.get('startIndex')??1),count=Number(url.searchParams.get('count')??100);
		if (!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<0) { return fail(400,'Invalid page.'); }
		const field=match?.[1].toLowerCase()==='username'?'username':'external_id';
		const rows=(await query(db,select+(match?' AND '+field+'=?':'')+' ORDER BY id',...scope,...(match?[match[2]]:[])).all()).results;
		const Resources=rows.slice(start-1,start-1+Math.min(100,count)).map(resource);
		return send({schemas:[message+'ListResponse'],totalResults:rows.length,startIndex:start,itemsPerPage:Resources.length,Resources});
	}
	const read=key=>query(db,select+' AND id=?',...scope,key).first();
	const old=id?await read(id):null;
	if (id && !old) { return unavailable(); }
	if (id && method==='GET') { return send(resource(old)); }
	if (id && method==='DELETE') {
		const result=await query(db,'DELETE FROM directory_users WHERE team=? AND id=? AND '+grant,team,id,...proof).run();
		return result.meta.changes?new Response(null,{status:204}):unavailable();
	}
	if (id?!['PATCH','PUT'].includes(method):method!=='POST') { return fail(405,'Unsupported operation.'); }
	if (!/^application\/(scim\+)?json(?:;|$)/i.test(request.headers.get('content-type')||'')) { return fail(415,'Expected SCIM JSON.'); }
	if (Number(request.headers.get('content-length'))>32768) { return fail(413,'Request too large.'); }
	let data;
	try {
		const raw=await request.text();
		if (bytes(raw).length>32768) { return fail(413,'Request too large.'); }
		data=JSON.parse(raw);
		if (!data || typeof data!=='object' || Array.isArray(data)) { throw Error(); }
	} catch { return fail(400,'Invalid JSON.'); }
	if (method==='PATCH') {
		const ops=data.Operations;
		if (!Array.isArray(ops) || !ops.length) { return fail(400,'Missing operations.'); }
		data=resource(old);
		for (const op of ops) {
			if (!/^replace$/i.test(op?.op)) { return fail(400,'Only replace is supported.'); }
			const values=op.path?{[op.path]:op.value}:op.value;
			if (!values || typeof values!=='object' || !Object.keys(values).length) { return fail(400,'Missing attributes.'); }
			for (const [key,v] of Object.entries(values)) {
				const field=['active','userName','displayName'].find(k=>k.toLowerCase()===key.toLowerCase());
				if (!field) { return fail(400,'Unsupported attribute.'); }
				data[field]=v;
			}
		}
	}
	const {userType=old?.role??'viewer',userName,displayName=userName,externalId=old?.external_id,active=old?!!old.active:true}=data;
	if (!['viewer','editor'].includes(userType)||(old && old.role!==userType)||!valid(userName,254)||!valid(displayName,128)||!valid(externalId,256)||typeof active!=='boolean'
		|| externalId===env.ACCESS_OWNER_SUB || (old && externalId!==old.external_id)) {
		return fail(400,'Supply a valid userName and immutable non-owner externalId. Use a boolean active value.');
	}
	const key=id||crypto.randomUUID();
	const room='(SELECT COUNT(*) FROM team_members WHERE team=?)<30';
	try {
		const result=old?await query(db,`UPDATE directory_users SET username=?,label=?,active=?,version=version+1
			WHERE id=? AND team=? AND version=? AND (active=1 OR ?=0 OR ${room}) AND ${grant}`,
			userName,displayName,+active,id,team,old.version,+active,team,...proof).run():
			await query(db,`INSERT INTO directory_users(id,team,principal,external_id,username,label,role,active)
			SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM directory_users WHERE team=?)<100 AND (?=0 OR ${room}) AND ${grant}`,
			key,team,await principal(env,externalId),externalId,userName,displayName,userType,+active,team,+active,team,...proof).run();
		if (!result.meta.changes) { return fail(409,'Check capacity, credentials and current resource version.'); }
	} catch (error) {
		if (/unique constraint/i.test(error.message)) { return fail(409,'Identity, name or label in use.'); }
		throw error;
	}
	const saved=await read(key);
	return saved?send(resource(saved),old?200:201,{Location:root+key}):unavailable();
}
export { hash as tokenHash };
