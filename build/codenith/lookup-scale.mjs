// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodeLookup } from '../../out/vs/platform/codenith/electron-main/codeLookup.js';
import { listFiles } from '../../out/vs/platform/codenith/electron-main/workspaceFiles.js';
import { SemanticIndex } from '../../out/vs/platform/codenith/electron-main/semanticIndex.js';

const root=await mkdtemp(join(tmpdir(),'codenith-lookup-'));
const signal=AbortSignal.timeout(300000);
const lookup=new CodeLookup();
const index=new SemanticIndex();
const file=i=>'pkg'+Math.floor(i/100)+'/unit'+i+'.ts';
let created=0;
try {
	for(const count of [2000,25000,100000]){
		while(created<count){
			await mkdir(join(root,'pkg'+created/100));
			await Promise.all(Array.from({length:100},(_,n)=>writeFile(join(root,file(created+n)),'export function item'+(created+n)+'() {}')));
			created+=100;
		}
		const start=performance.now();
		const files=await listFiles(root,signal);
		assert.equal(files.length,count);
		const term='item'+(count-1);
		const result=await lookup.query(root,files,term+'(',false,signal,String);
		assert.equal(result.hits[0]?.path,file(count-1));
		const first=await index.search(root,files,term,signal,String,false,'symbol');
		assert.equal(first.hits[0]?.path,file(count-1));
		console.log('PASS - exact and symbol lookup',count,'files',Math.round(performance.now()-start),'ms');
	}
} finally {
	await rm(root,{recursive:true,force:true});
}
