// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Billing runs on the private dashboard. Test plans never accept payment details here.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
const mode=env=>env.BILLING_MODE??'sandbox';
const price=(env,team)=>team?env.STRIPE_TEAM_PRICE:env.STRIPE_PERSONAL_PRICE;
const included=(env,team)=>Number(team?(env.TEAM_MONTHLY_REQUESTS??500):(env.PERSONAL_MONTHLY_REQUESTS??100));
const amount=team=>team?4000:1000;
const active=account=>['active','ending'].includes(account?.state) && account.period<=Date.now() && account.ends>Date.now();
async function who(db,user,team,check) {
	if (!team) { return {owner:user,role:'owner'}; }
	const row=await query(db,`SELECT t.owner,CASE WHEN t.owner=? THEN 'owner' ELSE m.role END role
		FROM teams t LEFT JOIN team_members m ON m.team=t.id AND m.owner=? AND m.code_hash IS NULL
		WHERE t.id=? AND (t.owner=? OR m.role='editor')`,user,user,team,user).first();
	check(row,'Team billing unavailable.',403);
	return row;
}
const getAccount=(db,owner,team)=>query(db,'SELECT * FROM billing_accounts WHERE owner=? AND team IS ?',owner,team||null).first();

function trustedLink(value,host) {
	try {
		const url=new URL(value);
		if(url.origin==='https://'+host && !url.username && !url.password) { return url.href; }
	} catch {}
	return null;
}
async function stripe(env,check,path,params,key) {
	check(/^sk_test_[A-Za-z0-9]+$/.test(env.STRIPE_TEST_SECRET||''),'A Stripe test key is required.',503);
	const headers={Authorization:'Bearer '+env.STRIPE_TEST_SECRET};
	if (key) { headers['Idempotency-Key']=key; }
	let response;
	try {
		const result=await fetch('https://api.stripe.com/v1/'+path,{
			method:params?'POST':'GET',headers,body:params?new URLSearchParams(params):undefined,
			signal:AbortSignal.timeout(8000),redirect:'error'
		});
		if(result.ok){response=await result.json();}
	} catch {}
	check(response && !response.livemode,'Stripe test service unavailable. Refresh before retrying.',503);
	return response;
}
async function periodRow(db,a) {
	await query(db,`INSERT INTO billing_periods(owner,account,period,ends,included,cents,invoice)
		SELECT owner,id,period,ends,included,?,? FROM billing_accounts WHERE id=? AND period=? AND version=?
		ON CONFLICT(account,period) DO NOTHING`,a.mode==='sandbox'?amount(a.team):null,crypto.randomUUID(),a.id,a.period,a.version).run();
	return query(db,'SELECT * FROM billing_periods WHERE account=? AND period=?',a.id,a.period).first();
}
async function synchronize(db,env,a,check) {
	if (!a) { return null; }
	check(a.mode===mode(env),'This plan belongs to a different billing environment.',409);
	let {state,period,ends}=a;
	if (a.mode==='sandbox') {
		if (Date.now()>=ends && state==='ending') { state='cancelled'; }
		if (Date.now()>=ends && state==='active') {
			const now=new Date();
			period=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1);
			ends=Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1);
		}
	} else if(a.customer) {
		const result=await stripe(env,check,'subscriptions?customer='+encodeURIComponent(a.customer)+'&status=all&limit=100');
		const open=result.data.filter(s=>s.customer===a.customer && !['canceled','incomplete_expired'].includes(s.status));
		check(open.length<=1 && !result.has_more,'Review the customer subscriptions in Stripe before continuing.',409);
		const sub=open[0],item=sub?.items?.data?.[0];
		state=sub?'blocked':'inactive';
		if (sub && ['active','trialing'].includes(sub.status) && !sub.pause_collection &&
			sub.items.data.length===1 && item.price?.id===price(env,a.team) && item.price?.recurring?.interval==='month'
			&& item.price.recurring.interval_count===1 && item.quantity===1) {
			period=(item.current_period_start??sub.current_period_start)*1000;
			ends=(item.current_period_end??sub.current_period_end)*1000;
			check(Number.isSafeInteger(period) && Number.isSafeInteger(ends) && ends>period,'Invalid Stripe billing period.',503);
			state=sub.cancel_at_period_end?'ending':'active';
		}
	}
	if (state!==a.state || period!==a.period || ends!==a.ends) {
		await query(db,'UPDATE billing_accounts SET state=?,period=?,ends=?,version=version+1 WHERE id=? AND version=?',
			state,period,ends,a.id,a.version).run();
		a=await getAccount(db,a.owner,a.team);
		check(a,'Plan removed.',409);
	}
	if (active(a)) { check(await periodRow(db,a),'Plan changed. Refresh before retrying.',409); }
	return a;
}

