/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function smoke() {
	const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
	try {
		const page = await browser.newPage();
		const errors = [];
		page.setDefaultTimeout(10000);
		page.on('pageerror', error => errors.push(error.message));
		await page.goto('http://127.0.0.1:5164/');
		await page.locator('#create').click();
		await page.fill('#name','Inbox');
		await page.press('#name','Enter');
		await page.click('#run');
		await page.getByText('Trigger · manual').waitFor();
		await page.click('#automations summary');
		await page.fill('#zone','Asia/Kolkata');
		await page.click('#subscribe');
		await page.getByText('Every day · Scan').waitFor();
		await page.selectOption('#eventSource','issue');
		await page.fill('#hookRepo','org/example');
		await page.click('#subscribe');
		await page.locator('#hookDialog').waitFor();
		assert.equal((await page.inputValue('#hookKey')).length,43);
		await page.click('#hookDone');
		await page.waitForFunction(()=>document.querySelector('#hookKey').value==='');
		await page.getByText('Issue opened · Scan').waitFor();
		await page.click('#pauseTriggers');
		await page.getByText('Resume triggers').waitFor();
		await page.reload();
		await page.locator('#spaces button').filter({hasText:'Inbox'}).click();
		await page.getByText('Resume triggers').waitFor();
		await page.click('#pauseTriggers');
		await page.getByText('Triggers enabled').waitFor();
		await page.setViewportSize({width:390,height:844});
		await page.click('#automations summary');
		await page.getByText('Issue opened · Scan').waitFor();
		await page.locator('#rules').scrollIntoViewIfNeeded();
		assert.equal(await page.locator('#rules .entry').count(),2);
		page.once('dialog',dialog=>dialog.accept());
		await page.locator('#rules button').last().click();
		await page.getByText('Issue opened · Scan').waitFor({state:'detached'});
		await page.selectOption('#eventSource','issueCommand');
		await page.fill('#hookRepo','org/example');
		await page.fill('#delegateId','42');
		await page.selectOption('#template','tidy');
		await page.getByText('/codenith tidy',{exact:true}).waitFor();
		await page.click('#subscribe');
		await page.locator('#hookDialog').waitFor();
		await page.click('#hookDone');
		await page.getByText('User 42 · /codenith tidy').waitFor();
		for(const provider of ['github','slack','linear','jira','teams']){
			await page.selectOption('#eventSource',provider);
			await page.locator('#connectionNote').waitFor();
			await page.fill('#hookRepo','org/example');
			await page.click('#subscribe');
			await page.locator('#rules .entry').nth(2+['github','slack','linear','jira','teams'].indexOf(provider)).waitFor();
			assert.equal(await page.locator('#hookDialog').isVisible(),false);
		}
		assert.equal(await page.getByText('Copy hook path',{exact:true}).count(),5);
		assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
		assert.deepEqual(errors,[]);
		console.log('PASS five provider connection forms, issue delegation, subscriptions, one-time secret, removal, manual trigger, inbox, pause across reload, resume and mobile width');
	} finally {
		await browser.close();
	}
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });
