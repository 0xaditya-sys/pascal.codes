/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { CancellationTokenSource } from '../out/vs/base/common/cancellation.js';
import { micros, dollars } from '../out/vs/platform/codenith/common/budget.js';
import { validRequestLimit } from '../out/vs/platform/codenith/common/codenith.js';
import { providers } from '../out/vs/platform/codenith/common/providers.js';
import { CodenithChannel } from '../out/vs/platform/codenith/electron-main/codenithChannel.js';

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			root: { type: 'string', default: '.' }, provider: { type: 'string', default: 'local' }, model: { type: 'string' }, 'compare-model': { type: 'string' },
			'budget-usd': { type: 'string' }, 'input-rate': { type: 'string' }, 'output-rate': { type: 'string' },
			'max-calls': { type: 'string', default: '12' }, plan: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' }
		}
	});
	if (values.help) {
		console.log('node scripts/codenith-ai.mjs [--root DIR] [--provider local|ollama|openai|anthropic|gemini --model ID] [--compare-model SECOND_ID] [--max-calls 1-12] [--budget-usd USD --input-rate USD_PER_M --output-rate USD_PER_M] [--plan] [--json] "question"');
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
	const compare = values['compare-model']?.trim();
	if (values['compare-model'] !== undefined && (!compare || compare === values.model?.trim() || !provider || values.plan || prompt.length > 4000)) {
		throw Error('Use --compare-model with a distinct model ID on the same provider and a read-only question of up to 4,000 characters.');
	}
	const key = provider?.env ? process.env[provider.env]?.trim() : undefined;
	if (provider?.env && !key) { throw Error('Set ' + provider.env + ' for this provider.'); }
	const root = await realpath(values.root);
	const channel = new CodenithChannel();
	const capped = values['budget-usd'] !== undefined;
	if (!capped && (values['input-rate'] !== undefined || values['output-rate'] !== undefined)) { throw Error('Specify --budget-usd with rates.'); }
	if (capped) {
		const limit = micros(values['budget-usd']);
		const input = micros(values['input-rate'] ?? '');
		const output = micros(values['output-rate'] ?? '');
		if (limit === undefined || (limit && provider?.env && (!input || !output))) {
			throw Error('Use --budget-usd and positive --input-rate and --output-rate in USD per million tokens for cloud requests.');
		}
		const rate = limit && provider?.env ? { provider: provider.id, name: values.model.trim(), input, output } : undefined;
		await channel.call('cli', 'budget', { budget: 'set', limit, rate });
		if (rate && compare) { await channel.call('cli', 'budget', { budget: 'set', limit, rate: { ...rate, name: compare } }); }
	}
	const cancellation = new CancellationTokenSource();
	const cancel = () => cancellation.cancel();
	process.once('SIGINT', cancel);
	try {
		if (compare) {
			const results = await Promise.all([values.model.trim(), compare].map(async name => {
				try {
					const turn = await channel.call('cli', 'delegate', {
						root, maxCalls, requestId: randomUUID(), prompt, history: [], attachments: [], selection: '',
						ask: true, plan: false, model: { provider: values.provider, name, key }
					}, cancellation.token);
					if (turn.edits.length) { throw Error('Read-only comparison returned edits.'); }
					return { name, answer: stripVTControlCharacters(turn.answer), usage: turn.usage, sources: turn.sources ?? [] };
				} catch (error) {
					process.exitCode = 1;
					return { name, error: stripVTControlCharacters(error.message) };
				}
			}));
			const estimatedUSD = capped ? dollars((await channel.call('cli', 'budget', { budget: 'read' })).spent) : undefined;
			console.log(values.json ? JSON.stringify({ results, estimatedUSD }) : stripVTControlCharacters(results.map(item => item.name + '\n' + (item.answer ?? item.error)).join('\n\n')));
			return;
		}
		const result = await channel.call('cli', 'task', {
			root, maxCalls, requestId: randomUUID(), prompt, history: [], attachments: [], selection: '',
			ask: !values.plan, plan: !!values.plan,
			model: { provider: values.provider, name: values.model?.trim() || 'local', key }
		}, cancellation.token);
		if (result.edits.length) { throw Error('The read-only CLI cannot accept file edits.'); }
		const answer = stripVTControlCharacters(result.answer);
		const estimatedUSD = capped ? dollars((await channel.call('cli', 'budget', { budget: 'read' })).spent) : undefined;
		console.log(values.json ? JSON.stringify({ answer, estimatedUSD, usage: result.usage ?? { used: 0, limit: maxCalls }, sources: result.sources ?? [] }) : answer);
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
