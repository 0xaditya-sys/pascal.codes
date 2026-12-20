/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { BrowserWindow, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { t } from '../common/labels.js';
import { localPreview, previewDimensions, PreviewAction, PreviewCapture, visualStyle } from '../common/preview.js';

/** A disposable local browser for one workbench. Page data never enters a model request automatically. */
export class PreviewBrowser {
	private window?: BrowserWindow;
	private address?: string;
	private timer?: ReturnType<typeof setTimeout>;
	private readonly network: string[] = [];
	private readonly logs: string[] = [];

	dispose(): void {
		clearTimeout(this.timer);
		if (this.window && !this.window.isDestroyed()) { this.window.destroy(); }
		this.window = undefined;
		this.address = undefined;
		this.logs.length = 0;
		this.network.length = 0;
	}

	async run(request: PreviewAction): Promise<PreviewCapture> {
		const url = localPreview(request.url);
		const { width, height } = previewDimensions(request.size, request.rotated);
		const invalid = () => Error(t("Reopen a local page to inspect it."));
		if (!url) { throw invalid(); }
		if (request.action === 'open') {
			this.dispose();
			const isolated = session.fromPartition('codenith-' + randomUUID(), { cache: false });
			isolated.setPermissionCheckHandler(() => false);
			isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
			isolated.on('will-download', event => event.preventDefault());
			isolated.webRequest.onBeforeRequest((details, callback) => {
				callback({ cancel: localPreview(details.url)?.origin !== url.origin });
			});
			const win = new BrowserWindow({
				show: false, frame: false, width, height, useContentSize: true, enableLargerThanScreen: true,
				webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, disableDialogs: true, backgroundThrottling: false }
			});
			this.window = win;
			this.address = url.href;
			// Windows can constrain initial bounds to the display work area, even for a hidden window.
			// Apply the requested content size after creation, before page scripts read the viewport.
			win.setContentSize(width, height, false);
			// Keep request metadata local. Do not retain URLs, cookies, request bodies or headers.
			const record = (method: string, type: string, status: string) => {
				if (this.window !== win) { return; }
				this.network.push([method, type, status].join(' · '));
				if (this.network.length > 30) { this.network.shift(); }
			};
			isolated.webRequest.onCompleted(details => record(details.method, details.resourceType, String(details.statusCode)));
			isolated.webRequest.onErrorOccurred(details => record(details.method, details.resourceType, details.error));
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.on('console-message', event => {
				if (this.window !== win || (event.level !== 'warning' && event.level !== 'error')) { return; }
				this.logs.push(event.level + ' · ' + event.message.slice(0, 400));
				if (this.logs.length > 10) { this.logs.shift(); }
			});
			this.timer = setTimeout(() => this.dispose(), 15000);
			try { await win.loadURL(url.href); }
			catch (error) {
				if (this.window === win) { this.dispose(); }
				throw error;
			}
			if (this.window !== win) { throw invalid(); }
		}
		const win = this.window;
		if (!win || win.isDestroyed() || this.address !== url.href || localPreview(win.webContents.getURL())?.origin !== url.origin) { throw invalid(); }
		const [currentWidth, currentHeight] = win.getContentSize();
		if (width !== currentWidth || height !== currentHeight) {
			if (request.action === 'open') {
				this.dispose();
				throw Error(t("Reopen a local page to inspect it.") + ` (${currentWidth}×${currentHeight} / ${width}×${height})`);
			}
			throw invalid();
		}
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.dispose(), 120000);
		let element: PreviewCapture['element'];
		let results: boolean[] | undefined;
		const { action, x, y, index } = request;
		const execute = (code: string) => win.webContents.executeJavaScriptInIsolatedWorld(101, [{ code }]);
		// Use the same isolated world to keep selection stable when changing layout.
		const helpers = `
			const name = el => (el.id ? '#' + CSS.escape(el.id) : el.localName + Array.from(el.classList).slice(0,3).map(c => '.' + CSS.escape(c)).join('')).slice(0,180);
			const text = el => el.matches('input,textarea,select,[contenteditable]') ? '' : el.innerText.slice(0,120);
		`;
		if (action === 'scroll') {
			if (index !== 1 && index !== -1) { throw invalid(); }
			await execute(`window.scrollBy(0, ${index} * Math.round(innerHeight * 0.75))`);
		} else if (action === 'verify') {
			const checks = request.checks;
			if (!Array.isArray(checks) || !checks.length || checks.length > 16 || checks.some(c =>
				!c || !Array.isArray(c.path) || c.path.length > 64 || c.path.some(n => !Number.isInteger(n) || n < 0 || n > 100000) ||
				typeof c.selector !== 'string' || c.selector.length > 180 || typeof c.text !== 'string' || c.text.length > 120)) { throw invalid(); }
			results = await execute(`(() => {
				${helpers}
				return ${JSON.stringify(checks.map(c => [c.path, c.selector, c.text]))}.map(([path, selector, expected]) => {
					const el = path.reduce((node, i) => node?.children[i], document.documentElement);
					return el instanceof HTMLElement && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
						el.getClientRects().length > 0 && name(el) === selector && text(el) === expected;
				});
			})()`);
		} else if (action !== 'open' && action !== 'capture') {
			if (!['click', 'inspect', 'style', 'reset', 'parent', 'child'].includes(action)) { throw invalid(); }
			const pick = action === 'click' || action === 'inspect';
			if (pick && (typeof x !== 'number' || typeof y !== 'number' || !(x >= 0 && x < 1 && y >= 0 && y < 1))) { throw invalid(); }
			if (action === 'child' && (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= 40)) { throw invalid(); }
			const style = visualStyle(request.property ?? 'color', request.value ?? request.color);
			if (action === 'style' && !style) { throw invalid(); }
			element = await execute(`(() => {
				${helpers}
				const state = globalThis.__inspector ??= { edits: new WeakMap() };
				let el = ${pick ? `document.elementFromPoint(innerWidth * ${x}, innerHeight * ${y})` : 'state.selected'};
				if (${action === 'parent'}) el = el?.parentElement;
				if (${action === 'child'}) el = el?.children[${action === 'child' ? index : 0}];
				if (!(el instanceof HTMLElement) || !el.isConnected) return;
				if (${action === 'click'}) { el.click(); return; }
				state.selected = el;
				if (!state.edits.has(el)) state.edits.set(el, new Map());
				const edits = state.edits.get(el);
				const style = ${JSON.stringify(action === 'style' ? style : null)};
				if (style) {
					const [key, value] = style;
					const old = edits.get(key) || { value:el.style.getPropertyValue(key), priority:el.style.getPropertyPriority(key) };
					edits.set(key, {...old, next:value});
					el.style.setProperty(key, value, 'important');
				}
				if (${action === 'reset'}) {
					for (const [key, old] of edits) el.style.setProperty(key, old.value, old.priority);
					edits.clear();
				}
				const rect = el.getBoundingClientRect(), computed = getComputedStyle(el), path = [], parents = [];
				for (let n = el; n.parentElement && path.length < 65; n = n.parentElement) {
					path.unshift(Array.prototype.indexOf.call(n.parentElement.children,n));
					parents.unshift(name(n.parentElement));
				}
				const properties = {};
				for (const key of ['display','color','background-color','font-size','font-weight','padding','margin','gap','border-radius','width','height']) properties[key] = computed.getPropertyValue(key);
				return { selector:name(el), text:text(el), path, parents:parents.slice(-6), properties,
					children:Array.from(el.children).slice(0,40).map(name), changes:Object.fromEntries(Array.from(edits, ([k,v]) => [k,v.next])),
					x:rect.left/innerWidth, y:rect.top/innerHeight, width:rect.width/innerWidth, height:rect.height/innerHeight, color:computed.color };
			})()`);
		}
		await delay(180);
		if (win.isDestroyed() || this.window !== win || localPreview(win.webContents.getURL())?.origin !== url.origin) { throw invalid(); }
		const image = await win.webContents.capturePage();
		if (image.isEmpty() || this.window !== win || win.isDestroyed()) { throw invalid(); }
		return { image: image.resize({ width }).toDataURL(), element, results, width, height, network: this.network.slice(), logs: this.logs.slice() };
	}
}
