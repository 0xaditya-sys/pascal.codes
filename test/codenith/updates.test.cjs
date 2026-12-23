// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const updates = import('../../build/codenith/check-updates.mjs');
const hash = 'bd'.repeat(32);
function release(version) {
	const name = 'Codenith-' + version + '-windows-x64.zip';
	const url = 'https://github.com/0xaditya-sys/pascal.codes/releases/download/v' + version + '/' + name;
	return { draft: false, tag_name: 'v' + version, prerelease: version.includes('-'), assets: [
		{ name, browser_download_url: url, size: 101, digest: 'sha256:' + hash, state: 'uploaded' }
	] };
}

test('stable is the default and a final release supersedes all its previews', async () => {
	const { selectUpdate } = await updates;
	const history = ['1.0.0-preview.10', '1.0.0-preview.9', '0.9.0'].map(release);
	assert.equal(selectUpdate(history, '0.8.0').version, '0.9.0');
	assert.equal(selectUpdate(history, '1.0.0-preview.8'), null);
	assert.equal(selectUpdate(history, '1.0.0-preview.8', 'preview').version, '1.0.0-preview.10');
	history.push(release('1.0.0'));
	assert.equal(selectUpdate(history, '1.0.0-preview.10', 'preview').version, '1.0.0');
	assert.equal(selectUpdate(history, '1.0.0', 'preview'), null);
	assert.equal(selectUpdate(history, '1.1.0', 'preview'), null);
});

test('ignore untrusted, incomplete, ambiguous or mismatched assets', async () => {
	const { selectUpdate } = await updates;
	const row = release('1.0.0');
	const [asset] = row.assets;
	const bad = [{draft:true}, {prerelease:true}, {assets:[]}, {assets:[asset,asset]},
		...[{digest:null}, {digest:'sha256:bad'}, {size:0}, {name:'other.zip'}, {state:'new'},
			{browser_download_url:'https://example.invalid/other'}].map(change=>({assets:[{...asset,...change}]}))];
	assert.equal(selectUpdate(bad.map(change=>({...row,...change})), '0.9.0', 'preview'), null);
	for(const version of ['1', '01.0.0', '1.0.0-beta', '1.0.0-preview.0', '1.0.0\n', '2.0.0/other']) {
		assert.throws(()=>selectUpdate([],version));
		assert.equal(selectUpdate([release(version)], '0.1.0','preview'),null);
	}
});

test('check pagination, network failures and bad metadata without installing anything', async () => {
	const {checkUpdates} = await updates;
	const seen = [];
	const update = await checkUpdates('0.8.0','stable',async(url,options)=>{
		seen.push(url);
		assert.equal(options.redirect,'error');
		return {ok:true,json:async()=>seen.length===1?Array(100).fill(release('0.8.0')):[release('0.9.0')]};
	});
	assert.equal(seen.length,2);
	assert.match(seen[1],/page=2$/);
	assert.equal(update.sha256,hash);
	await assert.rejects(checkUpdates('1.0.0','stable',async()=>({ok:false,status:403})),/403/);
	await assert.rejects(checkUpdates('1.0.0','stable',async()=>({ok:true,json:async()=>({})})),/Unexpected/);
	await assert.rejects(checkUpdates('1.0.0','other',async()=>assert.fail()),/channel/);
});

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const service = import('../../build/codenith/windows-updates.mjs');
const sample = Buffer.from('Small binary fixture, never executed.');
function setupRelease(version, bytes=sample) {
	const row = release(version);
	const item = row.assets[0];
	for (const field of ['name','browser_download_url']) { item[field]=item[field].replace('windows-x64.zip','user-setup-x64.exe'); }
	item.size=bytes.length;
	item.digest='sha256:'+createHash('sha256').update(bytes).digest('hex');
	return row;
}
async function fixture(ctx, responder, current='1.0.0-preview.6') {
	const {createUpdater}=await service;
	const cache=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'update test '));
	ctx.after(()=>fs.rmSync(cache,{recursive:true,force:true}));
	const calls=[], installed=[], notifications=[];
	const row=setupRelease('1.0.0-preview.7');
	const critical={};
	const options={
		cache,current,notify:text=>notifications.push(text),
		onQuit:fn=>{critical.quit=fn;}, install:stage=>installed.push(stage),
		request:async(url,options)=>{
			calls.push(url);
			if (url.startsWith('https://api.github.com/')) {return Response.json([release('9.0.0'),row]);}
			return responder?responder(url,options):new Response(sample);
		}
	};
	const update=await createUpdater(options);
	return {calls,cache,update,installed,notifications,row,options,quit:()=>critical.quit()};
}

