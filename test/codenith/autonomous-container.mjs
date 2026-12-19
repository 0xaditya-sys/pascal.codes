// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Exercise the real network-isolated build and browser checks without publishing a PR.
import { mkdtempSync, mkdirSync, readFileSync, cpSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { initial, advance, browserImage, verify } from '../../scripts/codenith-autonomous.mjs';

const dir=mkdtempSync(join(tmpdir(),'agent-browser-'));
const path='codenith-web/index.html';
const source=file=>readFileSync(file,'utf8');
const state=initial({files:[path],task:'Update the title.'},source);
mkdirSync(join(dir,'deps/node_modules'),{recursive:true});
cpSync('node_modules/playwright-core',join(dir,'deps/node_modules/playwright-core'),{recursive:true});
execFileSync('docker',['pull',browserImage],{stdio:'inherit',timeout:240000});
const verified=await advance(state,{
	source,
	generate:async()=>({plan:'Update the document title',edits:[{path,find:'<title>Codenith Web',replace:'<title>Preview Web'}],done:true}),
	verify:(files,round)=>verify(files,round,dir)
});
assert.ok(verified.ready,verified.log.at(-1).message);
if(process.env.EVIDENCE_DIR){cpSync(join(dir,'evidence'),process.env.EVIDENCE_DIR,{recursive:true});}
console.log('PASS - verified agent patch with isolated cloud tests, desktop and mobile browsers.');
