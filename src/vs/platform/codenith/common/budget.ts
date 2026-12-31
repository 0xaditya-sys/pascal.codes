/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Model } from './codenith.js';

export interface Tariff {
	provider: Model['provider'];
	name: string;
	endpoint?: string;
	input: number;
	output: number;
}

/** Amounts are integer millionths of USD. Rates are for one million tokens. */
export interface Budget {
	limit: number | null;
	spent: number;
	rates: Tariff[];
}
export type BudgetChange = { budget: 'read' | 'disable' | 'reset' } | { budget: 'rate'; rate: Tariff } | { budget: 'set'; limit: number; rate?: Tariff };

export function micros(value: string): number | undefined {
	const match = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(value.trim());
	return match ? Number(match[1]) * 1000000 + Number((match[2] ?? '').padEnd(6, '0')) : undefined;
}

export function dollars(value: number): string {
	return (value / 1000000).toFixed(6).replace(/(\.\d\d\d*?)0+$/, '$1');
}

export function sameRate(rate: Tariff, model: Model): boolean {
	return rate.provider === model.provider && rate.name === model.name && (model.provider !== 'custom' || rate.endpoint === model.endpoint);
}
