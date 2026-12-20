/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** Prepare ghost text without extending the edit beyond the exact requested suffix. */
export function tabPrediction(insert: unknown, replace: unknown, before: string, after: string, fast: boolean): string {
	if (typeof insert !== 'string' || !insert.trim() || insert.length >= 3000 || insert.includes('\0') ||
		typeof replace !== 'string' || replace.length > 1200 || !after.startsWith(replace) || (fast && replace !== '')) {
		return '';
	}
	const eol = (before + after).includes('\r\n') ? '\r\n' : '\n';
	const text = insert.replace(/\r\n?|\n/g, eol);
	if (text === replace || text.includes('<cursor>') || /^\s*```/.test(text)) {
		return '';
	}
	if (replace || !text.includes(eol) || !after.startsWith(eol)) {
		return text;
	}

	// A model may echo unchanged lines after the cursor. Only trim a complete
	// line match. A prefix such as "return x" must not swallow "return xy".
	for (let i = text.indexOf(eol); i !== -1; i = text.indexOf(eol, i + eol.length)) {
		const tail = text.slice(i);
		if (tail.length > after.length || !after.startsWith(tail)) {
			continue;
		}
		if (tail.length === after.length || after.startsWith(eol, tail.length) || tail.endsWith(eol)) {
			return text.slice(0, i);
		}
	}
	return text;
}
