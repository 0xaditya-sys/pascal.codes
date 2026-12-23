// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Probe the published Windows channel without starting any downloaded program.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUpdater, installOnExit } from '../../build/codenith/windows-updates.mjs';

const cache = await mkdtemp(join(tmpdir(), 'Codenith update smoke '));
try {
	let quit, staged;
	const update = await createUpdater({
		current:'1.0.0-preview.7', cache, onQuit:fn=>{ quit=fn; },
		install:release=>{ staged=release; }
	});
	const status = await update('automatic');
	assert.match(status,/will install on exit/);
	assert.equal(staged,undefined);
	quit();
	assert.ok(staged);
	const { version,url,sha256,size,release } = staged.update;
	const asset = 'Codenith-' + version + '-user-setup-x64.exe';
	const sums = await fetch(release.replace('/tag/', '/download/') + '/SHA256SUMS.txt', {signal:AbortSignal.timeout(30000)});
	assert.equal(sums.status,200);
	assert.ok((await sums.text()).split(/\r?\n/).includes(sha256 + '  ' + asset));
	// Repeat the production pre-launch hash check but supply a recording launcher.
	let verified=false;
	installOnExit(staged,cache,(file,args,options)=>{
		assert.equal(file,staged.file);
		assert.equal(options.shell,false);
		assert.ok(args.includes('/FROMVERSION=1.0.0-preview.7'));
		return { unref:()=>{ verified=true; } };
	});
	assert.ok(verified);
	console.log('PASS - staged public GitHub setup and verified the release checksum',JSON.stringify({version,url,sha256,size}));
} finally {
	await rm(cache,{recursive:true,force:true,maxRetries:4});
}
