/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


export interface Rename { from: string; to: string }
export interface Destination { path: string; line: number; column: number; original: string; score: number }

const identifier = /^[a-zA-Z_$][\w$]{1,79}$/;
export function changedIdentifier(oldLine: string, newLine: string): Rename | undefined {
	if (oldLine === newLine || Math.max(oldLine.length, newLine.length) > 2000) { return; }
	const old = oldLine.split(/([\w$]+)/), next = newLine.split(/([\w$]+)/);
	if (old.length !== next.length) { return; }
	const i = old.findIndex((word, index) => word !== next[index]);
	if (i < 0 || !identifier.test(old[i]) || !identifier.test(next[i]) || old.slice(i + 1).join('') !== next.slice(i + 1).join('')) { return; }
	return { from: old[i], to: next[i] };
}

// Monaco can emit deletion, composition and insertion events for one replacement.
// Keep the original line through these intermediate states, including a one-letter token.
export class RenameTracker {
	private baseline?: { line: number; text: string; last: string; when: number };

	clear(): void { this.baseline = undefined; }

	update(line: number, before: string, after: string, when: number): Rename | undefined {
		const prior = this.baseline;
		const linked = prior && prior.line === line && prior.last === before && when >= prior.when && when - prior.when < 2500;
		let text = linked ? prior.text : before;
		if (Math.max(before.length, after.length) > 2000) { this.clear(); return; }
		let change = changedIdentifier(text, after);
		if (!change && text !== before && after !== text) {
			const direct = changedIdentifier(before, after);
			if (direct && !text.includes(direct.from)) {
				// Do not turn a partial token from composition into a project-wide rename.
				change = undefined;
			} else if (direct) {
				change = direct;
				text = before;
			}
		}
		this.baseline = after === text ? undefined : { line, text, last: after, when };
		return change;
	}
}

// Local, deterministic candidates. Never execute a workspace expression or apply a match silently.
export function destinations(change: Rename, path: string, text: string, origin: string, near: number): Destination[] {
	const { from, to } = change;
	if (!identifier.test(from) || !identifier.test(to) || !text.includes(from) || from === to) { return []; }
	const out: Destination[] = [];
	const lines = text.split(/\r?\n/);
	const imports = path !== origin && text.includes(origin.split('/').pop()!.split('.')[0]);
	for (let i = 0; i < lines.length && out.length < 32; i++) {
		const original = lines[i];
		if (original.length > 2000 || /^\s*(?:\/\/|#|\/\*|\*)/.test(original)) { continue; }
		for (let j = original.indexOf(from); j >= 0 && out.length < 32; j = original.indexOf(from, j + from.length)) {
			const tail = original.slice(j + from.length);
			if (/[\w$]/.test(original[j - 1] ?? '') || /^[\w$]/.test(tail)) { continue; }
			const score = (/^\s*\(/.test(tail) ? 100 : 0) + (imports ? 30 : 0) +
				(path === origin ? 25 / (1 + Math.abs(i + 1 - near)) : 0) + (/\b(?:test|spec)\b/i.test(path) ? 5 : 0);
			out.push({ path, line: i + 1, column: j + 1, original, score });
		}
	}
	return out;
}

export function byRelevance(a: Destination, b: Destination): number {
	return b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column;
}

export function rewritePrefix(prefix: unknown, before: string, fast: boolean): prefix is string {
	return typeof prefix === 'string' && prefix.length <= 500 && !/[\r\n\0]/.test(prefix) && before.endsWith(prefix) && (!fast || !prefix);
}
