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

test('mobile voice drafts require on-device recognition, review, and explicit prompt-only export', async ctx => {
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
	ctx.after(() => browser.close());
	const page = await browser.newPage({ offline: true, viewport: { width: 375, height: 760 } });
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	page.on('request', req => { if (/^https?:/.test(req.url())) { errors.push(req.url()); } });
	page.setDefaultTimeout(5000);
	await page.addInitScript(() => {
		window.started = 0;
		window.SpeechRecognition = class {
			processLocally = false;
			static async available({ langs, processLocally }) {
				return processLocally && langs[0] === 'en-IN' ? 'available' : 'unavailable';
			}
			start() {
				if (!this.processLocally) { throw Error('Network speech is disabled'); }
				window.started++;
				window.currentSpeech = this;
				this.onstart();
			}
			stop() { this.onend(); }
			abort() { window.aborted = true; }
		};
	});
	await page.goto(pathToFileURL(join(__dirname, '../../codenith-web/index.html')).href);
	await page.click('#blankDraft');
	await page.fill('#draft', 'Build a form.');
	await page.click('#voice');
	await page.locator('#speechStatus').filter({hasText:'unavailable'}).waitFor();
	assert.equal(await page.evaluate(() => window.started), 0);
	await page.selectOption('#language', 'en-IN');
	await page.click('#voice');
	await page.locator('#speechStatus').filter({hasText:'Listening'}).waitFor();
	await page.evaluate(() => {
		const result = Object.assign([{ transcript: 'Add validation' }], { isFinal: true });
		window.currentSpeech.onresult({ resultIndex: 0, results: [result] });
	});
	await page.click('#voice');
	assert.equal(await page.inputValue('#draft'), 'Build a form.');
	assert.equal(await page.inputValue('#heard'), 'Add validation');
	await page.fill('#heard', 'Add email validation.');
	await page.click('#insert');
	const draft = 'Build a form.\nAdd email validation.';
	assert.equal(await page.inputValue('#draft'), draft);
	const download = page.waitForEvent('download');
	await page.click('#exportDraft');
	const saved = await readFile(await (await download).path(), 'utf8');
	assert.deepEqual(JSON.parse(saved), { format: 'codenith.draft.v1', draft });
	await page.click('#voice');
	await page.click('#menu');
	await page.click('#new');
	assert.equal(await page.evaluate(() => window.aborted), true);
	await page.evaluate(() => window.currentSpeech.onresult({ resultIndex: 0, results: [Object.assign([{transcript:'stale'}], {isFinal:true})] }));
	await page.fill('#paste', saved);
	await page.click('#import');
	assert.equal(await page.inputValue('#draft'), draft);
	assert.equal(await page.inputValue('#heard'), '');
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	assert.deepEqual(errors, []);
});

test('spoken code formatting and approved commands are editable with no microphone dependency', async ctx=>{
	const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
	ctx.after(()=>browser.close());
	const page=await browser.newPage({offline:true,viewport:{width:360,height:760}});
	page.setDefaultTimeout(5000);
	await page.addInitScript(()=>{window.SpeechRecognition=class {};});
	await page.goto(pathToFileURL(join(__dirname,'../../codenith-web/index.html')).href);
	await page.click('#blankDraft');
	await page.selectOption('#voiceMode','code');
	await page.click('#voice');
	await page.fill('#heard','function test open paren close paren open brace new line return one semicolon new line close brace');
	assert.equal(await page.textContent('#converted'),'function test() {\n  return 1;\n}');
	await page.click('#insert');
	await page.selectOption('#voiceMode','command');
	await page.click('#voice');
	await page.fill('#heard','approve changes');
	assert.equal(await page.isDisabled('#insert'),true);
	await page.fill('#heard','Find TODOs.');
	await page.click('#insert');
	assert.equal(await page.inputValue('#draft'),'function test() {\n  return 1;\n}\nFind TODOs');
	assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('offline Web allows only its bundled CSS and script and rejects injected inline code', async ctx=>{
	const { withPolicy } = require('../../codenith-web/policy.cjs');
	const html=await readFile(join(__dirname,'../../codenith-web/index.html'),'utf8');
	assert.equal(withPolicy(html),html);
	assert.notEqual(withPolicy(html.replace('<script>','<script>/* changed */')),html);
	const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
	ctx.after(()=>browser.close());
	const page=await browser.newPage({offline:true});
	await page.setContent(html.replace('</body>','<script>window.unexpectedScript = true;</script></body>'));
	assert.equal(await page.evaluate(()=>window.unexpectedScript),undefined);
	await page.click('#blankDraft',{timeout:5000});
	assert.equal(await page.isVisible('#composer'),true);
});

test('offline appearance follows the system, preserves drafts and remembers explicit choices', async ctx => {
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
	ctx.after(() => browser.close());
	const page = await browser.newPage({ offline: true, viewport: { width: 375, height: 760 }, colorScheme: 'dark' });
	page.setDefaultTimeout(5000);
	await page.goto(pathToFileURL(join(__dirname, '../../codenith-web/index.html')).href);
	const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
	assert.equal(await accent(), '#ffffff');
	await page.emulateMedia({ colorScheme: 'light' });
	await page.locator('html.light').waitFor();
	assert.equal(await accent(), '#202020');
	await page.click('#blankDraft');
	await page.fill('#draft', 'Review the sidebar');
	await page.selectOption('#uiMode', 'dark');
	await page.selectOption('#uiAccent', 'rose');
	assert.equal(await accent(), '#ff9fbb');
	await page.selectOption('#uiMode', 'light');
	assert.equal(await accent(), '#ac365e');
	assert.equal(await page.inputValue('#draft'), 'Review the sidebar');
	await page.reload();
	assert.equal(await page.inputValue('#uiMode'), 'light');
	assert.equal(await page.inputValue('#uiAccent'), 'rose');
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
