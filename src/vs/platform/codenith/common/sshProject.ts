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
