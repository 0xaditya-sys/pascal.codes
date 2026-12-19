/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';

const {analyze, infer, fingerprint} = require('./review-model.cjs');

// Operate on REST diff text only. Never load modules or run commands from the head branch.
const rules = [
	{ id:'merge-marker', severity:'error', matches:/^(?:<{7} |>{7} |={7}$|\|{7} )/, reason:'Unresolved merge marker. Choose the intended change before merging.' },
	{ id:'debugger', severity:'warning', matches:/^debugger\s*;?\s*(?:\/\/.*)?$/, reason:'This statement pauses execution when a debugger is attached.', fix:()=>'' },
	{ id:'focused-test', severity:'warning', matches:/^(?:it|describe|test)\.only\s*\(/, reason:'A focused test can skip the rest of the suite.', fix:s=>s.replace('.only','') },
	{ id:'nan-equality', severity:'error', matches:/^if\s*\(\s*[\w$]+(?:\.[\w$]+)*\s*===\s*NaN\s*\)/, reason:'Strict comparison with NaN is always false.', fix:s=>s.replace(/([\w$]+(?:\.[\w$]+)*)\s*===\s*NaN/,'Number.isNaN($1)') },
	{ id:'typeof-undefined', severity:'error', matches:/^if\s*\(\s*typeof\s+[\w$.]+\s*===\s*undefined\s*\)/, reason:'typeof returns a string. Compare with the string "undefined".', fix:s=>s.replace(/===\s*undefined/,"=== 'undefined'") }
];

function inspect(file) {
	if (file.status === 'removed' || typeof file.patch !== 'string') { return []; }
	const script = /\.[cm]?[jt]sx?$/i.test(file.filename);
	const findings = [];
	let line;
	for (const row of file.patch.split('\n')) {
		const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
		if (header) { line = Number(header[1]); continue; }
		if (!line || row.startsWith('-') || row.startsWith('\\')) { continue; }
		if (row.startsWith('+')) {
			const source = row.slice(1);
			for (const rule of rules) {
				if (!script && rule.id !== 'merge-marker') { continue; }
				if (rule.id === 'focused-test' && !/(?:^|\/)(?:tests?|__tests__)\x2f|\.(?:test|spec)\./i.test(file.filename)) { continue; }
				if (!rule.matches.test(source.trim())) { continue; }
				findings.push({path:file.filename,line,anchor:fingerprint(source),rule:rule.id,severity:rule.severity,reason:rule.reason,
					evidence:rule.matches.exec(source.trim())[0].slice(0,100),
					replacement:source.length<=240 ? rule.fix?.(source) : undefined});
			}
		}
		if (row.startsWith('+') || row.startsWith(' ')) { line++; }
	}
	return findings;
}

async function review(get, expected, ask, collect) {
	const verify = async () => {
		const pr = await get('');
		if (pr.head.sha !== expected || pr.state !== 'open') { throw Error('Pull request changed. Discarding this review.'); }
		return pr;
	};
	const start = await verify();
	const files = [];
	for (let page=1; page<=30; page++) {
		const rows = await get('/files?per_page=100&page='+page);
		files.push(...rows);
		if (rows.length<100 || files.length>=start.changed_files) { break; }
	}
	const findings = files.flatMap(inspect);
	const analysis = ask ? await analyze(files,ask) : undefined;
	if(analysis){
		for(const f of analysis.findings){
			if(!findings.some(old=>old.path===f.path && old.line===f.line)){findings.push(f);}
		}
		delete analysis.findings;
	}
	const end = await verify();
	if (start.base.sha !== end.base.sha || start.changed_files !== end.changed_files) { throw Error('Base changed. Discarding this review.'); }
	const skipped = files.filter(f=>f.status!=='removed' && (typeof f.patch!=='string' ||
		f.patch.split('\n').filter(line=>line.startsWith('+')).length !== f.additions)).length;
	collect?.(files);
	return { head:expected,base:end.base.sha,analysis,files:files.length,missing:Math.max(0,start.changed_files-files.length),skipped,findings };
}
function escapeText(value) {
	return value.replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A');
}
function annotation(f) {
	const path=escapeText(f.path).replaceAll(':','%3A').replaceAll(',','%2C');
	return '::'+f.severity+' file='+path+',line='+f.line+',title=Codenith '+f.rule+'::'+escapeText(f.reason);
}
async function run() {
	const { GITHUB_REPOSITORY, GITHUB_TOKEN, PR_NUMBER, PR_HEAD } = process.env;
	if (!/^\d+$/.test(PR_NUMBER) || !/^[0-9a-f]{40}$/.test(PR_HEAD) || !GITHUB_TOKEN) { throw Error('Missing review inputs.'); }
	const result=await review(async suffix=>{
		const response=await fetch('https://api.github.com/repos/'+GITHUB_REPOSITORY+'/pulls/'+PR_NUMBER+suffix,{
			headers:{Authorization:'Bearer '+GITHUB_TOKEN,Accept:'application/vnd.github+json'},
			redirect:'error',signal:AbortSignal.timeout(15000)
		});
		if(!response.ok){throw Error('GitHub review request failed ('+response.status+').');}
		return response.json();
	},PR_HEAD,infer);
	for(const f of result.findings.slice(0,40)){console.log(annotation(f));}
	const summary='Codenith checked '+result.files+' file records and found '+result.findings.length+' potential issues. '+result.skipped+' incomplete or binary patches, '+result.missing+' files outside the API limit.';
	const {model,attempted,failed,omitted} = result.analysis;
	const coverage = model+' reviewed '+(attempted-failed)+' of '+attempted+' batches. '+omitted+' files excluded or outside the model budget.';
	console.log(summary,coverage);
	if(failed){console.log('::warning::Model review incomplete. Automatic resolution paused.');}
	require('node:fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Changed-line review\n\n'+summary+'\n\n'+coverage+'\n\nRevision '+result.head+'\n');
	require('node:fs').writeFileSync('codenith-review.json',JSON.stringify(result,null,2),{flag:'wx'});
}
module.exports = { inspect, review, annotation };
if(require.main===module){run().catch(error=>{console.error(error.message);process.exitCode=1;});}
