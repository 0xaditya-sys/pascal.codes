/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { BigIntStats } from 'node:fs';
import { lstat, readdir, realpath, readFile } from 'node:fs/promises';
import { isUtf8 } from 'node:buffer';
import { join, posix } from 'node:path';
import { ProjectRules } from './projectRules.js';
import { allowed, Translate } from '../common/codenith.js';

export const maxBytes = 256 * 1024;

/** Reject paths redirected outside the selected project, including directory symlinks. */
export async function resolveFile(root: string, path: string, t: Translate, rules = new ProjectRules(root), image = false): Promise<string> {
	const canonical = await realpath(root);
	await inspectPath(canonical, path, t, rules, image);
	return join(root, ...path.split('/'));
}

// Resolve the project root once per search, never across searches. Recheck every
// ancestor and the leaf on cache hits, including links and nested exclusions.
async function inspectPath(canonical: string, path: string, t: Translate, rules: ProjectRules, image = false) {
	if (!(image ? allowedImage(path) : allowed(path))) {
		throw Error(t("Invalid or excluded project path."));
	}
	let current = canonical;
	let info: BigIntStats | undefined;
	const parts = path.split('/');
	for (const [index, part] of parts.entries()) {
		current = join(current, part);
		info = await lstat(current, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== 'ENOENT') { throw err; }
			return undefined;
		});
		if (info?.isSymbolicLink() || (info && !info.isDirectory() && !info.isFile())) {
			throw Error(t("Links and special files are excluded."));
		}
		if (await rules.excludes(parts.slice(0, index + 1).join('/'), index < parts.length - 1 || !!info?.isDirectory())) {
			throw Error(t("Invalid or excluded project path."));
		}
	}
	return { file: current, info };
}

export async function indexReader(root: string, t: Translate) {
	const canonical = await realpath(root);
	const rules = new ProjectRules(canonical);
	return async (path: string) => {
		const { file, info } = await inspectPath(canonical, path, t, rules);
		if (!info?.isFile() || info.size > maxBytes) { return undefined; }
		const signature = [canonical, info.dev, info.ino, info.mtimeNs, info.ctimeNs, info.size].join(':');
		return { signature, size: Number(info.size), read: () => readText(file, t) };
	};
}

async function readText(file: string, t: Translate): Promise<string> {
	const content = await readFile(file);
	if (content.length > maxBytes) { throw Error(t("Select a text file up to 256 KiB.")); }
	if (content.includes(0) || !isUtf8(content)) { throw Error(t("Select a UTF-8 file.")); }
	return content.toString('utf8');
}

export async function source(root: string, path: string, t: Translate, rules?: ProjectRules): Promise<string | null> {
	const file = await resolveFile(root, path, t, rules);
	try {
		const info = await lstat(file);
		if (!info.isFile() || info.size > maxBytes) { throw Error(t("Select a text file up to 256 KiB.")); }
		return await readText(file, t);
	} catch (error) {
		if (error.code === 'ENOENT') { return null; }
		throw error;
	}
}

export const scanLimit = 100000;
const directoryLimit = 24000;

/** Bound traversal even in workspaces with very large generated trees. */
export async function listFiles(root: string, signal: AbortSignal, images = false, scan?: { limited: boolean }): Promise<string[]> {
	const result: string[] = [];
	const rules = new ProjectRules(root);
	const queue = [''];
	let visited = 0;
	while (visited < queue.length && result.length < scanLimit && visited < directoryLimit) {
		signal.throwIfAborted();
		const prefix = queue[visited++];
		const files = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => []);
		for (const entry of files) {
			if (result.length % 256 === 0) { signal.throwIfAborted(); }
			const path = prefix + entry.name;
			if ((!allowed(path) && !(images && entry.isFile() && allowedImage(path))) || entry.isSymbolicLink() || await rules.excludes(path, entry.isDirectory())) { continue; }
			if (entry.isDirectory()) {
				if (queue.length < directoryLimit) { queue.push(path + '/'); }
				else if (scan) { scan.limited = true; }
			}
			if (entry.isFile()) { result.push(path); }
			if (result.length >= scanLimit) { if (scan) { scan.limited = true; } break; }
		}
	}
	return result.sort();
}


/** Image opt-in never broadens the text reader or indexer. */
export function allowedImage(path: string): boolean {
	return /\.(png|jpe?g|webp)$/i.test(path) && allowed(path + '.image');
}

export async function readImage(root: string, path: string, t: Translate): Promise<string> {
	const file = await resolveFile(root, path, t, new ProjectRules(root), true);
	const info = await lstat(file);
	if (!info.isFile() || info.size > 2 * 1024 * 1024) { throw Error(t("Choose a PNG, JPEG or WebP image up to 2 MiB.")); }
	const data = await readFile(file);
	const format = data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
		: data.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg'
			: data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : undefined;
	if (!format || data.length > 2 * 1024 * 1024) { throw Error(t("Choose a PNG, JPEG or WebP image up to 2 MiB.")); }
	return 'data:image/' + format + ';base64,' + data.toString('base64');
}

