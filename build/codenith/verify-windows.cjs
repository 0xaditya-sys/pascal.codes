/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');

/** Verify the staged portable runtime before archiving. The underlying Code - OSS package version is independent. */
function verifyWindows(root, version, commit) {
	if (!/^\d+\.\d+\.\d+(?:-(?:preview|rc)\.\d+(?:\.\d+)?)?$/.test(version) || !/^[0-9a-f]{40}$/.test(commit)) {
		throw new Error('Expected an explicit Codenith version and full Git revision.');
	}
	const app = join(root, 'resources', 'app');
	const product = JSON.parse(readFileSync(join(app, 'product.json'), 'utf8'));
	if (product.codenithVersion !== version || product.commit !== commit) {
		throw new Error('Staged version or commit differs from the candidate.');
	}
	if (product.nameShort !== 'Codenith' || product.applicationName !== 'codenith' || product.dataFolderName !== '.codenith') {
		throw new Error('Unexpected application identity or profile directory.');
	}
	if (product.updateUrl) { throw new Error('This portable build must not use an upstream update feed.'); }
	const out = join(app, 'out');
	const media = join(out, 'vs/workbench/contrib/codenith/electron-browser/media');
	for (const file of [
		join(root, 'Codenith.exe'), join(out, 'main.js'), join(out, 'cli.js'), join(out, 'vs/workbench/workbench.desktop.main.js'),
		join(media, 'agent.html'), join(media, 'agent.js'), join(media, 'agent.css'), join(app, 'COMPONENTS.txt')
	]) {
		const stat = statSync(file);
		if (!stat.isFile() || !stat.size) { throw new Error('Empty or invalid package file ' + file); }
	}
}

if (require.main === module) {
	verifyWindows(process.argv[2], process.argv[3], process.argv[4]);
	console.log('Verified Windows application, profile identity, release version and source revision.');
}

module.exports = { verifyWindows };
