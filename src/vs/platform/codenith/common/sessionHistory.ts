/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { AgentMode, allowed, Edit, Session, Turn, validRequestLimit } from './codenith.js';
import { EditReview } from './review.js';

interface SavedEdit extends Edit {
	omitted?: number[];
}

interface History {
	background?: ReadonlySet<Session>;
	threads: Session[];
	root: string;
	current?: Session;
	mode: AgentMode;
}

const maxThreads = 40;
const maxTurns = 14;
const maxCheckpointBytes = 4 * 1024 * 1024;

function isMode(mode: unknown): mode is AgentMode {
	return mode === 'agent' || mode === 'ask' || mode === 'debug' || mode === 'plan';
}

/** Store only resumable conversation data. Never serialize credentials, command output or tool permissions. */
export function saveSessions(history: History, reviews: WeakMap<Edit, EditReview>, running: Session | undefined, interrupted: string): string {
	const { current, mode, root } = history;
	const sessions = history.threads.slice(0, maxThreads);
	// A newly selected session may not have reached the thread list yet.
	if (current && !sessions.includes(current)) {
		sessions.unshift(current);
		if (sessions.length > maxThreads) { sessions.pop(); }
	}
	const edits = new Map<Edit, SavedEdit>();
	const unfinishedTurn = (session: Session, turn: Turn) => (running === session || history.background?.has(session)) && turn === session.turns.at(-1);
	const proposals = (session: Session, turn: Turn) => unfinishedTurn(session, turn) ? turn.journal ?? [] : turn.edits;
	let remaining = maxCheckpointBytes;
	const encoder = new TextEncoder();
	// Reserve space for pending reviews first. Never truncate either side of a diff.
	for (const state of ['pending', 'applied'] as const) {
		for (const session of sessions) {
			for (const turn of session.turns.slice(-maxTurns).reverse()) {
				for (const edit of proposals(session, turn)) {
					if (edit.state !== state) { continue; }
					const { path, before, after } = edit;
					const size = encoder.encode(before ?? '').length + encoder.encode(after).length;
					if (size > remaining) { continue; }
					remaining -= size;
					edits.set(edit, { path, before, after, state, omitted: state === 'pending' ? reviews.get(edit)?.excludedHunks : undefined });
				}
			}
		}
	}

	const threads = sessions.map(session => ({
		id: session.id, parentId: session.parentId, root: session.root, title: session.title, when: session.when,
		turns: session.turns.slice(-maxTurns).map(turn => {
			const unfinished = unfinishedTurn(session, turn);
			const entries = proposals(session, turn);
			const recoverable = unfinished && !!turn.journal;
			return {
				interrupted: recoverable || turn.interrupted || undefined,
				sources: turn.sources?.filter(s => allowed(s.path)).slice(0, 80).map(s => ({ path: s.path, line: s.line })),
				checkpoint: turn.checkpoint, workerOutcome: turn.workerOutcome, comparison: turn.comparison, usage: turn.usage, meter: turn.meter, mode: turn.mode, prompt: turn.prompt.slice(0, 16000), answer: unfinished ? '' : turn.answer.slice(0, 12000),
				steps: unfinished ? [...(recoverable ? turn.steps.slice(-12).map(s => s.slice(0, 240)) : []), interrupted] : turn.steps.slice(-24).map(step => step.slice(0, 512)),
				edits: entries.flatMap(edit => edits.get(edit) ?? []),
				expired: turn.expired || entries.some(edit => (edit.state === 'applied' || edit.state === 'pending') && !edits.has(edit))
			};
		})
	}));
	return JSON.stringify({ version: 3, root, active: current?.id, mode, threads });
}

/** Rebuild pending choices against the original diff. An invalid selection must never become "accept all". */
function recoverEdit(saved: SavedEdit, reviews: WeakMap<Edit, EditReview>): Edit | undefined {
	if (!saved || !allowed(saved.path) || (saved.state !== 'pending' && saved.state !== 'applied')) { return; }
	const { before, after, state, path, omitted } = saved;
	if (before !== null && (typeof before !== 'string' || before.length > 262144 || before.includes('\0'))) { return; }
	if (typeof after !== 'string' || after.length > 262144 || after.includes('\0') || before === after) { return; }
	const edit = { path, before, after, state };
	if (omitted !== undefined) {
		if (state !== 'pending' || !Array.isArray(omitted) || omitted.length > 60) { return; }
		const review = new EditReview(edit);
		const count = review.preview().length;
		for (const index of omitted) {
			if (!Number.isInteger(index) || index < 0 || index >= count) { return; }
			review.choose(index, false);
		}
		reviews.set(edit, review);
	}
	return edit;
}

