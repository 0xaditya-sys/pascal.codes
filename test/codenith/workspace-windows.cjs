// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
'use strict';
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
	for (let i = 0; i < 100; i++) {
		const result = await fn().catch(() => undefined);
		if (result) { return result; }
		await sleep(250);
	}
	throw Error('Timed out waiting for ' + label);
}
async function run(start) {
	const profile = path.resolve(start?'start-profile':'workspace-profile');
	const root = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'workspace-')), 'Atlas');
	fs.mkdirSync(path.join(profile, 'User'), {recursive:true});
	fs.mkdirSync(path.join(root, 'src'), {recursive:true});
	fs.mkdirSync(path.join(root, 'public'));
	fs.mkdirSync(path.join(root,'.cursor','commands','team'),{recursive:true});
	fs.writeFileSync(path.join(root,'.cursor','commands','team','audit.md'),'Review the diff');
	fs.mkdirSync('workspace-shots',{recursive:true});
	fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({
		'workbench.startupEditor':'none','workbench.tips.enabled':false,'window.restoreWindows':'none',
		'window.dialogStyle':'custom','window.titleBarStyle':'custom','editor.minimap.enabled':false
	}));
	fs.writeFileSync(path.join(root,'README.md'),'# Atlas\n\nA small dashboard for reviewing team activity.');
	fs.writeFileSync(path.join(root,'package.json'),'{"name":"atlas","private":true}');
	fs.writeFileSync(path.join(root,'src','activity.ts'),'export type Activity = { name: string; href: string };\n');
	const file = path.join(root,'index.html');
	fs.writeFileSync(file,[
		'<!doctype html>','<html lang="en">','  <head>','    <meta charset="UTF-8">',
		'    <meta name="viewport" content="width=device-width, initial-scale=1">',
		'    <title>Atlas · Team activity</title>','  </head>','  <body>',
		'    <header>','      <h1>Team activity</h1>','      <a href="/projects">All projects</a>','    </header>',
		'    <main id="dashboard">','      <section aria-label="Recent changes">',
		'        <h2>Recent changes</h2>','        <ol id="activity"></ol>','      </section>','    </main>',
		'    <script type="module" src="/src/activity.ts"></script>','  </body>','</html>',''
	].join('\n'));
	const app = process.env.CODENITH_TEST_BINARY || path.resolve('Codenith/Codenith.exe');
	const proc = spawn(app,['--user-data-dir',profile,'--disable-workspace-trust','--remote-debugging-address=127.0.0.1','--remote-debugging-port='+(start?9333:9331),...(start?[]:[root])],{cwd:path.dirname(app),stdio:'ignore'});
	let browser, page;
	try {
		browser = await until(()=>chromium.connectOverCDP('http://127.0.0.1:'+(start?9333:9331),{timeout:800}),'desktop');
		page = await until(async()=>browser.contexts()[0].pages().find(p=>p.url().includes('workbench.html')),'workbench');
		page.setDefaultTimeout(14000);
		await page.setViewportSize({width:1366,height:720});
		const mode = name=>page.locator('.codenith-modes [data-mode="'+name+'"]').click();
		const surface = name=>until(async()=>{
			for(const frame of page.frames()){
				if(await frame.locator('body.'+name+' #prompt').count().catch(()=>0)) { return frame; }
			}
		},name);
		const capture = async name=>{
			await page.mouse.move(2,2);
			await sleep(600);
			await page.screenshot({path:'workspace-shots/'+name+'.png'});
		};
		if(start){
			const launcher=page.locator('.codenith-launcher');
			await launcher.waitFor();
			assert.deepEqual(await launcher.locator('.launch-actions button').allTextContents(),['Open project','Clone repo','Connect via SSH']);
			await launcher.locator('h2').waitFor();
			await capture('launch');
			await mode('agent');
			await launcher.waitFor({state:'hidden'});
			const home=await surface('full');
			if(process.env.CODENITH_TEST_BINARY) {
				const menu=async()=>{
					await home.locator('#preferences:visible,#quickSettings:visible').first().click();
					await home.locator('#updateButton').click();
					return page.locator('.quick-input-widget:visible').first();
				};
				const picker=await menu();
				await picker.getByText('Disable automatic updates',{exact:true}).first().click();
				const marker=path.join(profile,'windows-updates','disabled');
				await until(async()=>fs.existsSync(marker),'installed update switch');
				const again=await menu();
				await again.getByText('Enable automatic updates',{exact:true}).first().click();
				await until(async()=>!fs.existsSync(marker),'re-enable updates');
				console.log('PASS - activated installed update service and persisted both choices');
			}
			console.log('PASS - empty launch offers project, clone, SSH and recent projects');
			return;
		}
		await page.locator('.codenith-shortcuts').waitFor();
		const initialDock=await surface('dock');
		await initialDock.locator('#dockNew').waitFor();
		for (const label of ['Agent','Split','Editor']) {
			const modeButton=page.locator('.codenith-modes button[data-mode="'+label.toLowerCase()+'"]');
			assert.equal((await modeButton.innerText()).trim(),label);
			assert.ok(await modeButton.evaluate(el=>{
				const range=document.createRange();
				range.selectNodeContents(el.lastChild);
				const text=range.getBoundingClientRect(), box=el.getBoundingClientRect();
				return text.width>16 && text.height>8 && text.x>=box.x-1 && text.right<=Math.min(box.right+1,innerWidth);
			}));
		}
		await initialDock.locator('body[data-accent=white]').waitFor();
		assert.equal(await initialDock.locator('body').evaluate(el=>getComputedStyle(el).getPropertyValue('--accent').trim()),'#ffffff');
		console.log('PASS - visible Agent, Split and Editor labels with white default accent');
		await capture('editor-empty');
		await initialDock.locator('#mode').click();
		await initialDock.locator('#choices [aria-label="Plan"]').click();
		await initialDock.locator('#mode span').filter({hasText:'Plan'}).waitFor();
		await initialDock.locator('#mode').click();
		await initialDock.locator('#choices [aria-label="Agent"]').click();
		await initialDock.locator('#mode span').filter({hasText:'Agent'}).waitFor();
		await mode('agent');
		const agent = await surface('full');
		await agent.locator('#workspacePicker strong').filter({hasText:'Atlas'}).waitFor();
		const theme = async (palette,accent)=>{
			await agent.locator('#preferences:visible,#quickSettings:visible,#projectPrefs:visible').first().click();
			await agent.locator('#openLook').click();
			await agent.locator('#palettes [value='+palette+']').check();
			await agent.locator('#accents [value='+accent+']').check();
			if (palette==='paper') { await capture('appearance'); }
			await agent.locator('#saveLook').click();
			await page.locator('.monaco-workbench[data-codenith-theme='+palette+']').waitFor();
			await page.locator(palette==='paper'?'.monaco-workbench.vs':'.monaco-workbench.vs-dark').first().waitFor();
		};
		const checkGraphite = async frame => {
			await until(async () => frame.locator('main').evaluate(el => getComputedStyle(el).backgroundColor === 'rgb(24, 24, 24)'), 'graphite canvas');
			assert.deepEqual(await page.locator('.monaco-workbench').first().evaluate(el => {
				const style = getComputedStyle(el);
				const probe = document.createElement('span');
				el.append(probe);
				try {
					return ['titleBar-activeBackground','sideBar-background','menu-background','panel-background','terminal-background','statusBar-background','editor-background'].map(key => {
						probe.style.backgroundColor = style.getPropertyValue('--vscode-' + key);
						return getComputedStyle(probe).backgroundColor;
					});
				} finally { probe.remove(); }
			}), [...Array(6).fill('rgb(20, 20, 20)'), 'rgb(24, 24, 24)']);
		};
		await checkGraphite(agent);
		await capture('agent-dark');
		await theme('paper','white');
		await capture('agent-light');
		await mode('editor');
		const lightDock=await surface('dock');
		await lightDock.locator('body[data-theme=paper][data-accent=white]').waitFor();
		await page.locator('.codenith-shortcuts button').filter({hasText:'Show Terminal'}).click();
		await page.locator('.part.panel:visible').first().waitFor();
		await page.locator('.part.sidebar .monaco-list-row').filter({hasText:'index.html'}).first().dblclick();
		await page.locator('.part.editor .tab.active').filter({hasText:'index.html'}).first().waitFor();
		await capture('editor-light');
		await mode('agent');
		await agent.locator('#moreChat').click();
		await agent.locator('[data-chat=projectPrompts]').click();
		const audit=page.locator('.quick-input-widget:visible .monaco-list-row').filter({hasText:'audit'}).first();
		await audit.waitFor();
		await until(async()=>audit.evaluate(el=>{
			if (!el.classList.contains('focused')) { return false; }
			const canvas=document.createElement('canvas');
			canvas.width=canvas.height=1;
			const ctx=canvas.getContext('2d');
			ctx.fillStyle=getComputedStyle(el).backgroundColor;
			ctx.fillRect(0,0,1,1);
			const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;
			return a>0 && Math.max(r,g,b)-Math.min(r,g,b)<=3;
		}),'neutral command picker highlight');
		await capture('project-commands');
		await audit.click();
		await until(async()=>await agent.locator('#prompt').inputValue()==='Review the diff','project command draft');
		assert.equal(await agent.locator('.answer').count(),0);
		await agent.locator('#prompt').fill('/team/audit Check docs');
		await agent.locator('#submit').click();
		await until(async()=>await agent.locator('#prompt').inputValue()==='Review the diff\n\nCheck docs','nested slash command');
		assert.equal(await agent.locator('.answer').count(),0);
		console.log('PASS - nested command picker and slash path inserted drafts without sending');
		await agent.locator('#prompt').fill('Find TODOs');
		await agent.locator('#submit').click();
		await agent.locator('.answer').first().waitFor();
		await agent.locator('#newConversation').click();
		await agent.locator('body.home').waitFor();
		await agent.locator('#prompt').fill('Explore project');
		await agent.locator('#submit').click();
		await agent.locator('.answer').first().waitFor();
		await agent.locator('#prompt').fill('Add a filter for recent changes.');
		await mode('split');
		await page.locator('.monaco-workbench.codenith-split').waitFor();
		await page.locator('.part.sidebar .monaco-list-row').filter({hasText:'index.html'}).first().dblclick();
		await page.locator('.part.editor .tab.active').filter({hasText:'index.html'}).first().waitFor();
		await agent.locator('#projectPanel').waitFor();
		assert.equal(await agent.locator('#prompt').inputValue(),'Add a filter for recent changes.');
		const left=await page.locator('.codenith-agent-workspace').boundingBox();
		const tree=await page.locator('.part.sidebar').first().boundingBox();
		const code=await page.locator('.part.editor').first().boundingBox();
		assert.ok(left.width>=320 && tree.x>=left.x+left.width-2 && code.x>=tree.x+tree.width-2,JSON.stringify({left,tree,code}));
		const recent=agent.locator('#taskGroups .recentTask');
		if (!(await recent.evaluate(el=>el.open))) { await recent.locator('summary').click(); }
		await recent.locator('.task-entry').filter({hasText:'Find TODOs'}).first().waitFor();
		await capture('workspace-light');
		await theme('graphite','white');
		await checkGraphite(agent);
		await capture('workspace-dark');
		const bounds=await page.locator('.codenith-agent-workspace').boundingBox();
		assert.ok(Math.abs(bounds.x)<2 && Math.abs(bounds.width-left.width)<2,JSON.stringify({left,bounds}));
		await mode('editor');
		const dock=await surface('dock');
		await dock.locator('body[data-accent=white]').waitFor();
		await until(async()=>await dock.locator('#prompt').inputValue()==='Add a filter for recent changes.','unsent draft');
		await checkGraphite(dock);
		await capture('editor-dark');
		await dock.locator('#dockNew').click();
		await dock.locator('#pastChats').waitFor();
		await dock.locator('#mode').click();
		await capture('editor-modes');
		await dock.locator('#mode').click();
		await dock.locator('.past-chat').filter({hasText:'Explore project'}).first().click();
		await until(async()=>await dock.locator('#prompt').inputValue()==='Add a filter for recent changes.','return from Past Chats');
		await dock.locator('#prompt').fill('Keep the latest changes.');
		await mode('split');
		await agent.locator('#projectPanel').waitFor();
		await until(async()=>await agent.locator('#prompt').inputValue()==='Keep the latest changes.','draft from dock');
		await mode('editor');
		const reopened=await surface('dock');
		await until(async()=>await reopened.locator('#prompt').inputValue()==='Keep the latest changes.','reopened dock draft');
		await mode('agent');
		await agent.locator('#prompt').waitFor();
		assert.ok(await page.locator('.monaco-workbench.codenith-split').count()===0);
		await agent.locator('#moreChat').click();
		await agent.locator('[data-chat=history]').click();
		await agent.locator('#chatQuery').fill('Find TODOs');
		await agent.locator('.chat-match').filter({hasText:'Find TODOs'}).first().waitFor();
		await capture('history');
		await agent.locator('#chatQuery').press('Enter');
		await agent.locator('#conversation .turn.chat-found').filter({hasText:'Find TODOs'}).first().waitFor();
		await agent.locator('#conversation .fork-chat').first().click();
		await agent.locator('#title').filter({hasText:'Fork · Find TODOs'}).waitFor({state:'attached'});
		assert.equal(await agent.locator('.accept').count(),0);
		await agent.locator('#moreChat').click();
		await agent.locator('[data-chat=renameChat]').click();
		const name=page.locator('.quick-input-widget:visible input').first();
		await name.fill('Atlas review');
		await name.press('Enter');
		await agent.locator('#title').filter({hasText:'Atlas review'}).waitFor({state:'attached'});
		await agent.locator('#moreChat').click();
		await agent.locator('[data-chat=exportChat]').click();
		await page.locator('.part.editor .monaco-editor:visible .view-line').filter({hasText:/Atlas\s+review/}).first().waitFor();
		assert.ok(!fs.existsSync(path.join(root,'Atlas review.md')));
		await capture('export-markdown');
		console.log('PASS - native chat history, message jump, fork, rename and unsaved Markdown export');
		console.log('PASS - native three-column workspace, file editing surface, theme changes, dock and drafts');
		if (process.env.CODENITH_TEST_MODELS) {
			await mode('agent');
			await agent.locator('#newConversation').click();
			const received = [];
			const server = require('node:http').createServer(async (req, res) => {
				let raw = '';
				for await (const part of req) { raw += part; }
				received.push({ path: req.url, body: JSON.parse(raw), auth: req.headers.authorization });
				res.writeHead(200, { 'Content-Type': 'application/json' });
				const content = JSON.stringify({ action: 'finish', message: 'Local fixture completed' });
				res.end(JSON.stringify({ usage: { prompt_tokens: 42, completion_tokens: 6 }, choices: [{ message: { content } }] }));
			});
			await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
			try {
				const row = text => page.locator('.quick-input-widget:visible .monaco-list-row').filter({ hasText: text }).first();
				const input = page.locator('.quick-input-widget:visible input:visible').first();
				const setting = async key => {
					await agent.locator('#preferences:visible,#quickSettings:visible').first().click();
					await agent.locator('[data-setting=' + key + ']').click();
				};
				await setting('custom');
				await until(async () => (await input.inputValue({ timeout: 500 })).includes('/chat/completions'), 'custom address');
				await input.fill('http://127.0.0.1:' + server.address().port + '/v1/chat/completions');
				await input.press('Enter');
				await until(async () => (await input.inputValue({ timeout: 500 })) === '', 'custom model prompt');
				await input.fill('fixture-local');
				await input.press('Enter');
				await page.locator('.quick-input-widget:visible input[type=password]').press('Enter');
				await page.locator('.monaco-dialog-box .monaco-button').first().click();
				await agent.locator('#provider').filter({ hasText: 'fixture-local' }).waitFor();
				await setting('controls');
				await row('Reasoning effort').click();
				await row('Medium').click();
				await setting('controls');
				await row('Context window').click();
				await input.fill('32768');
				await input.press('Enter');
				await agent.locator('#prompt').fill('Describe the project.');
				await agent.locator('#submit').click();
				await agent.locator('.answer').filter({ hasText: 'Local fixture completed' }).waitFor();
				await agent.locator('.usage').filter({ hasText: '42 in · 6 out' }).waitFor();
				assert.equal(received.length, 1);
				assert.equal(received[0].auth, undefined);
				assert.equal(received[0].path, '/v1/chat/completions');
				assert.equal(received[0].body.reasoning_effort, 'medium');
				assert.equal(received[0].body.max_tokens, 2048);
				await capture('model-controls');
				console.log('PASS - confirmed loopback endpoint, effort, context and final usage in the desktop UI');
			} finally { server.close(); }
		}
	} catch(error) {
		if(page){
			console.error('Frames',page.frames().map(frame=>frame.url().split('?')[0].slice(0,105)));
			console.error('Dock structure',await page.locator('.codenith-assistant').evaluateAll(panes=>panes.map(pane=>[pane.offsetWidth,pane.offsetHeight,pane.querySelectorAll('iframe').length])));
			await page.screenshot({path:'workspace-shots/failure.png'}).catch(()=>{}); }
		throw error;
	} finally {
		await browser?.close().catch(()=>{});
		proc.kill();
	}
}
run(true).then(()=>run(false)).catch(error=>{console.error(error);process.exitCode=1;});
