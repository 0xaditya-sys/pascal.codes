/* Licensed under the MIT License. See License.txt in the project root. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { cloudArgs, installs } = require('../../out/vs/platform/codenith/common/cloudEnvironment.js');

test('Codespaces uses typed arguments and leaves secret entry to GitHub CLI', () => {
	const repo = 'org/app';
	assert.deepEqual(cloudArgs('set',repo,'','TEST_KEY'), ['secret','set','TEST_KEY','--user','--repos',repo]);
	assert.deepEqual(cloudArgs('create',repo,'feat/a').slice(-2),['--branch','feat/a']);
	assert.deepEqual(cloudArgs('clone',repo),['repo','clone',repo]);
	assert.deepEqual(cloudArgs('terminal'),['codespace','ssh']);
	for (const args of [['clone','--help'],['create',repo,'a;cmd'],['create',repo,'foo/../a'],['set',repo,'','GITHUB_TOKEN'],['remove','','','--all'],['dependencies','','','','echo custom'],['unknown']]) {
		assert.throws(()=>cloudArgs(...args));
	}
	for (const cmd of installs) { assert.ok(cloudArgs('dependencies','','','',cmd).at(-1).endsWith(cmd)); }
});

test('remote setup fills shallow history and installs locked dependencies without lifecycle hooks', {skip: process.platform === 'win32'}, ctx => {
	const root = mkdtempSync(join(tmpdir(),'codenith-cloud-'));
	ctx.after(()=>rmSync(root,{recursive:true,force:true}));
	const cwd = join(root,'clone');
	const run = (dir,cmd,...args)=>execFileSync(cmd,args,{cwd:dir,encoding:'utf8',env:{...process.env,npm_config_offline:'true',GIT_CONFIG_NOSYSTEM:'1'}}).trim();
	const git = (...args)=>run(root,'git',...args);
	git('init','-q','-b','main');
	for (const i of [1,2]) {
		git('-c','user.name=Test','-c','user.email=test@example.org','commit','--allow-empty','-qm',String(i));
	}
	git('branch','other','HEAD~1');
	git('tag','old','HEAD~1');
	git('clone','--depth=1',pathToFileURL(root).href,cwd);
	for (let i=0;i<2;i++) { run(cwd,'sh','-c',cloudArgs('history').at(-1)); }
	assert.equal(run(cwd,'git','rev-parse','--is-shallow-repository'),'false');
	assert.equal(run(cwd,'git','rev-parse','origin/other'),git('rev-parse','old'));
	assert.equal(run(cwd,'git','tag'),'old');
	writeFileSync(join(cwd,'package.json'), JSON.stringify({name:'fixture',version:'1.0.0',scripts:{postinstall:'touch ran'}}));
	run(cwd,'npm','install','--ignore-scripts','--package-lock-only');
	run(cwd,'sh','-c',cloudArgs('dependencies','','','',installs[0]).at(-1));
	assert.equal(existsSync(join(cwd,'ran')),false);
});
