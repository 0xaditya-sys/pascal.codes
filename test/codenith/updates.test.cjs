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
