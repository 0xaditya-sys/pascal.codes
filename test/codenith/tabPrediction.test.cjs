/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {tabPrediction} = require('../../out/vs/platform/codenith/common/tabPrediction.js');

test('Editor Tab keeps the original replacement boundary and rejects unsafe model output', () => {
	const after = 'a\r\nb';
	assert.equal(tabPrediction('new\nline', after, '', after, false), 'new\r\nline');
	assert.equal(tabPrediction('a\nb', after, '', after, false), '');
	for (const replacement of ['a\nb', 'b', null, {}, after + 'z']) {
		assert.equal(tabPrediction('new', replacement, '', after, false), '');
	}
	assert.equal(tabPrediction('new', after, '', after, true), '');
	for (const bad of [null, 9, {}, '', '   ', '<cursor>', 'a\0b', '```ts\nx\n```', 'x'.repeat(3000)]) {
		assert.equal(tabPrediction(bad, '', '', after, false), '');
	}
	assert.equal(tabPrediction('value\nreturn x', '', '', '\nreturn xy', false), 'value\nreturn x');
	assert.equal(tabPrediction('value\nreturn x', '', '', '\nreturn x\nend', false), 'value');
});

test('100 deterministic multiline cases preserve surrounding text and support an insertion-only undo', () => {
	let total = 0;
	const start = performance.now();
	for (const eol of ['\n','\r\n']) {
		for (const fast of [false,true]) {
			for (let i = 0; i < 25; i++) {
				const before = 'function f' + i + '() {' + eol + '\t';
				const after = eol + '}' + eol + '// keep ' + i;
				const original = before + after;
				const expected = 'const value = ' + i + ';' + eol + '\treturn value;';
				const reply = 'const value = ' + i + ';\n\treturn value;' + (i % 2 ? '\n}' : '');
				const insertion = tabPrediction(reply, '', before, after, fast);
				assert.equal(insertion, expected);
				const edited = before + insertion + after;
				const manual = '// concurrent note' + eol;
				const current = manual + edited;
				const offset = manual.length + before.length;
				assert.equal(current.slice(0, offset) + current.slice(offset + insertion.length), manual + original);
				total++;
			}
		}
	}
	assert.equal(total, 100);
	console.log('Tab text processing only (100 fixtures, ms)', (performance.now() - start).toFixed(2));
});
