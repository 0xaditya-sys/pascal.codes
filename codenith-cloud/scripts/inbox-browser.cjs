/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function appearanceSmoke(browser) {
	const {appearanceControls, appearanceCss, appearanceScript, workspaceMark} = await import('../worker/appearance.js');
	const file = require('node:path').resolve(__dirname, '../../codenith-web/index.html');
	const html = require('node:fs').readFileSync(file, 'utf8').replaceAll('\r\n','\n');
	for (const part of [appearanceControls, appearanceCss, appearanceScript, workspaceMark]) {
		assert.ok(html.includes(part.trim()), 'Offline Web is out of sync with the shared appearance controls');
	}
	const page = await browser.newPage({viewport:{width:1280,height:860}});
	page.setDefaultTimeout(5000);
	await page.goto(require('node:url').pathToFileURL(file).href);
	await page.locator('#start').waitFor();
	const swatches = await page.locator('#uiAccent option').evaluateAll(items=>items.map(option=>option.value));
	assert.deepEqual(swatches,['forest','teal','blue','violet','rose','amber']);
	for (const mode of ['light','dark']) {
		await page.selectOption('#uiMode',mode);
		const colors = new Set();
		for (const accent of swatches) {
			await page.selectOption('#uiAccent',accent);
			const color = await page.locator('#import').evaluate(btn=>getComputedStyle(btn).backgroundColor);
			colors.add(color);
		}
		assert.equal(colors.size,6);
		await page.selectOption('#uiAccent',mode==='light'?'forest':'blue');
		await page.screenshot({path:'appearance-shots/web-'+mode+'.png'});
	}
	await page.goto('http://127.0.0.1:5164/');
	await page.locator('#compose').waitFor();
	for (const mode of ['light','dark']) {
		await page.selectOption('#uiMode',mode);
		await page.selectOption('#uiAccent',mode==='light'?'forest':'violet');
		await page.screenshot({path:'appearance-shots/cloud-'+mode+'.png'});
	}
	await page.close();
	console.log('PASS appearance parity across Cloud and offline Web, six distinct accents in each mode');
}

