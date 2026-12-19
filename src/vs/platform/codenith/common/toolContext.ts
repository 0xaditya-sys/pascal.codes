/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { CancellationToken } from '../../../base/common/cancellation.js';
import { ContextItem } from './codenith.js';
import { t } from './labels.js';

export interface ToolReview {
	readonly name: string;
	readonly current: () => boolean;
	readonly confirmCall: (argumentsText: string) => Promise<boolean>;
	readonly invoke: (args: Record<string, unknown>, token: CancellationToken) => Promise<{
		isError?: boolean;
		content: readonly { type: string; text?: string }[];
	}>;
	readonly confirmAttachment: (text: string) => Promise<boolean>;
}

/** Only permit explicit, bounded JSON objects. Never interpolate a project file or model response. */
export function toolArguments(input: string): Record<string, unknown> | undefined {
	if (input.length > 4000) { return; }
	try {
		const value = JSON.parse(input, (key, item) => {
			if (key === '__proto__' || key === 'constructor' || key === 'prototype' || (typeof item === 'number' && !Number.isFinite(item))) {
				throw Error();
			}
			return item;
		});
		if (value && typeof value === 'object' && !Array.isArray(value)) { return value; }
		return;
	} catch {
		return;
	}
}

/** Keep permission to call a server separate from permission to attach its returned text. */
export async function reviewTool(input: string, review: ToolReview, token: CancellationToken): Promise<ContextItem | undefined> {
	const args = toolArguments(input);
	if (!args) { throw Error(t("Enter a JSON object of up to 4,000 characters.")); }
	const active = () => !token.isCancellationRequested && review.current();
	if (!active() || !(await review.confirmCall(JSON.stringify(args))) || !active()) { return; }
	const result = await review.invoke(args, token);
	if (!active()) { return; }
	if (result.isError) { throw Error(t("The MCP tool reported an error. No result was attached.")); }
	const parts: string[] = [];
	let length = 0;
	for (const part of result.content) {
		if (part.type !== 'text' || typeof part.text !== 'string' || !part.text.trim()) { continue; }
		const value = part.text.slice(0, 4000 - length);
		parts.push(value);
		length += value.length + 1;
		if (length >= 4000) { break; }
	}
	const text = parts.join('\n');
	if (!text) { throw Error(t("This tool returned no text to attach.")); }
	if (!(await review.confirmAttachment(text)) || !active()) { return; }
	return { kind: 'mcp', name: review.name, text };
}
