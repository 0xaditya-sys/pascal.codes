/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { LcsDiff } from '../../../base/common/diff/diff.js';
import { Edit } from './codenith.js';

interface Hunk {
	readonly start: number;
	readonly end: number;
	readonly line: number;
	readonly removed: string;
	readonly added: string;
}

/** Retain each line terminator, including the absence of a final newline. */
function lines(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function changes(before: string | null, after: string): Hunk[] {
	if (!before || !after || before === after) { return []; }
	const a = lines(before), b = lines(after);
	// Bound work in the renderer. Large rewrites stay available as a single file diff.
	if (a.length * b.length > 1_000_000 || a.length + b.length > 8000) { return []; }
	const diff = new LcsDiff({ getElements: () => a }, { getElements: () => b }).ComputeDiff(false);
	if (diff.quitEarly || diff.changes.length < 2 || diff.changes.length > 60) { return []; }
	const offsets = [0];
	for (const line of a) { offsets.push(offsets[offsets.length - 1] + line.length); }
	return diff.changes.map(c => {
		const start = offsets[c.originalStart], end = offsets[c.originalStart + c.originalLength];
		return {
			start, end, line: c.originalStart + 1, removed: before.slice(start, end),
			added: b.slice(c.modifiedStart, c.modifiedStart + c.modifiedLength).join('')
		};
	});
}

/** Webviews supply choices only. Reconstruct the candidate from the original proposal. */
export class EditReview {
	private readonly hunks: Hunk[];
	private readonly omitted = new Set<number>();
	private revision = 0;

	constructor(private readonly edit: Edit) {
		this.hunks = changes(edit.before, edit.after);
	}

	get version(): number { return this.revision; }
	get excludedHunks(): number[] { return [...this.omitted]; }

	choose(index: number, include: boolean): void {
		if (!Number.isInteger(index) || !this.hunks[index] || typeof include !== 'boolean') { return; }
		if (include) { this.omitted.delete(index); } else { this.omitted.add(index); }
		this.revision++;
	}

	preview() {
		return this.hunks.map(({ line, removed, added }, i) => ({
			line, removed: removed.slice(0, 160), added: added.slice(0, 160), chosen: !this.omitted.has(i)
		}));
	}

	candidate(): string {
		const before = this.edit.before;
		if (before === null || !this.omitted.size) { return this.edit.after; }
		let pos = 0;
		let result = '';
		for (const [i, hunk] of this.hunks.entries()) {
			if (this.omitted.has(i)) { continue; }
			result += before.slice(pos, hunk.start) + hunk.added;
			pos = hunk.end;
		}
		return result + before.slice(pos);
	}
}

export function nextPending(edits: Edit[], previous: Edit | undefined): Edit | undefined {
	const index = previous ? edits.indexOf(previous) : -1;
	for (let n = 1; n <= edits.length; n++) {
		const edit = edits[(index + n) % edits.length];
		if (edit.state === 'pending') { return edit; }
	}
	return undefined;
}

/** Keep unchanged text outside the editor operation, including adjacent CRLF and surrogate pairs. */
export function replacementRange(before: string, after: string): { start: number; end: number; text: string } {
	let start = 0;
	const limit = Math.min(before.length, after.length);
	while (start < limit && before[start] === after[start]) { start++; }
	const splitPair = (offset: number) => offset > 0 && /[\r\uD800-\uDBFF]/.test(before[offset - 1]);
	if (splitPair(start)) { start--; }
	let end = before.length, tail = after.length;
	while (end > start && tail > start && before[end - 1] === after[tail - 1]) { end--; tail--; }
	if (end < before.length && splitPair(end)) { end++; tail++; }
	return { start, end, text: after.slice(start, tail) };
}
