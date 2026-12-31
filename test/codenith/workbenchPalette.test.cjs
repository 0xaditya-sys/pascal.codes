/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workbenchColors } = require('../../out/vs/workbench/contrib/codenith/electron-browser/workbenchPalette.js');

test('Graphite uses neutral surfaces throughout the desktop', () => {
	const theme = workbenchColors(false);
	for (const key of ['terminal.background', 'panel.background', 'sideBar.background', 'activityBar.background',
		'titleBar.activeBackground', 'titleBar.inactiveBackground', 'menu.background', 'tab.inactiveBackground', 'statusBar.background']) {
		assert.equal(theme[key], '#141414', key);
	}
	for (const key of ['editor.background', 'editorGutter.background', 'tab.activeBackground', 'quickInput.background']) {
		assert.equal(theme[key], '#181818', key);
	}
	for (const [key, value] of Object.entries(theme)) {
		assert.match(value, /^#([0-9a-f]{2})\1\1([0-9a-f]{2})?$/i, key);
	}
});

test('Changing a palette updates all surfaces without mutating the defaults', () => {
	const custom = { background: '#101020', foreground: '#f0f0ff', accent: '#d0eeff' };
	const theme = workbenchColors(false, custom);
	assert.equal(theme['editor.background'], custom.background);
	assert.equal(theme['sideBar.background'], theme['terminal.background']);
	assert.equal(theme['button.background'], custom.accent);
	assert.equal(theme['settings.textInputBackground'], theme['input.background']);
	assert.equal(workbenchColors(false)['editor.background'], '#181818');
	assert.equal(workbenchColors(true)['editor.background'], '#ffffff');
});
