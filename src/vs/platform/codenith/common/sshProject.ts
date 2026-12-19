/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface SshTarget {
	/** An existing, trusted OpenSSH config alias or [user@]hostname. */
	host: string;
	directory: string;
}

export interface SshProject extends SshTarget {
	root: string;
	base: Record<string, string>;
}

export type SshRequest =
	| { ssh: 'open'; target: SshTarget }
	| { ssh: 'sync'; project: SshProject; skip: string[]; additions: boolean }
	| { ssh: 'inspect'; project: SshProject; path: string }
	| { ssh: 'upload'; project: SshProject; path: string; expected: string };

export interface SshReview {
	local: string;
	remote: string | null;
	digest: string;
	conflict: boolean;
}

export function validHost(value: string): boolean {
	return typeof value === 'string' && value.length <= 255 && /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value);
}

export function validDirectory(value: string): boolean {
	return typeof value === 'string' && value.startsWith('/') && value.length <= 1024 && !/[\x00-\x1f\x7f]/.test(value)
		&& value.slice(1).split('/').every(part => part.length > 0 && part !== '..' && part !== '.');
}

export interface SshSync {
	updated: Record<string, string>;
	pulls: { path: string; before: string | null; after: string; digest: string }[];
	conflicts: string[];
	sent: number;
}

/** Keep SSH authentication, forwarding and host verification identical across file and terminal connections. */
export function sshArgs(target: SshTarget, terminal: boolean): string[] {
	if (!validHost(target.host) || !validDirectory(target.directory)) { throw Error('Invalid SSH project'); }
	const args = [
		terminal ? '-tt' : '-T', '-a', '-x', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
		'-oClearAllForwardings=yes', '-oConnectTimeout=12', '-oPermitLocalCommand=no',
		'-oServerAliveInterval=30', '-oServerAliveCountMax=3', '--', target.host
	];
	if (terminal) {
		// A hex path survives terminal variable expansion, cmd.exe quoting and the remote login shell.
		const path = Array.from(new TextEncoder().encode(target.directory), byte => byte.toString(16).padStart(2, '0')).join('');
		args.push(`python3 -I -c 'import os; os.chdir(bytes.fromhex("${path}")); shell=os.environ.get("SHELL") or "/bin/sh"; os.execl(shell,shell,"-i")'`);
	}
	return args;
}
