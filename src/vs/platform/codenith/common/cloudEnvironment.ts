/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { t } from './labels.js';

export const cloudActions = [
	['terminal', t("Open Cloud Terminal"), t("Select or resume a Codespace over SSH")],
	['create', t("Create Environment"), t("Check out a GitHub repository on a persistent Linux machine")],
	['clone', t("Clone Full Repository"), t("Clone all branches and history to a new folder in your home directory")],
	['history', t("Fetch Full History"), t("Fetch every branch and tag in a Codespace")],
	['dependencies', t("Install Dependencies"), t("Run a package manager in a selected Codespace")],
	['list', t("List Environments"), t("Show repositories, machine names and status")],
	['stop', t("Stop Environment"), t("Stop compute and keep the workspace until GitHub's retention deadline")],
	['set', t("Set Codespaces Secret"), t("Enter a value at the GitHub CLI prompt and restrict it to one repository")],
	['secrets', t("List Secret Names"), t("Show Codespaces secret names and visibility")],
	['remove', t("Delete Codespaces Secret"), t("Remove a user secret across all its selected repositories")],
	['login', t("Authorize GitHub CLI"), t("Use browser sign-in for GitHub Codespaces")]
] as const;

export type CloudAction = typeof cloudActions[number][0];
export const installs = ['npm ci --ignore-scripts', 'pnpm install --frozen-lockfile --ignore-scripts', 'yarn install --immutable --mode=skip-builds', 'python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt'] as const;

export function validRepository(value: string): boolean {
	return /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(value) && !value.endsWith('.git');
}

export function validBranch(value: string): boolean {
	return value.length <= 160 && value.split('/').every(part => /^[\w][\w.-]*$/.test(part) && !part.endsWith('.') && !part.endsWith('.lock') && !part.includes('..'));
}

export function validSecret(value: string): boolean {
	return /^[A-Za-z_][A-Za-z_0-9]{0,99}$/.test(value) && !/^GITHUB_/i.test(value);
}

const remoteProject = 'set -e; if ! git rev-parse --show-toplevel >/dev/null 2>&1; then set -- /workspaces/*/.git; [ "$#" -eq 1 ] && [ -e "$1" ] || { echo "Select a single repository in /workspaces"; exit 1; }; cd "$(dirname "$1")"; fi; cd "$(git rev-parse --show-toplevel)"; ';

// Every invocation is an argv array for gh. No secret value or arbitrary shell text crosses the workbench.
export function cloudArgs(action: CloudAction, repo = '', branch = '', secret = '', install = ''): string[] {
	if ((repo && !validRepository(repo)) || (branch && !validBranch(branch)) || (secret && !validSecret(secret))) {
		throw Error(t("Invalid cloud environment input."));
	}
	switch (action) {
		case 'login': return ['auth', 'login', '--hostname', 'github.com', '--web', '--scopes', 'codespace'];
		case 'list': return ['codespace', 'list', '--limit', '100'];
		case 'create': if (repo) { return ['codespace', 'create', '--repo', repo, '--idle-timeout', '30m', '--default-permissions', ...(branch ? ['--branch', branch] : [])]; } break;
		case 'clone': if (repo) { return ['repo', 'clone', repo, ...(branch ? ['--', '--branch', branch] : [])]; } break;
		case 'terminal': return ['codespace', 'ssh'];
		case 'history': return ['codespace', 'ssh', '--', remoteProject + 'if [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch --unshallow origin; fi; git fetch --tags origin "+refs/heads/*:refs/remotes/origin/*"'];
		case 'dependencies': if (installs.some(command => command === install)) { return ['codespace', 'ssh', '--', remoteProject + install]; } break;
		case 'stop': return ['codespace', 'stop'];
		case 'secrets': return ['secret', 'list', '--user'];
		case 'set': if (secret && repo) { return ['secret', 'set', secret, '--user', '--repos', repo]; } break;
		case 'remove': if (secret) { return ['secret', 'delete', secret, '--user']; } break;
	}
	throw Error(t("Invalid cloud environment input."));
}
