/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

// Match @vscode/policy-watcher's Software\\Policies\\Microsoft\\<product> registry path.
const watcher = require('@vscodium/policy-watcher');
exports.createWatcher = (productName, policies, onDidChange) =>
	watcher.createWatcher('Microsoft', productName, policies, onDidChange);
