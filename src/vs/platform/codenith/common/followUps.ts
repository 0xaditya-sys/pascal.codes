/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Session } from './codenith.js';

interface FollowUp {
	readonly key: string;
	readonly prompt: string;
}

/** In-memory only. An open queue is bound to one foreground turn, shared by both webviews. */
export class FollowUps {
	private readonly queues = new WeakMap<Session, FollowUp[]>();
	private active?: { session: Session; token: string };

	list(session: Session): readonly FollowUp[] {
		return this.queues.get(session) ?? [];
	}

	begin(session: Session, token: string, resuming: boolean): void {
		// An unrelated new prompt must never restart a paused chain.
		this.active = resuming || !this.list(session).length ? { session, token } : undefined;
	}

	pause(): void {
		this.active = undefined;
	}

	token(session: Session): string | undefined {
		return this.active?.session === session ? this.active.token : undefined;
	}

	add(session: Session, token: string, text: string, nextToken: string): boolean {
		const prompt = text.trim();
		const items = this.queues.get(session) ?? [];
		if (!token || this.token(session) !== token || items.length >= 5 || !prompt || prompt.length > 16000 || /^\/(test|isolate)(?:\s|$)/i.test(prompt)) {
			return false;
		}
		items.push({ key: token, prompt });
		this.queues.set(session, items);
		// Only one surface can consume this version of the composer.
		this.active = { session, token: nextToken };
		return true;
	}

	remove(session: Session, key: string): void {
		this.queues.set(session, this.list(session).filter(item => item.key !== key));
	}

	take(session: Session, key: string): string | undefined {
		const items = this.queues.get(session);
		if (!items?.length || items[0].key !== key) { return undefined; }
		return items.shift()?.prompt;
	}

	finish(session: Session, canContinue: boolean): string | undefined {
		const active = this.active;
		if (active?.session !== session) { return undefined; }
		this.pause();
		const next = this.list(session)[0];
		return canContinue && next ? this.take(session, next.key) : undefined;
	}
}
