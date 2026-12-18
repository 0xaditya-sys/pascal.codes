/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { preparePolicyWatcher } = require('../../build/codenith/prepare-policy-watcher.cjs');

function fixture(ctx, name, version) {
	const app = mkdtempSync(join(tmpdir(), 'Codenith Preview '));
	ctx.after(() => rmSync(app, { recursive: true, force: true }));
	const dir = vendor => join(app, 'node_modules', vendor, 'policy-watcher');
	for (const vendor of ['@vscode', '@vscodium']) {
		mkdirSync(dir(vendor), { recursive: true });
		writeFileSync(join(dir(vendor), 'package.json'), JSON.stringify({ name, version }));
	}
	writeFileSync(join(dir('@vscodium'), 'index.js'), 'exports.createWatcher = (...args) => args;');
	const entry = join(dir('@vscode'), 'index.js');
	writeFileSync(entry, 'exports.createWatcher = null;');
	return { app, entry };
}

test('the packaged policy module accepts the three-argument workbench interface', ctx => {
	const { app, entry } = fixture(ctx, '@vscodium/policy-watcher', '1.3.2-252465');
	preparePolicyWatcher(app);
	preparePolicyWatcher(app);
	const definitions = { Policy: { type: 'boolean' } };
	const onChange = () => {};
	const { createWatcher } = require(entry);
	assert.deepEqual(createWatcher('Codenith', definitions, onChange), ['Microsoft', 'Codenith', definitions, onChange]);
});

test('the official watcher remains unchanged', ctx => {
	const { app, entry } = fixture(ctx, '@vscode/policy-watcher', '1.3.5');
	const before = readFileSync(entry, 'utf8');
	preparePolicyWatcher(app);
	assert.equal(readFileSync(entry, 'utf8'), before);
});

test('packaging stops for unknown native interfaces', ctx => {
	const { app } = fixture(ctx, '@vscodium/policy-watcher', '0.0.0');
	assert.throws(() => preparePolicyWatcher(app), /Unrecognized policy watcher/);
});
