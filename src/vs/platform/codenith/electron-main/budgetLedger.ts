/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Budget, BudgetChange, dollars, sameRate, Tariff } from '../common/budget.js';
import type { Model } from '../common/codenith.js';
import { t } from '../common/labels.js';
import { chatEndpoint, providerInfo } from '../common/providers.js';

export interface TokenUsage { prompt_tokens?: number; completion_tokens?: number }

function amount(n: number): boolean {
	return Number.isSafeInteger(n) && n >= 0;
}

function valid(rate: Tariff): boolean {
	return !!rate && !!providerInfo(rate.provider)?.secret && typeof rate.name === 'string' && !!rate.name.trim() && rate.name.length <= 512 &&
		(rate.provider !== 'custom' || (!!rate.endpoint && chatEndpoint(rate.endpoint) === rate.endpoint)) &&
		amount(rate.input) && rate.input > 0 && amount(rate.output) && rate.output > 0;
}

function cost(rate: Tariff, input: number, output: number): number {
	const total = BigInt(rate.input) * BigInt(input) + BigInt(rate.output) * BigInt(output);
	return Number((total + 999999n) / 1000000n);
}

/** The single Electron main process serializes reservations across windows before network dispatch. */
export class BudgetLedger {
	private state?: Budget;
	private active = 0;

	constructor(private readonly file?: string) { }

	private read(): Budget {
		if (this.state) { return this.state; }
		if (this.file) {
			try {
				const stored: Budget = JSON.parse(readFileSync(this.file, 'utf8'));
				if ((stored.limit !== null && !amount(stored.limit)) || !amount(stored.spent) || !Array.isArray(stored.rates) ||
					!stored.rates.every(valid)) { throw Error(); }
				return this.state = stored;
			} catch (error) {
				if (error.code !== 'ENOENT') { throw Error(t("Cannot read the spending ledger. Cloud requests are paused.")); }
			}
		}
		return this.state = { limit: null, spent: 0, rates: [] };
	}

	private save(next: Budget): void {
		if (this.file) {
			const tmp = this.file + '.' + randomUUID();
			try {
				writeFileSync(tmp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
				renameSync(tmp, this.file);
			} finally {
				rmSync(tmp, { force: true });
			}
		}
		this.state = next;
	}

	configure(change: BudgetChange): Budget {
		const state = this.read();
		if (change.budget === 'read') { return structuredClone(state); }
		if (this.active) { throw Error(t("Wait for active cloud requests before changing the budget.")); }
		if (change.budget === 'set' || change.budget === 'rate') {
			const { rate } = change;
			const limit = change.budget === 'rate' ? state.limit : change.limit;
			if ((change.budget === 'set' && !amount(change.limit)) || (change.budget === 'rate' && !rate) || (rate !== undefined && !valid(rate))) { throw Error(t("Invalid budget or model rate.")); }
			const rates = state.rates.filter(item => !rate || !sameRate(item, rate));
			if (rate) { rates.push({ provider: rate.provider, name: rate.name, ...(rate.provider === 'custom' ? { endpoint: rate.endpoint } : {}), input: rate.input, output: rate.output }); }
			this.save({ ...state, limit, rates });
		} else if (change.budget === 'reset') { this.save({ ...state, spent: 0 }); }
		else if (change.budget === 'disable') { this.save({ ...state, limit: null }); }
		return structuredClone(this.read());
	}

	estimate(model: Model, input: number, output: number): number | undefined {
		if (model.provider === 'ollama') { return 0; }
		const rate = this.read().rates.find(item => sameRate(item, model));
		return rate ? cost(rate, input, output) : undefined;
	}

	/** Reserve before sending. Keep the full reserve on any ambiguous response, failure or interrupted stream. */
	reserve(model: Model, bytes: number, count: number, images: boolean) {
		if (!providerInfo(model.provider)?.secret) { return; }
		const state = this.read();
		if (state.limit === null) { return; }
		if (state.spent >= state.limit) { throw Error(t("Cloud spending limit reached.")); }
		const rate = state.rates.find(item => sameRate(item, model));
		if (!rate) { throw Error(t("Set the input and output rates for this model in Cloud Budget before sending.")); }
		if (images) { throw Error(t("Image requests are unavailable with Cloud Budget enabled.")); }
		const output = 2048;
		const reserved = cost(rate, bytes + 128 * count + 1024, output);
		if (!amount(reserved) || reserved > state.limit - state.spent) {
			throw Error(t("Request blocked. It needs a reserve of ${0} with ${1} remaining.", dollars(reserved), dollars(state.limit - state.spent)));
		}
		this.save({ ...state, spent: state.spent + reserved });
		this.active++;
		let settled = false;
		return { output, settle: (usage?: TokenUsage, unsent = false) => {
			if (settled) { return; }
			settled = true;
			this.active--;
			if (unsent) { this.save({ ...this.read(), spent: this.read().spent - reserved }); return; }
			if (!usage || !amount(usage.prompt_tokens!) || !usage.prompt_tokens || !amount(usage.completion_tokens!)) { return; }
			const actual = cost(rate, usage.prompt_tokens, usage.completion_tokens!);
			const latest = this.read();
			const spent = latest.spent - reserved + actual;
			if (amount(spent)) { this.save({ ...latest, spent }); }
		} };
	}
}
