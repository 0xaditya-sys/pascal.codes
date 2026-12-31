/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { TokenUsage } from './budgetLedger.js';
import { Translate } from '../common/codenith.js';

/** Decode only a value preview. The full response still needs JSON parsing and normal tool validation. */
function preview(buffer: string): string {
	const key = /"(?:replacement|newText|content|message)"\s*:\s*"/.exec(buffer);
	if (!key) { return ''; }
	const start = key.index + key[0].length;
	let text = '';
	for (let i = start; i < buffer.length; i++) {
		if (buffer[i] === '"') { break; }
		if (buffer[i] === '\\') {
			const n = buffer[i + 1] === 'u' ? 6 : 2;
			if (i + n > buffer.length) { break; }
			text += buffer.slice(i, i + n);
			i += n - 1;
		} else { text += buffer[i]; }
	}
	try { return (JSON.parse('"' + text + '"') as string).slice(-5000); }
	catch { return ''; }
}

export async function readStream(response: Response, signal: AbortSignal, publish: (text: string) => void, t: Translate, usage?: (tokens: TokenUsage) => void, progress?: (bytes: number) => void): Promise<string> {
	const reader = response.body?.getReader();
	const incomplete = () => Error(t("The stream ended early. No changes were applied."));
	if (!reader) { throw incomplete(); }
	const decoder = new TextDecoder();
	let bytes = 0;
	let pending = '', result = '', last = 0, finished = false, previous = '';
	const report = (force: boolean) => {
		if (!force && Date.now() - last < 55) { return; }
		last = Date.now();
		const text = preview(result);
		if (text && previous !== text) { publish(text); previous = text; }
	};
	const abort = () => { void reader.cancel().catch(() => { }); };
	signal.addEventListener('abort', abort);
	try {
		while (true) {
			signal.throwIfAborted();
			const { value, done } = await reader.read();
			signal.throwIfAborted();
			pending += decoder.decode(value, { stream: !done });
			if (pending.length > 2_000_000) { throw incomplete(); }
			const lines = pending.split(/\r?\n/);
			pending = done ? '' : lines.pop()!;
			for (const line of lines) {
				if (!line.startsWith('data:')) { continue; }
				const data = line.slice(5).trim();
				if (data === '[DONE]') { report(true); return result; }
				if (!data) { continue; }
				const event = JSON.parse(data) as { usage?: TokenUsage; error?: unknown; choices?: { delta?: { content?: string }; finish_reason?: string }[] };
				if (event.error) { throw incomplete(); }
				if (event.usage) { usage?.(event.usage); }
				const choice = event.choices?.[0];
				if (typeof choice?.delta?.content === 'string') {
					result += choice.delta.content;
					bytes += Buffer.byteLength(choice.delta.content);
					progress?.(bytes);
					if (result.length > 1_100_000) { throw incomplete(); }
					report(false);
				}
				if (choice?.finish_reason && choice.finish_reason !== 'stop') { throw incomplete(); }
				if (choice?.finish_reason === 'stop') { finished = true; }
			}
			if (done) {
				if (!finished) { throw incomplete(); }
				report(true);
				return result;
			}
		}
	} finally {
		signal.removeEventListener('abort', abort);
		abort();
	}
}
