/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isUtf8 } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { allowed } from '../common/codenith.js';
import { t } from '../common/labels.js';
import { SshProject, SshRequest, SshReview, SshTarget, SshSync, sshArgs, validDirectory, validHost } from '../common/sshProject.js';
import { ProjectRules } from './projectRules.js';
import { remoteHelper } from './sshRemote.js';
import { listFiles, maxBytes, resolveFile, source } from './workspaceFiles.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const invalid = () => Error(t("Invalid SSH project response. Choose a smaller UTF-8 project and try again."));
const changed = () => Error(t("The local or remote file changed. Review it again before uploading."));

/** OpenSSH owns authentication and host verification. No workspace-supplied options or credentials. */
function request<T>(target: SshTarget, payload: object, signal: AbortSignal, config?: string): Promise<T> {
	const args = [...(config ? ['-F', config] : []), ...sshArgs(target, false), "python3 -I -c '" + remoteHelper + "'"];
	return new Promise((resolve, reject) => {
		const child = execFile('ssh', args, { cwd: homedir(), signal, timeout: 60000, windowsHide: true, maxBuffer: 48 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error) {
				reject(stderr.trim() === 'Remote changed' ? changed() : Error(t("SSH failed. Check OpenSSH, the known host key, key authentication, Python 3 and project permissions. No automatic retry.")));
				return;
			}
			try { resolve(JSON.parse(stdout)); } catch { reject(invalid()); }
		});
		child.stdin?.on('error', () => { /* A connection failure is reported through the child callback. */ });
		child.stdin?.end(JSON.stringify({ directory: target.directory, ...payload }));
	});
}

interface Manifest {
	paths: string[];
	rules: Record<string, string>;
	stamp: string;
}

