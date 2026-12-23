// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { createHash } from 'node:crypto';
import { closeSync, createWriteStream, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { checkUpdates } from './check-updates.mjs';

const maximum = 512 * 1024 * 1024;
const redirectedHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);

// Digest and length come only from release discovery. Redirects may carry a
// temporary GitHub asset signature, so do not persist or log redirect URLs.
async function stage(update, cache, request) {
	if (update.size > maximum) { throw Error('Setup too large'); }
	const signal = AbortSignal.timeout(300000);
	let response = await request(update.url, { redirect:'manual', signal });
	if ([301,302,303,307,308].includes(response.status)) {
		const next = new URL(response.headers.get('location'));
		if (next.protocol !== 'https:' || next.username || next.password || next.port || !redirectedHosts.has(next.hostname)) {
			throw Error('Unexpected asset host');
		}
		response = await request(next.href, { redirect:'error', signal });
	}
	if (response.status !== 200 || !response.body) { throw Error('Setup unavailable'); }
	const dir = await mkdtemp(join(cache, 'stage-'));
	const file = join(dir, 'Codenith-Setup.exe');
	try {
		let received = 0;
		const hash = createHash('sha256');
		await pipeline(response.body, async function* (source) {
			for await (const bytes of source) {
				received += bytes.length;
				if (received > update.size) { throw Error('Unexpected length'); }
				hash.update(bytes);
				yield bytes;
			}
		}, createWriteStream(file, { flags:'wx', mode:0o600 }), { signal });
		if (received !== update.size || hash.digest('hex') !== update.sha256) { throw Error('Setup integrity check failed'); }
		return { file, dir, update };
	} catch (error) {
		await rm(dir, { recursive:true, force:true });
		throw error;
	}
}

export function installOnExit({ file, update, current }, root, launch = spawn) {
	// Revalidate staged bytes on the synchronous shutdown path before executing.
	// Keep shutdown memory bounded even when setup is hundreds of MiB.
	const fd = openSync(file, 'r');
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.size !== update.size || !stat.size || stat.size > maximum) {
			throw Error('Setup changed after verification');
		}
		const chunk = Buffer.allocUnsafe(Math.min(stat.size, 1024 * 1024));
		const hash = createHash('sha256');
		let left = stat.size;
		while (left > 0) {
			const count = readSync(fd, chunk, 0, Math.min(left, chunk.length), null);
			if (!count) { throw Error('Setup changed after verification'); }
			hash.update(chunk.subarray(0, count));
			left -= count;
		}
		if (fstatSync(fd).size !== stat.size || hash.digest('hex') !== update.sha256) {
			throw Error('Setup changed after verification');
		}
	} finally {
		closeSync(fd);
	}
	const args = ['/VERYSILENT','/SUPPRESSMSGBOXES','/SP-','/NORESTART','/NOCLOSEAPPLICATIONS',
		'/UPDATEPID=' + process.pid,'/FROMVERSION=' + current,'/DIR=' + root];
	const child = launch(file, args, { cwd:dirname(file), detached:true, windowsHide:true, stdio:'ignore', shell:false });
	child.once?.('error', () => { /* Retry discovery on the next launch. */ });
	child.unref();
}

export async function createUpdater({ current, cache, request = fetch, onQuit, install, notify }) {
	await mkdir(cache, { recursive:true, mode:0o700 });
	const marker = join(cache, 'disabled');
	const channel = current.includes('-preview.') ? 'preview' : 'stable';
	let enabled = !existsSync(marker);
	let staged, pending;
	let revision = 0;
	// Ignore leftover executable files. Only a verified in-memory release can run.
	for (const entry of await readdir(cache,{withFileTypes:true})) {
		if (!entry.isDirectory() || !/^stage-[a-zA-Z0-9]{6}$/.test(entry.name)) { continue; }
		const path = join(cache,entry.name);
		if (Date.now() - statSync(path).mtimeMs > 86400000) { await rm(path,{recursive:true,force:true}).catch(()=>{}); }
	}
	const ready = () => 'Codenith ' + staged.update.version + ' is ready and will install on exit.';
	const status = () => staged ? ready() : 'Codenith ' + current + ' · Automatic updates ' + (enabled ? 'on' : 'off');
	onQuit(() => {
		if (!staged || (enabled && existsSync(marker))) { return; }
		try { install(staged); } catch { /* Leave the installed version intact and retry next launch. */ }
	});
	async function download(generation) {
		const update = await checkUpdates(current, channel, request, 'setup');
		if (generation !== revision) { return status(); }
		if (!update) { return 'Codenith ' + current + ' is up to date.'; }
		const candidate = await stage(update,cache,request);
		if (generation !== revision) {
			await rm(candidate.dir, {recursive:true,force:true});
			return status();
		}
		staged = { ...candidate, current };
		try { notify?.(ready()); } catch { /* Notification support is optional. */ }
		return ready();
	}
	return async action => {
		if (action === 'status') { return status(); }
		if (action === 'disable') {
			await writeFile(marker, 'off', {flag:'a'});
			enabled = false;
			revision++;
			const old = staged;
			staged = undefined;
			if (old) { await rm(old.dir,{recursive:true,force:true}); }
			return status();
		}
		if (action === 'enable') {
			await rm(marker,{force:true});
			enabled = true;
			return status();
		}
		if (action !== 'check' && action !== 'automatic') { throw Error('Unknown update action'); }
		if (staged || (!enabled && action === 'automatic')) { return status(); }
		pending ??= download(revision).finally(()=>{ pending=undefined; });
		return pending;
	};
}

export async function startUpdates() {
	const { app, Notification } = await import('electron');
	const root = dirname(process.execPath);
	const product = JSON.parse(readFileSync(join(root,'resources','app','product.json'),'utf8'));
	if (product.applicationName !== 'codenith') { throw Error('Unexpected product'); }
	const updater = await createUpdater({
		current:product.codenithVersion,
		cache:join(app.getPath('userData'),'windows-updates'),
		onQuit:callback=>app.once('quit',callback),
		notify:body=>{
			if (Notification.isSupported()) {
				new Notification({ title:'Codenith update ready', body, silent:true }).show();
			}
		},
		install:candidate=>installOnExit(candidate,root)
	});
	const automatic = () => updater('automatic').catch(()=>{});
	setTimeout(automatic,30000).unref();
	setInterval(automatic,6*60*60*1000).unref();
	return updater;
}
