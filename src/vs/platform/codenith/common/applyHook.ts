/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CheckCommand, CheckResult, checks, Edit } from './codenith.js';

/** Check exactly one reviewed candidate. Missing, cancelled and non-isolated results never approve it. */
export async function runApplyHook(setting: string, edit: Edit, after: string,
	run: (command: CheckCommand, trial: Edit) => Promise<CheckResult | undefined>): Promise<boolean> {
	const command = checks.find(item => item === setting);
	if (!command || edit.state !== 'pending' || edit.before === after) { return false; }
	const result = await run(command, { ...edit, after });
	return result?.command === command && result.isolated === true && result.trial === true && result.exitCode === 0;
}
