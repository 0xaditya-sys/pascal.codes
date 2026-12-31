/* Licensed under the MIT License. See License.txt in the project root for license information. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

async function openAgent(ctx, surface = 'full', width = 1250, root = '../..') {
	const asset = ext => readFileSync(join(__dirname, root, 'src/vs/workbench/contrib/codenith/electron-browser/media/agent.' + ext), 'utf8');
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
				{ prompt: 'Update it', steps: ['Reading'], usage: '1/3', edits: [{ path: 'server.js', state: 'applied', added: 2, removed: 1 }] }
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
		await receive({ type: 'meter', id: 'one', text: '12 in · 6 out' });
		await receive({ type: 'meter', id: 'other', text: 'wrong thread' });
		assert.equal(await page.locator('.turn .usage').innerText(), '12 in · 6 out');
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

test('Agent workspace shows live conversations, checkpoints, worker actions and trusted diffs', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	const last = () => page.evaluate(() => window.sent.at(-1));
	const edit = { path: 'routes.ts', state: 'pending', added: 1, removed: 1, version: 2 };
	const turn = { prompt: 'Rename', steps: [], answer: 'Ready', edits: [edit], checkpoint: 'Baseline' };
	const state = {
		type: 'state', folders: [{ name: 'Web', selected: true, threads: [{ id: 'a', title: 'Rename', when: 1 }, { id: 'b', title: 'Audit', when: 2 }] }],
		root: 'Web', id: 'a', title: 'Rename', trusted: true, mode: 'agent', model: 'Local Tools', slots: 2,
		files: [], extra: [], checks: [], turns: [turn], panels: [],
		workers: [{ id: 'b', title: 'Audit', parentId: 'a', busy: true, step: 'Reading', count: 3, usage: { used: 2, limit: 5 } }]
	};
	await receive(state);
	const row = page.locator('.thread').filter({ hasText: 'Audit' });
	await row.hover();
	await row.locator('.beside').click();
	assert.deepEqual(await last(), { type: 'beside', id: 'b' });
	state.panels = [{ id: 'b', title: 'Audit', turns: [{ ...turn, answer: '', edits: [] }], busy: true },
		{ id: 'c', title: 'Docs', turns: [turn], busy: false }];
	await receive(state);
	assert.equal(await page.locator('.companion').count(), 2);
	await page.locator('#prompt').fill('Main draft');
	await page.locator('.side-draft').first().fill('Audit draft');
	assert.deepEqual(await last(), { type: 'cloudDraft', id: 'b', prompt: 'Audit draft' });
	await receive({ type: 'draft', id: 'b', text: 'Live report' });
	assert.equal(await page.locator('.side-stream').innerText(), 'Live report');
	assert.equal(await page.locator('#conversation .draft').count(), 0);
	assert.match(await page.locator('.worker-info').innerText(), /2\/5 requests/);
	await page.locator('#stopGroup').click();
	assert.deepEqual(await last(), { type: 'stopGroup', id: 'a' });
	state.workers[0] = { ...state.workers[0], busy: false, outcome: 'completed', summary: 'Looks good' };
	await receive(state);
	assert.equal(await page.locator('.worker-stop').count(), 0);
	assert.match(await page.locator('.worker-info').innerText(), /Looks good/);
	assert.equal(await page.locator('.side-draft').first().inputValue(), 'Audit draft');
	await page.locator('.activate').first().click();
	assert.deepEqual(await last(), { type: 'thread', id: 'b' });
	await page.locator('[data-view="checkpoints"]').click();
	await page.locator('.event').click();
	await page.locator('.branch').click();
	assert.deepEqual(await last(), { type: 'branch', id: 'a', index: 0 });
	await page.locator('[data-view="checkpoints"]').click();
	await page.locator('.inspect-change').click();
	assert.deepEqual(await last(), { type: 'panelDiff', id: 'a', index: 0, path: 'routes.ts', version: 2 });
	const diff = { type: 'diff', id: 'a', index: 0, ...edit, ranges: [
		{ line: 2, modified: 2, removed: 'old', added: '<b>new</b>' }, { line: 6, modified: 7, removed: '', added: 'new' }
	] };
	await receive(diff);
	assert.equal(await page.locator('#ranges b').count(), 0);
	assert.match(await page.locator('.added code').first().innerText(), /<b>new/);
	await page.locator('#nextRange').click();
	assert.equal(await page.locator('#position').innerText(), '2/2');
	edit.version++;
	await receive(state);
	await receive(diff);
	assert.equal(await page.locator('#diffPanel').isVisible(), false);
	await page.locator('#previewToggle').click();
	await page.locator('#expandPreview').click();
	assert.equal(await page.locator('main').isVisible(), false);
	await page.locator('#closePreview').click();
	assert.equal(await page.locator('#prompt').inputValue(), 'Main draft');
	assert.equal(await page.locator('.side-draft').first().inputValue(), 'Audit draft');
	for (const width of [1440, 900, 390]) {
		await page.setViewportSize({width, height: 820});
		assert.equal(await page.locator('main').isVisible(), true);
		assert.equal(await page.locator('.side-draft').first().isVisible(), true);
		assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
	}
	await receive({ ...state, trusted: false, turns: [] });
	assert.equal(await page.locator('.companion').count(), 0);
	assert.equal(await page.locator('.worker').count(), 0);
	assert.deepEqual(errors, []);
});

test('Responsive previews use real layout sizes, reopen the inspector and keep request logs out of notes', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	await receive({ type: 'state', trusted: true, mode: 'agent', folders: [], root: 'Example', files: [], slots: 3,
		workers: [], turns: [], model: 'Local Tools', checks: [], previewSizes: {
			phone: { width: 390, height: 844 }, tablet: { width: 768, height: 1024 }, desktop: { width: 1024, height: 720 }
		} });
	await page.locator('#previewToggle').click();
	await page.locator('#address').fill('http://localhost:3123/');
	await page.locator('#address').press('Enter');
	await page.locator('[data-size=phone]').click();
	const size = () => page.locator('iframe').evaluate(frame => [frame.clientWidth, frame.clientHeight]);
	assert.deepEqual(await size(), [390, 844]);
	await page.locator('#rotate').click();
	assert.deepEqual(await size(), [844, 390]);
	await page.locator('#inspect').click();
	const request = () => page.evaluate(() => window.sent.at(-1).preview);
	assert.deepEqual(await request(), { action: 'open', url: 'http://localhost:3123/', size: 'phone', rotated: true });
	await receive({ type: 'captureDone' });
	await page.locator('[data-size=tablet]').click();
	assert.deepEqual(await request(), { action: 'open', url: 'http://localhost:3123/', size: 'tablet', rotated: false });
	await receive({ type: 'capture', width: 768, height: 1024, image: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
		logs: ['warning text'], network: ['GET · xhr · 200'],
		element: { selector: '#banner', text: 'Ready', color: '#ffffff', x: 0, y: 0, width: 1, height: 1 } });
	await receive({ type: 'captureDone' });
	await page.locator('#network summary').click();
	assert.equal(await page.locator('#network pre').innerText(), 'GET · xhr · 200');
	await page.locator('#annotate').click();
	const text = await page.locator('#prompt').inputValue();
	assert.match(text, /#banner/);
	assert.doesNotMatch(text, /warning text|GET|xhr/);
	await page.locator('#inspect').click();
	await page.locator('[data-size=fit]').click();
	assert.equal(await page.locator('#rotate').isDisabled(), true);
	assert.equal(await page.locator('#network pre').textContent(), '');
	assert.deepEqual(errors, []);
});

test('Visual studio pins notes, compares real pixels, checks DOM and drafts only after attachment confirmation', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	const click = selector => page.locator('#' + selector).click();
	const sent = () => page.evaluate(() => window.sent.at(-1));
	const state = { type: 'state', trusted: true, mode: 'agent', folders: [], root: 'Demo', files: [], slots: 3,
		workers: [], turns: [], model: 'Local Tools', checks: [] };
	await receive(state);
	await click('previewToggle');
	await click('studio summary');
	await click('pattern');
	await click('saveArt');
	assert.match((await sent()).png, /^data:image\/png;base64,iVBOR/);
	await page.locator('#artPrompt').fill('Landscape');
	await click('generateArt');
	assert.equal((await sent()).prompt, 'Landscape');
	await click('studio summary');
	await page.locator('#address').fill('http://localhost:3131/');
	await page.locator('#address').press('Enter');
	await click('inspect');
	const fixture = async (color, element) => {
		const image = await page.evaluate(color => {
			const canvas = document.createElement('canvas');
			canvas.width = 320; canvas.height = 120;
			const ctx = canvas.getContext('2d');
			ctx.fillStyle = color; ctx.fillRect(0, 0, 320, 120);
			return canvas.toDataURL();
		}, color);
		await receive({ type: 'capture', width: 320, height: 120, image, logs: [], element });
		await receive({ type: 'captureDone' });
		await page.locator('#shot').evaluate(async el => {
			await el.decode();
			await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
		});
		assert.deepEqual(errors,[]);
		assert.equal(await page.getAttribute('#inspector','aria-busy'),'false');
	};
	await fixture('white');
	assert.ok(await page.isVisible('#visualTests #baseline'));
	await page.evaluate(()=> {
		window.captureEvents = [];
		for(const name of ['pointerdown','pointerup','click']) {
			document.addEventListener(name,e=>window.captureEvents.push([name,e.target.id,e.clientX,e.clientY]),true);
		}
	});
	await click('baseline');
	assert.deepEqual(errors,[]);
	assert.ok(await page.isEnabled('#compareShot'),JSON.stringify(await page.evaluate(()=>({
		events:window.captureEvents,ready:document.querySelector('#shot').complete,
		current:document.querySelector('#inspector').getAttribute('aria-busy'),focus:document.activeElement.id,
		rect:document.querySelector('#baseline').getBoundingClientRect().toJSON()
	}))));
	await click('compareShot');
	assert.match(await page.locator('#pixelResult').innerText(), /^0 pixels/);
	await click('shot');
	const element = { selector: '#buy', text: 'Buy', color: 'white', path: [1, 0], properties: { padding: '16px' }, parents: ['body'], children: ['span'], x: 0, y: 0, width: 1, height: 1 };
	await fixture('black', element);
	await click('compareShot');
	assert.match(await page.locator('#pixelResult').innerText(), /^38400 pixels/);
	await click('domInfo summary');
	assert.match(await page.locator('#computed').innerText(), /padding: 16px/);
	await click('addTest');
	await page.locator('#note').fill('Use mint');
	await click('markShot');
	assert.equal(await page.locator('#pins span').count(), 1);
	await click('toCode');
	const { type, png, key } = await sent();
	assert.equal(type, 'attachPng');
	assert.match(png, /^data:image\/png/);
	assert.equal(await page.locator('#prompt').inputValue(), '');
	await receive({ type: 'attachedPng', key });
	assert.match(await page.locator('#prompt').inputValue(), /Recreate the attached/);
	await click('runTests');
	assert.deepEqual((await sent()).preview.checks, [{ path: [1, 0], selector: '#buy', text: 'Buy' }]);
	await receive({ ...state, trusted: false });
	assert.equal(await page.locator('#pins span').count(), 0);
	assert.equal(await page.locator('#art').getAttribute('src'), null);
	assert.deepEqual(errors, []);
});

test('Agent reviews a mobile prompt as plain text, ignores extra data and never submits it on import', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	const state = { type:'state', trusted:true, mode:'agent', folders:[], root:'Demo', files:[], slots:3, workers:[], turns:[], model:'Local Tools', checks:[] };
	await receive(state);
	await page.fill('#prompt', 'Existing draft');
	const load = draft => page.setInputFiles('#returnFile', { name:'prompt.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({ format:'codenith.draft.v1', draft, command:'echo ignore', messages:['private'] })) });
	await load('x'.repeat(16001));
	await page.locator('#toast').filter({hasText:'Choose a prompt'}).waitFor();
	assert.equal(await page.locator('#webReturn').isHidden(), true);
	await load('<img src=x>New draft');
	await page.locator('#incoming').waitFor();
	assert.equal(await page.inputValue('#incoming'), '<img src=x>New draft');
	assert.equal(await page.inputValue('#prompt'), 'Existing draft');
	await page.fill('#incoming', 'Edited prompt');
	await page.click('#appendReturn');
	assert.equal(await page.inputValue('#prompt'), 'Existing draft\n\nEdited prompt');
	assert.deepEqual(await page.evaluate(() => window.sent.filter(m=>['send','verify','queue','steer'].includes(m.type))), []);
	await load('Transient');
	await page.locator('#incoming').waitFor();
	await receive({ ...state, id:'next' });
	assert.equal(await page.inputValue('#incoming'), '');
	assert.equal(await page.locator('#webReturn').isHidden(), true);
	assert.deepEqual(errors, []);
});

test('voice controls require reviewed drafts and drop cancelled or previous-thread transcripts', async ctx => {
	const { page, errors } = await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	const state = { type:'state', trusted:true, mode:'agent', folders:[], root:'Demo', files:[], slots:3, workers:[], turns:[], model:'Local Tools', checks:[] };
	await receive(state);
	await page.click('#voiceToggle');
	await page.selectOption('#voiceMode','code');
	await page.click('#listen');
	const first = await page.evaluate(() => window.sent.at(-1));
	assert.equal(first.type,'dictate');
	await receive({ type:'listening', key:first.key });
	await receive({ type:'transcript', key:first.key, text:'const count equals one semicolon new line return count semicolon' });
	await receive({ type:'speechDone', key:first.key });
	assert.equal(await page.inputValue('#spokenPreview'),'const count = 1;\nreturn count;');
	assert.equal(await page.inputValue('#prompt'),'');
	await page.click('#useVoice');
	assert.equal(await page.inputValue('#prompt'),'const count = 1;\nreturn count;');
	await page.click('#voiceToggle');
	await page.selectOption('#voiceMode','command');
	await page.fill('#voiceRaw','delete account');
	assert.ok(await page.isDisabled('#useVoice'));
	await page.fill('#voiceRaw','Search for authentication.');
	assert.equal(await page.inputValue('#spokenPreview'),'/search authentication');
	await page.click('#listen');
	const key=await page.evaluate(() => window.sent.at(-1).key);
	await receive({...state,id:'next'});
	await receive({type:'transcript',key,text:'Stale'});
	assert.equal(await page.inputValue('#voiceRaw'),'');
	assert.ok(await page.isHidden('#voiceBox'));
	assert.deepEqual(await page.evaluate(() => window.sent.filter(m=>['send','verify','queue','steer'].includes(m.type))), []);
	assert.deepEqual(errors,[]);
});

test('appearance previews cancel, save bounded preferences, survive state refresh and reset', async ctx => {
	const {page, errors}=await openAgent(ctx);
	const receive = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin })), data);
	const state = {type:'state',trusted:true,mode:'agent',folders:[],root:'Demo',files:[],slots:3,workers:[],turns:[],model:'Local Tools',checks:[]};
	await receive(state);
	await page.fill('#prompt','Unsent text');
	await page.click('#appearance');
	await page.check('[value=paper]');
	await page.selectOption('#lookSize','18');
	assert.equal(await page.locator('body').getAttribute('data-theme'),'paper');
	assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'18px');
	await page.keyboard.press('Escape');
	await page.waitForFunction(()=>document.body.dataset.theme==='graphite');
	assert.equal(await page.inputValue('#prompt'),'Unsent text');
	assert.equal(await page.evaluate(()=>window.sent.some(m=>m.type==='appearance')),false);
	await page.click('#appearance');
	await page.check('[value=midnight]');
	await page.check('#lookCompact');
	await page.check('#lookMotion');
	await page.selectOption('#lookSize','16');
	await page.click('#saveLook');
	const appearance={theme:'midnight',size:16,compact:true,reducedMotion:true};
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'appearance',appearance});
	await receive({...state,appearance});
	assert.match(await page.locator('body').getAttribute('class'),/compact-look/);
	assert.match(await page.locator('body').getAttribute('class'),/quiet-look/);
	const dock=await openAgent(ctx,'dock',360);
	await dock.page.evaluate(data=>window.dispatchEvent(new MessageEvent('message',{data,origin:window.origin})),{...state,appearance});
	assert.equal(await dock.page.locator('body').getAttribute('data-theme'),'midnight');
	await dock.page.click('#collapse');
	await dock.page.click('#appearance');
	await dock.page.check('[value=contrast]');
	assert.ok(await dock.page.locator('#appearancePanel').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
	await dock.page.click('#resetLook');
	await dock.page.click('#saveLook');
	assert.deepEqual(await dock.page.evaluate(()=>window.sent.at(-1).appearance),{theme:'graphite',size:14,compact:false,reducedMotion:false});
	assert.deepEqual([...errors,...dock.errors],[]);
});

const sampleState = {type:'state',trusted:true,mode:'agent',folders:[{name:'Atlas',selected:true,threads:[
	{id:'one', title:'Fix keyboard navigation',pending:true,when:Date.now()-720000},
	{id:'two', title:'Add a search filter',when:Date.now()-3600000}
]}],root:'Atlas',files:[],slots:3,workers:[],turns:[],model:'Local Tools',offline:true,checks:[]};
const publishState = (page,data=sampleState)=>page.evaluate(data=>window.dispatchEvent(new MessageEvent('message',{data,origin:window.origin})),data);
const fixture = data=>({name:'import.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});

test('search, setup and keyboard controls leave drafts and permissions intact',async ctx=>{
	const {page,errors}=await openAgent(ctx);
	await publishState(page);
	await page.click('#firstSteps');
	await page.click('#guideExplore');
	assert.equal(await page.inputValue('#prompt'),'Explore project');
	await page.keyboard.press('Control+,');
	assert.equal(await page.evaluate(()=>document.activeElement.id),'searchSettings');
	await page.fill('#searchSettings','missing setting');
	assert.ok(await page.isVisible('#noSettings'));
	await page.fill('#searchSettings','cloud budget');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'preference',key:'budget'});
	await page.click('#preferences');
	await page.fill('#searchSettings','import');
	assert.ok(await page.isVisible('[data-setting="extensions"]'));
	await page.setInputFiles('#settingsFile',fixture({'editor.tabSize':2}));
	await page.locator('#settingsHub').waitFor({state:'hidden'});
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'importSettings',prompt:'{"editor.tabSize":2}'});
	await page.click('#firstSteps');
	assert.ok(await page.isDisabled('#guideExplore'));
	await page.keyboard.press('Escape');
	assert.equal(await page.inputValue('#prompt'),'Explore project');
	assert.equal(await page.evaluate(()=>window.sent.some(m=>m.type==='send'||m.type==='trust')),false);
	assert.deepEqual(errors,[]);
});

test('custom themes reject weak contrast and CSS input, respect the send chord and reset across profiles',async ctx=>{
	const {page,errors}=await openAgent(ctx);
	await publishState(page);
	await page.click('#appearance');
	await page.check('[value=custom]');
	await page.fill('#accent','#131313');
	assert.ok(await page.isDisabled('#saveLook'));
	await page.setInputFiles('#themeFile',fixture({background:'url(x)',foreground:'#ffffff',accent:'#ffffff'}));
	await page.waitForFunction(()=>document.getElementById('paletteWarning').textContent.includes('JSON'));
	assert.ok(await page.isDisabled('#saveLook'));
	await page.setInputFiles('#themeFile',fixture({colors:{'editor.background':'#fafafa','editor.foreground':'#161616','textLink.foreground':'#272774'}}));
	await page.waitForFunction(()=>!document.getElementById('saveLook').disabled);
	await page.check('#lookWide');
	await page.check('#lookChord');
	await page.selectOption('#lookFont','mono');
	await page.click('#saveLook');
	const appearance=await page.evaluate(()=>window.sent.at(-1).appearance);
	assert.deepEqual(appearance.colors,{background:'#fafafa',foreground:'#161616',accent:'#272774'});
	assert.ok(appearance.chord && appearance.wide && appearance.font==='mono');
	await publishState(page,{...sampleState,appearance});
	await page.fill('#prompt','Example');
	await page.press('#prompt','Enter');
	assert.equal(await page.inputValue('#prompt'),'Example\n');
	await page.press('#prompt','Control+Enter');
	assert.ok(await page.evaluate(()=>window.sent.some(m=>m.type==='send')));
	await publishState(page);
	assert.equal(await page.locator('body').getAttribute('data-theme'),'graphite');
	assert.deepEqual(errors,[]);
});

test('narrow Editor and short Agent windows keep settings, focus and the toolbar reachable',async ctx=>{
	for(const [surface,width] of [['dock',320],['full',680]]) {
		const {page,errors}=await openAgent(ctx,surface,width);
		await page.setViewportSize({width,height:510});
		await publishState(page,{...sampleState,appearance:{theme:'contrast',size:18,reducedMotion:true}});
		await page.click('#quickSettings');
		assert.ok(await page.locator('#settingsHub').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
		await page.click('#openLook');
		assert.ok(await page.locator('#appearancePanel').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
		await page.keyboard.press('Escape');
		await page.click('#collapse');
		assert.equal(await page.getAttribute('#collapse','aria-expanded'),'true');
		await page.keyboard.press('Escape');
		assert.ok(await page.isVisible('#prompt'));
		assert.deepEqual(errors,[]);
	}
});

test('home, split workspace and accent changes preserve the thread and draft',async ctx=>{
	const {page,errors}=await openAgent(ctx);
	await publishState(page);
	await page.fill('#prompt','Keep this draft');
	await page.click('#appearance');
	await page.check('[value=paper]');
	await page.check('#accents [value=slate]');
	await page.uncheck('#matchEditor');
	const color=()=>page.locator('body').evaluate(el=>getComputedStyle(el).getPropertyValue('--accent').trim());
	assert.equal(await color(),'#465568');
	await page.click('#saveLook');
	const appearance=await page.evaluate(()=>window.sent.at(-1).appearance);
	assert.equal(appearance.accent,'slate');
	assert.equal(appearance.separateEditor,true);
	await page.click('#splitTab');
	assert.equal(await page.evaluate(()=>window.sent.at(-1).type),'splitWorkspace');
	await page.setViewportSize({width:400,height:780});
	await publishState(page,{...sampleState,coding:true,appearance});
	assert.equal(await page.inputValue('#prompt'),'Keep this draft');
	assert.ok(await page.isVisible('#projectPanel'));
	await page.click('#taskGroups .readyTask button');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'thread',id:'one'});
	await page.setViewportSize({width:1240,height:780});
	await publishState(page,{...sampleState,coding:false,appearance:{...appearance,theme:'graphite'}});
	assert.equal(await color(),'#bcc9d8');
	await page.click('#inbox');
	assert.deepEqual(await page.locator('#threads .info span').allTextContents(),['Fix keyboard navigation']);
	assert.deepEqual(errors,[]);
});

test('composer and settings stay reachable across compact, full and light or dark layouts',async ctx=>{
	const {page,errors}=await openAgent(ctx);
	for(const [width,height] of [[360,640],[500,460],[960,620],[1440,900]]) {
		await page.setViewportSize({width,height});
		for(const theme of ['paper','graphite','midnight','contrast']) {
			await publishState(page,{...sampleState,appearance:{theme,size:16,accent:'teal'}});
			await page.fill('#prompt','Test');
			for(const selector of ['#prompt','#submit','#voiceToggle','#mode']) {
				const rect=await page.locator(selector).boundingBox();
				assert.ok(rect && rect.x>=0 && rect.y>=0 && rect.x+rect.width<=width+1 && rect.y+rect.height<=height+1,JSON.stringify({theme,width,selector,rect}));
			}
			await page.fill('#prompt','');
		}
	}
	assert.deepEqual(errors,[]);
});

if(process.env.DESIGN_REFERENCE) {
	test('compare the same synthetic workspace before and after at desktop and Editor widths',async ctx=>{
		const {mkdirSync,writeFileSync}=require('node:fs');
		mkdirSync('design-check',{recursive:true});
		for(const [surface,width] of [['full',1240],['dock',360]]) {
			for(const [name,root] of [['before',process.env.DESIGN_REFERENCE],['after','../..']]){
				const {page,errors}=await openAgent(ctx,surface,width,root);
				await publishState(page);
				const capture=async label=>{
					const file=surface+'-'+label;
					await page.screenshot({path:'design-check/'+file+'.png',animations:'disabled'});

				};
				await capture(name);
				if(name==='after') {
					await publishState(page,{...sampleState,appearance:{theme:'paper',size:14}});
					await capture('light');
					await page.click(surface==='full'?'#preferences':'#quickSettings');
					await capture('settings');
					await page.click('#openLook');
					await capture('themes');
				}
				assert.deepEqual(errors,[]);
			}
			writeFileSync('design-check/'+surface+'.html','<!doctype html><title>Codenith</title><style>body{display:flex;margin:0}img{width:50%;height:auto}</style><img alt="Before" src="'+surface+'-before.png"><img alt="After" src="'+surface+'-after.png">');
		}
	});
}

test('editor dock starts with tabs and composer above past chats, modes open below the field',async ctx=>{
	const {page,errors}=await openAgent(ctx,'dock',408);
	await publishState(page);
	const box=id=>page.locator(id).boundingBox();
	assert.equal(await page.locator('.chat-tab').count(),3);
	assert.ok((await box('#chatTabs')).y<(await box('#prompt')).y);
	assert.ok((await box('#prompt')).y<(await box('#pastChats')).y);
	await page.click('#mode');
	const trigger=await box('#mode');
	assert.ok((await box('#choices')).y >= trigger.y + trigger.height);
	await page.click('#mode');
	assert.ok(await page.locator('#choices').isHidden());
	await page.click('#mode');
	await page.click('#choices [aria-label="Debug"]');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'mode',mode:'debug'});
	await page.locator('.past-chat').first().click();
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'thread',id:'one'});
	await page.click('#mentionButton');
	assert.equal(await page.inputValue('#prompt'),'@');
	await page.keyboard.press('Escape');
	await page.click('#dockNew');
	assert.equal(await page.evaluate(()=>window.sent.at(-1).type),'new');
	assert.deepEqual(errors,[]);
});

test('previous and next review controls stay accessible in a narrow editor dock',async ctx=>{
	const {page,errors}=await openAgent(ctx,'dock',288);
	const edits=['api.ts','main.ts'].map(path=>({path,state:'pending',added:1,removed:1,version:1}));
	const turn={prompt:'Rename',steps:[],answer:'Ready',edits};
	await publishState(page,{...sampleState,id:'one',title:'Rename',turns:[turn]});
	for (const id of ['nextEdit','previousEdit']) {
		const control=page.locator('#'+id);
		const bounds=await control.boundingBox();
		assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=288);
		await control.click();
		assert.equal(await page.evaluate(()=>window.sent.at(-1).type),id);
	}
	await publishState(page,{...sampleState,id:'one',title:'Rename',turns:[{...turn,edits:edits.slice(0,1)}]});
	assert.ok(await page.locator('#nextEdit').isHidden());
	assert.deepEqual(errors,[]);
});

test('chat actions preserve drafts, fork the right turn and ignore stale history results',async ctx=>{
	const {page,errors}=await openAgent(ctx,'dock',340);
	const turn={prompt:'Find tasks',answer:'Review tasks',edits:[],steps:[]};
	const current={...sampleState,id:'one',title:'Tasks',turns:[turn],extra:[]};
	await publishState(page,current);
	const last=()=>page.evaluate(()=>window.sent.at(-1));
	await page.fill('#prompt','Keep my draft');
	await page.click('.fork-chat');
	assert.deepEqual(await last(),{type:'forkChat',id:'one',index:0});
	await page.click('#moreChat');
	await page.click('[data-chat=exportChat]');
	assert.deepEqual(await last(),{type:'exportChat',id:'one'});
	await page.click('#moreChat');
	await page.click('[data-chat=history]');
	await page.fill('#chatQuery','review');
	await page.waitForFunction(()=>window.sent.at(-1)?.prompt==='review');
	const {key}=await last();
	const matches=[{label:'Tasks',id:'one',index:0,detail:'<img src=x>',description:'#1'}];
	await publishState(page,{type:'chatResults',key:'stale',matches});
	assert.equal(await page.locator('.chat-match').count(),0);
	await publishState(page,{type:'chatResults',key,matches});
	assert.equal(await page.locator('.chat-match span').textContent(),'<img src=x>');
	await page.press('#chatQuery','Enter');
	assert.deepEqual(await last(),{type:'revealChat',id:'one',index:0});
	assert.equal(await page.inputValue('#prompt'),'Keep my draft');
	await page.press('#prompt','Control+Period');
	assert.deepEqual(await last(),{type:'mode',mode:'plan'});
	await page.fill('#prompt','/fork');
	await page.press('#prompt','Enter');
	assert.deepEqual(await last(),{type:'forkChat',id:'one'});
	await publishState(page,{type:'activeFile',path:'src/a.ts'});
	assert.equal(await page.locator('#context span').textContent(),'src/a.ts');
	await page.click('#moreChat');
	await page.click('[data-chat=history]');
	await publishState(page,{...current,trusted:false,turns:[]});
	assert.ok(await page.locator('#chatSearch').isHidden());
	assert.ok(await page.locator('#moreChat').isDisabled());
	assert.deepEqual(errors,[]);
});

test('project commands update only the requested draft and never submit', async ctx=>{
	const {page,errors}=await openAgent(ctx,'dock',340);
	await publishState(page,{...sampleState,id:'one',title:'Tasks'});
	await page.fill('#prompt','/commands');
	await page.press('#prompt','Enter');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'projectPrompts',id:'one'});
	await page.fill('#prompt','Context');
	await publishState(page,{type:'projectPrompt',id:'other',text:'stale'});
	assert.equal(await page.inputValue('#prompt'),'Context');
	await publishState(page,{type:'projectPrompt',id:'one',text:'Review'});
	assert.equal(await page.inputValue('#prompt'),'Context\n\nReview');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'cloudDraft',id:'one',prompt:'Context\n\nReview'});
	assert.deepEqual(errors,[]);
});

test('nested slash commands insert context and preserve concurrent typing',async ctx=>{
	const {page,errors}=await openAgent(ctx,'dock',340);
	await publishState(page,{...sampleState,id:'one',title:'Tasks'});
	await page.fill('#prompt','/team/audit Check docs');
	await page.press('#prompt','Enter');
	assert.deepEqual(await page.evaluate(()=>window.sent.at(-1)),{type:'projectPrompts',id:'one',prompt:'/team/audit'});
	const result={type:'projectPrompt',id:'one',text:'Review the diff',direct:'/team/audit'};
	await publishState(page,result);
	assert.equal(await page.inputValue('#prompt'),'Review the diff\n\nCheck docs');
	await page.fill('#prompt','Something else');
	await publishState(page,result);
	assert.equal(await page.inputValue('#prompt'),'Something else');
	assert.deepEqual(errors,[]);
});

test('Project composer follows branch changes and opens worktree review without dispatching a task', async ctx => {
	const { page, errors } = await openAgent(ctx, 'full', 1366);
	await page.setViewportSize({ width: 1366, height: 685 });
	const capture = async name => {
		if (process.env.CODENITH_SCREENSHOTS) {
			await page.screenshot({ path: 'design-check/' + name + '.png', animations: 'disabled' });
		}
	};
	const data = { ...sampleState, nativeModes: true, branch: 'main' };
	await publishState(page, data);
	await capture('agent');
	assert.equal(await page.locator('.only-dock:visible').count(), 0);
	assert.equal(await page.locator('#threads .flag:visible').count(), 1);
	assert.equal(await page.innerText('#workspacePicker'), 'Atlas');
	assert.equal(await page.innerText('#projectBranch'), 'main');
	const box = id => page.locator(id).boundingBox();
	const project = await box('#workspacePicker');
	const composer = await box('#composer');
	const location = await box('#workLocation');
	assert.ok(project.y + project.height <= composer.y);
	assert.ok(location.y >= composer.y + composer.height);
	await page.click('#workLocation');
	await capture('worktree');
	await page.keyboard.press('Escape');
	assert.equal(await page.evaluate(() => window.sent.some(m => m.type === 'editor')), false);
	await page.fill('#prompt', 'Improve error messages');
	await page.click('#workLocation');
	await page.click('#startParallel');
	assert.equal(await page.inputValue('#assignments textarea'), 'Improve error messages');
	assert.equal(await page.evaluate(() => window.sent.some(m => ['delegate', 'send'].includes(m.type))), false);
	await page.click('#dismiss');
	await publishState(page, { ...data, branch: 'fix/messages' });
	assert.equal(await page.innerText('#projectBranch'), 'fix/messages');
	assert.equal(await page.inputValue('#prompt'), 'Improve error messages');
	await page.click('#preferences');
	await capture('settings');
	await page.keyboard.press('Escape');
	await page.setViewportSize({ width: 436, height: 685 });
	await publishState(page, { ...data, coding: true });
	await capture('split');
	assert.ok(await page.isHidden('#workContext'));
	await publishState(page, { ...data, trusted: false });
	assert.ok(await page.isHidden('#projectBranch'));
	assert.ok(await page.isDisabled('#workLocation'));
	assert.deepEqual(errors, []);
});

test('All three layouts inherit the workbench colors and keep appearance previews independent', async ctx => {
	for (const [surface, width, coding] of [['full', 1366, false], ['full', 436, true], ['dock', 305, false]]) {
		const { page, errors } = await openAgent(ctx, surface, width);
		await publishState(page, { ...sampleState, nativeModes: true, coding });
		const paint = selector => page.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
		assert.equal(await paint('main'), 'rgb(24, 24, 24)');
		assert.equal(await paint('#sidebar'), 'rgb(20, 20, 20)');
		if (surface === 'dock') {
			const active = await page.locator('.chat-tab[aria-pressed=true]').boundingBox();
			const tabs = await page.locator('#chatTabs').boundingBox();
			assert.ok(active.x >= tabs.x && active.x + active.width <= tabs.x + tabs.width);
		}
		if (process.env.CODENITH_SCREENSHOTS && surface === 'dock') {
			await page.screenshot({ path: 'design-check/dock.png', animations: 'disabled' });
		}
		await page.evaluate(() => {
			document.body.classList.add('vscode-dark');
			document.documentElement.style.setProperty('--vscode-editor-background', '#101122');
			document.documentElement.style.setProperty('--vscode-sideBar-background', '#090912');
		});
		assert.equal(await paint('main'), 'rgb(16, 17, 34)');
		assert.equal(await paint('#sidebar'), 'rgb(9, 9, 18)');
		await page.keyboard.press('Control+,');
		assert.equal(await paint('#settingsHub'), 'rgb(16, 17, 34)');
		await page.click('#openLook');
		await page.check('[value=paper]');
		assert.equal(await paint('main'), 'rgb(255, 255, 255)');
		await page.keyboard.press('Escape');
		await page.waitForFunction(() => document.body.classList.contains('match-editor'));
		assert.equal(await paint('main'), 'rgb(16, 17, 34)');
		assert.deepEqual(errors, []);
	}
});
