/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Model, Provider } from './codenith.js';

/** Profiles never contain secrets. The original OpenAI secret name stays compatible with 0.6. */
export const providers = [
	{ id: 'openai', label: 'OpenAI', example: 'gpt-5-mini', secret: 'codenith.openai', env: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1/chat/completions' },
	{ id: 'anthropic', label: 'Anthropic Claude', example: 'claude-opus-5-5', secret: 'codenith.anthropic', env: 'ANTHROPIC_API_KEY', url: 'https://api.anthropic.com/v1/chat/completions' },
	{ id: 'gemini', label: 'Google Gemini', example: 'gemini-helium', secret: 'codenith.gemini', env: 'GEMINI_API_KEY', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
	{ id: 'ollama', label: 'Ollama', example: 'qwen2.5-coder:7b', secret: undefined, env: undefined, url: 'http://127.0.0.1:11434/v1/chat/completions' }
] as const;

export function providerInfo(id: Provider) {
	return providers.find(provider => provider.id === id);
}

/** Resolve the selected key at dispatch. Never reuse a key from stored model metadata. */
export async function withCredentials(model: Model, read: (key: string) => Promise<string | undefined>): Promise<Model> {
	const { name, provider } = model;
	const secret = providerInfo(provider)?.secret;
	return { provider, name, key: secret ? await read(secret) : undefined };
}