/** The optional paths are for disposable test environments. IPC never takes a config or destination path. */
export async function sshProject(data: SshRequest, signal: AbortSignal, config?: string, parent = homedir()): Promise<SshProject | SshReview | SshSync | string> {
	const target = data.ssh === 'open' ? data.target : data.project;
	if (!validHost(target.host) || !validDirectory(target.directory)) { throw Error(t("Enter a trusted SSH host and an absolute project directory.")); }
	const scan = await request<Manifest>(target, { action: 'scan' }, signal, config);
	if (!Array.isArray(scan?.paths) || scan.paths.length > 20000 || !scan.rules || typeof scan.stamp !== 'string') { throw invalid(); }
	const rules = new ProjectRules('', new Map(Object.entries(scan.rules)));
	const eligible = async (path: string) => {
		if (!allowed(path) || !path.isWellFormed() || /[\u202a-\u202e\u2066-\u2069]/.test(path)) { return false; }
		const parts = path.split('/');
		for (let i = 1; i <= parts.length; i++) {
			if (await rules.excludes(parts.slice(0, i).join('/'), i !== parts.length)) { return false; }
		}
		return true;
	};
	const read = async (paths: string[]) => {
		const files = await request<Record<string, string>>(target, { action: 'read', paths, stamp: scan.stamp }, signal, config);
		const result = new Map<string, string>();
		let bytes = 0;
		for (const path of paths) {
			if (!Object.hasOwn(files, path)) { continue; }
			const buffer = Buffer.from(files[path], 'base64');
			bytes += buffer.length;
			if (buffer.length > maxBytes || bytes > 32 * 1024 * 1024 || buffer.includes(0) || !isUtf8(buffer)) { throw invalid(); }
			result.set(path, buffer.toString('utf8'));
		}
		return result;
	};
	if (data.ssh === 'open') {
		const paths: string[] = [];
		for (const path of scan.paths) {
			signal.throwIfAborted();
			if (await eligible(path)) { paths.push(path); }
			if (paths.length > 2000) { throw invalid(); }
		}
		const files = await read(paths);
		if (!files.size) { throw Error(t("No eligible SSH project files found.")); }
		const root = await mkdtemp(join(await realpath(parent), 'Codenith-SSH-'));
		try {
			const base: Record<string, string> = Object.create(null);
			for (const [path, text] of files) {
				signal.throwIfAborted();
				const file = await resolveFile(root, path, t);
				await mkdir(dirname(file), { recursive: true });
				await writeFile(file, text, { flag: 'wx', mode: 0o600 });
				base[path] = hash(text);
			}
			return { host: target.host, directory: target.directory, root, base };
		} catch (error) {
			await rm(root, { recursive: true, force: true });
			throw error;
		}
	}
	if (data.ssh === 'sync') {
		const { project } = data;
		const skip = new Set(data.skip);
		const present = new Set(scan.paths);
		const paths = new Set(Object.keys(project.base));
		if (data.additions === true) {
			for (const path of [...scan.paths, ...await listFiles(project.root, signal)]) {
				if (await eligible(path)) { paths.add(path); }
			}
		}
		if (paths.size > 2000) { throw invalid(); }
		const selected: string[] = [];
		const result: SshSync = { updated: Object.create(null), conflicts: [], pulls: [], sent: 0 };
		for (const path of paths) {
			signal.throwIfAborted();
			if (skip.has(path)) { continue; }
			if (!await eligible(path)) { result.conflicts.push(path); continue; }
			selected.push(path);
		}
		const hashes = await request<Record<string, string>>(target, {
			action: 'hash', paths: selected.filter(path => present.has(path)), stamp: scan.stamp
		}, signal, config);
		const pulls = new Map<string, string | null>();
		const rules = new ProjectRules(project.root);
		for (const path of selected) {
			signal.throwIfAborted();
			const base = Object.hasOwn(project.base, path) ? project.base[path] : null;
			const remote = Object.hasOwn(hashes, path) ? hashes[path] : null;
			if (remote === null && present.has(path)) {
				if (base !== null) { result.conflicts.push(path); }
				continue;
			}
			let text: string | null;
			try { text = await source(project.root, path, t, rules); }
			catch {
				if (base !== null) { result.conflicts.push(path); }
				continue;
			}
			const local = text === null ? null : hash(text);
			if (local === remote && local !== null) {
				if (local !== base) { result.updated[path] = local; }
				continue;
			}
			if (base !== null && (local === null || remote === null) || local !== base && remote !== base) {
				result.conflicts.push(path);
				continue;
			}
			if (local === base && remote !== null) {
				if (pulls.size < 12) { pulls.set(path, text); }
			} else if (text !== null && local && result.sent < 8) {
				if (await source(project.root, path, t) !== text) { continue; }
				const digest = await request<string>(target, {
					action: 'upload', path, base, stamp: scan.stamp, data: Buffer.from(text).toString('base64')
				}, signal, config);
				if (digest !== local) { throw changed(); }
				result.updated[path] = digest;
				result.sent++;
			}
		}
		if (pulls.size) {
			for (const [path, after] of await read([...pulls.keys()])) {
				const digest = hash(after);
				if (digest === hashes[path]) { result.pulls.push({ path, before: pulls.get(path)!, after, digest }); }
			}
		}
		return result;
	}
	const { project, path } = data;
	if (!await eligible(path)) { throw Error(t("Invalid or excluded project path.")); }
	const local = await source(project.root, path, t);
	if (local === null) { throw changed(); }
	const digest = hash(local);
	const base = Object.hasOwn(project.base, path) ? project.base[path] : null;
	const remote = scan.paths.includes(path) ? (await read([path])).get(path) : null;
	if (remote === undefined) { throw invalid(); }
	const conflict = (remote === null ? null : hash(remote)) !== base;
	if (data.ssh === 'inspect') { return { local, remote, digest, conflict }; }
	if (data.ssh !== 'upload' || data.expected !== digest || conflict || await source(project.root, path, t) !== local) { throw changed(); }
	const result = await request<string>(target, {
		action: 'upload', path, stamp: scan.stamp, base, data: Buffer.from(local).toString('base64')
	}, signal, config);
	if (result !== digest) { throw changed(); }
	return digest;
}
