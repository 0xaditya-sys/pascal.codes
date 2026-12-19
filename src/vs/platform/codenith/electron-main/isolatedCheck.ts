/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { CheckCommand, CheckResult, Edit } from '../common/codenith.js';
import { checkImage } from '../common/checkImage.js';
import { t } from '../common/labels.js';
import { ProjectRules } from './projectRules.js';
import { listFiles, maxBytes, source } from './workspaceFiles.js';


/** A fresh copy of eligible project text. Neither the live workspace nor Docker socket is mounted in the container. */
export async function isolatedCheck(root: string, command: CheckCommand, trial: Edit[], signal: AbortSignal,
	run: (tool: string, args: string[], directory: string) => Promise<CheckResult>): Promise<CheckResult> {
	const parent = await mkdtemp(join(tmpdir(), 'codenith-check-'));
	const directory = join(parent, 'input');
	const name = 'codenith-' + randomUUID();
	const host = process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
	const docker = ['--host', host];
	let started = false;
	try {
		const rules = new ProjectRules(root);
		const overrides = new Map<string, Edit>();
		for (const edit of trial) {
			if (edit.state !== 'pending' || overrides.has(edit.path) || typeof edit.after !== 'string' || edit.after.includes('\0') || Buffer.byteLength(edit.after) > maxBytes) {
				throw Error(t("This edit is not allowed."));
			}
			overrides.set(edit.path, edit);
		}
		const paths = new Set([...await listFiles(root, signal), ...overrides.keys()]);
		const tooLarge = () => Error(t("Isolated checks support up to 2,000 text files and 32 MiB."));
		if (paths.size > 2000) { throw tooLarge(); }
		await mkdir(directory);
		let bytes = 0;
		for (const path of paths) {
			signal.throwIfAborted();
			const text = await source(root, path, t, rules);
			const edit = overrides.get(path);
			if (edit && text !== edit.before) { throw Error(t("The file or project changed. Reject this suggestion and try again.")); }
			const content = edit?.after ?? text;
			if (content === null) { continue; }
			bytes += Buffer.byteLength(content);
			if (bytes > 32 * 1024 * 1024) { throw tooLarge(); }
			const target = join(directory, ...path.split('/'));
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, content, { flag: 'wx' });
		}
		signal.throwIfAborted();
		const args = [...docker, 'run', '--name', name, '--pull=never', '--rm', '--network=none', '--read-only',
			'--user=65534:65534', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=768m', '--cpus=1',
			'--env=CI=true', '--env=HOME=/tmp', '--env=NO_COLOR=1', '--tmpfs=/tmp:rw,nosuid,nodev,size=128m,mode=1777',
			'--tmpfs=/work:rw,nosuid,nodev,size=256m,mode=1777', '--mount', 'type=bind,source=' + directory + ',target=/input,readonly',
			'--entrypoint=/bin/sh', checkImage(command), '-c', 'cp -R /input/. /work/ && cd /work && exec "$@"', 'check', ...command.split(' ')];
		started = true;
		const result = await run('docker', args, parent);
		return { ...result, isolated: true, trial: trial.length > 0 };
	} finally {
		if (started) {
			await promisify(execFile)('docker', [...docker, 'rm', '-f', name], { timeout: 6000, windowsHide: true, cwd: parent }).catch(() => undefined);
		}
		await rm(parent, { recursive: true, force: true });
	}
}
