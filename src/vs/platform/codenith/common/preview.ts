/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const previewSizes = {
	phone: { width: 390, height: 844 },
	tablet: { width: 768, height: 1024 },
	desktop: { width: 1024, height: 720 }
} as const;

/** Accept presets only. A renderer cannot allocate arbitrarily large screenshots. */
export function previewDimensions(size: unknown, rotated: unknown) {
	const { width, height } = size === 'phone' || size === 'tablet' ? previewSizes[size] : previewSizes.desktop;
	return rotated === true ? { width: height, height: width } : { width, height };
}

export interface PreviewAction {
	size?: keyof typeof previewSizes;
	rotated?: boolean;
	action: 'open' | 'inspect' | 'click' | 'capture' | 'style' | 'reset' | 'parent' | 'child' | 'verify' | 'scroll' | 'close';
	url: string;
	x?: number;
	y?: number;
	color?: string;
	property?: string;
	value?: string;
	index?: number;
	checks?: PreviewCheck[];
}

export interface PreviewCapture {
	image: string;
	network: string[];
	width: number;
	height: number;
	logs: string[];
	results?: boolean[];
	element?: { path: number[]; parents: string[]; children: string[]; properties: Record<string, string>; changes: Record<string, string>; selector: string; text: string; x: number; y: number; width: number; height: number; color: string };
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

export interface PreviewCheck { path: number[]; selector: string; text: string }

/** Small, typed subset only. Never accept a CSS expression, URL or arbitrary property name. */
export function visualStyle(property: unknown, value: unknown): [string, string] | undefined {
	if (typeof property !== 'string' || typeof value !== 'string') { return; }
	if ((property === 'color' || property === 'background-color') && /^#[0-9a-f]{6}$/i.test(value)) { return [property, value]; }
	if (['padding', 'gap', 'font-size', 'border-radius', 'margin'].includes(property) && /^(0|[1-9][0-9]{0,2})$/.test(value) && Number(value) <= 256 && (property !== 'font-size' || Number(value) >= 6)) {
		return [property, value + 'px'];
	}
	return;
}

export function previewPng(value: unknown): value is string {
	return typeof value === 'string' && value.length <= 2796226 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(value);
}
