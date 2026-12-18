/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { copyFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

/** Adapt only the prebuilt runtime used by the desktop preview. Run before signing. */
function preparePolicyWatcher(app) {
	const modules = join(app, 'node_modules');
	const target = join(modules, '@vscode', 'policy-watcher');
	const manifest = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	const bundled = manifest(target);
	if (bundled.name === '@vscode/policy-watcher') {
		return;
	}
	const compatible = pkg => pkg.name === '@vscodium/policy-watcher' && pkg.version === '1.3.2-252465';
	if (!compatible(bundled) || !compatible(manifest(join(modules, '@vscodium', 'policy-watcher')))) {
		throw new Error('Unrecognized policy watcher. Verify the native interface before packaging.');
	}
	copyFileSync(join(__dirname, 'policy-watcher.cjs'), join(target, 'index.js'));
}

if (require.main === module) {
	if (!process.argv[2]) { throw new Error('Expected the staged resources/app directory.'); }
	preparePolicyWatcher(process.argv[2]);
}

module.exports = { preparePolicyWatcher };
