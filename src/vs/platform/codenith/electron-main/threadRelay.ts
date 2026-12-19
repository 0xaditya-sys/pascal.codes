/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { createServer, Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { SyncRequest } from '../common/threadSync.js';

interface Pending {
	id: string;
	body: Record<string, unknown>;
	finish: (value?: unknown, error?: string) => void;
}

/** The signed-in browser handles the private Site session. No cookies enter Electron. */
export class ThreadRelay {
	private readonly sessions = new Map<string, { server: Server; pending?: Pending; close: () => void }>();

	dispose(): void {
		for (const entry of this.sessions.values()) { entry.close(); }
	}

	async call(owner: string, input: SyncRequest): Promise<unknown> {
		const current = this.sessions.get(owner);
		if (input.relay === 'call') {
			const body = input.body;
			if (!current || current.pending || !body || !['syncList', 'syncRead', 'syncSave', 'syncHistory'].includes(String(body.action))) { throw Error('Reconnect the cloud tab.'); }
			return new Promise((resolve, reject) => {
				const timeout = setTimeout(() => current.pending?.finish(undefined, 'Cloud tab unavailable. Reconnect to resume.'), 45000);
				current.pending = {
					id: randomUUID(), body, finish: (value, error) => {
						clearTimeout(timeout);
						current.pending = undefined;
						if (error) { reject(Error(error)); } else { resolve(value); }
					}
				};
			});
		}
		current?.close();
		if (input.relay === 'stop') { return; }
		const origin = input.origin;
		if (input.relay !== 'open' || !origin || !/^https:\/\/[a-z0-9-]+\.chatgpt\.site$/.test(origin)) { throw Error('Invalid Site origin.'); }
		const secret = randomUUID() + randomUUID();
		let host = '';
		const server = createServer(async (req, res) => {
			if (!host || req.headers.host !== host || req.headers.origin !== origin || req.url !== '/') { res.writeHead(403).end(); return; }
			res.setHeader('Access-Control-Allow-Origin', origin);
			res.setHeader('Cache-Control', 'no-store');
			if (req.method === 'OPTIONS') {
				res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
				res.setHeader('Access-Control-Allow-Methods', 'POST');
				res.setHeader('Access-Control-Allow-Private-Network', 'true');
				res.writeHead(204).end();
				return;
			}
			if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + secret) { res.writeHead(403).end(); return; }
			try {
				let size = 0;
				const parts: Buffer[] = [];
				for await (const part of req) {
					size += part.length;
					if (size > 1100000) { res.writeHead(413).end(); return; }
					parts.push(part);
				}
				const reply = JSON.parse(Buffer.concat(parts).toString('utf8'));
				const pending = entry.pending;
				if (reply.stop === true) { res.writeHead(204).end(); entry.close(); return; }
				if (pending && reply.id === pending.id) {
					pending.finish(reply.value, typeof reply.error === 'string' ? reply.error.slice(0, 240) : undefined);
				}
				res.setHeader('Content-Type', 'application/json');
				res.end(JSON.stringify(entry.pending ? { id: entry.pending.id, body: entry.pending.body } : {}));
			} catch { res.writeHead(400).end(); }
		});
		server.requestTimeout = 15000;
		server.maxConnections = 8;
		const expire = setTimeout(() => entry.close(), 8 * 3600000);
		const entry: { server: Server; pending?: Pending; close: () => void } = {
			server, close: () => {
				clearTimeout(expire);
				entry.pending?.finish(undefined, 'Cloud sync disconnected.');
				server.close();
				server.closeAllConnections();
				if (this.sessions.get(owner) === entry) { this.sessions.delete(owner); }
			}
		};
		this.sessions.set(owner, entry);
		await new Promise<void>((resolve, reject) => {
			server.once('error', error => { entry.close(); reject(error); });
			server.listen(0, '127.0.0.1', resolve);
		});
		const address = server.address();
		if (!address || typeof address === 'string') { entry.close(); throw Error('Cloud relay unavailable.'); }
		host = '127.0.0.1:' + address.port;
		return 'pair=' + address.port + '.' + secret;
	}
}
