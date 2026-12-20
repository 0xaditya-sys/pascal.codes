/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { BrowserWindow, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { t } from '../common/labels.js';
import { localPreview, previewDimensions, PreviewAction, PreviewCapture } from '../common/preview.js';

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
		if (request.action === 'click' || request.action === 'inspect' || request.action === 'style') {
			const { x, y, color } = request;
			if (typeof x !== 'number' || typeof y !== 'number' || !(x >= 0 && x < 1 && y >= 0 && y < 1)) { throw invalid(); }
			const style = request.action === 'style';
			if (style && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) { throw invalid(); }
			// Only validated coordinates and a hex color enter this fixed isolated-world operation.
			const code = `(() => {
				const el = document.elementFromPoint(innerWidth * ${x}, innerHeight * ${y});
				if (!(el instanceof HTMLElement)) return;
				if (${request.action === 'click'}) { el.click(); return; }
				if (${style}) el.style.setProperty('color', ${JSON.stringify(style ? color : '')}, 'important');
				const rect = el.getBoundingClientRect();
				const selector = el.id ? '#' + CSS.escape(el.id) : el.localName + Array.from(el.classList).slice(0,3).map(c => '.' + CSS.escape(c)).join('');
				return { selector: selector.slice(0,180), text: el.matches('input,textarea,[contenteditable]') ? '' : el.innerText.slice(0,120),
					x:rect.left/innerWidth, y:rect.top/innerHeight, width:rect.width/innerWidth, height:rect.height/innerHeight, color:getComputedStyle(el).color };
			})()`;
			element = await win.webContents.executeJavaScriptInIsolatedWorld(101, [{ code }]);
		}
		await delay(180);
		if (win.isDestroyed() || this.window !== win || localPreview(win.webContents.getURL())?.origin !== url.origin) { throw invalid(); }
		const image = await win.webContents.capturePage();
		if (image.isEmpty() || this.window !== win || win.isDestroyed()) { throw invalid(); }
		return { image: image.resize({ width }).toDataURL(), element, width, height, network: this.network.slice(), logs: this.logs.slice() };
	}
}
