/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { match } from '../../../base/common/glob.js';
import type { Translate } from '../common/codenith.js';
import { projectPrompts, readProjectPrompt } from './workspaceFiles.js';

// Match a constrained MDC header. Never evaluate YAML tags, aliases or templates.
function patterns(input: string): string[] {
	const text = input.trim().replace(/^\[|\]$/g, '');
	const result: string[] = [];
	let depth = 0, start = 0;
	for (let i = 0; i <= text.length; i++) {
		if (text[i] === '{') { depth++; }
		if (text[i] === '}') { depth--; }
		if (depth < 0 || depth > 1) { return []; }
		if (i === text.length || (text[i] === ',' && !depth)) {
			const value = text.slice(start, i).trim().replace(/^["']|["']$/g, '').trim().replace(/^\.?\//, '');
			if (value && value.length <= 240 && !value.includes('..') && !/[\\\x00-\x1f]/.test(value)) {
				result.push(value.includes('/') ? value : '**/' + value);
			}
			start = i + 1;
		}
	}
	return depth === 0 ? result : [];
}

function parseRule(path: string, raw: string) {
	const lines = raw.split(/\r?\n/);
	if (lines[0]?.trim() !== '---') { return; }
	const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
	if (end < 1 || end > 100) { return; }
	const text = lines.slice(end + 1).join('\n').trim();
	if (!text) { return; }
	let always = false, list = false, description = '';
	const globs: string[] = [];
	for (const line of lines.slice(1, end)) {
		if (!line.trim() || /^\s*#/.test(line)) { continue; }
		if (/^description:/i.test(line)) { description = line.slice(12).trim().slice(0, 320); }
		if (/^alwaysApply:\s*true\s*(?:#.*)?$/i.test(line)) { always = true; }
		if (/^globs:/.test(line)) {
			globs.push(...patterns(line.slice(6)));
			list = true;
		} else if (list && /^\s*-\s+/.test(line)) {
			globs.push(...patterns(line.replace(/^\s*-\s+/, '')));
		} else { list = false; }
	}
	return { path, text, always, description, globs: globs.slice(0, 32) };
}

function words(value: string): Set<string> {
	return new Set((value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(word =>
		!['the', 'for', 'this', 'and', 'with', 'when', 'code', 'file', 'files', 'apply', 'use', 'using', 'work', 'that'].includes(word)));
}

export async function ruleMatcher(root: string, signal: AbortSignal, t: Translate, prompt = '') {
	const query = words(prompt);
	const manual = new Set(Array.from(prompt.matchAll(/(?:^|\s)@rule:([\w./-]+)/g), m => m[1]));
	const rules: NonNullable<ReturnType<typeof parseRule>>[] = [];
	const files = await projectPrompts(root, true, signal).catch(() => []);
	let scanned = 0;
	for (const path of files) {
		signal.throwIfAborted();
		const raw = await readProjectPrompt(root, path, t).catch(() => undefined);
		if (!raw) { continue; }
		scanned += raw.length;
		if (scanned > 512000) { break; }
		const rule = parseRule(path, raw);
		if (rule) { rules.push(rule); }
	}
	const applied = new Set<string>();
	let budget = 12000;
	return (paths: string[]) => {
		const selected = [];
		for (const rule of rules) {
			if (applied.has(rule.path) || budget <= 0) { continue; }
			const description = words(rule.description);
			const name = rule.path.split('/').slice(2).join('/').replace(/\.mdc$/, '');
			const reason = rule.always ? 'always' : manual.has(rule.path) || manual.has(name) ? 'explicit' :
				rule.globs.some(glob => paths.some(path => match(glob, path))) ? 'path' :
					!rule.globs.length && description.size && [...description].filter(word => query.has(word)).length >= Math.min(2, description.size) ? 'description' : undefined;
			if (!reason) { continue; }
			const content = rule.text.slice(0, Math.min(6000, budget));
			budget -= content.length;
			applied.add(rule.path);
			selected.push({ path: rule.path, content, reason });
		}
		return selected;
	};
}
