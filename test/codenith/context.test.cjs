/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, writeFile, readFile, mkdir, rename, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');
const { CancellationTokenSource } = require('../../out/vs/base/common/cancellation.js');
const { readStream } = require('../../out/vs/platform/codenith/electron-main/stream.js');

const model = { provider: 'ollama', name: 'fixture' };
async function fixture(ctx) {
	const root = await mkdtemp(join(tmpdir(), 'code index '));
	const channel = new CodenithChannel();
	ctx.after(async () => { channel.dispose(); await rm(root, { recursive: true, force: true }); });
	const write = (path, value) => writeFile(join(root, path), value);
	const task = (prompt, opts = {}, token) => channel.call('main', 'task', {
		root, prompt, requestId: 'demo', attachments: [], history: [], selection: '', plan: false,
		model: { provider: 'local', name: 'Local Tools' }, ...opts
	}, token);
	return { root, channel, write, task };
}

test('semantic lookup finds a differently named implementation after path 900, refreshes only changes, evicts stale results', async ctx => {
	const { root, write, task } = await fixture(ctx);
	for (let i = 0; i < 910; i += 10) {
		await Promise.all(Array.from({ length: 10 }, (_, j) => write('a' + (i + j) + '.ts', 'const count = 2;')));
	}
	await write('z.ts', 'export function authenticateCredentials() { return true; }');
	const query = '/search where does login happen?';
	const first = await task(query);
	assert.equal(first.sources[0].path, 'z.ts');
	assert.equal(first.index.files, 911);
	assert.equal(first.index.symbols, 911);
	assert.equal((await task(query)).index.refreshed, 0);
	await rename(join(root, 'z.ts'), join(root, 'renamed.ts'));
	const again = await task(query);
	assert.equal(again.index.refreshed, 1);
	assert.deepEqual(again.sources, [{ path: 'renamed.ts', line: 1 }]);
	await write('.codenithignore', 'renamed.ts');
	assert.equal((await task(query)).sources?.length ?? 0, 0);
});

test('dense local retrieval caches vectors, reranks unrelated words and leaves offline requests offline', async ctx => {
	const { task, write } = await fixture(ctx);
	await write('pear.ts', 'function f() { return 41; }');
	await write('fig.ts', 'function g() { return 72; }');
	let docs = 0;
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		assert.equal(url, 'http://127.0.0.1:11434/api/embed');
		assert.equal(options.redirect, 'error');
		const vectors = JSON.parse(options.body).input.map(text => {
			if (text.startsWith('search_document')) { docs++; }
			return text.includes('fig') ? [1, 0] : [0, 1];
		});
		return Response.json({ embeddings: vectors });
	});
	await task('/search answer');
	assert.equal(docs, 0);
	for (let i = 0; i < 2; i++) {
		const result = await task('/embed answer');
		assert.equal(result.sources[0].path, 'pear.ts');
		assert.equal(result.index.dense, true);
	}
	assert.equal(docs, 2);
	await write('fig.ts', 'const other = 3;');
	await task('/embed answer');
	assert.equal(docs, 3);
});

test('folder, docs, Git, diagnostics, earlier thread and explicit image context are bounded and traceable', async ctx => {
	const { root, write, task } = await fixture(ctx);
	const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
	git('init', '-q');
	await mkdir(join(root, 'lib'));
	await write('lib/item.ts', 'export const count = 1;');
	await write('private.ts', 'PRIVATE_CANARY');
	git('add', '.');
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
	await write('lib/item.ts', 'export const count = 2;');
	await write('private.ts', 'PRIVATE_CANARY_2');
	await write('.cursorignore', 'private.ts');
	await write('docs.md', 'Guidelines');
	await write('pixel.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
	const context = [
		{ kind: 'docs', name: 'docs' }, { kind: 'git', name: 'Git' },
		{ kind: 'folder', name: 'lib/', path: 'lib' }, { kind: 'image', path: 'pixel.png', name: 'pixel.png' },
		{ kind: 'thread', name: 'Earlier', text: 'earlier answer' },
		{ kind: 'problems', name: 'Problems', problems: [{ path: 'lib/item.ts', line: 1, message: 'diagnostic' }, { path: 'private.ts', line: 1, message: 'PRIVATE_CANARY' }] }
	];
	let payload;
	ctx.mock.method(globalThis, 'fetch', async (_, options) => {
		payload = JSON.parse(options.body);
		return Response.json({ choices: [{ message: { content: '{"action":"finish","message":"ok"}' } }] });
	});
	const result = await task('explain', { context, model });
	assert.ok(result.contextSize <= 16000);
	assert.equal(result.context.length, 6);
	assert.ok(result.sources.some(s => s.path === 'docs.md'));
	assert.ok(result.sources.some(s => s.path === 'lib/item.ts'));
	assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_CANARY/);
	const [text, image] = payload.messages[1].content;
	assert.match(image.image_url.url, /^data:image\/png;base64,/);
	for (const value of ['earlier answer', 'diagnostic', 'Guidelines', 'diff --git', 'count = 2']) { assert.ok(text.text.includes(value), value); }
	await write('.cursorignore', 'pixel.png');
	await assert.rejects(task('explain', { model, context }), /excluded/);
});