/** Read the old text-only array or a versioned snapshot, bound to the folders currently open. */
export function loadSessions(raw: string | undefined, roots: string[], reviews: WeakMap<Edit, EditReview>): History {
	const history: History = { threads: [], root: roots[0] ?? '', mode: 'agent' };
	if (!raw) { return history; }
	let data: { version: number; root: string; active?: string; mode: AgentMode; threads: Session[] };
	try {
		const parsed = JSON.parse(raw);
		data = Array.isArray(parsed) ? { version: 2, threads: parsed } : parsed;
	} catch { return history; }
	if (!data || (data.version !== 2 && data.version !== 3) || !Array.isArray(data.threads)) { return history; }
	if (roots.includes(data.root)) {
		history.root = data.root;
		if (isMode(data.mode)) { history.mode = data.mode; }
	}
	for (const saved of data.threads.slice(0, maxThreads)) {
		if (!saved || !roots.includes(saved.root) || typeof saved.id !== 'string' || !saved.id || typeof saved.title !== 'string'
			|| !Number.isFinite(saved.when) || !Array.isArray(saved.turns) || history.threads.some(item => item.id === saved.id)) { continue; }
		const turns: Turn[] = [];
		for (const turn of saved.turns.slice(-maxTurns)) {
			if (!turn || typeof turn.prompt !== 'string' || typeof turn.answer !== 'string' || !Array.isArray(turn.steps)) { continue; }
			const edits: Edit[] = [];
			let expired = turn.expired === true;
			if (data.version === 3 && turn.mode === 'agent' && Array.isArray(turn.edits)) {
				for (const entry of turn.edits) {
					const edit = recoverEdit(entry, reviews);
					if (edit && !edits.some(item => item.path === edit.path)) { edits.push(edit); }
					else { expired = true; }
				}
			}
			turns.push({
				interrupted: turn.interrupted === true || undefined,
				sources: Array.isArray(turn.sources) ? turn.sources.filter(s => s && allowed(s.path) && Number.isSafeInteger(s.line) && s.line > 0).slice(0, 80).map(s => ({ path: s.path, line: s.line })) : undefined,
				checkpoint: typeof turn.checkpoint === 'string' ? turn.checkpoint.trim().slice(0, 80) || undefined : undefined,
				workerOutcome: turn.workerOutcome === 'completed' || turn.workerOutcome === 'failed' || turn.workerOutcome === 'stopped' ? turn.workerOutcome : undefined,
				comparison: Array.isArray(turn.comparison) && turn.comparison.length === 2 &&
					turn.comparison.every((id: string) => typeof id === 'string' && id.length <= 100) ? turn.comparison : undefined,
				meter: turn.meter && Number.isSafeInteger(turn.meter.input) && turn.meter.input >= 0 && Number.isSafeInteger(turn.meter.output) && turn.meter.output >= 0
					? { input: turn.meter.input, output: turn.meter.output, estimated: turn.meter.estimated !== false,
						micros: Number.isSafeInteger(turn.meter.micros) && turn.meter.micros! >= 0 ? turn.meter.micros : undefined } : undefined,
				usage: turn.usage && validRequestLimit(turn.usage.limit) && Number.isInteger(turn.usage.used) && turn.usage.used >= 0 && turn.usage.used <= turn.usage.limit
					? { used: turn.usage.used, limit: turn.usage.limit } : undefined,
				prompt: turn.prompt, answer: turn.answer, steps: turn.steps.filter(step => typeof step === 'string'),
				mode: isMode(turn.mode) ? turn.mode : undefined, edits, expired
			});
		}
		const session = { id: saved.id, parentId: typeof saved.parentId === 'string' ? saved.parentId : undefined, root: saved.root, when: saved.when, title: saved.title, turns };
		history.threads.push(session);
		if (session.id === data.active && session.root === data.root) { history.current = session; }
	}
	return history;
}

/** Restore a conversation branch without duplicating approvals, logs or file operations. */
export function checkpointBranch(session: Session, index: number, id: string, when: number): Session | undefined {
	const title = session.turns[index]?.checkpoint;
	if (!Number.isInteger(index) || !title) { return undefined; }
	const turns = session.turns.slice(Math.max(0, index + 1 - maxTurns), index + 1)
		.map(({ prompt, answer, mode, sources }) => ({ prompt, answer, mode, sources, steps: [], edits: [] }));
	return { id, root: session.root, when, title, turns };
}
