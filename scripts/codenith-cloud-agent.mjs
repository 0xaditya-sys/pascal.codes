// The GitHub-hosted agent sees a single text file. It never runs workspace commands.
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { CodenithChannel } from '../out/vs/platform/codenith/electron-main/codenithChannel.js';

const file = process.env.AGENT_PATH || '';
const prompt = process.env.AGENT_TASK?.trim();
if (!prompt || prompt.length > 2000 || file.length > 200 ||
	!file.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9._ -]*$/.test(part)) ||
	!/\.(?:[cm]?[jt]sx?|css|html|md|txt|py|rs|java|go|json|ya?ml|cpp|h)$/i.test(file)) {
	throw new Error('Choose a regular source file and a question up to 2,000 characters.');
}
const source = resolve(file);
const info = await stat(source);
if (!info.isFile() || await realpath(source) !== source || info.size > 24576) {
	throw new Error('Choose a non-linked source file under 24 KiB.');
}
const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(source));
if (text.includes('\0')) { throw new Error('Binary input.'); }
const root = await mkdtemp(join(tmpdir(), 'codenith-review-'));
try {
	const name = basename(file);
	await writeFile(join(root, name), text);
	const model = { provider: 'ollama', name: 'qwen2.5-coder:1.5b' };
	const result = await new CodenithChannel().call('integration', 'task', {
		root, model, requestId: 'cloud-review', prompt, attachments: [name],
		selection: '', history: [], ask: true, plan: false, maxCalls: 4
	});
	if (!result.answer.trim() || result.edits.length || !result.usage.used) { throw new Error('No read-only answer.'); }
	await writeFile(join(process.env.RUNNER_TEMP, 'review.txt'), [file, model.name, '', result.answer].join('\n'), { flag: 'wx' });
	console.log('Completed hosted review in %d model calls.', result.usage.used);
} finally {
	await rm(root, { recursive: true, force: true });
}
