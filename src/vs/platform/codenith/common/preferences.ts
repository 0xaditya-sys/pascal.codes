/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface Palette {
	background: string;
	foreground: string;
	accent: string;
}

export const accentColors = {
	forest: { light: '#416b32', dark: '#a5d995' },
	teal: { light: '#00736d', dark: '#71d7c9' },
	blue: { light: '#245fbe', dark: '#91baff' },
	violet: { light: '#7142ac', dark: '#c6a6ff' },
	rose: { light: '#ac365e', dark: '#ff9fbb' },
	amber: { light: '#93550b', dark: '#ffc273' }
} as const;

export interface Appearance {
	accent?: keyof typeof accentColors;
	separateEditor?: boolean;
	theme: 'graphite' | 'midnight' | 'paper' | 'contrast' | 'custom';
	size: number;
	compact: boolean;
	reducedMotion: boolean;
	colors?: Palette;
	wide?: boolean;
	chord?: boolean;
	font?: 'humanist' | 'mono' | 'editor';
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
		.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
	return .2126 * r + .7152 * g + .0722 * b + .05;
}

export function lightAppearance(look: Appearance): boolean {
	return look.theme === 'paper' || (look.theme === 'custom' && !!look.colors && luminance(look.colors.background) > luminance(look.colors.foreground));
}

function safePalette(value?: Palette): Palette | undefined {
	if (!value) { return; }
	const { background, foreground, accent } = value;
	if (![background, foreground, accent].every(hex => typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex))) { return; }
	const bg = luminance(background);
	if ([foreground, accent].some(hex => {
		const ratio = luminance(hex) / bg;
		return Math.max(ratio, 1 / ratio) < 4.5;
	})) { return; }
	return { background, foreground, accent };
}

export function normalizeAppearance(input?: Partial<Appearance>): Appearance {
	const theme = input?.theme;
	const colors = safePalette(input?.colors);
	const look: Appearance = {
		theme: theme === 'midnight' || theme === 'paper' || theme === 'contrast' || (theme === 'custom' && colors) ? theme : 'graphite',
		size: input?.size === 13 || input?.size === 16 || input?.size === 18 ? input.size : 14,
		compact: input?.compact === true,
		reducedMotion: input?.reducedMotion === true
	};
	if (typeof input?.accent === 'string' && Object.hasOwn(accentColors, input.accent)) { look.accent = input.accent; }
	if (input?.separateEditor === true) { look.separateEditor = true; }
	if (colors) { look.colors = colors; }
	if (input?.wide === true) { look.wide = true; }
	if (input?.chord === true) { look.chord = true; }
	if (input?.font === 'mono' || input?.font === 'editor' || input?.font === 'humanist') { look.font = input.font; }
	return look;
}

// Never copy an arbitrary settings object to the user profile. In particular, exclude
// workspace trust, executable paths, environment, sync, extensions and provider keys.
export function editorPreferences(input: unknown): { label: string; value: string | number | boolean }[] {
	if (!input || typeof input !== 'object' || Array.isArray(input)) { return []; }
	const ranges = new Map<string, [number, number]>([
		['editor.fontSize', [8, 48]], ['editor.tabSize', [1, 16]], ['editor.lineHeight', [0, 80]],
		['terminal.integrated.fontSize', [8, 48]], ['window.zoomLevel', [-2, 3]]
	]);
	const flags = new Set(['editor.insertSpaces', 'editor.minimap.enabled', 'editor.renderControlCharacters',
		'editor.smoothScrolling', 'editor.stickyScroll.enabled', 'editor.bracketPairColorization.enabled',
		'editor.guides.indentation', 'editor.detectIndentation', 'breadcrumbs.enabled', 'workbench.statusBar.visible']);
	const options = new Map([
		['editor.wordWrap', ['off', 'on', 'wordWrapColumn', 'bounded']],
		['editor.lineNumbers', ['on', 'off', 'relative', 'interval']],
		['editor.renderWhitespace', ['none', 'boundary', 'selection', 'trailing', 'all']],
		['editor.cursorStyle', ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin']],
		['editor.accessibilitySupport', ['auto', 'on', 'off']],
		['workbench.reduceMotion', ['auto', 'on', 'off']],
		['workbench.sideBar.location', ['left', 'right']]
	]);
	const entries: { label: string; value: string | number | boolean }[] = [];
	for (const [label, value] of Object.entries(input)) {
		const range = ranges.get(label);
		if ((range && typeof value === 'number' && Number.isInteger(value) && value >= range[0] && value <= range[1]) ||
			(flags.has(label) && typeof value === 'boolean') ||
			(typeof value === 'string' && (options.get(label)?.includes(value) ||
				(label === 'editor.fontFamily' && /^[\p{L}\p{N}_ .,'"-]{1,160}$/u.test(value) && value.trim())))) {
			entries.push({ label, value });
		}
	}
	return entries;
}
