/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { CancellationTokenSource } from '../out/vs/base/common/cancellation.js';
import { validRequestLimit } from '../out/vs/platform/codenith/common/codenith.js';
import { providers } from '../out/vs/platform/codenith/common/providers.js';
import { CodenithChannel } from '../out/vs/platform/codenith/electron-main/codenithChannel.js';

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			root: { type: 'string', default: '.' }, provider: { type: 'string', default: 'local' }, model: { type: 'string' },
			'max-calls': { type: 'string', default: '12' }, plan: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' }
		}
	});
	if (values.help) {
		console.log('node scripts/codenith-ai.mjs [--root DIR] [--provider local|ollama|openai|anthropic|gemini --model ID] [--max-calls 1-12] [--plan] [--json] "question"');
		console.log('Read only. A cloud provider receives your question and project context. Use a trusted folder.');
		return;
	}
	const maxCalls = Number(values['max-calls']);
	if (!validRequestLimit(maxCalls)) { throw Error('Use --max-calls with a whole number from 1 to 12.'); }
	const prompt = positionals.join(' ').trim();
	if (!prompt || prompt.length > 16000) { throw Error('Supply a question of 1 to 16,000 characters.'); }
	const provider = providers.find(item => item.id === values.provider);
	if (!provider && values.provider !== 'local') { throw Error('Unknown provider. See --help.'); }
	if (provider && !values.model?.trim()) { throw Error('Specify --model with the selected provider.'); }
	if (!provider && /^\/embed\s/i.test(prompt)) { throw Error('Select Ollama explicitly to request local embeddings.'); }
	const key = provider?.env ? process.env[provider.env]?.trim() : undefined;
	if (provider?.env && !key) { throw Error('Set ' + provider.env + ' for this provider.'); }
	const root = await realpath(values.root);
	const channel = new CodenithChannel();
	const cancellation = new CancellationTokenSource();
	const cancel = () => cancellation.cancel();
	process.once('SIGINT', cancel);
	try {
		const result = await channel.call('cli', 'task', {
			root, maxCalls, requestId: randomUUID(), prompt, history: [], attachments: [], selection: '',
			ask: !values.plan, plan: !!values.plan,
			model: { provider: values.provider, name: values.model?.trim() || 'local', key }
		}, cancellation.token);
		if (result.edits.length) { throw Error('The read-only CLI cannot accept file edits.'); }
		const answer = stripVTControlCharacters(result.answer);
		console.log(values.json ? JSON.stringify({ answer, usage: result.usage ?? { used: 0, limit: maxCalls }, sources: result.sources ?? [] }) : answer);
	} finally {
		process.off('SIGINT', cancel);
		cancellation.dispose();
		channel.dispose();
	}
}

main().catch(error => {
	console.error(stripVTControlCharacters(error.message));
	process.exitCode = 1;
});
