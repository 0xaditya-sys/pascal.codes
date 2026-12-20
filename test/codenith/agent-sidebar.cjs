/* Licensed under the MIT License. See License.txt in the project root for license information. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

async function openAgent(ctx, surface = 'full', width = 1250) {
	const asset = ext => readFileSync(join(__dirname, '../../src/vs/workbench/contrib/codenith/electron-browser/media/agent.' + ext), 'utf8');
	const api = 'window.sent = []; window.acquireVsCodeApi = () => ({postMessage: data => window.sent.push(data)});\n';
	const html = asset('html').replace(/\[\[([^\]]+)\]\]/g, '$1')
		.replace('{{style}}', () => asset('css'))
		.replace('{{script}}', () => api + asset('js'))
		.replace('{{surface}}', surface).replaceAll('{{nonce}}', 'abc0123456789abc0123456789');
	const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
	ctx.after(() => browser.close());
	const page = await browser.newPage({ offline: true, viewport: {width, height: 780} });
	const errors = [];
	page.setDefaultTimeout(5000);
	page.on('pageerror', error => errors.push(error.message));
	await page.setContent(html);
	return { page, errors };
}

test('Agent sidebar groups running and reviewable threads, follows live changes and preserves the draft', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const folders = [
		{ name: 'Server', threads: [
			{ id: 'one', title: 'Repair login', pending: true, busy: false, when: 1000 },
			{ id: 'two', title: 'Run build', pending: true, busy: true, when: 3000 }
		] },
		{ name: 'Client', threads: [
			{ id: 'three', title: 'Show instructions', pending: false, busy: false, when: 2000 },
			{ id: 'four', title: 'Update copy', pending: true, busy: false, when: 4000 }
		] }
	];
	const publish = () => page.evaluate(folders => {
		const data = { type: 'state', folders, root: 'Server', mode: 'agent', trusted: true, model: 'Local Tools',
			offline: true, files: [], extra: [], slots: 3, workers: [], turns: [], checks: [], busy: false };
		window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin }));
	}, folders);
	await publish();
	assert.deepEqual(errors, []);
	const titles = () => page.locator('#threads .info span').allTextContents();
	const choose = queue => page.locator('[data-queue="' + queue + '"]').click();
	await page.locator('#prompt').fill('Unsent instructions');
	await choose('review');
	assert.deepEqual(await titles(), ['Repair login', 'Update copy']);
	assert.equal(await page.locator('#reviewCount').innerText(), '2');
	assert.equal(await page.locator('#runningCount').innerText(), '1');
	await choose('running');
	assert.deepEqual(await titles(), ['Run build']);
	folders[0].threads[1].busy = false;
	await publish();
	assert.deepEqual(await titles(), []);
	assert.equal(await page.locator('#runningCount').innerText(), '0');
	await choose('review');
	assert.deepEqual(await titles(), ['Run build', 'Repair login', 'Update copy']);
	await page.locator('#find').click();
	await page.locator('#filter').fill('client');
	assert.deepEqual(await titles(), ['Update copy']);
	assert.equal(await page.locator('#prompt').inputValue(), 'Unsent instructions');
	await page.locator('#threads .row').click();
	assert.deepEqual(await page.evaluate(() => window.sent.at(-1)), { type: 'thread', id: 'four' });
	await page.locator('#filter').fill('');
	await choose('all');
	assert.equal((await titles()).length, 4);

	// Switching back to the composer must still resolve mentions in the active project.
	await page.locator('#prompt').fill('Discuss @image:icon');
	await page.evaluate(() => {
		const { id } = window.sent.findLast(message => message.type === 'mentions');
		const data = { type: 'mentions', id, choices: ['lib/icon.ts', 'img/icon.png', 'img/logo.png'] };
		window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin }));
	});
	assert.equal(await page.locator('#choices button').count(), 1);
	await page.locator('#prompt').press('Tab');
	assert.equal(await page.locator('#prompt').inputValue(), 'Discuss ');
	const mention = await page.evaluate(() => window.sent.findLast(message => message.type === 'extra'));
	assert.equal(mention.kind, 'image');
	assert.equal(mention.path, 'img/icon.png');
	assert.deepEqual(errors, []);
});

for (const [surface, width] of [['full', 1250], ['dock', 340]]) {
	test('Agent timeline, follow-ups and thread-scoped Stop in ' + surface, async ctx => {
		const { page, errors } = await openAgent(ctx, surface, width);
		const state = {
			type: 'state', folders: [], root: 'Server', trusted: true, mode: 'agent', model: 'Example', slots: 3,
			files: [], extra: [], checks: [], workers: [], busy: true, running: 'one', id: 'one', steerable: true,
			queueToken: 'turn', followUps: [], cloudPlan: 'Shared plan', turns: [
				{ prompt: 'Plan it', mode: 'plan', steps: [], edits: [], answer: 'Start with a test' },
				{ prompt: 'Check it', steps: [], edits: [], check: { command: 'node --test', exitCode: 0, output: 'All passed' } },
				{ prompt: 'Update it', steps: ['Reading'], edits: [{ path: 'server.js', state: 'applied', added: 2, removed: 1 }] }
			]
		};
		const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
		const last = () => page.evaluate(() => window.sent.at(-1));
		await receive(state);
		assert.deepEqual(errors, []);
		const tab = name => page.locator('[data-view="' + name + '"]').click();
		await tab('activity');
		assert.equal(await page.locator('.event').count(), 3);
		assert.match(await page.locator('.event').first().innerText(), /Reading/);
		await tab('plans');
		assert.match(await page.locator('.event').innerText(), /Start with a test/);
		await tab('checks');
		await page.locator('.event').click();
		assert.equal(await page.locator('.check-output[open]').count(), 1);
		await page.waitForFunction(() => document.querySelector('.check-output').open);
		await tab('changes');
		await page.locator('.event').click();
		assert.equal(await page.locator('.change:focus').count(), 1);
		await receive(state);
		assert.equal(await page.locator('.check-output[open]').count(), 1);
		await receive({ type: 'draft', id: 'one', text: 'Streaming' });
		assert.equal(await page.locator('.turn .draft').innerText(), 'Streaming');
		const prompt = page.locator('#prompt');
		await prompt.fill('Summarize');
		await page.locator('#enqueue').click();
		assert.deepEqual(await last(), { type: 'queue', id: 'one', key: 'turn', prompt: 'Summarize' });
		await prompt.fill('New draft');
		await receive({ type: 'queued', id: 'one', text: 'Summarize' });
		assert.equal(await prompt.inputValue(), 'New draft');
		state.followUps.push({ key: 'turn', prompt: 'Summarize' });
		state.queueToken = 'next';
		await receive(state);
		await page.locator('.remove-queued').click();
		assert.deepEqual(await last(), { type: 'removeQueued', id: 'one', key: 'turn' });
		await page.locator('#steer').click();
		assert.deepEqual(await last(), { type: 'steer', id: 'one', prompt: 'New draft' });
		await page.locator('#submit').click();
		assert.deepEqual(await last(), { type: 'cancel', id: 'one' });
		await receive({ ...state, id: 'two', turns: [], followUps: [], queueToken: undefined, steerable: false });
		assert.equal(await page.locator('#timeline').isVisible(), false);
		assert.equal(await page.locator('#followUps').isVisible(), false);
		await page.locator('#submit').click();
		assert.deepEqual(await last(), { type: 'thread', id: 'one' });
		Object.assign(state, { busy: false, running: undefined, steerable: false, queueToken: undefined, canResume: false });
		await receive(state);
		assert.equal(await prompt.inputValue(), 'New draft');
		assert.equal(await page.locator('.resume').isDisabled(), true);
		await receive({ ...state, canResume: true });
		await page.locator('.resume').click();
		assert.deepEqual(await last(), { type: 'resumeQueue', id: 'one', key: 'turn' });
		await receive({ ...state, trusted: false, turns: [] });
		assert.equal(await page.locator('#followUps').isVisible(), false);
		assert.deepEqual(errors, []);
	});
}
