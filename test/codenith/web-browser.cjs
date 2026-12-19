/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { webHandoff } = require('../../out/vs/platform/codenith/common/webHandoff.js');

test('desktop export opens in offline web, hides metadata, saves drafts and restores them on mobile', async ctx => {
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
	ctx.after(() => browser.close());
	const page = await browser.newPage({ offline: true });
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	page.on('request', req => { if (/^https?:/.test(req.url())) { errors.push(req.url()); } });
	await page.goto(pathToFileURL(join(__dirname, '../../codenith-web/index.html')).href);
	await page.fill('#paste', '{"format":"invalid"}');
	await page.click('#import');
	assert.ok(await page.locator('#message').innerText());
	const answer = '<img src=x onerror=alert(1)>\nNext line';
	const data = webHandoff([{ prompt: 'Fix the build', answer, edits: [{ after: 'private edit' }] }]);
	await page.fill('#paste', data);
	await page.click('#import');
	assert.equal(await page.locator('.agent').innerText(), answer);
	assert.equal(await page.locator('img').count(), 0);
	await page.fill('#draft', 'Add a test');
	const download = page.waitForEvent('download');
	await page.click('#save');
	const saved = await readFile(await (await download).path(), 'utf8');
	assert.equal(JSON.parse(saved).draft, 'Add a test');
	assert.ok(!saved.includes('private edit'));
	await page.reload();
	await page.setViewportSize({ width: 375, height: 760 });
	await page.setInputFiles('#file', { name: 'thread.json', mimeType: 'application/json', buffer: Buffer.from(saved) });
	await page.locator('#draft').waitFor();
	assert.equal(await page.inputValue('#draft'), 'Add a test');
	await page.click('#menu');
	await page.click('#new');
	await page.fill('#paste', webHandoff([{ prompt: 'Other project', answer: 'Another response' }]));
	await page.click('#import');
	await page.click('#menu');
	await page.getByRole('button', { name: 'Fix the build' }).click();
	assert.equal(await page.inputValue('#draft'), 'Add a test');
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await page.click('#copy');
	await page.waitForFunction(() => /Copied|selected prompt/.test(document.getElementById('note').textContent));
	assert.deepEqual(errors, []);
});