test('setup follows preview channel and stages once, deferring installation until normal exit',async ctx=>{
	const f=await fixture(ctx);
	await Promise.all([f.update('automatic'),f.update('check')]);
	assert.equal(f.calls.length,2);
	assert.equal(f.calls[1],f.row.assets[0].browser_download_url);
	assert.match(await f.update('status'),/ready/);
	assert.equal(f.installed.length,0);
	assert.deepEqual(f.notifications,['Codenith 1.0.0-preview.7 is ready and will install on exit.']);
	f.quit();
	const [stage]=f.installed;
	assert.deepEqual(fs.readFileSync(stage.file),sample);
	const {installOnExit}=await service;
	let launched=0;
	const launch=(file,args,options)=>{
		assert.equal(file,stage.file);
		assert.equal(options.shell,false);
		assert.ok(args.includes('/NOCLOSEAPPLICATIONS')&&args.includes('/DIR=My App')&&args.includes('/FROMVERSION=1.0.0-preview.6'));
		return {unref:()=>launched++};
	};
	installOnExit(stage,'My App',launch);
	assert.equal(launched,1);
	fs.writeFileSync(stage.file,Buffer.alloc(sample.length));
	assert.throws(()=>installOnExit(stage,'My App',launch),/verification/);
	assert.equal(launched,1);
});

test('ignore preview on stable, reject wrong CDN, length, digest or asset kind and clean partial files',async ctx=>{
	const stable=await fixture(ctx,null,'1.0.0');
	await stable.update('automatic');
	assert.equal(stable.calls.length,1);
	for (const response of [
		()=>new Response(Buffer.alloc(sample.length)),
		()=>new Response('short'),
		()=>new Response(Buffer.alloc(sample.length+1)),
		()=>Response.redirect('https://other.example/bad'),
		()=>Response.redirect('http://release-assets.githubusercontent.com/file')
	]) {
		const f=await fixture(ctx,response);
		await assert.rejects(f.update('automatic'));
		f.quit();
		assert.deepEqual(f.installed,[]);
		assert.deepEqual(f.notifications,[]);
		assert.deepEqual(fs.readdirSync(f.cache),[]);
	}
});

test('disabling before or during transfer cancels staging and persists across launches',async ctx=>{
	const {createUpdater}=await service;
	let done, downloading;
	const started=new Promise(resolve=>downloading=resolve);
	const f=await fixture(ctx,()=>new Promise(resolve=>{done=resolve;downloading();}));
	const transfer=f.update('automatic');
	await started;
	await f.update('disable');
	done(new Response(sample));
	await transfer;
	f.quit();
	assert.deepEqual(f.installed,[]);
	const next=await createUpdater(f.options);
	await next('automatic');
	assert.equal(f.calls.length,2);
	assert.match(await next('enable'),/on$/);
	await assert.rejects(next('install'));
});

test('an official asset redirect may be followed once and a staged update can be cancelled',async ctx=>{
	const f=await fixture(ctx,(url,options)=>{
		if(url.startsWith('https://github.com/'))return Response.redirect('https://release-assets.githubusercontent.com/fixture');
		assert.equal(options.redirect,'error');
		return new Response(sample);
	});
	await f.update('automatic');
	await f.update('disable');
	f.quit();
	assert.deepEqual(f.installed,[]);
	assert.deepEqual(fs.readdirSync(f.cache),['disabled']);
});

test('Preview 8 graduates to stable setup and stable stays off the preview feed', async ctx => {
	const {createUpdater,installOnExit} = await service;
	const cache = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'codenith stable '));
	ctx.after(()=>fs.rmSync(cache,{recursive:true,force:true}));
	const bytes = Buffer.alloc(2 * 1024 * 1024 + 3, 37);
	const stable = setupRelease('1.0.0',bytes);
	let quit, staged;
	const notifications = [];
	const options = {
		cache, onQuit:fn=>{quit=fn;}, install:stage=>{staged=stage;},
		notify:text=>notifications.push(text),
		request:async url=>{
			if (url.startsWith('https://api.github.com/')) {
				return Response.json([setupRelease('1.0.0-preview.8'),stable]);
			}
			assert.equal(url,stable.assets[0].browser_download_url);
			return new Response(bytes);
		}
	};
	const preview = await createUpdater({...options,current:'1.0.0-preview.8'});
	await preview('automatic');
	assert.deepEqual(notifications,['Codenith 1.0.0 is ready and will install on exit.']);
	assert.equal(staged,undefined);
	quit();
	assert.equal(staged.update.version,'1.0.0');
	let launched=0;
	const launch = (file,args)=>{
		assert.ok(args.includes('/FROMVERSION=1.0.0-preview.8'));
		assert.equal(file,staged.file);
		return {unref:()=>launched++};
	};
	installOnExit(staged,cache,launch);
	// Preserve size, change the last partial block, then check truncation.
	bytes[bytes.length-1] ^= 1;
	fs.writeFileSync(staged.file,bytes);
	assert.throws(()=>installOnExit(staged,cache,launch),/verification/);
	fs.truncateSync(staged.file,128);
	assert.throws(()=>installOnExit(staged,cache,launch),/verification/);
	assert.equal(launched,1);
	staged=undefined;
	const final = await createUpdater({...options,current:'1.0.0',request:async url=>{
		assert.ok(url.startsWith('https://api.github.com/'));
		return Response.json([setupRelease('1.1.0-preview.1'),stable]);
	}});
	assert.match(await final('automatic'),/up to date/);
	quit();
	assert.equal(staged,undefined);
});
