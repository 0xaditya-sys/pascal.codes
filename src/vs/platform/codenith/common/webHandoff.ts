/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Turn } from './codenith.js';

/** Only conversation text crosses this boundary. Never serialize session, model or tool objects. */
export function webHandoff(turns: readonly Turn[]): string | undefined {
	const messages = turns.filter(turn => !turn.check && turn.prompt.trim() && turn.answer.trim())
		.slice(-6).map(turn => ({ prompt: turn.prompt.slice(0, 16000), answer: turn.answer.slice(0, 12000) }));
	if (!messages.length) { return; }
	return JSON.stringify({ format: 'codenith.thread.v1', messages });
}
