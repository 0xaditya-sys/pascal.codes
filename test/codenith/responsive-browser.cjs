/* Copyright (c) Microsoft Corporation. Licensed under the MIT License. */
'use strict';

const { app, nativeImage } = require('electron');
const { createServer } = require('node:http');
const assert = require('node:assert/strict');
const { PreviewBrowser } = require('./preview-browser.cjs');

// Replacing the isolated BrowserWindow temporarily closes the last window in this test process.
app.on('window-all-closed', () => {});

async function run() {
	const server = createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html');
		if (req.url.startsWith('/probe')) { res.end('ok'); return; }
		res.end(`<!doctype html><style>body{margin:0}button{width:100vw;height:100vh}</style>
			<button id="save" onclick="this.textContent='Saved'"></button>
			<script>
			document.querySelector('button').textContent = innerWidth + 'x' + innerHeight;
			console.warn('local only');
			fetch('/probe?token=private-query');
			</script>`);
	});
	const browser = new PreviewBrowser();
	const verified = [];
	try {
		await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
		const url = 'http://127.0.0.1:' + server.address().port + '/';
		for (const [size, rotated, width, height] of [['desktop', false, 1024, 720], ['phone', false, 390, 844], ['phone', true, 844, 390], ['tablet', false, 768, 1024]]) {
			const request = action => browser.run({ url, action, size, rotated, x: 0.5, y: 0.5 });
			const open = await request('open');
			assert.deepEqual(nativeImage.createFromDataURL(open.image).getSize(), { width, height });
			const capture = await request('inspect');
			assert.equal(capture.element.selector, '#save');
			assert.equal(capture.element.text, width + 'x' + height);
			assert(capture.logs.some(s => s.includes('local only')));
			assert(capture.network.some(s => s.includes('200')));
			assert.doesNotMatch(JSON.stringify(capture.network), /private-query|probe|127\.0\.0\.1/);
			await request('click');
			assert.equal((await request('inspect')).element.text, 'Saved');
			verified.push(width + 'x' + height);
			console.log('PASS', size, width, height);
		}
		await assert.rejects(browser.run({ url, action: 'inspect', size: 'phone', x: 0, y: 0 }));
		await assert.rejects(browser.run({ url: 'https://example.org', action: 'open' }));
		assert.deepEqual(verified, ['1024x720', '390x844', '844x390', '768x1024']);
		require('node:fs').writeFileSync('verified-views.txt', verified.join(','), { flag: 'wx' });
	} finally {
		browser.dispose();
		server.close();
	}
}

app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
