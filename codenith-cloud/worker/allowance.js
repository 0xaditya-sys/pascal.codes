// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);

function dailyLimit(env) {
	if(env.CODENITH_DAILY_MODEL_LIMIT===undefined){return null;}
	const value=String(env.CODENITH_DAILY_MODEL_LIMIT);
	return /^\d{1,8}$/.test(value)?Number(value):0;
}
const today=()=>new Date().toISOString().slice(0,10);
export async function allowance(db,user,env) {
	const day=today(),deployment=dailyLimit(env);
	const {used,personal}=await query(db,`SELECT
		COALESCE((SELECT used FROM model_usage WHERE owner=? AND day=?),0) AS used,
		(SELECT daily FROM personal_allowances WHERE owner=?) AS personal`,user,day,user).first();
	const limit=personal===null?deployment:deployment===null?personal:Math.min(personal,deployment);
	return {day,used,limit,personal,deployment,remaining:limit===null?null:Math.max(limit-used,0),
		alert:limit===null?null:used>=limit?'exhausted':used>=limit*0.8?'near':null};
}

export async function setAllowance(db,user,env,daily,{json,requireValue}) {
	requireValue(daily===null || (Number.isSafeInteger(daily) && daily>=0 && daily<=99999999),'Enter a daily request limit from 0 to 99999999.');
	if (daily===null) {
		await query(db,'DELETE FROM personal_allowances WHERE owner=?',user).run();
	} else {
		await query(db,`INSERT INTO personal_allowances(owner,daily) VALUES(?,?)
			ON CONFLICT(owner) DO UPDATE SET daily=excluded.daily`,user,daily).run();
	}
	return json(await allowance(db,user,env));
}

// This single write checks both caps, confirms the job is still active and debits the UTC day by trigger.
export async function reserveModel(db,user,env,job,model) {
	const cap=dailyLimit(env)??Number.MAX_SAFE_INTEGER,day=today();
	const saved=await query(db,`INSERT INTO model_attempts(owner,space,job,ordinal,day,model,funding,billing_id,period)
		SELECT j.owner,j.space,j.id,?,?,?,j.funding,?,? FROM jobs j
		LEFT JOIN model_usage u ON u.owner=j.owner
		LEFT JOIN personal_allowances a ON a.owner=j.owner
		WHERE j.owner=? AND j.id=? AND j.status='running'
		AND (u.day IS NULL OR u.day<=?)
		AND CASE WHEN u.day=? THEN u.used ELSE 0 END < MIN(?,COALESCE(a.daily,?))
		AND ((? IS NULL AND (j.funding='personal-key' OR (j.funding='personal' AND NOT EXISTS(
			SELECT 1 FROM billing_accounts WHERE owner=j.owner AND team IS NULL AND state IN ('active','ending')))))
		 OR EXISTS(SELECT 1 FROM billing_accounts b JOIN billing_periods p ON p.account=b.id AND p.period=b.period
			WHERE b.id=? AND b.period=? AND b.ends>?
			AND (b.team IS NULL OR EXISTS(SELECT 1 FROM teams t WHERE t.id=b.team AND
				(t.allowed_models IS NULL OR ? IN (SELECT value FROM json_each(t.allowed_models))))) AND b.state IN ('active','ending') AND p.used<b.budget
			AND (SELECT count(*) FROM model_attempts WHERE billing_id=b.id AND period=b.period AND owner=j.owner)<b.member_cap
			AND ((b.team IS NULL AND b.owner=j.owner AND j.funding='personal') OR (b.team=j.funding AND
				(b.owner=j.owner OR EXISTS(SELECT 1 FROM team_members m WHERE m.team=b.team AND m.owner=j.owner AND m.role='editor' AND m.code_hash IS NULL))))))
		ON CONFLICT(owner,job,ordinal) DO NOTHING`,
		job.calls.length+1,day,model,job.plan?.id??null,job.plan?.period??null,user,job.id,day,day,cap,cap,
		job.plan?.id??null,job.plan?.id??null,job.plan?.period??null,Date.now(),model).run();
	return saved.meta.changes===1;
}

export async function settleAttempt(db,user,job,receipt) {
	const outcome=receipt.status==='unconfirmed'?'unconfirmed':String(receipt.status);
	await query(db,`UPDATE model_attempts SET outcome=?,input_tokens=?,output_tokens=?,micros=?
		WHERE owner=? AND job=? AND ordinal=? AND outcome='pending'`,
		outcome,receipt.input,receipt.output,receipt.micros,user,job.id,job.calls.length).run();
}

export async function projectUsage(db,user) {
	return (await query(db,`SELECT space,model,funding,count(*) AS attempts,
		SUM(outcome='pending') AS pending,SUM(micros IS NULL) AS unpriced,
		COALESCE(SUM(micros),0) AS micros,COALESCE(SUM(input_tokens),0) AS inputTokens,
		COALESCE(SUM(output_tokens),0) AS outputTokens
		FROM model_attempts WHERE owner=? AND day=? GROUP BY space,model,funding ORDER BY space,model`,user,today()).all()).results;
}