/** Limit Tab imports to named exports verified in an eligible local JS/TS module. */
export async function namedImport(root: string, file: string, insert: string, name: unknown, from: unknown, signal: AbortSignal, t: Translate): Promise<string | undefined> {
	if (!/\.[cm]?[jt]sx?$/i.test(file)) { return; }
	// Resolve a missing module hint only when there is a unique eligible sibling export.
	if (from === undefined) {
		const candidate = name ?? /^\s*(?:new\s+|await\s+)?([A-Za-z_$][\w$]{1,79})\s*\(/.exec(insert)?.[1];
		if (typeof candidate !== 'string' || !/^[$a-zA-Z_][\w$]{0,80}$/.test(candidate) || !insert.split(/[^\w$]+/).includes(candidate)) { return; }
		await resolveFile(root, file, t);
		const entries = (await readdir(join(root, posix.dirname(file)), { withFileTypes: true })).filter(entry =>
			entry.isFile() && /^[\w-]+\.[jt]sx?$/.test(entry.name) && entry.name !== posix.basename(file));
		if (entries.length > 32) { return; }
		let found: string | undefined;
		for (const entry of entries) {
			signal.throwIfAborted();
			const module = './' + entry.name.replace(/\.[^.]+$/, '');
			if (entries.filter(other => other.name.split('.')[0] === module.slice(2)).length !== 1) { continue; }
			const statement = await namedImport(root, file, insert, candidate, module, signal, t);
			if (!statement) { continue; }
			if (found) { return; }
			found = statement;
		}
		return found;
	}
	if (typeof name !== 'string' || typeof from !== 'string' ||
		!/^[$a-zA-Z_][\w$]{0,80}$/.test(name) || !/^\.\.?\/[\w./-]{1,240}$/.test(from) ||
		!insert.split(/[^\w$]+/).includes(name)) { return; }
	const base = posix.normalize(posix.join(posix.dirname(file), from));
	if (!allowed(base)) { return; }
	const matcher = new RegExp('\\bexport\\s+(?:async\\s+)?(?:class|function|const|let|var|enum)\\s+' + name.replaceAll('$', '\\$') + '(?![\\w$])');
	for (const suffix of ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js']) {
		signal.throwIfAborted();
		const path = base + suffix;
		if (path === file) { return; }
		const content = await source(root, path, t).catch(() => null);
		if (content === null) { continue; }
		return matcher.test(content) ? "import { " + name + " } from '" + from + "';" : undefined;
	}
	return undefined;
}

// Hidden prompts have a narrow read-only path. They are never general files,
// search hits or targets for edits. Recheck every ancestor on selection.
const promptFolders = ['.codenith/commands', '.cursor/commands', '.codenith/rules', '.cursor/rules'];
function promptPart(name: string): boolean {
	return /^[\w-]{1,96}$/.test(name) && allowed(name);
}

async function promptDirectory(root: string, folder: string, rules: ProjectRules) {
	const parts = folder.split('/');
	if (!promptFolders.includes(parts.slice(0, 2).join('/')) || parts.length > 10 || !parts.slice(2).every(promptPart)) { return false; }
	for (let i = 1; i <= parts.length; i++) {
		const dir = parts.slice(0, i).join('/');
		const stat = await lstat(join(root, dir)).catch(() => undefined);
		if (!stat?.isDirectory() || stat.isSymbolicLink() || await rules.excludes(dir, true)) { return false; }
	}
	return true;
}

function promptName(folder: string, name: string) {
	const suffix = folder.split('/')[1] === 'commands' ? '.md' : '.mdc';
	return name.endsWith(suffix) && promptPart(name.slice(0, -suffix.length)) && allowed(name);
}

export async function projectPrompts(root: string, rulesOnly = false, signal?: AbortSignal): Promise<string[]> {
	const base = await realpath(root);
	const rules = new ProjectRules(base);
	const files: string[] = [];
	const folders = promptFolders.filter(item => !rulesOnly || item.endsWith('/rules'));
	for (let i = 0; i < folders.length; i++) {
		signal?.throwIfAborted();
		const folder = folders[i];
		if (!await promptDirectory(base, folder, rules)) { continue; }
		const entries = await readdir(join(base, folder), { withFileTypes: true });
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			signal?.throwIfAborted();
			const path = folder + '/' + entry.name;
			if (entry.isSymbolicLink() || path.length > 512) { continue; }
			if (entry.isDirectory() && folders.length < 256 && promptPart(entry.name) && !await rules.excludes(path, true)) {
				folders.push(path);
			} else if (entry.isFile() && promptName(folder, entry.name) && !await rules.excludes(path, false)) {
				files.push(path);
				if (files.length >= 256) { return files.sort(); }
			}
		}
	}
	return files.sort();
}

export async function readProjectPrompt(root: string, path: string, t: Translate): Promise<string> {
	const base = await realpath(root);
	const rules = new ProjectRules(base);
	const folder = path.slice(0, path.lastIndexOf('/'));
	const name = path.slice(path.lastIndexOf('/') + 1);
	if (path.length > 512 || !promptName(folder, name) || !await promptDirectory(base, folder, rules) || await rules.excludes(path, false)) {
		throw Error(t("Invalid or excluded project path."));
	}
	const file = join(base, path);
	const info = await lstat(file);
	if (!info.isFile() || info.nlink !== 1 || info.size > 64000) { throw Error(t("Invalid or excluded project path.")); }
	const bytes = await readFile(file);
	const text = bytes.toString('utf8').trim();
	if (!text || !isUtf8(bytes) || bytes.includes(0) || text.length > 16000) { throw Error(t("Choose a UTF-8 prompt of up to 16,000 characters.")); }
	return text;
}
