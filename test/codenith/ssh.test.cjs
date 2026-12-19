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
const { validHost, validDirectory, sshArgs } = require('../../out/vs/platform/codenith/common/sshProject.js');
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

async function startServer(ctx, temp, tty = false) {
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
		tty ? 'UsePAM yes' : 'UsePAM no', 'AllowUsers ' + userInfo().username, 'DisableForwarding yes', 'PermitTTY yes'
	].join('\n') + '\n');
	await writeFile(config, [
		'Host codenith-test', 'Hostname 127.0.0.1', 'User ' + userInfo().username, 'Port ' + port,
		'IdentityFile ' + key, 'IdentitiesOnly yes', 'UserKnownHostsFile ' + known, 'GlobalKnownHostsFile /dev/null'
	].join('\n') + '\n', { mode: 0o600 });
	// Only the disposable CI runner starts a privileged loopback daemon to allocate a real PTY.
	const args = ['/usr/sbin/sshd', '-De', '-f', daemon];
	const proc = spawn(tty ? 'sudo' : args.shift(), tty ? ['-n', ...args] : args, { stdio: ['ignore', 'ignore', 'pipe'] });
	ctx.after(() => {
		if (proc.exitCode !== null || !proc.pid) { return; }
		if (tty) { execFileSync('sudo', ['-n', 'kill', '-TERM', String(proc.pid)]); }
		else { proc.kill(); }
	});
	let messages = '';
	proc.stderr.on('data', data => messages += data);
	for (let i = 0; i < 50; i++) {
		if (proc.exitCode !== null) { throw Error(messages); }
		const socket = connect(port, '127.0.0.1');
		try { await once(socket, 'connect'); break; } catch { await delay(50); } finally { socket.destroy(); }
	}
	return { config, trust: async () => writeFile(known, '[127.0.0.1]:' + port + ' ' + await readFile(host + '.pub', 'utf8')), log: () => messages };
}

test('terminal and file sessions pin the same SSH options and pass literal project paths', () => {
	const target = { host: 'test', directory: "/work/project's file $HOME" };
	const args = sshArgs(target, true);
	assert.equal(args[0], '-tt');
	assert.deepEqual(args.slice(1, -1), sshArgs(target, false).slice(1));
	assert.ok(args.includes('-oStrictHostKeyChecking=yes'));
	assert.ok(!args.at(-1).includes('$HOME'));
	assert.throws(() => sshArgs({ ...target, host: '-i' }, true));
});

if (process.env.CODENITH_SSH_TEST === '1') {
	const tty = process.env.CODENITH_SSH_PTY_TEST === '1';
	test('remote terminal runs in the project over OpenSSH' + (tty ? ' with PTY' : ' without PTY'), { timeout: 30000 }, async ctx => {
		const temp = await mkdtemp(join(await realpath(homedir()), '.codenith-terminal-'));
		ctx.after(() => rm(temp, { recursive: true, force: true }));
		const ssh = await startServer(ctx, temp, tty);
		await ssh.trust();
		const directory = join(temp, "project's $HOME");
		await mkdir(directory);
		const args = sshArgs({ host: 'codenith-test', directory }, true);
		if (!tty) { args[0] = '-T'; }
		const client = spawn('ssh', ['-F', ssh.config, ...args], { timeout: 14000 });
		let log = '';
		client.stdout.on('data', chunk => log += chunk);
		client.stderr.on('data', chunk => log += chunk);
		client.stdin.end((tty ? 'test -t 0 && ' : '') + 'pwd -P > terminal-output.txt\nexit\n');
		const [code] = await once(client, 'close');
		await delay(100);
		assert.equal(code, 0, log + ssh.log());
		assert.equal((await readFile(join(directory, 'terminal-output.txt'), 'utf8')).trim(), directory);
	});

	test('sync propagates saved files in both directions, avoids dirty buffers, conflicts, exclusions and deletions', { timeout: 45000 }, async ctx => {
		const temp = await mkdtemp(join(await realpath(homedir()), '.codenith-sync-'));
		ctx.after(() => rm(temp, { recursive: true, force: true }));
		const ssh = await startServer(ctx, temp);
		await ssh.trust();
		const directory = join(temp, 'project');
		await mkdir(directory);
		const server = path => join(directory, path);
		for (const file of ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts']) { await writeFile(server(file), 'base'); }
		const run = data => sshProject(data, new AbortController().signal, ssh.config, temp);
		const project = await run({ ssh: 'open', target: { host: 'codenith-test', directory } });
		const local = path => join(project.root, path);
		const sync = (additions = false) => run({ ssh: 'sync', project, skip: ['d.ts'], additions });
		await writeFile(local('a.ts'), 'local change');
		await writeFile(server('b.ts'), 'remote change');
		await writeFile(server('c.ts'), 'remote conflict');
		await writeFile(local('c.ts'), 'local conflict');
		await writeFile(server('d.ts'), 'dirty');
		await rm(server('e.ts'));
		await rm(local('f.ts'));
		await writeFile(local('client.ts'), 'new local');
		await writeFile(server('server.ts'), 'new remote');
		await writeFile(server('.codenithignore'), 'private.ts');
		await writeFile(local('private.ts'), 'private');
		const result = await sync();
		assert.equal(result.sent, 1);
		assert.deepEqual(result.conflicts.sort(), ['c.ts', 'e.ts', 'f.ts']);
		assert.equal(await readFile(server('a.ts'), 'utf8'), 'local change');
		assert.equal(await readFile(server('c.ts'), 'utf8'), 'remote conflict');
		assert.equal(await readFile(server('f.ts'), 'utf8'), 'base');
		assert.equal(await readFile(local('d.ts'), 'utf8'), 'base');
		assert.equal(await readFile(local('e.ts'), 'utf8'), 'base');
		assert.equal(result.pulls.length, 1);
		const [pull] = result.pulls;
		assert.equal(pull.path, 'b.ts');
		assert.equal(pull.before, 'base');
		assert.equal(pull.after, 'remote change');
		await writeFile(local(pull.path), pull.after);
		Object.assign(project.base, result.updated, { [pull.path]: pull.digest });
		const next = await sync(true);
		assert.equal(next.sent, 1);
		assert.equal(await readFile(server('client.ts'), 'utf8'), 'new local');
		assert.deepEqual(next.pulls.map(p => p.path), ['server.ts']);
		await assert.rejects(readFile(server('private.ts')), { code: 'ENOENT' });
	});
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
