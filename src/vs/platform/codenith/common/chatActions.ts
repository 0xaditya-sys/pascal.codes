// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import type { Session } from './codenith.js';

export function chatTitle(input: string): string {
	return input.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, 100);
}

/** Copy conversation context only. Decisions, edits, command output and tool grants stay with the original. */
export function forkChat(original: Session, index: number, id: string, when: number): Session | undefined {
	if (!Number.isInteger(index) || index < 0 || index >= original.turns.length) { return undefined; }
	return {
		id, root: original.root, when, title: chatTitle('Fork · ' + original.title),
		turns: original.turns.slice(0, index + 1).map(({ prompt, answer, mode, sources }) =>
			({ prompt, answer, mode, sources: sources?.map(source => ({ ...source })), steps: [], edits: [] }))
	};
}

export function chatMarkdown(session: Session): string {
	const lines = ['# ' + chatTitle(session.title)];
	for (const turn of session.turns) {
		lines.push('## You', turn.prompt, '## Codenith', turn.answer);
		if (turn.sources?.length) {
			lines.push('### Sources', turn.sources.map(s => '- ' + s.path + (s.image ? '' : '#' + s.line)).join('\n'));
		}
	}
	return lines.join('\n\n') + '\n';
}

export interface ChatMatch {
	label: string;
	description: string;
	detail: string;
	alwaysShow: true;
	id: string;
	index: number;
}

/** Search only on demand. The renderer receives the selected conversation, never the entire archive. */
export function chatMatches(sessions: Session[], input: string, limit = 80): ChatMatch[] {
	const query = input.trim().toLowerCase();
	const results: ChatMatch[] = [];
	for (const session of sessions) {
		const titleMatch = session.title.toLowerCase().includes(query);
		let matched = false;
		for (let i = session.turns.length - 1; i >= 0 && results.length < limit; i--) {
			const turn = session.turns[i];
			const fields = [turn.prompt, turn.answer, turn.checkpoint ?? ''];
			const field = query ? fields.find(value => value.toLowerCase().includes(query)) : turn.prompt;
			if (!field && !(titleMatch && !matched && i === 0)) { continue; }
			const index = field ? i : session.turns.length - 1;
			const content = field || session.turns[index].prompt;
			const offset = Math.max(0, content.toLowerCase().indexOf(query) - 36);
			results.push({ label: session.title, description: '#' + (index + 1), id: session.id, index, alwaysShow: true,
				detail: (offset ? '…' : '') + content.slice(offset, offset + 180).replace(/\s+/g, ' ') });
			matched = true;
			if (!query) { break; }
		}
		if (results.length >= limit) { break; }
	}
	return results;
}
