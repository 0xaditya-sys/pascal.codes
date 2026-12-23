/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import ignore, { type Ignore } from 'ignore';
import { t } from '../common/labels.js';

async function load(directory: string, name: string): Promise<Ignore> {
	const file = join(directory, name);
	const rules = ignore.default({ ignorecase: true });
	try {
		const info = await lstat(file);
		if (!info.isFile() || info.size > 256 * 1024) { throw Error(t("Cannot safely load {0}.", name)); }
		return rules.add(await readFile(file, 'utf8'));
	} catch (error) {
		if (error.code === 'ENOENT') { return rules; }
		throw error;
	}
}

/** One scan per instance. Exceptions can only reopen paths within the same rule family. */
export class ProjectRules {
	private global?: Promise<Ignore>;
	private readonly directories = new Map<string, Promise<Ignore[]>>();

	constructor(private readonly root: string, private readonly remoteRules?: ReadonlyMap<string, string>) { }

	/** The caller validates every ancestor before reading rules in a child directory. */
	async excludes(path: string, directory: boolean): Promise<boolean> {
		if (!this.remoteRules) {
			this.global ??= load(homedir(), '.codenithignore');
			if ((await this.global).ignores(path + (directory ? '/' : ''))) { return true; }
		}
		const parts = path.split('/');
		const ignored = [false, false, false];
		for (let i = 0; i < parts.length; i++) {
			const parent = join(this.root, ...parts.slice(0, i));
			let group = this.directories.get(parent);
			if (!group) {
				group = Promise.all(['.gitignore', '.cursorignore', '.codenithignore'].map(name => this.remoteRules
					? ignore.default({ ignorecase: true }).add(this.remoteRules.get([...parts.slice(0, i), name].join('/')) ?? '')
					: load(parent, name)));
				this.directories.set(parent, group);
			}
			const relative = parts.slice(i).join('/') + (directory ? '/' : '');
			for (const [index, rules] of (await group).entries()) {
				const result = rules.test(relative);
				if (result.ignored || result.unignored) { ignored[index] = result.ignored; }
			}
		}
		return ignored.some(Boolean);
	}
}
