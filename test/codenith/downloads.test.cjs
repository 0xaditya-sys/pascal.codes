/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname,'../../codenith-site/index.html'),'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
new vm.Script(script);
function release(version, count=3) {
	const files = ['Codenith-'+version+'-windows-x64.zip','Codenith-Web-'+version+'.zip','SHA256SUMS.txt'];
	return { tag_name:'v'+version, assets:files.slice(0,count).map(name=>({name,size:1,state:'uploaded'})) };
}
test('website links prefer complete stable builds and fall back if publication is incomplete',async()=>{
	const stable = release('0.8.0'), preview = release('0.8.0-preview.6');
	for (const [response,expected] of [
		[null,'0.8.0-preview.5'], [[], '0.8.0-preview.5'],
		[[preview,release('0.8.0',2)],'0.8.0-preview.6'],
		[[{...stable,draft:true},preview],'0.8.0-preview.6'],
		[[preview,stable],'0.8.0']
	]) {
		const links = [...html.matchAll(/href="([^"]+\/releases\/download\/[^"]+)"/g)].map(m=>({href:m[1]}));
		const note={textContent:'0.8.0 Preview 5'};
		const check=vm.runInNewContext(script.split('checkRelease().catch')[0]+';checkRelease',{
			document:{querySelectorAll:()=>links,querySelector:()=>note},
			fetch:async()=>({ok:!!response,json:async()=>response})
		});
		await check();
		assert.equal(links.length,4);
		for(const link of links){assert.ok(link.href.includes('/v'+expected+'/'));}
		assert.equal(note.textContent.includes('Stable'),expected==='0.8.0');
	}
});
