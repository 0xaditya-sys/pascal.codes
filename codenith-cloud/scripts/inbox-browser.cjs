/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function smoke() {
	const browser = await chromium.launch({ channel:'chrome' });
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
		await page.click('#pauseTriggers');
		await page.getByText('Resume triggers').waitFor();
		await page.reload();
		await page.locator('#spaces button').filter({hasText:'Inbox'}).click();
		await page.getByText('Resume triggers').waitFor();
		await page.click('#pauseTriggers');
		await page.getByText('Triggers enabled').waitFor();
		await page.setViewportSize({width:390,height:844});
		await page.locator('#pauseTriggers').scrollIntoViewIfNeeded();
		assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
		assert.deepEqual(errors,[]);
		console.log('PASS manual trigger, inbox, pause across reload, resume and mobile width');
	} finally {
		await browser.close();
	}
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });
