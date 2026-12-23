// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Exercise the actual local scanner and symbol index without reading user projects.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SemanticIndex } from '../../out/vs/platform/codenith/electron-main/semanticIndex.js';
import { listFiles } from '../../out/vs/platform/codenith/electron-main/workspaceFiles.js';
import { t } from '../../out/vs/platform/codenith/common/labels.js';

const count = 2048;
const samples = 20;
const root = await mkdtemp(join(tmpdir(), 'Codenith search '));
const signal = AbortSignal.timeout(180000);
const pathFor = i => 'pkg' + Math.floor(i / 32) + '/entry' + i + '.ts';
const symbol = i => 'lookupRegion' + i;
const elapsed = start => Math.round((performance.now() - start) * 10) / 10;
try {
	for (let i = 0; i < count; i += 32) {
		await mkdir(join(root,'pkg' + i / 32));
		await Promise.all(Array.from({length:32}, (_, n) => writeFile(join(root,pathFor(i+n)),
			'// Regional registry\nexport function ' + symbol(i+n) + '() { return ' + (i+n) + '; }\n')));
	}
	await writeFile(join(root,'.codenithignore'),'excluded.ts\n');
	await writeFile(join(root,'excluded.ts'),'export const privateFixture = true;');
	const start = performance.now();
	const paths = await listFiles(root,signal);
	const scanMs = elapsed(start);
	assert.equal(paths.includes('excluded.ts'),false);
	assert.equal(paths.filter(p=>p.endsWith('.ts')).length,count);
	const index = new SemanticIndex();
	const find = name => index.search(root,paths,name,signal,t,false,'symbol');
	const cold = performance.now();
	const first = await find(symbol(count-1));
	const coldMs = elapsed(cold);
	assert.equal(first.hits[0]?.path,pathFor(count-1));
	assert.ok(first.health.files >= count && !first.health.limited);
	const times = [];
	for (let n=0; n<samples; n++) {
		const i = Math.round(n * (count-1) / (samples-1));
		const before = performance.now();
		const {hits,health} = await find(symbol(i));
		times.push(elapsed(before));
		assert.equal(hits[0]?.symbol,symbol(i));
		assert.equal(hits[0]?.path,pathFor(i));
		assert.equal(hits[0]?.line,2);
		assert.equal(health.refreshed,0);
	}
	await writeFile(join(root,pathFor(3)),'export const replacedRegion = true;');
	const changed = await find('replacedRegion');
	assert.equal(changed.hits[0]?.path,pathFor(3));
	assert.equal(changed.health.refreshed,1);
	assert.ok(!(await find(symbol(3))).hits.some(hit=>hit.symbol===symbol(3)));
	assert.deepEqual((await find('privateFixture')).hits,[]);
	times.sort((a,b)=>a-b);
	const report = {platform:process.platform,node:process.version,sourceFiles:count,scanMs,coldMs,
		warmMedianMs:Math.round((times[samples/2-1]+times[samples/2])*5)/10,warmP95Ms:times[Math.ceil(samples*.95)-1],
		exactFirstHits:samples,queries:samples,refreshedAfterEdit:changed.health.refreshed,
		peakRssKiB:process.resourceUsage().maxRSS};
	console.log(JSON.stringify(report));
} finally {
	await rm(root,{recursive:true,force:true,maxRetries:3});
}
