import { appearanceControls, appearanceCss, appearanceScript } from './appearance.js';
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const sql = (db, query, ...values) => db.prepare(query).bind(...values);
const active = (db, owner, space) => sql(db,
	'SELECT id,scope,path,rev,version,expires FROM live_apps WHERE owner=? AND space=? AND expires>? ORDER BY expires',owner,space,Date.now()).all();

// Expose only the reviewed HTML snapshot. The URL fragment never appears in HTTP access logs.
export async function liveApp(db, user, input, current, { json, requireValue: check, random, digest }) {
	const { action, space, path, scope, rev, version } = input;
	const now = Date.now();
	const id = String(input.id || '');
	if (action === 'liveRead') {
		check(typeof input.token === 'string' && /^[\w-]{43}$/.test(input.token), 'Preview unavailable.', 404);
		const app = await sql(db, "SELECT html,version,expires FROM live_apps WHERE token_hash=? AND expires>? AND (owner=? OR scope='link')",await digest(input.token),now,user).first();
		check(app, 'This preview is private, expired or revoked.',404);
		if (app.version === version) { delete app.html; }
		return json(app);
	}
	if (action === 'liveList') { return json({ apps:(await active(db,user,space)).results }); }
	if (action === 'liveRevoke') {
		const removed = await sql(db,'DELETE FROM live_apps WHERE owner=? AND space=? AND id=?',user,space,id).run();
		check(removed.meta.changes,'Preview unavailable.',404);
		return json({ revoked:true });
	}
	check(current.rev === rev, 'Refresh the saved workspace first.',409);
	const files = JSON.parse(current.files);
	check(typeof path === 'string' && /\.html?$/i.test(path) && Object.hasOwn(files,path) && files[path].trim(), 'Select a saved, self-contained HTML file.');
	if (action === 'liveUpdate') {
		check(Number.isSafeInteger(version) && input.confirm === true, 'Review the new snapshot.');
		const saved = await sql(db,`UPDATE live_apps SET html=?,rev=?,version=version+1 WHERE id=? AND owner=? AND space=? AND path=? AND expires>? AND version=?
			AND EXISTS(SELECT 1 FROM spaces WHERE id=? AND owner=? AND rev=?)`,files[path],rev,id,user,space,path,now,version,space,user,rev).run();
		check(saved.meta.changes,'Preview changed or expired. Refresh first.',409);
		return json({ updated:true });
	}
	check(action === 'liveCreate' && ['private','link'].includes(scope) && [15,60,1440].includes(input.minutes) && input.confirm === true,'Confirm an access level and a duration.');
	const token = random(), app = crypto.randomUUID(), expires = now + input.minutes * 60000;
	await sql(db,'DELETE FROM live_apps WHERE owner=? AND expires<=?',user,now).run();
	const created = await sql(db,`INSERT INTO live_apps(id,owner,space,token_hash,scope,path,html,rev,expires)
		SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM live_apps WHERE owner=?)<10
		AND EXISTS(SELECT 1 FROM spaces WHERE owner=? AND id=? AND rev=?)`,
		app,user,space,await digest(token),scope,path,files[path],rev,expires,user,user,space,rev).run();
	check(created.meta.changes,'Workspace changed or ten previews are already active.',409);
	return json({ id:app, url:'/live#'+token, expires },201);
}

