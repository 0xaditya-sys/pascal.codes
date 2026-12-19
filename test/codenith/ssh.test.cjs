/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtemp, writeFile, readFile, rm, mkdir, symlink, realpath } = require('node:fs/promises');
const { homedir, userInfo } = require('node:os');
const { join } = require('node:path');
const { createServer, connect } = require('node:net');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { validHost, validDirectory } = require('../../out/vs/platform/codenith/common/sshProject.js');
const { sshProject } = require('../../out/vs/platform/codenith/electron-main/sshProject.js');
const { CodenithChannel } = require('../../out/vs/platform/codenith/electron-main/codenithChannel.js');

test('SSH accepts aliases and literal POSIX folders but rejects options, inline commands and ambiguous roots', async () => {
	for (const name of ['dev-1', 'amy@work.example', '127.0.0.1']) { assert.equal(validHost(name), true); }
	for (const name of ['-p', 'host:22', 'dev\nother', 'remote -v', 'dev; echo', 'user@-dev', 'ssh://box']) { assert.equal(validHost(name), false); }
	assert.ok(validDirectory('/srv/my project'));
	for (const name of ['/', '../code', '/srv/../tmp', '/a//b', '/a\nb']) { assert.equal(validDirectory(name), false); }
	const channel = new CodenithChannel();
	try {
		await assert.rejects(channel.call('test', 'ssh', { ssh: 'open', target: { host: '-bad', directory: '/srv' } }), /trusted SSH host/);
	} finally { channel.dispose(); }
});

async function startServer(ctx, temp) {
	const key = join(temp, 'identity');
	const host = join(temp, 'host');
	const config = join(temp, 'config');
	const daemon = join(temp, 'sshd_config');
	const known = join(temp, 'known');
	for (const path of [key, host]) { execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path]); }
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address();
	await new Promise(resolve => server.close(resolve));
	await writeFile(daemon, [
		'ListenAddress 127.0.0.1', 'Port ' + port, 'HostKey ' + host, 'AuthorizedKeysFile ' + key + '.pub',
		'PidFile ' + join(temp, 'pid'), 'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
		'UsePAM no', 'AllowUsers ' + userInfo().username, 'DisableForwarding yes', 'PermitTTY no'
	].join('\n') + '\n');
	await writeFile(config, [
		'Host codenith-test', 'Hostname 127.0.0.1', 'User ' + userInfo().username, 'Port ' + port,
		'IdentityFile ' + key, 'IdentitiesOnly yes', 'UserKnownHostsFile ' + known, 'GlobalKnownHostsFile /dev/null'
	].join('\n') + '\n', { mode: 0o600 });
	const proc = spawn('/usr/sbin/sshd', ['-De', '-f', daemon], { stdio: ['ignore', 'ignore', 'pipe'] });
	ctx.after(() => proc.kill());
	let messages = '';
	proc.stderr.on('data', data => messages += data);
	for (let i = 0; i < 50; i++) {
		if (proc.exitCode !== null) { throw Error(messages); }
		const socket = connect(port, '127.0.0.1');
		try { await once(socket, 'connect'); break; } catch { await delay(50); } finally { socket.destroy(); }
	}
	return { config, trust: async () => writeFile(known, '[127.0.0.1]:' + port + ' ' + await readFile(host + '.pub', 'utf8')), log: () => messages };
}

if (process.env.CODENITH_SSH_TEST === '1') {
	test('real SSH checkout, agent proposal, verified upload, new file and concurrent server edits', { timeout: 45000 }, async ctx => {
		// OpenSSH checks ownership of the authorized-keys directory and its ancestors.
		const temp = await mkdtemp(join(await realpath(homedir()), '.codenith-ssh-test-'));
		ctx.after(() => rm(temp, { recursive: true, force: true }));
		const ssh = await startServer(ctx, temp);
		const directory = join(temp, "remote project's files");
		const target = { host: 'codenith-test', directory };
		const remote = join(directory, 'main.js');
		await mkdir(join(directory, 'src'), { recursive: true });
		await writeFile(remote, 'const status = "draft";\n');
		await writeFile(join(directory, 'src/example.js'), 'ok');
		await writeFile(join(directory, 'src/.codenithignore'), 'private.js');
		await writeFile(join(directory, 'src/private.js'), 'private');
		await writeFile(join(directory, '.env'), 'secret');
		await writeFile(join(directory, 'binary'), Buffer.from([0, 1]));
		await writeFile(join(directory, '.gitignore'), 'ignore.me');
		await writeFile(join(directory, 'ignore.me'), 'ignored');
		await symlink(remote, join(directory, 'link.js'));
		const run = data => sshProject(data, new AbortController().signal, ssh.config, temp);
		await assert.rejects(run({ ssh: 'open', target }), /SSH failed/);
		await ssh.trust();
		const project = await run({ ssh: 'open', target }).catch(error => { throw Error(error.message + ' ' + ssh.log()); });
		assert.deepEqual(Object.keys(project.base).sort(), ['main.js', 'src/example.js']);
		const channel = new CodenithChannel();
		ctx.after(() => channel.dispose());
		const turn = await channel.call('test', 'task', { root: project.root, requestId: 'ssh-1', prompt: 'replace "draft" with "ready"',
			history: [], plan: false, ask: false, attachments: ['main.js'], selection: '', model: { provider: 'local', name: 'local' } });
		const file = join(project.root, 'main.js');
		const path = 'main.js';
		const inspect = () => run({ ssh: 'inspect', project, path });
		const upload = expected => run({ ssh: 'upload', project, path, expected });
		assert.equal(turn.edits.length, 1);
		await writeFile(file, turn.edits[0].after);
		const review = await inspect();
		assert.equal(review.conflict, false);
		assert.equal(review.remote, 'const status = "draft";\n');
		await writeFile(file, 'unreviewed text');
		await assert.rejects(upload(review.digest), /changed/);
		await writeFile(file, review.local);
		project.base[path] = await upload(review.digest);
		assert.equal(await readFile(remote, 'utf8'), 'const status = "ready";\n');
		await writeFile(file, 'further change');
		const next = await inspect();
		await writeFile(remote, 'server change');
		await assert.rejects(upload(next.digest), /changed/);
		assert.ok((await inspect()).conflict);
		assert.equal(await readFile(remote, 'utf8'), 'server change');
		const added = { project, path: 'src/new.js' };
		await writeFile(join(project.root, added.path), 'hello');
		const item = await run({ ssh: 'inspect', ...added });
		await run({ ssh: 'upload', ...added, expected: item.digest });
		assert.equal(await readFile(join(directory, added.path), 'utf8'), 'hello');
		await assert.rejects(run({ ssh: 'inspect', project, path: 'src/private.js' }), /excluded/);
	});
}
