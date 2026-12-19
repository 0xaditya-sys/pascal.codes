/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface PreviewAction {
	action: 'open' | 'inspect' | 'click' | 'capture' | 'style' | 'close';
	url: string;
	x?: number;
	y?: number;
	color?: string;
}

export interface PreviewCapture {
	image: string;
	logs: string[];
	element?: { selector: string; text: string; x: number; y: number; width: number; height: number; color: string };
}

/** Restrict interactive inspection to an explicit loopback web origin. */
export function localPreview(value: string): URL | undefined {
	try {
		const url = new URL(value);
		if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password &&
			(url.hostname === 'localhost' || url.hostname === '127.0.0.1')) { return url; }
	} catch { /* Invalid addresses stay outside the inspector. */ }
	return undefined;
}