export async function fundingPlan(db,user,env,funding,check) {
	if (funding==='personal-key') { return null; }
	const team=funding==='personal'?null:funding;
	const {owner}=await who(db,user,team,check);
	const a=await synchronize(db,env,await getAccount(db,owner,team),check);
	if (!team && !a && env.REQUIRE_SUBSCRIPTION!=='1') { return null; }
	check(active(a),'An active subscription is required for this allowance.',409);
	const stats=await usage(db,a,user);
	check(stats.used<a.budget && stats.mine<a.member_cap,'Monthly request budget exhausted.',429);
	return {id:a.id,period:a.period};
}
async function usage(db,a,user) {
	return query(db,`SELECT used,(SELECT COUNT(*) FROM model_attempts WHERE billing_id=? AND period=? AND owner=?) mine
		FROM billing_periods WHERE account=? AND period=?`,a.id,a.period,user,a.id,a.period).first();
}
export function personalKeys(env,user) {
	try {
		const keys=JSON.parse(env.PERSONAL_PROVIDER_KEYS||'{}');
		if (Object.hasOwn(keys,user) && keys[user] && typeof keys[user]==='object') { return keys[user]; }
	} catch {}
	return {};
}

export async function billing(db,user,env,input,{json,requireValue:check,origin}) {
	const {action}=input,team=String(input.team??'')||null;
	const {owner,role}=await who(db,user,team,check);
	const manager=role==='owner',kind=team?'team':'personal',provider=mode(env);
	const limit=included(env,team);
	check(['sandbox','stripe-test'].includes(provider) && Number.isSafeInteger(limit) && limit>0 && limit<=99999999,'Check the billing configuration.',503);
	if (action!=='billingRead') { check(manager,'Only the plan owner can manage billing.',403); }
	let a=await getAccount(db,owner,team);
	if (action==='billingSubscribe') {
		check(input.confirm===true && input.mode===provider,'Confirm the selected test plan.');
		if (provider==='stripe-test') {
			check(/^price_[A-Za-z0-9]+$/.test(price(env,team)||'') && /^sk_test_[A-Za-z0-9]+$/.test(env.STRIPE_TEST_SECRET||''),'Configure a Stripe test price and test key.',503);
		}
		if (!a) {
			await query(db,`INSERT OR IGNORE INTO billing_accounts(id,owner,team,mode,included,budget,member_cap)
				VALUES(?,?,?,?,?,?,?)`,crypto.randomUUID(),owner,team,provider,limit,limit,limit).run();
			a=await getAccount(db,owner,team);
		}
	}
	a=await synchronize(db,env,a,check);
	if (action==='billingSubscribe' && !active(a)) {
		if (provider==='sandbox') {
			await query(db,"UPDATE billing_accounts SET state='active',ends=0,version=version+1 WHERE id=? AND version=?",a.id,a.version).run();
			a=await synchronize(db,env,await getAccount(db,owner,team),check);
		} else {
			check(a.state==='inactive','Use the customer portal to resolve the existing subscription.',409);
			if(!a.customer) {
				const customer=await stripe(env,check,'customers',{'metadata[account]':a.id},'customer-'+a.id);
				check(/^cus_[a-zA-Z0-9]+$/.test(customer.id),'Invalid Stripe customer.',503);
				await query(db,'UPDATE billing_accounts SET customer=? WHERE id=? AND customer IS NULL',customer.id,a.id).run();
				a=await getAccount(db,owner,team);
				check(a?.customer===customer.id,'Customer changed.',409);
			}
			const existing=await stripe(env,check,'checkout/sessions?customer='+a.customer+'&status=open&limit=10');
			const open=existing.data.find(s=>s.customer===a.customer && s.mode==='subscription' && s.client_reference_id===a.id);
			const session=open||await stripe(env,check,'checkout/sessions',{
				customer:a.customer,mode:'subscription',client_reference_id:a.id,
				'line_items[0][price]':price(env,team),'line_items[0][quantity]':'1',
				success_url:origin+'/#billing',cancel_url:origin+'/#billing'
			},'checkout-'+a.id+'-'+a.version+'-'+Math.floor(Date.now()/1800000));
			const url=trustedLink(session.url,'checkout.stripe.com');
			check(url,'Invalid checkout link.',503);
			return json({url});
		}
	}
	if (action==='billingPortal') {
		check(a?.customer && provider==='stripe-test','No Stripe customer.',409);
		const session=await stripe(env,check,'billing_portal/sessions',{customer:a.customer,return_url:origin+'/#billing'});
		const url=trustedLink(session.url,'billing.stripe.com');
		check(url,'Invalid portal link.',503);
		return json({url});
	}
	if (['billingBudget','billingCancel','billingResume'].includes(action)) {
		check(active(a) && a.version===input.version,'Plan changed. Refresh before saving.',409);
		let {state,budget,member_cap,threshold}=a;
		if (action==='billingBudget') {
			budget=input.budget;member_cap=team?input.memberCap:budget;threshold=input.threshold;
			check([budget,member_cap].every(v=>Number.isSafeInteger(v) && v>=0 && v<=a.included) &&
				Number.isInteger(threshold) && threshold>0 && threshold<=100,'Check the monthly limits and warning percentage.');
		} else {
			check(provider==='sandbox' && input.confirm===true,'Confirm the sandbox plan change.');
			state=action==='billingCancel'?'ending':'active';
		}
		const result=await query(db,`UPDATE billing_accounts SET state=?,budget=?,member_cap=?,threshold=?,version=version+1
			WHERE id=? AND version=?`,state,budget,member_cap,threshold,a.id,a.version).run();
		check(result.meta.changes,'Concurrent change. Reopen billing.',409);
		a=await getAccount(db,owner,team);
	}
	if (action==='billingSeen') {
		check(a && input.period===a.period,'Refresh alerts.',409);
		await query(db,'UPDATE billing_alerts SET seen=1 WHERE account=? AND period=?',a.id,a.period).run();
	}
	const summary={mode:provider,manager,kind,included:a?.included??limit,state:a?.state??'inactive',invoices:[],alerts:[],
		portal:manager && !!a?.customer,priceCents:provider==='sandbox'?amount(team):null};
	if (a) {
		const stats=await usage(db,a,user);
		Object.assign(summary,{version:a.version,period:a.period,ends:a.ends,budget:a.budget,memberCap:a.member_cap,
			threshold:a.threshold,used:stats?.used??0,mine:stats?.mine??0});
		summary.alerts=(await query(db,'SELECT level,used,budget,created,seen FROM billing_alerts WHERE account=? AND period=? ORDER BY created DESC',a.id,a.period).all()).results;
		if (manager && provider==='sandbox') {
			summary.invoices=(await query(db,'SELECT invoice AS id,period,ends,used,included,cents FROM billing_periods WHERE account=? ORDER BY period DESC LIMIT 24',a.id).all()).results;
		} else if (manager && a.customer) {
			const result=await stripe(env,check,'invoices?customer='+a.customer+'&limit=24');
			summary.invoices=result.data.filter(i=>i.customer===a.customer && !i.livemode).map(i=>({
				id:i.number||i.id,status:i.status,period:i.created*1000,cents:i.total,currency:i.currency,
				link:trustedLink(i.hosted_invoice_url,'invoice.stripe.com'),pdf:trustedLink(i.invoice_pdf,'pay.stripe.com')
			}));
		}
	}
	await who(db,user,team,check);
	return json(summary);
}

export async function fundingSources(db,user,env) {
	const rows=await query(db,`SELECT a.team,t.name,t.allowed_models,a.ends,
		(SELECT count(*) FROM billing_alerts WHERE account=a.id AND period=a.period AND seen=0 AND owner=?) AS unread
		FROM billing_accounts a LEFT JOIN teams t ON t.id=a.team
		WHERE (a.owner=? OR EXISTS(SELECT 1 FROM team_members m WHERE m.team=a.team AND m.owner=?
			AND m.code_hash IS NULL AND m.role='editor')) AND a.state IN ('active','ending') ORDER BY t.name`,user,user,user).all();
	return {teams:rows.results.filter(r=>r.team).map(({team,name,allowed_models})=>({team,name,allowed:JSON.parse(allowed_models)})),
		unread:rows.results.reduce((n,r)=>n+r.unread,0),keys:Object.keys(personalKeys(env,user)).filter(k=>['openai','gemini','anthropic'].includes(k))};
}
