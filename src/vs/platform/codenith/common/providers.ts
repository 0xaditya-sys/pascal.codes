/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Model, ModelOptions, Provider } from './codenith.js';

/** Profiles never contain secrets. The original OpenAI secret name stays compatible with 0.6. */
export const providers = [
	{ id: 'openai', label: 'OpenAI', example: 'gpt-5-mini', secret: 'codenith.openai', env: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1/chat/completions' },
	{ id: 'anthropic', label: 'Anthropic Claude', example: 'claude-opus-5-5', secret: 'codenith.anthropic', env: 'ANTHROPIC_API_KEY', url: 'https://api.anthropic.com/v1/chat/completions' },
	{ id: 'gemini', label: 'Google Gemini', example: 'gemini-helium', secret: 'codenith.gemini', env: 'GEMINI_API_KEY', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
	{ id: 'ollama', label: 'Ollama', example: 'qwen2.5-coder:7b', secret: undefined, env: undefined, url: 'http://127.0.0.1:11434/v1/chat/completions' }
] as const;

/** A custom URL always identifies one concrete, user-confirmed chat endpoint. */
export function chatEndpoint(raw?: string): string | undefined {
	if (!raw || raw.length > 512 || /[\s\\?#@]/.test(raw)) { return; }
	try {
		const url = new URL(raw);
		if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) { return; }
		if (url.username || url.password || !url.pathname.endsWith('/chat/completions')) { return; }
		return url.href;
	} catch { return; }
}

export function modelOptions(value?: ModelOptions): ModelOptions {
	const context = value?.context;
	const effort = value?.effort;
	const specialty = value?.specialty;
	return {
		context: context && Number.isInteger(context) && context >= 2048 && context <= 2000000 ? context : undefined,
		effort: effort === 'low' || effort === 'medium' || effort === 'high' ? effort : undefined,
		specialty: specialty === 'speed' || specialty === 'quality' ? specialty : undefined,
		textOnly: value?.textOnly === true
	};
}

export function providerInfo(id: Provider) {
	if (id === 'custom') { return { id, label: 'Custom', secret: 'codenith.custom', url: '' } as const; }
	return providers.find(provider => provider.id === id);
}

/** Resolve the selected key at dispatch. Never reuse a key from stored model metadata. */
export async function withCredentials(model: Model, read: (key: string) => Promise<string | undefined>): Promise<Model> {
	const { name, provider } = model;
	if (provider === 'custom') {
		const endpoint = chatEndpoint(model.endpoint);
		return { provider, name, endpoint, key: endpoint ? await read('codenith.custom.' + endpoint) : undefined };
	}
	const secret = providerInfo(provider)?.secret;
	return { provider, name, key: secret ? await read(secret) : undefined };
}
