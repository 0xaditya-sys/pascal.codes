/* Licensed under the MIT License. See License.txt in the project root. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ThreadRelay } = require('../../out/vs/platform/codenith/electron-main/threadRelay.js');
const { threadSnapshot, restoredTurns, validateShared } = require('../../out/vs/platform/codenith/common/threadSync.js');

for (const iteration of [1, 2]) {
	test('repository import to hosted review, desktop approval and rollback · run ' + iteration, async ctx => {
		const { database } = await import('../../codenith-cloud/scripts/test-db.mjs');
		const { default: worker } = await import('../../codenith-cloud/worker/index.js');
		const db = database();
		const pending = [];
		const relay = new ThreadRelay();
		ctx.after(async () => { relay.dispose(); await Promise.allSettled(pending); db.close(); });
		const origin = 'https://stable-test.chatgpt.site';
		const env = { DB: db };
		async function call(input) {
			const response = await worker.fetch(new Request(origin + '/api', {
				method: input ? 'POST' : 'GET',
				headers: { origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'test' },
				body: input ? JSON.stringify(input) : undefined
			}), env, { waitUntil: promise => pending.push(promise) });
			const value = await response.json();
			assert.ok(response.ok, JSON.stringify(value));
			return value;
		}
		const original = 'const limit = 20;   \n';
		const path = 'src/main.js';
		const fetchLocal = globalThis.fetch;
		ctx.mock.method(globalThis, 'fetch', async url => {
			assert.equal(url.href, 'https://api.github.com/repos/test/sample/contents/src/main.js?ref=main');
			return Response.json({ path, type: 'file', encoding: 'base64', size: original.length, sha: 'a'.repeat(40), content: btoa(original) });
		});
		const space = (await call({ action: 'create', name: 'Demo', files: { [path]: '' } })).id;
		const draft = await call({ action: 'github', space, path, ref: 'main', repo: 'test/sample' });
		const rev = (await call({ action: 'save', space, rev: 1, files: { [path]: draft.text } })).rev;
		const backup = (await call({ action: 'export' })).workspaces[0];
		const job = await call({ action: 'run', space, rev, kind: 'tidy' });
		await Promise.all(pending);
		const result = (await call()).jobs[0];
		assert.equal(result.status, 'completed');
		const edit = { path, before: original, after: result.changes[path], state: 'pending' };
		const doc = threadSnapshot({ title: 'Review', root: '/private', turns: [
			{ prompt: 'Tidy', answer: result.report, mode: 'agent', edits: [edit] }
		] }, 'Next step', 'Review', new WeakMap());
		const id = crypto.randomUUID();
		const link = await relay.call('window', { relay: 'open', origin });
		const [port, token] = link.slice(5).split('.');
		const exchange = body => fetchLocal('http://127.0.0.1:' + port + '/', {
			method: 'POST', headers: { origin, authorization: 'Bearer ' + token }, body: JSON.stringify(body)
		});
		async function desktop(body) {
			const answer = relay.call('window', { relay: 'call', body });
			const inquiry = await (await exchange({})).json();
			await exchange({ id: inquiry.id, value: await call(inquiry.body) });
			return answer;
		}
		assert.equal((await desktop({action:'syncSave',id,rev:0,doc})).rev,1);
		await call({action:'syncVote',id,rev:1,turn:0,edit:0,vote:'approve'});
		const votes = new WeakMap();
		const received = restoredTurns(validateShared((await desktop({action:'syncRead',id})).doc),votes)[0].edits[0];
		assert.equal(votes.get(received),'approve');
		assert.equal(received.state,'pending');
		assert.equal((await call()).space.files[path],original);
		await call({action:'apply',space,rev,job:job.id});
		assert.equal((await call()).space.files[path],original.trimEnd()+'\n');
		await call({action:'syncRestore',id,rev:2,from:1});
		assert.equal((await desktop({action:'syncRead',id})).doc.turns[0].edits[0].vote,undefined);
		await call({action:'create',name:'Recovered',files:backup.files});
		assert.equal((await call({action:'export'})).workspaces.find(w=>w.name==='Recovered').files[path],original);
		await call({action:'deleteAccount',confirmation:'DELETE'});
		assert.equal((await db.prepare('SELECT COUNT(*) AS remaining FROM sync_points').bind().first()).remaining,0);
	});
}
