/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CheckCommand } from './codenith.js';

/** Fixed local Linux images. Preload dependencies into the image for offline checks. */
export function checkImage(command: CheckCommand): string {
	if (command.startsWith('python')) { return 'codenith-pytest:3.12'; }
	if (command === 'cargo test') { return 'rust:1-bookworm'; }
	if (command === 'go test ./...') { return 'golang:1-bookworm'; }
	return 'node:22-bookworm-slim';
}
