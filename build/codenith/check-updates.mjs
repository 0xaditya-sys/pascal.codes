// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Shared release discovery. Only the per-user updater requests setup executables.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = '0xaditya-sys/pascal.codes';
const endpoint = 'https://api.github.com/repos/' + repo + '/releases';
const publicRoot = 'https://github.com/' + repo + '/releases/';
function parseVersion(value) {
	if (typeof value !== 'string' || value.length > 48) { return; }
	const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-preview\.([1-9]\d*))?$/.exec(value);
	if (!parts || parts[0] !== value) { return; }
	const numbers = parts.slice(1).map(n => n === undefined ? Number.MAX_SAFE_INTEGER : Number(n));
	if (!numbers.every(Number.isSafeInteger) || parts[4] && numbers[3] === Number.MAX_SAFE_INTEGER) { return; }
	return { numbers, preview: Boolean(parts[4]) };
}

function newer(left, right) {
	for (let i = 0; i < left.length; i++) {
		if (left[i] !== right[i]) { return left[i] > right[i]; }
	}
	return false;
}

export function selectUpdate(releases, current, channel = 'stable', kind = 'portable') {
	const installed = parseVersion(current);
	if (!['portable', 'setup'].includes(kind) || !installed || !['stable', 'preview'].includes(channel)) { throw new Error('Use a valid Codenith version and stable or preview channel.'); }
	if (!Array.isArray(releases)) { throw new Error('Unexpected GitHub release response.'); }
	let best = installed.numbers;
	let result;
	for (const row of releases) {
		if (row?.draft !== false || !Array.isArray(row.assets) || typeof row.tag_name !== 'string' || !row.tag_name.startsWith('v')) { continue; }
		const version = row.tag_name.slice(1);
		const parsed = parseVersion(version);
		if (!parsed || row.prerelease !== parsed.preview || (parsed.preview && channel !== 'preview') || !newer(parsed.numbers, best)) { continue; }
		const name = 'Codenith-' + version + (kind === 'setup' ? '-user-setup-x64.exe' : '-windows-x64.zip');
		const matches = row.assets.filter(item => item?.name === name);
		if (matches.length !== 1) { continue; }
		const [asset] = matches;
		const url = publicRoot + 'download/' + row.tag_name + '/' + name;
		if (asset.browser_download_url !== url || asset.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
			typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) { continue; }
		best = parsed.numbers;
		result = { version, url, size: asset.size, sha256: asset.digest.slice(7), release: publicRoot + 'tag/' + row.tag_name };
	}
	return result ?? null;
}

export async function checkUpdates(current, channel = 'stable', request = fetch, kind = 'portable') {
	selectUpdate([], current, channel, kind);
	const rows = [];
	const signal = AbortSignal.timeout(20000);
	for (let page = 1; page <= 5; page++) {
		const response = await request(endpoint + '?per_page=100&page=' + page, {
			headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Codenith-update-check' },
			signal, redirect: 'error'
		});
		if (!response.ok) { throw new Error('GitHub release check failed with HTTP ' + response.status); }
		const batch = await response.json();
		if (!Array.isArray(batch) || batch.length > 100) { throw new Error('Unexpected GitHub release response.'); }
		rows.push(...batch);
		if (batch.length < 100) { return selectUpdate(rows, current, channel, kind); }
	}
	throw new Error('Release history exceeds the check limit. View GitHub Releases directly.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
	const [, , current, channel = 'stable'] = process.argv;
	try {
		const update = await checkUpdates(current, channel);
		console.log(JSON.stringify({ current, channel, update }, null, 2));
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
