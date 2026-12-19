/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {inspect, review, annotation} = require('../../build/codenith/review-pr.cjs');
const file = {filename:'test/example.test.ts', status:'modified', additions:4, patch:[
	'@@ -1,3 +1,4 @@','-debugger;', ' context', '+test.only("case", testFn);',
	'+if (total === NaN) return;', ' end', '@@ -18 +19,2 @@', '-old',
	'+if (typeof x === undefined) return;', '+debugger;'
].join('\n')};
test('review cites added lines and provides scoped corrections across hunks',()=>{
	const findings = inspect(file);
	assert.deepEqual(findings.map(f=>[f.line,f.rule]),[[2,'focused-test'],[3,'nan-equality'],[19,'typeof-undefined'],[20,'debugger']]);
	assert.deepEqual(findings.map(f=>f.replacement),['test("case", testFn);','if (Number.isNaN(total)) return;', "if (typeof x === 'undefined') return;",'']);
	assert.match(annotation(findings[0]),/^::warning file=test\/example.test.ts,line=2,/);
	assert.equal(inspect({filename:'a.txt', patch:'@@ -0,0 +1 @@\n+<<<<<<< HEAD'})[0].severity,'error');
});
test('review ignores removed lines, ordinary strings, comments, tests fixed in the next push and missing patches',()=>{
	for (const patch of [undefined,'@@ -1 +1 @@\n-debugger;\n+return true;', '@@ -0,0 +1,3 @@\n+// debugger;\n+const s="test.only()";\n+if (Number.isNaN(x)) return;']){
		assert.deepEqual(inspect({...file,patch}),[]);
	}
	assert.deepEqual(inspect({...file,status:'removed'}),[]);
	assert.deepEqual(inspect({filename:'a.md',patch:'@@ -1 +1 @@\n+debugger;'}),[]);
});
test('review discards stale head or base and reports missing patches explicitly',async()=>{
	const pr={head:{sha:'abc'},base:{sha:'def'},state:'open',changed_files:3};
	const get=async suffix=>suffix?[file,{filename:'binary.png'}]:pr;
	const result=await review(get,'abc');
	assert.equal(result.skipped,1);
	assert.equal(result.missing,1);
	assert.equal(result.findings.length,4);
	for(const field of ['head','base']){
		let calls=0;
		await assert.rejects(review(async path=>path?get(path):++calls===1?pr:{...pr,[field]:{sha:'next'}},'abc'),/changed/);
	}
	assert.doesNotMatch(annotation({...result.findings[0],path:'a,\n::notice::b'}),/\n|::notice::/);
});
