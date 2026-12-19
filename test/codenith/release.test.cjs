/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { verifyWindows } = require('../../build/codenith/verify-windows.cjs');

test('Windows release rejects a stale runtime, changed profile, inherited feed or incomplete package', ctx => {
	const root = mkdtempSync(join(tmpdir(), 'portable '));
	ctx.after(() => rmSync(root, { recursive: true, force: true }));
	const version = '0.7.0-rc.1';
	const commit = 'a'.repeat(40);
	const app = join(root, 'resources', 'app');
	const media = 'out/vs/workbench/contrib/codenith/electron-browser/media/';
	for (const name of ['../../Codenith.exe', 'out/main.js', 'out/cli.js', 'out/vs/workbench/workbench.desktop.main.js',
		media + 'agent.html', media + 'agent.css', media + 'agent.js', 'COMPONENTS.txt']) {
		const file = join(app, name);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, 'fixture');
	}
	const stage = patch => writeFileSync(join(app, 'product.json'), JSON.stringify({
		nameShort: 'Codenith', applicationName: 'codenith', dataFolderName: '.codenith', codenithVersion: version, commit, ...patch
	}));
	const verify = () => verifyWindows(root, version, commit);
	stage({});
	verify();
	assert.throws(() => verifyWindows(root, version, ''), /revision/);
	for (const invalid of [{ codenithVersion: '0.7.0-preview.6.1' }, { commit: 'b'.repeat(40) },
		{ updateUrl: 'https://example.invalid' }, { dataFolderName: '.different' }]) {
		stage(invalid);
		assert.throws(verify);
	}
	stage({});
	writeFileSync(join(app, media + 'agent.js'), '');
	assert.throws(verify, /invalid package/);
});
