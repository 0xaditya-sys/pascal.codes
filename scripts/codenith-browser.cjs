// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
'use strict';
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { mkdirSync } = require('node:fs');
const { once } = require('node:events');

async function checkBrowser() {
	const dir=process.env.EVIDENCE_DIR || '/evidence';
	mkdirSync(dir,{recursive:true});
	for(const args of [['--check','codenith-cloud/worker/index.js'],['--test','codenith-cloud/scripts/tests.mjs']]) {
		execFileSync(process.execPath,args,{stdio:'inherit',timeout:60000});
	}
	const server=spawn(process.execPath,['codenith-cloud/scripts/dev.mjs'],{env:{...process.env,PORT:'5173'},stdio:['ignore','pipe','inherit']});
	let browser;
	try {
		const ready=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Fixture stopped.');})]);
		assert.match(String(ready[0]),/Local browser fixture/);
		browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
		const errors=[];
		const url='http://127.0.0.1:5173';
		for (const [name,width] of [['desktop',1280],['mobile',375],['offline',375]]) {
			const page=await browser.newPage({viewport:{width,height:780},offline:name==='offline'});
			page.setDefaultTimeout(6000);
			page.on('pageerror',err=>errors.push(err.message));
			page.on('response',response=>{ if(response.status()>=400){errors.push('HTTP '+response.status());} });
			await page.route('**/*',route=>{
				const address=new URL(route.request().url());
				if (address.origin===url || address.protocol==='file:') { return route.continue(); }
				errors.push('Unexpected network request');
				return route.abort();
			});
			if(name==='offline') {
				await page.goto(pathToFileURL(resolve('codenith-web/index.html')).href);
				await page.fill('#paste',JSON.stringify({format:'codenith.thread.v1',messages:[{prompt:'Test',answer:'Ready'}],draft:'Follow-up'}));
				await page.click('#import');
				assert.equal(await page.inputValue('#draft'),'Follow-up');
				assert.equal(await page.locator('.agent').innerText(),'Ready');
			} else {
				await page.goto(url);
				const task='Review the '+name+' layout';
				await page.fill('#prompt',task);
				await page.click('#submit');
				await page.locator('#inbox').getByText(task,{exact:false}).first().waitFor();
				await page.reload();
				await page.locator('#inbox').getByText(task,{exact:false}).first().waitFor();
				await page.click('#cloud');
				await page.locator('#env').waitFor();
				await page.click('#done');
				await page.click('#create');
				await page.fill('#name',name);
				await page.click('#nameform button.primary');
				await page.fill('#code','// TODO check');
				await page.click('#save');
				await page.click('#run');
				await page.locator('#results pre').filter({hasText:'TODO check'}).waitFor();
				if(width===375){await page.click('#menu');}
				await page.click('#fresh');
				await page.locator('#home').waitFor();
			}
			assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow on '+name);
			await page.screenshot({path:join(dir,name+'.png')});
			await page.close();
		}
		assert.deepEqual(errors,[]);
		console.log('PASS - hosted desktop and mobile plus offline thread');
	} finally {
		server.kill();
		await browser?.close();
	}
}
checkBrowser().catch(error=>{console.error(error);process.exitCode=1;});
