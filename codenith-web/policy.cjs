// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
'use strict';
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

// The offline ZIP contains one HTML file. Permit only its audited script and stylesheet.
function withPolicy(html) {
	const hash = tag => {
		const blocks = [...html.matchAll(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'gi'))];
		if (blocks.length !== 1) { throw Error('Expected one inline ' + tag); }
		const source = blocks[0][1].replace(/\r\n?/g, '\n');
		return "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";
	};
	const meta = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/g;
	if (html.match(meta)?.length !== 1) { throw Error('Expected one Web policy'); }
	const policy = "default-src 'none'; style-src " + hash('style') + "; script-src " + hash('script') + "; base-uri 'none'; form-action 'none'";
	return html.replace(meta, '<meta http-equiv="Content-Security-Policy" content="' + policy + '">');
}
if (require.main === module) {
	const path = join(__dirname, 'index.html');
	const html = readFileSync(path, 'utf8');
	const updated = withPolicy(html);
	if (process.argv.includes('--write')) { writeFileSync(path, updated); }
	else if (html !== updated) { throw Error('Review Web changes before running node codenith-web/policy.cjs --write'); }
}
module.exports = { withPolicy };
