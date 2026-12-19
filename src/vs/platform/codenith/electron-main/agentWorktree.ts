/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { allowed, Turn } from '../common/codenith.js';
import { t } from '../common/labels.js';
import { ProjectRules } from './projectRules.js';
import { source } from './workspaceFiles.js';

const execute = promisify(execFile);

/** Give one worker an independent Git index and a filtered snapshot of saved tracked files.
 * Never check out hooks, invoke checkout filters or copy the user's untracked files.
 */
export async function inAgentWorktree(root: string, signal: AbortSignal, run: (directory: string) => Promise<Turn>): Promise<Turn> {
	signal.throwIfAborted();
	const parent = await mkdtemp(join(tmpdir(), 'codenith-agent-'));
	const tree = join(parent, basename(parent));
	const hooks = join(parent, 'hooks');
	const env = { ...process.env };
	for (const key of Object.keys(env)) {
		if (/^GIT_|^ELECTRON_|^NODE_OPTIONS$|SECRET|TOKEN|API_KEY|PASSWORD/i.test(key)) { delete env[key]; }
	}
	const git = async (cwd: string, ...args: string[]) => (await execute('git', ['-C', cwd, '-c', 'core.hooksPath=' + hooks,
		'-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', ...args],
		{ cwd: parent, env, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 })).stdout;
	let created = false;
	try {
		await mkdir(hooks);
		try {
			const top = (await git(root, 'rev-parse', '--show-toplevel')).trimEnd();
			if (await realpath(top) !== await realpath(root)) { throw Error(); }
			await git(root, 'worktree', 'add', '--quiet', '--detach', '--no-checkout', tree, 'HEAD');
			created = true;
		} catch {
			throw Error(t("Parallel agents require Git and a repository root with a commit."));
		}
		signal.throwIfAborted();
		await git(tree, 'read-tree', 'HEAD');
		const files = (await git(tree, 'ls-files', '--stage', '-z')).split('\0');
		const rules = new ProjectRules(root);
		let count = 0;
		let bytes = 0;
		for (const entry of files) {
			signal.throwIfAborted();
			if (!/^100(?:644|755) /.test(entry)) { continue; }
			const path = entry.slice(entry.indexOf('\t') + 1);
			if (!allowed(path)) { continue; }
			const text = await source(root, path, t, rules).catch(() => null);
			if (text === null) { continue; }
			bytes += Buffer.byteLength(text);
			if (++count > 2000 || bytes > 32 * 1024 * 1024) {
				throw Error(t("Parallel agents support up to 2,000 eligible tracked files and 32 MiB."));
			}
			const target = join(tree, ...path.split('/'));
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, text, { flag: 'wx' });
		}
		signal.throwIfAborted();
		const result = await run(tree);
		signal.throwIfAborted();
		// A missing file in the filtered tree may be ignored, untracked or modified in the project.
		for (const edit of result.edits) {
			if (await source(root, edit.path, t) !== edit.before) {
				throw Error(t("The file or project changed. Reject this suggestion and try again."));
			}
		}
		return result;
	} finally {
		try {
			if (created) { await git(root, 'worktree', 'remove', '--force', tree); }
		} finally {
			await rm(parent, { recursive: true, force: true });
		}
	}
}
