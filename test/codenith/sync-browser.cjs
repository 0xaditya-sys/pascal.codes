/* Copyright (c) Microsoft Corporation. Licensed under the MIT License. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { ThreadRelay } = require('../../out/vs/platform/codenith/electron-main/threadRelay.js');

// An intercepted Site origin supplies a fixture identity and SQLite. The loopback server is real.
test('paired browser and desktop exchange a proposal, vote and two conflicting drafts', {timeout:90000}, async ctx=>{
	const {database}=await import('../../codenith-cloud/scripts/test-db.mjs');
	const {default:worker}=await import('../../codenith-cloud/worker/index.js');
	const db=database(), relay=new ThreadRelay();
	const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
	ctx.after(async()=>{relay.dispose();db.close();await browser.close();});
	const page=await browser.newPage();
	const errors=[];
	page.on('pageerror',e=>errors.push(e.message));
	page.setDefaultTimeout(15000);
	const origin='https://sync-fixture.chatgpt.site';
	const fragment=await relay.call('a',{relay:'open',origin});
	const desktop=body=>relay.call('a',{relay:'call',body});
	await page.route(origin+'/**',async route=>{
		const r=route.request();
		const response=await worker.fetch(new Request(r.url().split('#')[0],{
			method:r.method(),headers:{'oai-authenticated-user-id':'tester','content-type':'application/json',origin},
			body:r.postData()??undefined
		}),{DB:db},{});
		await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
	});
	// Route only this fixture's local traffic through the runner's HTTP client. No OS permission prompt in CI.
	await page.route('http://127.0.0.1:*/**',async route=>{
		const request=route.request();
		const response=await fetch(request.url(),{method:request.method(),headers:{...request.headers(),origin},body:request.postData()??undefined});
		await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
	});
	await page.goto(origin+'/#'+fragment);
	await page.click('#pairNow');
	await page.getByText(/Desktop connected/).waitFor();
	const id=crypto.randomUUID();
	const doc={title:'Resume job',plan:'Fix tests',draft:'Continue',turns:[
		{mode:'agent',prompt:'Fix',answer:'Proposed fix',edits:[{path:'app.js',before:'a',after:'b',state:'pending'}]}
	]};
	const first=await desktop({action:'syncSave',id,rev:0,doc});
	assert.equal(first.rev,1);
	await page.locator('#syncTurns summary').filter({hasText:'app.js'}).waitFor({timeout:23000});
	assert.equal(await page.inputValue('#syncPlan'),doc.plan);
	assert.equal(await page.inputValue('#syncDraft'),doc.draft);
	page.once('dialog',d=>d.accept());
	await page.getByRole('button',{name:'Approve',exact:true}).click();
	await page.getByText(/Approved for local review · r2/).first().waitFor();
	const approved=await desktop({action:'syncRead',id});
	assert.equal(approved.doc.turns[0].edits[0].vote,'approve');
	await page.fill('#syncDraft','My web draft');
	await desktop({action:'syncSave',id,rev:2,doc:{...doc,draft:'Desktop update'}});
	await page.click('#checkpoint');
	await page.locator('#collision').waitFor();
	await page.click('#bothDrafts');
	await page.waitForFunction(()=>document.getElementById('syncDraft').value.includes('Desktop update'));
	assert.equal(await page.inputValue('#syncDraft'),'Desktop update\n\nMy web draft');
	await page.click('#checkpoint');
	await page.getByText(/Web checkpoint · r4/).first().waitFor();
	assert.equal((await desktop({action:'syncRead',id})).doc.draft,'Desktop update\n\nMy web draft');
	assert.deepEqual(errors,[]);
});