const event = content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\r\n\r\n';
const encode = text => new TextEncoder().encode(text);

test('selection edit emits a partial draft before the response ends, then returns a review without a write', async ctx => {
	const { root, channel, write, task } = await fixture(ctx);
	await write('file.ts', 'const n = 1;');
	let body;
	ctx.mock.method(globalThis, 'fetch', async (_, options) => {
		assert.equal(JSON.parse(options.body).stream, true);
		return new Response(new ReadableStream({ start(controller) { body = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
	});
	const first = new Promise(resolve => channel.listen('main', 'progress', 'demo')(e => { if (e.draft) { resolve(e.draft); } }));
	const request = task('change', { model, editOffset: 10, attachments: ['file.ts'], selection: '1' });
	for (let i = 0; i < 400 && !body; i++) { await new Promise(resolve => setTimeout(resolve, 5)); }
	assert.ok(body);
	const bytes = encode(event('{"replacement":"42'));
	body.enqueue(bytes.slice(0, 8));
	body.enqueue(bytes.slice(8));
	assert.equal(await first, '42');
	assert.equal(await readFile(join(root, 'file.ts'), 'utf8'), 'const n = 1;');
	body.enqueue(encode(event('0"}') + 'data: [DONE]\n\n'));
	assert.equal((await request).edits[0].after, 'const n = 420;');
	assert.equal(await readFile(join(root, 'file.ts'), 'utf8'), 'const n = 1;');
});

test('stream handles UTF-8 splits, truncated responses, bad finish reasons and user cancellation', async ctx => {
	const { channel, write, task } = await fixture(ctx);
	const payload = JSON.stringify({ action: 'write', content: 'a\n"🤖"' });
	const bytes = encode(event(payload) + 'data: [DONE]\n\n');
	const response = new Response(new ReadableStream({ start(c) { for (const byte of bytes) { c.enqueue(Uint8Array.of(byte)); } c.close(); } }));
	let draft;
	const signal = new AbortController().signal;
	assert.equal(await readStream(response, signal, text => draft = text, String), payload);
	assert.equal(draft, 'a\n"🤖"');
	for (const ending of ['', 'data: {"choices":[{"finish_reason":"length"}]}\n']) {
		await assert.rejects(readStream(new Response(event(payload) + ending), signal, () => {}, String), /ended early/);
	}
	await write('app.js', 'one');
	const cancel = new CancellationTokenSource();
	ctx.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
		start(controller) { controller.enqueue(encode(event('{"replacement":"draft'))); }
	}), { headers: { 'Content-Type': 'text/event-stream' } }));
	channel.listen('main', 'progress', 'demo')(e => { if (e.draft) { cancel.cancel(); } });
	await assert.rejects(task('replace', { model, editOffset: 0, selection: 'one', attachments: ['app.js'] }, cancel.token), { name: 'AbortError' });
	cancel.dispose();
});

test('Tab imports require a verified local export, a used identifier and a permitted path', async ctx => {
	const { root, channel, write } = await fixture(ctx);
	await write('lib.ts', 'export function render() {}');
	await write('main.ts', 'const n = ');
	let from = './lib';
	ctx.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: JSON.stringify({ insert: 'render()', importName: 'render', importFrom: from }) } }] }));
	const suggest = () => channel.call('main', 'inline', { root, path: 'main.ts', before: 'const n = ', after: '', model });
	assert.equal((await suggest()).statement, "import { render } from './lib';");
	from = '../other';
	assert.equal(await suggest(), 'render()');
	from = './lib';
	await write('.gitignore', 'lib.ts');
	assert.equal(await suggest(), 'render()');
});

