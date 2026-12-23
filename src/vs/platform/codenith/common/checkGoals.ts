/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


// Score the allowlist. Never construct an executable command from a prompt.
export function goalScore(goal: string, command: string): number {
	const terms = new Set(goal.toLowerCase().match(/[a-z0-9]+/g));
	let score = 0;
	for (const word of command.match(/[a-z0-9]+/g) ?? []) {
		if (terms.has(word)) { score++; }
	}
	if (command.includes('coverage')) { score += terms.has('coverage') ? 10 : -2; }
	if (command.includes('test') && /\b(tests?|suite|specs?)\b/i.test(goal)) { score += 2; }
	if (command.includes('typecheck') && /\b(type|types|typescript|tsc)\b/i.test(goal)) { score += 5; }
	if (command.includes('pytest') && /\b(py|python|python3|pytest)\b/i.test(goal)) { score += 5; }
	if (command.includes('cargo') && terms.has('rust')) { score += 5; }
	if (command.includes('go ') && terms.has('golang')) { score += 5; }
	return score;
}
