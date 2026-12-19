/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { CheckResult, checks, Edit } from '../common/codenith.js';
import { checkImage } from '../common/checkImage.js';
import { isolatedCheck } from './isolatedCheck.js';
import { t } from '../common/labels.js';

/** The workbench asks before each run. Never interpolate user or model strings into a shell. */
export async function verify(root: string, requested: string, signal: AbortSignal, timeout = 120000, onOutput?: (text: string) => void, trial?: Edit[]): Promise<CheckResult> {
	const command = checks.find(item => item === requested);
	if (!command) { throw Error(t("Unsupported verification command.")); }
	const cwd = await realpath(root);
	signal.throwIfAborted();
	if (trial) {
		return isolatedCheck(cwd, command, trial, signal, (tool, args, directory) =>
			execute(tool, args, directory, command, signal, timeout, onOutput)).catch(error => {
			signal.throwIfAborted();
			if (error.code === 'ENOENT') { throw Error(t("Install Docker and load {0} before running an isolated check.", checkImage(command))); }
			throw error;
		});
	}
	const [tool, ...args] = command.split(' ');
	return execute(tool, args, cwd, command, signal, timeout, onOutput);
}

function execute(tool: string, args: string[], cwd: string, command: CheckResult['command'], signal: AbortSignal, timeout: number, onOutput?: (text: string) => void): Promise<CheckResult> {
	signal.throwIfAborted();
	const windows = process.platform === 'win32';
	const env: NodeJS.ProcessEnv = { ...process.env, CI: 'true', NO_COLOR: '1' };
	for (const key of Object.keys(env)) {
		if (/^(?:VSCODE_|ELECTRON_|NODE_OPTIONS$|NODE_TEST_)|(?:SECRET|TOKEN|API_KEY|PASSWORD)/i.test(key)) { delete env[key]; }
	}
	const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
	// npm is a command script on Windows. Only pass the fixed command above to cmd.
	const cmd = windows && tool === 'npm';
	const child = spawn(cmd ? join(system, 'cmd.exe') : tool, cmd ? ['/d', '/s', '/c', command] : args, {
		cwd, env, shell: false, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe']
	});
	return new Promise((resolve, reject) => {
		let output = '';
		let timedOut = false;
		const snapshot = () => stripVTControlCharacters(output).replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').slice(-8000);
		let last = 0;
		let trailing: ReturnType<typeof setTimeout> | undefined;
		const publish = () => {
			trailing = undefined;
			last = Date.now();
			if (!signal.aborted && !timedOut) { onOutput?.(snapshot()); }
		};
		const append = (data: string) => {
			output = (output + data).slice(-16000);
			if (!onOutput || trailing) { return; }
			const delay = last + 80 - Date.now();
			if (delay <= 0) { publish(); }
			else { trailing = setTimeout(publish, delay); }
		};
		child.stdout.setEncoding('utf8').on('data', append);
		child.stderr.setEncoding('utf8').on('data', append);
		const stop = () => {
			if (!child.pid) { return; }
			if (windows) {
				spawn(join(system, 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
					.on('error', () => child.kill()).on('exit', code => { if (code) { child.kill(); } });
			} else {
				try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
			}
		};
		const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
		signal.addEventListener('abort', stop, { once: true });
		const cleanup = () => {
			clearTimeout(timer);
			if (trailing) { clearTimeout(trailing); }
			signal.removeEventListener('abort', stop);
		};
		child.once('error', error => { cleanup(); reject(error); });
		child.once('close', exitCode => {
			cleanup();
			if (signal.aborted) { reject(signal.reason); return; }
			if (timedOut) { reject(Error(t("Check timed out."))); return; }
			resolve({ command, exitCode, output: snapshot() });
		});
	});
}