test('Preview 2 symbol and documentation lookups update monorepo citations without provider requests',async ctx=>{
	const {root,task,write}=await fixture(ctx);
	let calls=0;
	ctx.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider call');});
	await mkdir(join(root,'packages/core'),{recursive:true});
	await mkdir(join(root,'packages/website'),{recursive:true});
	await write('packages/core/main.ts','// example\nexport function refreshToken() {}\nexport function refresh() {}');
	await write('packages/website/docs.md','# Manual\n\n## Rotation\nUse refreshToken to renew a session.');
	await write('packages/website/example.ts','// Rotation\nrefreshToken();');
	const symbol=()=>task('/symbol refresh',{model});
	const docs=()=>task('/docs Rotation',{model});
	assert.deepEqual((await task('/symbol',{model})).sources,[]);
	assert.deepEqual((await task('/docs',{model})).sources,[]);
	const first=await symbol();
	assert.deepEqual(first.sources,[{path:'packages/core/main.ts',line:3},{path:'packages/core/main.ts',line:2}]);
	const guide=await docs();
	assert.deepEqual(guide.sources,[{path:'packages/website/docs.md',line:3}]);
	assert.match(guide.answer,/renew a session/);
	assert.equal(guide.index.refreshed,0);
	await rename(join(root,'packages/core/main.ts'),join(root,'packages/core/token.ts'));
	await write('packages/core/token.ts','export function refreshKey() {}');
	const moved=await symbol();
	assert.deepEqual(moved.sources,[{path:'packages/core/token.ts',line:1}]);
	assert.equal(moved.index.refreshed,1);
	assert.doesNotMatch(moved.answer,/refreshToken/);
	await write('packages/website/.codenithignore','docs.md');
	assert.deepEqual((await docs()).sources,[]);
	await rm(join(root,'packages/core/token.ts'));
	assert.deepEqual((await symbol()).sources,[]);
	assert.equal(calls,0);
});

test('retrieval reaches a late package beyond both the old path cap and the reusable chunk cache', async ctx => {
	const { root, write, task } = await fixture(ctx);
	const filler = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;';
	for (let i = 0; i < 6020; i += 20) {
		await Promise.all(Array.from({ length: 20 }, (_, j) => write('a' + (i + j) + '.ts', filler)));
	}
	await mkdir(join(root, 'z/core'), { recursive: true });
	await write('z/core/result.ts', '// payment\nexport function reconcileLedger() { return 204; }');
	let body;
	ctx.mock.method(globalThis, 'fetch', async (_, options) => {
		body = JSON.parse(JSON.parse(options.body).messages[1].content);
		return Response.json({ choices: [{ message: { content: '{"action":"finish","message":"ok"}' } }] });
	});
	const result = await task('Locate reconcileLedger', { model });
	assert.equal(result.index.files, 6021);
	assert.equal(result.index.symbols, 24081);
	assert.equal(result.index.limited, false);
	assert.deepEqual(result.sources[0], { path: 'z/core/result.ts', line: 2 });
	assert.equal(body.files[0], 'z/core/result.ts');
	assert.ok(body.files.length <= 900 && JSON.stringify(body.files).length <= 16001);
	assert.match(body.relevantCode[0].text, /return 204/);
});

test('symbol mentions rebind a moved declaration and omit newly ignored code and cited history', async ctx => {
	const { root, channel, write, task } = await fixture(ctx);
	await mkdir(join(root, 'lib'));
	const path = 'lib/auth.ts';
	await write(path, 'export function authorize() { return 3; }');
	const lookup = () => channel.call('main', 'symbols', { root, symbolQuery: 'auth' });
	const picks = await lookup();
	assert.deepEqual(picks, [{ path, line: 1, symbol: 'authorize' }]);
	const context = [{ kind: 'symbol', name: 'authorize', ...picks[0] }];
	await write(path, '// moved\nexport function authorize() { return 49; }\nexport const unrelated = 8;');
	let calls = 0, payload;
	ctx.mock.method(globalThis, 'fetch', async (_, options) => {
		calls++;
		payload = JSON.parse(JSON.parse(options.body).messages[1].content);
		return Response.json({ choices: [{ message: { content: '{"action":"finish","message":"ok"}' } }] });
	});
	const result = await task('explain', { model, context });
	assert.deepEqual(result.sources, [{ path, line: 2 }]);
	assert.equal(payload.context[0].name, path + ':2');
	assert.match(payload.context[0].text, /return 49/);
	assert.doesNotMatch(payload.context[0].text, /unrelated/);
	await write('lib/.codenithignore', 'auth.ts');
	assert.deepEqual(await lookup(), []);
	await assert.rejects(task('explain', { model, context }), /excluded/);
	await assert.rejects(task('explain', { model, context: [{ kind: 'thread', name: 'old', text: 'private', sources: result.sources }] }), /excluded/);
	assert.equal(calls, 1);
	const history = [{ prompt: 'previous', answer: 'PRIVATE_CANARY', sources: result.sources }, { prompt: 'safe', answer: 'public' }];
	await task('authorize', { model, history });
	assert.doesNotMatch(JSON.stringify(payload), /auth\.ts|PRIVATE_CANARY|return 49/);
	assert.deepEqual(payload.history, [['safe','public']]);
});