export function viewer(epoch) {
	const policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
	<title>Live preview · Codenith</title><style>body{margin:0;display:grid;grid-template-rows:auto 1fr;height:100dvh;background:#16191e;color:#eaf2f4;font:14px system-ui}header{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:12px 16px}output{color:#98dbc3}button{margin-left:auto;padding:8px;border-radius:8px}iframe{width:100%;height:100%;border:0;background:white}
${appearanceCss}
[data-accent] button { background:var(--panel); cursor:pointer; }\n</style></head>
	<body><header><strong>Codenith · Live app</strong><output>Opening…</output><button>Refresh</button>${appearanceControls}</header>
	<iframe title="Shared app" referrerpolicy="no-referrer" sandbox="allow-scripts" hidden></iframe>
	<script>
	${appearanceScript}
	const app=document.querySelector('iframe'), statusLine=document.querySelector('output'), token=location.hash.slice(1);
	let version=0, pending=false, timer, expiry;
	function clear(reason){clearTimeout(expiry);app.hidden=true;app.removeAttribute('srcdoc');version=0;statusLine.textContent=reason;}
	async function refresh(){
		if(pending)return;
		pending=true;clearTimeout(timer);
		try{
			const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','x-codenith-epoch':'${epoch}'},body:JSON.stringify({action:'liveRead',token,version}),signal:AbortSignal.timeout(10000)});
			if(!response.ok){clear('Preview unavailable. Check access or expiry.');return;}
			const value=await response.json();
			if(value.expires<=Date.now()){clear('Expired');return;}
			if(value.html!==undefined){
				app.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data:; font-src data:; style-src &apos;unsafe-inline&apos;; script-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;">'+value.html;
				app.hidden=false;version=value.version;
			}
			statusLine.textContent='Version '+version+' · Expires '+new Date(value.expires).toLocaleString();
			clearTimeout(expiry);expiry=setTimeout(()=>clear('Expired'),value.expires-Date.now());
			timer=setTimeout(refresh,10000);
		}catch{clear('Connection lost. Refresh to reconnect.');}
		finally{pending=false;}
	}
	document.querySelector('button').onclick=refresh;
	window.onhashchange=()=>location.reload();
	refresh();
	</script></body></html>`;
	return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Permissions-Policy':'camera=(), microphone=(), geolocation=()'}});
}

export const pushWorker = `self.addEventListener('push',event=>{
	event.waitUntil(self.registration.showNotification('Codenith',{body:'A cloud job has an update. Open your companion to review it.',tag:'codenith-update'}));
});
self.addEventListener('notificationclick',event=>{
	event.notification.close();
	event.waitUntil(self.clients.openWindow('/companion/'));
});`;

// Only browser push services can receive a wake-up. No job details leave Cloud.
function pushHost(endpoint) {
	try {
		const url = new URL(endpoint);
		if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search || url.href !== endpoint || endpoint.length > 2048) { return; }
		if ((url.hostname === 'fcm.googleapis.com' && /^\/wp\/|^\/fcm\/send\//.test(url.pathname)) ||
			(url.hostname === 'updates.push.services.mozilla.com' && url.pathname.startsWith('/wpush/')) ||
			(url.hostname === 'web.push.apple.com' && url.pathname.length > 2)) { return url.origin; }
	} catch { return; }
}
const configured = env => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK && env.VAPID_SUBJECT);
export async function devices(db,user,env,input,{json,requireValue:check}) {
	if(input.action==='pushConfig'){return json({key:configured(env)?env.VAPID_PUBLIC_KEY:null});}
	const endpoint=input.endpoint;
	check(typeof endpoint === 'string' && pushHost(endpoint),'Unsupported push service.');
	if(input.action==='pushRemove'){
		await sql(db,'DELETE FROM push_devices WHERE owner=? AND endpoint=?',user,endpoint).run();
		return json({removed:true});
	}
	check(configured(env) && input.action==='pushAdd','Push is not configured.',409);
	const now=Date.now();
	await sql(db,'DELETE FROM push_devices WHERE owner=? AND expires<=?',user,now).run();
	const result=await sql(db,`INSERT INTO push_devices(owner,endpoint,expires)
		SELECT ?,?,? WHERE (SELECT COUNT(*) FROM push_devices WHERE owner=? AND endpoint<>?)<5
		ON CONFLICT(endpoint) DO UPDATE SET expires=excluded.expires WHERE owner=excluded.owner`,
		user,endpoint,now+30*86400000,user,endpoint).run();
	check(result.meta.changes,'Device is already linked or the five device limit was reached.',409);
	return json({enabled:true});
}
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const encoded = value => b64url(new TextEncoder().encode(JSON.stringify(value)));
export async function notifyDevices(db,user,env) {
	if(!configured(env)){return;}
	const rows=await sql(db,'SELECT endpoint FROM push_devices WHERE owner=? AND expires>? LIMIT 5',user,Date.now()).all();
	if(!rows.results.length){return;}
	const key=await crypto.subtle.importKey('jwk',JSON.parse(env.VAPID_PRIVATE_JWK),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
	await Promise.allSettled(rows.results.map(async ({endpoint})=>{
		const aud=pushHost(endpoint);
		if(!aud){return;}
		const token=encoded({typ:'JWT',alg:'ES256'})+'.'+encoded({aud,exp:Math.floor(Date.now()/1000)+3600,sub:env.VAPID_SUBJECT});
		const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(token));
		const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
			headers:{TTL:'300',Authorization:'vapid t='+token+'.'+b64url(new Uint8Array(signature))+', k='+env.VAPID_PUBLIC_KEY},body:new Uint8Array()});
		await response.body?.cancel();
		if([404,410].includes(response.status)){await sql(db,'DELETE FROM push_devices WHERE endpoint=? AND owner=?',endpoint,user).run();}
	}));
}
