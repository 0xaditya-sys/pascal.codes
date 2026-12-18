/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


'use strict';

const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const vscode = require('vscode');

async function until(condition, message) {
	for (let i = 0; i < 100; i++) {
		if (condition()) { return; }
		await wait(100);
	}
	assert.fail(message);
}

exports.run = async function () {
	const extension = vscode.extensions.getExtension('codenith.agent');
	assert.ok(extension);
	await extension.activate();
	const commands = await vscode.commands.getCommands(true);
	for (const name of ['toggle', 'newThread', 'ask', 'configure', 'complete']) {
		assert.ok(commands.includes('codenith.' + name));
	}
	const doc = await vscode.workspace.openTextDocument({ content: 'const sum = 4 + 5;', language: 'javascript' });
	const editor = await vscode.window.showTextDocument(doc, { preview: false });
	editor.selection = new vscode.Selection(0, 6, 0, 9);
	const active = () => vscode.window.tabGroups.activeTabGroup.activeTab;
	await vscode.commands.executeCommand('codenith.newThread');
	await until(() => active()?.input instanceof vscode.TabInputWebview && active()?.label === 'Codenith Agent', 'Expected an agent panel');
	await vscode.commands.executeCommand('codenith.toggle');
	await until(() => vscode.window.activeTextEditor?.document === doc, 'Expected the original editor');
	assert.equal(doc.getText(vscode.window.activeTextEditor.selection), 'sum');
	assert.equal(doc.getText(), 'const sum = 4 + 5;');
	await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
	console.log('Passed Codenith editor round trip');
};
