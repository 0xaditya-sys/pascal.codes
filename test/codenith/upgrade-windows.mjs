// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Run by the release job in a disposable Windows profile. Fake only the
// unpublished release metadata and transport. Spawn the actual built setup.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [installer, root, version, prior] = process.argv.slice(2);
// Load the updater shipped in the previous installation.
const { createUpdater, installOnExit } = await import(pathToFileURL(join(root, 'resources', 'app', 'windows-updates.mjs')).href);
const hash = createHash('sha256');
for await (const bytes of createReadStream(installer)) { hash.update(bytes); }
const name = basename(installer);
const url = 'https://github.com/0xaditya-sys/pascal.codes/releases/download/v' + version + '/' + name;
const release = { tag_name:'v'+version, draft:false, prerelease:version.includes('-preview.'), assets:[{
	name, state:'uploaded', browser_download_url:url, size:statSync(installer).size, digest:'sha256:'+hash.digest('hex')
}] };
let quit, pid;
const updater = await createUpdater({
	cache:join(process.env.RUNNER_TEMP,'setup-staging'),current:prior,
	request:async request=>{
		if(request===url) {return new Response(createReadStream(installer));}
		assert.equal(request,'https://api.github.com/repos/0xaditya-sys/pascal.codes/releases?per_page=100&page=1');
		return Response.json([release]);
	},
	onQuit:fn=>{quit=fn;},
	install:stage=>installOnExit(stage,root,(file,args,options)=>{
		const child=spawn(file,args,options);
		pid=child.pid;
		return child;
	})
});
assert.match(await updater('automatic'),/install on exit/);
assert.equal(pid,undefined);
quit();
assert.ok(pid);
writeFileSync('upgrade.pid',String(pid));
console.log('PASS - staged release bytes and dispatched verified setup on exit');
