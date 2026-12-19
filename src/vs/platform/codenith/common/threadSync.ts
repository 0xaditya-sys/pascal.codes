/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { allowed, Edit, Session, Turn } from './codenith.js';

export type ReviewVote = 'approve' | 'reject';
export interface SharedEdit extends Edit { vote?: ReviewVote }
export interface SharedTurn {
	mode: string;
	prompt: string;
	answer: string;
	edits: SharedEdit[];
}
export interface SharedThread {
	title: string;
	draft: string;
	plan: string;
	turns: SharedTurn[];
}
export interface CloudPoint { id: string; rev: number; label: string; title: string; modified: number; doc?: SharedThread }
export interface SyncRequest { relay: 'open' | 'stop' | 'call'; origin?: string; body?: Record<string, unknown> }

export function threadSnapshot(session: Session, draft: string, plan: string, votes: WeakMap<Edit, ReviewVote>): SharedThread {
	const turns = session.turns.filter(turn => !turn.check).slice(-14).map(turn => ({
		mode: turn.mode ?? 'agent', prompt: turn.prompt, answer: turn.answer,
		edits: turn.edits.map(edit => ({
			path: edit.path, before: edit.before, after: edit.after, state: edit.state,
			vote: edit.state === 'pending' ? votes.get(edit) : undefined
		}))
	}));
	return validateShared({ title: session.title, draft, plan, turns });
}

export function validateShared(doc: SharedThread): SharedThread {
	function field(text: string, max: number): string {
		if (typeof text !== 'string' || text.length > max || text.includes('\0')) { throw Error('Invalid or oversized sync data.'); }
		return text;
	}
	if (!Array.isArray(doc?.turns) || doc.turns.length > 14) { throw Error('Invalid thread history.'); }
	const turns = doc.turns.map(turn => {
		if (!Array.isArray(turn.edits) || turn.edits.length > 100 || !['plan', 'agent', 'debug', 'ask'].includes(turn.mode)) { throw Error('Invalid turn.'); }
		const edits = turn.edits.map(edit => {
			if (!allowed(edit.path) || !['pending', 'applied', 'restored', 'rejected'].includes(edit.state)) { throw Error('Invalid edit.'); }
			return {
				path: edit.path, before: edit.before === null ? null : field(edit.before, 262144),
				after: field(edit.after, 262144), state: edit.state,
				vote: edit.state === 'pending' && (edit.vote === 'approve' || edit.vote === 'reject') ? edit.vote : undefined
			};
		});
		return { mode: turn.mode, prompt: field(turn.prompt, 32000), answer: field(turn.answer, 128000), edits };
	});
	const clean = { title: field(doc.title, 512), draft: field(doc.draft, 16000), plan: field(doc.plan, 32000), turns };
	if (new TextEncoder().encode(JSON.stringify(clean)).length > 900000) { throw Error('Thread exceeds 900 KB. Shorten the thread before syncing.'); }
	return clean;
}

// Remote status is history, never permission to execute, restore a file or invoke a tool.
export function restoredTurns(doc: SharedThread, votes: WeakMap<Edit, ReviewVote>): Turn[] {
	return validateShared(doc).turns.map(turn => {
		for (const edit of turn.edits) {
			if (edit.vote) { votes.set(edit, edit.vote); }
			if (edit.state === 'applied') { edit.state = 'restored'; }
		}
		return { ...turn, mode: turn.mode as Turn['mode'], steps: [] };
	});
}

export function syncDirection(changed: boolean, previous: number, latest: number): 'upload' | 'download' | 'conflict' | 'idle' {
	if (latest !== previous) { return changed ? 'conflict' : 'download'; }
	return changed ? 'upload' : 'idle';
}