test('docs context ranks headings outside the first twelve documents and image links recheck rules', async ctx => {
	const { root, channel, write, task } = await fixture(ctx);
	for (let i = 0; i < 16; i++) { await write('doc' + i + '.md', '# Other\nNo match'); }
	await write('z.markdown', '# Guide\n## Rotation\nRenew your key');
	const path = 'icon.png';
	await write(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
	const open = () => channel.call('main', 'imageSource', { root, path });
	assert.equal(await open(), join(root, path));
	const context = [{ kind: 'docs', name: 'Docs' }, { kind: 'image', path, name: path }];
	let payload;
	ctx.mock.method(globalThis, 'fetch', async (_, options) => {
		payload = JSON.parse(options.body);
		return Response.json({ choices: [{ message: { content: '{"action":"finish","message":"ok"}' } }] });
	});
	const result = await task('Rotation', { model, context });
	assert.deepEqual(result.sources, [{ path: 'z.markdown', line: 2 }, { path, line: 1, image: true }]);
	assert.match(payload.messages[1].content[0].text, /Renew your key/);
	assert.match(payload.messages[1].content[1].image_url.url, /^data:image\/png/);
	await write('.gitignore', 'icon.png');
	await assert.rejects(open(), /excluded/);
	assert.ok(!(await channel.call('main','mentions',{root})).includes(path));
});

test('visual references reach the vision request once and the local artist accepts only PNGs', async ctx => {
	const { task, root, channel, write } = await fixture(ctx);
	await write('page.html', '<p>Demo</p>');
	const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
	let sent;
	ctx.mock.method(globalThis, 'fetch', async (url, options) => {
		sent = JSON.parse(options.body);
		if (url === 'http://127.0.0.1:7860/sdapi/v1/txt2img') {
			assert.equal(options.redirect, 'error');
			return Response.json({ images: [sent.prompt === 'logo' ? pixel : 'invalid'] });
		}
		return Response.json({ choices: [{ message: { content: '{"action":"finish","message":"ok"}' } }] });
	});
	const png = await channel.call('main', 'generateAsset', { root, imagePrompt: 'logo' });
	assert.equal(png, 'data:image/png;base64,' + pixel);
	assert.deepEqual(sent, { prompt: 'logo', width: 512, height: 512, steps: 20, batch_size: 1, save_images: false });
	await assert.rejects(channel.call('main', 'generateAsset', { root, imagePrompt: 'broken' }));
	const screenshot = { kind: 'image', name: 'Screenshot', text: png };
	const result = await task('Rebuild the screenshot', { model, context: [screenshot] });
	assert.equal(sent.messages[1].content[1].image_url.url, png);
	assert.doesNotMatch(JSON.stringify(result), /iVBOR/);
	await assert.rejects(task('Invalid', { model, context: [{ ...screenshot, text: 'invalid' }] }));
	await assert.rejects(task('Too many', { model, context: Array(3).fill(screenshot) }));
});

test('search rechecks ignored paths, missing files and replaced directories even on cache hits',async ctx=>{
	const {root,write}=await fixture(ctx);
	const {SemanticIndex}=require('../../out/vs/platform/codenith/electron-main/semanticIndex.js');
	const index=new SemanticIndex();
	const find=(signal=new AbortController().signal)=>index.search(root,['pkg/item.ts'],'fetchItem',signal,s=>s,false,'symbol');
	await mkdir(join(root,'pkg'));
	await write('pkg/item.ts','export function fetchItem() {}');
	assert.equal((await find()).hits[0].path,'pkg/item.ts');
	assert.equal((await find()).health.refreshed,0);
	await write('pkg/.cursorignore','item.ts');
	assert.equal((await find()).hits.length,0);
	await write('pkg/.cursorignore','');
	assert.equal((await find()).hits.length,1);
	await rename(join(root,'pkg'),join(root,'original'));
	assert.equal((await find()).hits.length,0);
	await require('node:fs/promises').symlink(join(root,'original'),join(root,'pkg'),'junction');
	assert.equal((await find()).hits.length,0);
	await assert.rejects(find(AbortSignal.abort()),{name:'AbortError'});
});

test('project commands require an explicit safe file and recheck exclusions on selection', async ctx => {
	const root = await mkdtemp(join(tmpdir(), 'project-commands-'));
	ctx.after(() => rm(root, { recursive: true, force: true }));
	const channel = new CodenithChannel();
	ctx.after(() => channel.dispose());
	const list = () => channel.call('main', 'projectPrompts', { root });
	const read = path => channel.call('main', 'readProjectPrompt', { root, path });
	const command = '.cursor/commands/review.md';
	const rule = '.codenith/rules/style.mdc';
	for (const path of ['.cursor/commands', '.codenith/rules']) { await mkdir(join(root,path), { recursive:true }); }
	await writeFile(join(root,command), 'Review the diff\n');
	await writeFile(join(root,rule), 'Use tabs');
	await writeFile(join(root,'.cursor/commands/secrets.md'), 'excluded');
	assert.deepEqual(await list(), [rule, command]);
	assert.equal(await read(command), 'Review the diff');
	assert.equal(await read(rule), 'Use tabs');
	await assert.rejects(read('.cursor/commands/../../README.md'));
	await assert.rejects(read('.cursor/commands/secrets.md'));
	await writeFile(join(root,'.cursorignore'), 'review.md\n');
	assert.deepEqual(await list(), [rule]);
	await assert.rejects(read(command));
	for (const bytes of [Buffer.from([255]), 'x\0y', 'a'.repeat(16001)]) {
		await writeFile(join(root,rule), bytes);
		await assert.rejects(read(rule));
	}
	await rename(join(root,'.codenith/rules'), join(root,'external'));
	await require('node:fs/promises').symlink(join(root,'external'), join(root,'.codenith/rules'), 'junction');
	assert.deepEqual(await list(), []);
	await assert.rejects(read(rule));
});

test('nested commands preserve their namespace and reject ignored directories and traversal', async ctx => {
	const {root,channel,write}=await fixture(ctx);
	const path='.cursor/commands/team/release/audit.md';
	await mkdir(join(root,'.cursor/commands/team/release'),{recursive:true});
	await write(path,'Audit the release');
	const list=()=>channel.call('main','projectPrompts',{root});
	const read=path=>channel.call('main','readProjectPrompt',{root,path});
	assert.deepEqual(await list(),[path]);
	assert.equal(await read(path),'Audit the release');
	await assert.rejects(read('.cursor/commands/team/../team/release/audit.md'));
	await write('.cursor/commands/.gitignore','team/\n');
	assert.deepEqual(await list(),[]);
	await assert.rejects(read(path));
});

test('model prompts receive only applicable project rules and re-evaluate them on subsequent turns', async ctx => {
	const {root,write,task}=await fixture(ctx);
	await mkdir(join(root,'src/app'),{recursive:true});
	await mkdir(join(root,'.cursor/rules/team'),{recursive:true});
	await mkdir(join(root,'.codenith/rules'),{recursive:true});
	await write('AGENTS.md','Root instructions');
	await write('src/app/x.ts','export const x=1;');
	await write('.cursor/rules/team/scoped.mdc','---\nglobs: ["src/**/*.{tsx,ts}", "lib/*.js"]\nalwaysApply: false\n---\nFrontend style');
	await write('.codenith/rules/core.mdc','---\nalwaysApply: true\n---\nAll files');
	await write('.codenith/rules/block.mdc','---\nglobs:\n  - "**/*.ts"\n  - "**/*.js"\n---\nBlock rules');
	await write('.cursor/rules/ignored.mdc','---\nalwaysApply: true\n---\nExcluded');
	await write('.cursorignore','ignored.mdc\n');
	await write('.cursor/rules/manual.mdc','---\nalwaysApply: false\n---\nOnly by hand');
	await write('.cursor/rules/other.mdc','---\nglobs: "**/*.py"\n---\nPython only');
	let input;
	ctx.mock.method(globalThis,'fetch',async(_,options)=>{
		input=JSON.parse(JSON.parse(options.body).messages[1].content);
		return Response.json({choices:[{message:{content:'{"action":"finish","message":"ok"}'}}]});
	});
	const run=()=>task('Examine these files',{model,attachments:['src/app/x.ts']});
	const turn=await run();
	for(const value of ['Root instructions','All files','Frontend style','Block rules']) { assert.ok(input.projectRules.includes(value),input.projectRules); }
	assert.doesNotMatch(input.projectRules,/Excluded|Only by hand|Python only|alwaysApply/);
	assert.equal(turn.steps.filter(x=>x.includes('scoped.mdc')).length,1);
	assert.ok(!input.files.some(path=>path.includes('.mdc')));
	await write('.cursor/rules/team/scoped.mdc','---\nglobs: "*.py"\n---\nFrontend style');
	await run();
	assert.doesNotMatch(input.projectRules,/Frontend style/);
});
