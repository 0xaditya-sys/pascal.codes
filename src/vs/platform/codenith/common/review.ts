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

function changes(before: string | null, after: string, single = false): Hunk[] {
	if (!before || (!after && !single) || before === after) { return []; }
	const a = lines(before), b = lines(after);
	// Bound work in the renderer. Large rewrites stay available as a single file diff.
	if (a.length * b.length > 1_000_000 || a.length + b.length > 8000) { return []; }
	const diff = new LcsDiff({ getElements: () => a }, { getElements: () => b }).ComputeDiff(false);
	if (diff.quitEarly || diff.changes.length < (single ? 1 : 2) || diff.changes.length > 60) { return []; }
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

export interface MergeConflict {
	line: number;
	base: string;
	current: string;
	proposed: string;
}

/** Compute both line diffs against the identical base. Leave overlapping regions for review. */
export function mergeProposal(base: string | null, current: string, proposed: string): (string | MergeConflict)[] {
	if (current === proposed || proposed === base) { return [current]; }
	if (base === current) { return [proposed]; }
	const fallback = [{ line: 1, base: base ?? '', current, proposed }];
	if (!base) { return fallback; }
	const mine = changes(base, current, true);
	const theirs = changes(base, proposed, true);
	if (!mine.length || !theirs.length) { return fallback; }
	const hunks = [...mine.map(h => ({ ...h, local: true })), ...theirs.map(h => ({ ...h, local: false }))]
		.sort((a, b) => a.start - b.start || a.end - b.end);
	const parts: (string | MergeConflict)[] = [];
	let pos = 0;
	for (let index = 0; index < hunks.length;) {
		const first = hunks[index++];
		const group = [first];
		let end = first.end;
		while (index < hunks.length) {
			const next = hunks[index];
			if (next.start >= end && !(first.start === end && next.start === end && next.end === end)) { break; }
			group.push(next);
			end = Math.max(end, next.end);
			index++;
		}
		parts.push(base.slice(pos, first.start));
		const side = (local: boolean) => {
			let cursor = first.start;
			let value = '';
			for (const change of group) {
				if (change.local !== local) { continue; }
				value += base.slice(cursor, change.start) + change.added;
				cursor = change.end;
			}
			return value + base.slice(cursor, end);
		};
		const left = side(true), right = side(false), original = base.slice(first.start, end);
		if (left === right || right === original) { parts.push(left); }
		else if (left === original) { parts.push(right); }
		else { parts.push({ line: first.line, base: original, current: left, proposed: right }); }
		pos = end;
	}
	parts.push(base.slice(pos));
	return parts;
}

/** Webviews supply choices only. Reconstruct the candidate from the original proposal. */
export class EditReview {
	private readonly hunks: Hunk[];
	private readonly omitted = new Set<number>();
	private revision: number;

	constructor(private readonly edit: Edit, version = 0) {
		this.revision = version;
		this.hunks = changes(edit.before, edit.after);
		// Existing multi-hunk reviews retain their persisted hunk indices.
		// For a single adjacent rewrite, allow choosing corresponding lines.
		if (!this.hunks.length && edit.before && edit.after) {
			const [hunk] = changes(edit.before, edit.after, true);
			if (hunk) {
				const removed = lines(hunk.removed), added = lines(hunk.added);
				if (removed.length > 1 && removed.length <= 60 && removed.length === added.length) {
					let start = hunk.start;
					this.hunks = removed.map((text, i) => {
						const end = start + text.length;
						const part = { start, end, removed: text, added: added[i], line: hunk.line + i };
						start = end;
						return part;
					});
				}
			}
		}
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

export function nextPending(edits: Edit[], previous: Edit | undefined, direction: 1 | -1 = 1): Edit | undefined {
	const last = previous ? edits.indexOf(previous) : -1;
	const index = last < 0 && direction === -1 ? 0 : last;
	for (let n = 1; n <= edits.length; n++) {
		const edit = edits[(index + direction * n + edits.length) % edits.length];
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

/** Positions are in the modified document, including line shifts from earlier changes. */
export function reviewStops(before: string | null, after: string): number[] {
	const hunks = changes(before, after, true);
	if (!hunks.length) { return [1]; }
	const count = 1 + (after.match(/\n/g)?.length ?? 0);
	let shift = 0;
	return hunks.map(hunk => {
		const line = Math.min(count, hunk.line + shift);
		shift += lines(hunk.added).length - lines(hunk.removed).length;
		return line;
	});
}

/** Reverse only disjoint, saved changes. Never guess how to undo overlapping edits. */
export function undoCandidate(edit: Edit, current: string): string | undefined {
	if (edit.state !== 'applied' || edit.before === null || !edit.after || current === edit.before) { return; }
	if (current === edit.after) { return edit.before; }
	const parts = mergeProposal(edit.after, current, edit.before);
	if (parts.some(part => typeof part !== 'string')) { return; }
	const result = parts.join('');
	return result === current ? undefined : result;
}

/** Return the complete changed ranges, falling back to both whole texts for large rewrites. */
export function reviewRanges(before: string | null, after: string) {
	if (before === after) { return []; }
	const hunks = changes(before, after, true);
	if (!hunks.length) { return [{ line: 1, modified: 1, removed: before ?? '', added: after }]; }
	let shift = 0;
	return hunks.map(({ line, removed, added }) => {
		const modified = line + shift;
		shift += lines(added).length - lines(removed).length;
		return { line, modified, removed, added };
	});
}
