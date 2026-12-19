/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {analyze}=require('./review-model.cjs');

const cases=[
	['shipping', 'Orders of 50 or more ship free.', 'return total > 50 ? 0 : 5;', true],
	['shipping', 'Orders of 50 or more ship free.', 'return total >= 50 ? 0 : 5;', false],
	['discount', 'Apply a 20 percent discount.', 'return total * 1.2;', true],
	['discount', 'Apply a 20 percent discount.', 'return total * 0.8;', false]
];
async function benchmark(ask){
	const counts={detected:0,missed:0,falsePositives:0,clean:0,incomplete:0};
	for(const [name,contract,line,bug] of cases){
		const patch='@@ -1,3 +1,4 @@\n // '+contract+'\n export function '+name+'(total: number) {\n+  '+line+'\n }';
		const report=await analyze([{filename:name+'.ts',patch,additions:1,deletions:0}],ask);
		if(report.failed || !report.covered.length){counts.incomplete++;continue;}
		if(bug){report.findings.length?counts.detected++:counts.missed++;}
		else{report.findings.length?counts.falsePositives++:counts.clean++;}
	}
	return counts;
}
module.exports={benchmark};
if(require.main===module){
	benchmark().then(metrics=>{
		console.log('Codenith live PR review line-level benchmark',JSON.stringify(metrics));
		if(metrics.incomplete){process.exitCode=1;}
	}).catch(()=>{console.error('Live review benchmark failed.');process.exitCode=1;});
}