async function teamSmoke(browser) {
	const {database}=await import('./test-db.mjs');
	const {default:app}=await import('../worker/index.js');
	const DB=database();
	const errors=[];
	const open=async user=>{
		const page=await browser.newPage({viewport:{width:1200,height:850}});
		page.on('pageerror',error=>errors.push(error.message));
		page.setDefaultTimeout(8000);
		const origin='https://team.example.test';
		await page.route(origin+'/**',async route=>{
			const req=route.request();
			const response=await app.fetch(new Request(req.url(),{
				method:req.method(),headers:{origin,'content-type':'application/json','oai-authenticated-user-id':user},
				body:req.postData()??undefined
			}),{DB},{});
			await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
		});
		await page.goto(origin);
		await page.click('#teamOpen');
		await page.waitForFunction(()=>!document.querySelector('#teamArea').inert);
		return page;
	};
	const prompt=async(page,button,answer)=>{
		page.once('dialog',dialog=>dialog.accept(answer));
		await page.click(button);
		await page.waitForFunction(()=>!document.querySelector('#teamArea').inert);
	};
	try {
		const origin='https://team.example.test';
		const seeded=await app.fetch(new Request(origin+'/api',{
			method:'POST',headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'owner'},
			body:JSON.stringify({action:'create',name:'Demo',files:{'app.js':'// TODO review   ','omit.txt':'not shared'}})
		}),{DB},{});
		assert.equal(seeded.status,201);
		const owner=await open('owner');
		const editor=await open('editor');
		await prompt(owner,'#addTeam','Design');
		const ownerButton=name=>owner.getByRole('button',{name,exact:true});
		await owner.click('#teamBilling');
		owner.once('dialog',dialog=>dialog.accept());
		await ownerButton('Start sandbox subscription').click();
		await owner.getByLabel('Monthly budget',{exact:true}).fill('5');
		await owner.getByLabel('Monthly cap per member',{exact:true}).fill('2');
		await ownerButton('Save budget').click();
		await owner.getByText('0 of 5 requests used',{exact:false}).waitFor();
		const downloading=owner.waitForEvent('download');
		await ownerButton('Download invoice').click();
		const invoice=await downloading;
		assert.match(invoice.suggestedFilename(),/^codenith-sandbox-.*[.]txt$/);
		assert.match(require('node:fs').readFileSync(await invoice.path(),'utf8'),/Amount due USD 0.00/);
		await owner.click('#billingDone');
		await ownerButton('Share saved files').click();
		await owner.getByLabel('app.js',{exact:true}).check();
		owner.once('dialog',dialog=>dialog.accept());
		await ownerButton('Share selected files').click();
		await ownerButton('Project memory').click();
		await owner.locator('#workBody textarea').fill('Keep the welcome screen accessible.');
		await ownerButton('Save memory').click();
		await owner.locator('#workPanel').waitFor({state:'hidden'});
		const addSetting=async(scope,kind,name,fill)=>{
			await ownerButton(scope).click();
			await owner.locator('#workBody select[aria-label="Setting type"]').selectOption(kind);
			await ownerButton('Add entry').click();
			await owner.locator('#workBody input[aria-label="Entry name"]').fill(name);
			await fill();
			await ownerButton('Save entry').click();
			await owner.locator('#workPanel').waitFor({state:'hidden'});
		};
		await addSetting('Team settings','skill','Clean up',async()=>{
			await owner.locator('#workBody select[aria-label="Skill operation"]').selectOption('tidy');
			await owner.locator('#workBody textarea').fill('Remove trailing spaces.');
		});
		await addSetting('Project settings','knowledge','UI guide',async()=>{
			await owner.locator('#workBody textarea').fill('Keep controls accessible.');
		});
		await owner.selectOption('#memberRole','editor');
		await prompt(owner,'#inviteUser','Alex');
		const code=await owner.inputValue('#inviteCode');
		assert.equal(code.length,43);
		await prompt(editor,'#joinTeam',code);
		await editor.getByText('Alex · editor',{exact:true}).waitFor();
		assert.equal(await editor.locator('#inviteUser').isVisible(),false);
		await editor.click('#teamBilling');
		await editor.getByText('Your share · 0 of 2 requests',{exact:true}).waitFor();
		assert.equal(await editor.getByText('Download invoice',{exact:true}).count(),0);
		assert.equal(await editor.getByText('Save budget',{exact:true}).count(),0);
		await editor.click('#billingDone');
		console.log('PASS team plan, shared budget, member cap, owner invoice download and editor isolation');
		await editor.selectOption('#assignMember',{label:'Alex'});
		await prompt(editor,'#addDraft','Check empty states');
		await owner.click('#reloadTeams');
		await owner.getByText('Check empty states · Alex',{exact:true}).waitFor();
		assert.equal(await owner.inputValue('#inviteCode'),'');
		await editor.locator('#sharedTasks button').click();
		await editor.getByPlaceholder('Comment for this team').fill('Ready to review');
		await editor.getByText('Post comment',{exact:true}).click();
		await editor.locator('#workBody p').filter({hasText:'Ready to review'}).waitFor();
		await owner.locator('#sharedTasks button').click();
		await owner.locator('#workBody p').filter({hasText:'Ready to review'}).waitFor();
		await owner.locator('#workBody select[aria-label="Shared project"]').selectOption({label:'Demo'});
		await ownerButton('Save assignment').click();
		await owner.locator('#workBody pre').filter({hasText:'Keep the welcome screen accessible.'}).waitFor();
		await editor.locator('#workBody pre').filter({hasText:'Keep the welcome screen accessible.'}).waitFor();
		assert.equal(await editor.locator('#workBody option').filter({hasText:'omit.txt'}).count(),0);
		await editor.getByPlaceholder('Search shared knowledge').fill('accessible');
		await editor.locator('#workBody summary').filter({hasText:'UI guide'}).click();
		await editor.locator('#workBody pre').filter({hasText:'Keep controls accessible.'}).waitFor();
		await editor.locator('#workBody select[aria-label="Operation"]').selectOption('skill/Clean up');
		await editor.getByText('Remove trailing spaces.',{exact:true}).waitFor();
		await editor.getByRole('button',{name:'Start run',exact:true}).click();
		await ownerButton('Approve review').waitFor({timeout:15000});
		await ownerButton('Approve review').click();
		await owner.locator('#workBody p').filter({hasText:'approved · Demo'}).waitFor();
		await owner.click('#closeWork');
		await ownerButton('Demo · r2').waitFor();
		await owner.waitForFunction(()=>!document.querySelector('#teamArea').inert);
		owner.once('dialog',dialog=>dialog.accept());
		await owner.locator('#members button').click();
		await owner.getByText('Check empty states · Unassigned',{exact:true}).waitFor();
		await owner.waitForFunction(()=>!document.querySelector('#teamArea').inert);
		await owner.click('#teamAdmin');
		await owner.getByLabel('Allow all configured models').uncheck();
		owner.once('dialog',dialog=>dialog.accept());
		await ownerButton('Save model policy').click();
		await owner.locator('#workPanel').waitFor({state:'hidden'});
		await owner.waitForFunction(()=>!document.querySelector('#teamArea').inert);
		await owner.click('#teamAdmin');
		const exporting=owner.waitForEvent('download');
		await ownerButton('Export audit log').click();
		const audit=await exporting;
		const records=require('node:fs').readFileSync(await audit.path(),'utf8').trim().split('\n').map(line=>JSON.parse(line));
		assert.ok(records.some(row=>row.event==='member.removed'));
		assert.ok(records.some(row=>row.event==='models.changed'));
		const reporting=owner.waitForEvent('download');
		await ownerButton('Download admin report').click();
		const report=JSON.parse(require('node:fs').readFileSync(await (await reporting).path(),'utf8'));
		assert.equal(report.counts.members,0);
		assert.equal(report.policy.version,1);
		await owner.getByLabel('Allow remote MCP requests').uncheck();
		await ownerButton('Save privacy settings').click();
		await owner.locator('#workPanel').waitFor({state:'hidden'});
		await owner.waitForFunction(()=>!document.querySelector('#teamArea').inert);
		await owner.click('#teamAdmin');
		assert.equal(await owner.getByLabel('Allow remote MCP requests').isChecked(),false);
		const teamDownload=owner.waitForEvent('download');
		await ownerButton('Download team backup').click();
		const teamBackupPath=await (await teamDownload).path();
		await owner.click('#closeWork');
		console.log('PASS owner policy, privacy, admin report and audit download after membership removal');
		await editor.locator('#workPanel').waitFor({state:'hidden'});
		await editor.click('#reloadTeams');
		await editor.locator('#teamControls').waitFor({state:'hidden'});
		assert.equal(await editor.locator('#sharedTasks .entry').count(),0);
		assert.deepEqual(errors,[]);
		await owner.click('#teamDone');
		await owner.click('#settingsButton');
		await owner.waitForFunction(()=>document.querySelector('#accountMessage').textContent!=='Working…');
		await owner.click('#diagnose');
		await owner.locator('#diagnostics').filter({hasText:'0 usage differences'}).waitFor();
		const supportDownload=owner.waitForEvent('download');
		await owner.click('#supportFile');
		const safe=JSON.parse(require('node:fs').readFileSync(await (await supportDownload).path(),'utf8'));
		assert.doesNotMatch(JSON.stringify(safe),/app\.js|owner|Design|Demo|TODO/);
		const billingDownload=owner.waitForEvent('download');
		await owner.click('#usageReport');
		const ledger=JSON.parse(require('node:fs').readFileSync(await (await billingDownload).path(),'utf8'));
		assert.equal(ledger.periods[0].status,'matched');
		await owner.click('#readConnections');
		await owner.getByText('No reply subscriptions configured.',{exact:true}).waitFor();
		await owner.click('#incidentCheck');
		owner.once('dialog',dialog=>dialog.accept());
		await ownerButton('Start incident hold').click();
		await owner.getByText('Incident hold active',{exact:true}).waitFor();
		owner.once('dialog',dialog=>dialog.accept());
		await ownerButton('Resolve incident').click();
		await owner.getByText('No active hold',{exact:true}).waitFor();
		await owner.setInputFiles('#teamArchive',teamBackupPath);
		await owner.fill('#restoreName','Restored design');
		owner.once('dialog',dialog=>dialog.accept());
		await owner.click('#restoreTeam');
		await owner.locator('#restoreTeamNote').filter({hasText:'Restored design'}).waitFor();
		assert.equal((await DB.prepare('SELECT count(*) n FROM teams WHERE owner=?').bind('owner').first()).n,2);
		assert.deepEqual(errors,[]);
		console.log('PASS support report, ledger, incident lifecycle, connection status and isolated team restore');
		const saving=owner.waitForEvent('download');
		await owner.click('#export');
		const file=await (await saving).path();
		const payload=JSON.parse(require('node:fs').readFileSync(file,'utf8'));
		payload.workspaces[0].name='damaged';
		await owner.setInputFiles('#backup',{name:'damaged.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
		await owner.getByText(/Could not verify this workspace backup/).waitFor();
		assert.equal(await owner.locator('#restoreForm').isVisible(),false);
		await owner.setInputFiles('#backup',file);
		await owner.getByText('Backup checksum matches.',{exact:true}).waitFor();
		await owner.click('#restoreCopy');
		await owner.locator('#settings').waitFor({state:'hidden'});
		assert.equal((await DB.prepare('SELECT count(*) n FROM spaces WHERE owner=?').bind('owner').first()).n,2);
		console.log('PASS private diagnostics, damaged backup detection and restore to a separate copy');
		await owner.close();
		await editor.close();
		console.log('PASS team invite, selected files, inherited skill, knowledge search, project memory, comments, assignment, live cleanup, independent approval and revocation');
	} finally {
		DB.close();
	}
}

async function companionSmoke(browser) {
	const page=await browser.newPage({viewport:{width:375,height:790}});
	const errors=[];
	page.on('pageerror',e=>errors.push(e.message));
	page.setDefaultTimeout(10000);
	const root='http://127.0.0.1:5164';
	const post=async value=>{
		const response=await page.request.post(root+'/api',{data:value});
		assert.ok(response.ok(),await response.text());
		return response.json();
	};
	const file='<button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>';
	const files={'index.html':file,'main.js':'demo   \n'};
	const space=(await post({action:'create',name:'Companion',files})).id;
	await page.goto(root+'/companion/');
	await page.selectOption('#uiMode','dark');
	await page.selectOption('#uiAccent','teal');
	assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#71d7c9');
	await page.selectOption('#uiMode','light');
	assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#00736d');
	await page.selectOption('#space',space);
	await page.locator('#note').filter({hasText:'Revision 1'}).waitFor();
	await page.click('#newTask summary');
	if (process.env.CODENITH_UI_SHOTS) {
		for (const mode of ['dark','light']) {
			await page.selectOption('#uiMode',mode);
			await page.screenshot({path:'appearance-shots/companion-'+mode+'.png'});
		}
	}
	await page.selectOption('#kind','tidy');
	await page.click('#run');
	await page.getByRole('button',{name:'Cancel job'}).first().waitFor();
	await page.getByRole('button',{name:'Review changes'}).first().click();
	await page.locator('#diff').filter({hasText:'main.js'}).waitFor();
	await page.click('#reject');
	await page.locator('#jobs .tag').filter({hasText:'rejected'}).first().waitFor();
	await page.click('#newTask summary');
	await page.click('#run');
	await page.getByRole('button',{name:'Review changes'}).first().click();
	await page.click('#apply');
	await page.locator('#note').filter({hasText:'Applied to the Cloud workspace'}).waitFor();
	await page.click('[data-tab=apps]');
	await page.locator('#path option[value="index.html"]').waitFor({state:'attached'});
	assert.equal(await page.locator('#scope').inputValue(),'private');
	page.once('dialog',d=>d.accept());
	await page.click('#publish');
	await page.locator('#open').waitFor();
	const link=await page.inputValue('#url');
	assert.ok(link.startsWith(root+'/live#'));
	const viewer=await browser.newPage({viewport:{width:390,height:844}});
	viewer.setDefaultTimeout(8000);
	viewer.on('pageerror',e=>errors.push(e.message));
	await viewer.goto(link);
	const frame=viewer.frameLocator('iframe');
	await frame.locator('#counter').click();
	assert.equal(await frame.locator('#counter').innerText(),'1');
	assert.equal(await frame.locator('#counter').evaluate(()=>{try{return !!parent.document;}catch{return false;}}),false);
	await post({action:'save',space,rev:2,files:{'index.html':'<h1>New snapshot</h1>'}});
	await page.click('[data-tab=tasks]');
	await page.click('#refresh');
	await page.waitForFunction(()=>data.space.rev===3);
	await page.click('[data-tab=apps]');
	page.once('dialog',d=>d.accept());
	await page.getByRole('button',{name:'Publish update'}).click();
	await page.locator('#note').filter({hasText:'Preview updated'}).waitFor();
	await viewer.click('button');
	await frame.locator('h1').filter({hasText:'New snapshot'}).waitFor();
	await page.getByRole('button',{name:'Revoke'}).click();
	await page.locator('#note').filter({hasText:'Preview revoked'}).waitFor();
	await viewer.click('button');
	await viewer.locator('iframe').waitFor({state:'hidden'});
	await page.click('[data-tab=alerts]');
	await page.locator('#activity article').first().waitFor();
	assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
	assert.deepEqual(errors,[]);
	console.log('PASS mobile cloud jobs, review, rejection, approval and interactive live app update, isolation and revocation');
	await viewer.close();await page.close();
}

async function smoke() {
	const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
	try {
		const page = await browser.newPage();
		const errors = [];
		page.setDefaultTimeout(10000);
		page.on('pageerror', error => errors.push(error.message));
		if (process.env.CODENITH_UI_SHOTS) { await appearanceSmoke(browser); }
		await page.goto('http://127.0.0.1:5164/');
		await page.selectOption('#uiMode','light');
		await page.selectOption('#uiAccent','amber');
		await page.reload();
		assert.equal(await page.inputValue('#uiMode'),'light');
		assert.equal(await page.inputValue('#uiAccent'),'amber');
		assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#93550b');
		await page.click('#billingOpen');
		page.once('dialog',dialog=>dialog.accept());
		await page.getByRole('button',{name:'Start sandbox subscription'}).click();
		page.once('dialog',dialog=>dialog.accept());
		await page.getByRole('button',{name:'Cancel at period end'}).click();
		await page.getByRole('button',{name:'Resume renewal'}).waitFor();
		await page.click('#billingDone');
		console.log('PASS personal subscription and cancellation at period end');
		await page.locator('#create').click();
		await page.fill('#name','Inbox');
		await page.press('#name','Enter');
		await page.click('#run');
		await page.getByText('Trigger · manual').waitFor();
		await page.click('#apiManage');
		assert.equal(await page.isChecked('#apiDownload'),false);
		await page.check('#apiCancel');
		await page.check('#apiDownload');
		page.once('dialog',dialog=>dialog.accept());
		await page.click('#apiIssue');
		await page.locator('#apiValue').waitFor();
		assert.equal((await page.inputValue('#apiValue')).length,46);
		await page.locator('#apiList button').waitFor();
		assert.match(await page.innerText('#apiList'),/cancel · download/);
		assert.equal(await page.isChecked('#apiDownload'),false);
		assert.equal(await page.isChecked('#apiCancel'),false);
		await page.click('#apiClose');
		await page.waitForFunction(()=>document.querySelector('#apiValue').value==='');
		await page.click('#apiManage');
		page.once('dialog',dialog=>dialog.accept());
		await page.locator('#apiList button').click();
		await page.locator('#apiList button').waitFor({state:'detached'});
		await page.click('#apiClose');
		console.log('PASS one-time API token display, clearing and revocation');
		await page.click('#allowanceOpen');
		await page.fill('#personalCap','0');
		await page.click('#saveCap');
		await page.locator('#allowanceSummary').filter({hasText:'Limit reached'}).waitFor();
		await page.click('#allowanceClose');
		await page.click('#allowanceOpen');
		await page.locator('#personalCap').waitFor();
		assert.equal(await page.inputValue('#personalCap'),'0');
		await page.fill('#personalCap','');
		await page.click('#saveCap');
		await page.locator('#allowanceSummary').filter({hasText:'No daily cap'}).waitFor();
		await page.click('#allowanceClose');
		console.log('PASS save, reopen and clear the personal limit');
		await page.click('#automations summary');
		await page.fill('#zone','Asia/Kolkata');
		await page.click('#subscribe');
		await page.getByText('Every day · Scan').waitFor();
		await page.selectOption('#eventSource','issue');
		await page.fill('#hookRepo','org/example');
		await page.click('#subscribe');
		await page.locator('#hookDialog').waitFor();
		assert.equal((await page.inputValue('#hookKey')).length,43);
		await page.click('#hookDone');
		await page.waitForFunction(()=>document.querySelector('#hookKey').value==='');
		await page.getByText('Issue opened · Scan').waitFor();
		await page.click('#pauseTriggers');
		await page.getByText('Resume triggers').waitFor();
		await page.reload();
		await page.locator('#spaces button').filter({hasText:'Inbox'}).click();
		await page.getByText('Resume triggers').waitFor();
		await page.click('#pauseTriggers');
		await page.getByText('Triggers enabled').waitFor();
		await page.setViewportSize({width:390,height:844});
		await page.click('#automations summary');
		await page.getByText('Issue opened · Scan').waitFor();
		await page.locator('#rules').scrollIntoViewIfNeeded();
		assert.equal(await page.locator('#rules .entry').count(),2);
		page.once('dialog',dialog=>dialog.accept());
		await page.locator('#rules button').last().click();
		await page.getByText('Issue opened · Scan').waitFor({state:'detached'});
		await page.selectOption('#eventSource','issueCommand');
		await page.fill('#hookRepo','org/example');
		await page.fill('#delegateId','42');
		await page.selectOption('#template','tidy');
		await page.getByText('/codenith tidy',{exact:true}).waitFor();
		await page.click('#subscribe');
		await page.locator('#hookDialog').waitFor();
		await page.click('#hookDone');
		await page.getByText('User 42 · /codenith tidy').waitFor();
		for(const provider of ['github','slack','linear','jira','teams']){
			await page.selectOption('#eventSource',provider);
			await page.locator('#connectionNote').waitFor();
			await page.fill('#hookRepo','org/example');
			await page.click('#subscribe');
			await page.locator('#rules .entry').nth(2+['github','slack','linear','jira','teams'].indexOf(provider)).waitFor();
			assert.equal(await page.locator('#hookDialog').isVisible(),false);
		}
		assert.equal(await page.getByText('Copy hook path',{exact:true}).count(),5);
		assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
		assert.deepEqual(errors,[]);
		await teamSmoke(browser);
		await companionSmoke(browser);
		console.log('PASS five provider connection forms, issue delegation, subscriptions, one-time secret, removal, manual trigger, inbox, pause across reload, resume and mobile width');
	} finally {
		await browser.close();
	}
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });
