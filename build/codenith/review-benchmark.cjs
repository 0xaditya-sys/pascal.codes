/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {analyze,infer,model}=require('./review-model.cjs');

const cases=[
	['shipping', 'Orders of 50 or more ship free.', 'return total > 50 ? 0 : 5;', true],
	['shipping', 'Orders of 50 or more ship free.', 'return total >= 50 ? 0 : 5;', false],
	['discount', 'Apply a 20 percent discount.', 'return total * 1.2;', true],
	['discount', 'Apply a 20 percent discount.', 'return total * 0.8;', false],
	['minutes','Convert whole minutes to seconds.', 'return total / 60;', true],
	['minutes','Convert whole minutes to seconds.', 'return total * 60;', false],
	['cap','Limit the payout to at most 100.', 'return Math.max(100, total);', true],
	['cap','Limit the payout to at most 100.', 'return Math.min(100, total);', false],
	['pages','Each page holds 10 items. Count a partial page as one.', 'return Math.floor(total / 10);', true],
	['pages','Each page holds 10 items. Count a partial page as one.', 'return Math.ceil(total / 10);', false],
	['fee','Add a flat service fee of 4 to the original amount.', 'return total - 4;', true],
	['fee','Add a flat service fee of 4 to the original amount.', 'return total + 4;', false]
];
async function benchmark(ask,shard,log=()=>{}){
	const counts={detected:0,missed:0,falsePositives:0,clean:0,incomplete:0};
	for(const [name,contract,line,bug] of shard===undefined?cases:cases.slice(shard*4,shard*4+4)){
		const patch='@@ -1,3 +1,4 @@\n // '+contract+'\n export function '+name+'(total: number) {\n+  '+line+'\n }';
		const report=await analyze([{filename:name+'.ts',patch,additions:1,deletions:0}],ask);
		log(name,bug,JSON.stringify(report.findings));
		if(report.failed || !report.covered.length){counts.incomplete++;continue;}
		if(bug){report.findings.length?counts.detected++:counts.missed++;}
		else{report.findings.length?counts.falsePositives++:counts.clean++;}
	}
	return counts;
}
module.exports={benchmark};
if(require.main===module){
	const size=process.argv[2] ?? model.split(':')[1];
	if (!['3b','7b'].includes(size)) { throw Error('Choose 3b or 7b.'); }
	benchmark(raw=>infer(raw,fetch,'qwen2.5-coder:'+size),undefined,console.log).then(metrics=>{
		console.log('Codenith live PR review line-level benchmark',size,JSON.stringify(metrics));
		if(metrics.incomplete){process.exitCode=1;}
	}).catch(()=>{console.error('Live review benchmark failed.');process.exitCode=1;});
}
