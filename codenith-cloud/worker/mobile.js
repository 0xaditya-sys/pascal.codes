import { appearanceControls, appearanceCss, appearanceScript, workspaceMark } from './appearance.js';
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
export const mobilePage = String.raw`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Codenith · Companion</title>
<style>
:root{font:15px/1.5 system-ui,sans-serif;color-scheme:dark;--teal:#99ebcf;--line:#343942;background:#101215;color:#f1f4fa}
*{box-sizing:border-box}body{margin:auto;max-width:760px;padding:20px 16px 48px}[hidden]{display:none!important}
header,nav,.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}header{justify-content:space-between;margin-bottom:20px}
header strong{letter-spacing:-.6px;font-size:19px}header span{color:var(--teal)}a{color:var(--teal)}
h1{font-size:22px;letter-spacing:-.5px;margin:20px 0 10px}h2,summary{font-size:16px;font-weight:600}
p,small,label,output{color:#b6bfce}output{display:block;min-height:26px;margin-top:8px;font-size:14px;overflow-wrap:anywhere}
button,input,select,textarea{font:inherit;border:1px solid var(--line);border-radius:10px;color:inherit;background:#22262e;padding:9px 12px;min-height:44px;min-width:0;max-width:100%}
input,select,textarea{width:100%;font-size:16px;margin:5px 0 12px}textarea{resize:vertical;min-height:98px}button,summary{cursor:pointer}button:hover{border-color:var(--teal)}
button:disabled{opacity:.55}button.primary{background:var(--teal);color:#102b24;font-weight:650}
nav{border-bottom:1px solid var(--line);gap:0}nav button{background:none;border:0;border-radius:0;flex:1;padding:9px 4px;white-space:nowrap}
nav button[aria-pressed=true]{box-shadow:inset 0 -2px var(--teal);color:var(--teal)}
article,details,dialog{padding:15px;border-radius:16px;background:#191d23;border:1px solid var(--line);margin:12px 0;overflow-wrap:anywhere}
dialog{margin:auto;width:min(680px,96vw);max-height:90dvh}dialog::backdrop{background:#000b}
pre{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:2;font:13px/1.6 ui-monospace,monospace;background:#101215;padding:12px;border-radius:8px;max-height:50vh;overflow:auto}
.tag{color:var(--teal);margin-left:auto;font-size:13px}.bad{color:#ffab9e}.actions{position:sticky;bottom:-15px;background:#191d23;padding-block:10px}

${appearanceCss}
[data-accent] :is(article,details,dialog,.actions,button:not(.primary),textarea) { background:var(--panel); color:var(--ink); }
[data-accent] header { padding:12px; border-radius:14px; }
[data-accent] nav button[aria-pressed=true] { color:var(--accent); background:var(--tint); }
[data-accent] pre { background:var(--side); color:var(--ink); }
[data-accent] .look-picker { margin-left:0; }
[data-accent] .look-picker select { min-height:38px; }
</style></head><body>
<header><strong>${workspaceMark} Codenith</strong><a href="/">Full workspace ↗</a> ${appearanceControls}</header>
<label>Cloud workspace<select id="space" aria-label="Cloud workspace"></select></label>
<nav aria-label="Companion"><button data-tab="tasks" aria-pressed="true">Agents</button><button data-tab="apps">Live apps</button><button data-tab="alerts">Alerts</button></nav>
<output id="note" role="status"></output>
<section id="tasks"><details id="newTask"><summary>Start a cloud job</summary>
<p>Uses the latest saved revision. Local desktop changes stay on your computer.</p>
<select id="kind" aria-label="Task"><option value="audit">Scan for unfinished work</option><option value="tidy">Trim whitespace</option></select>
<div id="modelTask" hidden><label>Model<select id="model"></select></label><textarea id="prompt" maxlength="2000" aria-label="Describe your task" placeholder="Describe your change"></textarea><button id="voice">Dictate</button></div>
<button id="run" class="primary">Start job</button></details>
<div class="row"><h1>Recent jobs</h1><button id="refresh" class="tag">Refresh</button></div>
<div id="jobs"></div></section>
<section id="apps" hidden><h1>Live apps</h1><p>Share one saved HTML file with inline scripts and styles. Inspect it for sensitive data before publishing. Anyone you allow can read and copy its source.</p>
<label>File<select id="path"></select></label>
<details><summary>Review source</summary><pre id="source"></pre></details>
<label>Access<select id="scope"><option value="private">Only me</option><option value="link">Signed-in people with the link</option></select></label>
<label>Expires in<select id="duration"><option value="15">15 minutes</option><option value="60">1 hour</option><option value="1440">24 hours</option></select></label>
<button class="primary" id="publish">Create preview</button>
<article id="receipt" hidden><a target="_blank" rel="noopener noreferrer" id="open">Open preview ↗</a><input aria-label="Temporary preview link" id="url" readonly><button id="copy">Copy link</button><p>Keep this link. It is shown only once.</p></article>
<div id="links"></div></section>
<section id="alerts" hidden><h1>Job alerts</h1><p>Get a generic notification when a cloud job finishes or fails. No filenames, prompts or results appear in the notification. Renew after 30 days.</p>
<div class="row"><button id="enable">Enable or renew</button><button id="disable">Turn off</button></div>
<h2>Activity</h2><div id="activity"></div></section>
<dialog id="review"><h2>Review proposal</h2><div id="diff"></div><div class="row actions"><button id="close">Back</button><button id="reject">Reject</button><button id="apply" class="primary">Apply to Cloud</button></div></dialog>
<script>
'use strict';
${appearanceScript}
const $=id=>document.getElementById(id), note=text=>$('note').textContent=text;
const make=(tag,text,cls='')=>{const el=document.createElement(tag);el.textContent=text;el.className=cls;return el;};
const action=(text,fn)=>{const b=make('button',text);b.onclick=fn;return b;};
const running=j=>['queued','running'].includes(j.status);
const names={tidy:'Trim whitespace',audit:'Scan',replace:'Replace text',gemini:'Model task'};
const epoch='__ACCOUNT_EPOCH__';
let data, seq=0, busy=false, timer, linkId, mic;
async function api(body,id){
 const r=await fetch('/api'+(id?'?space='+encodeURIComponent(id):''),{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-codenith-epoch':epoch},body:body?JSON.stringify(body):undefined});
 if(r.status===401||r.status===410){location.reload();throw Error('Sign in again.');}
 const value=await r.json();if(!r.ok)throw Error(value.error||'Request failed.');return value;
}
function cancelVoice(){
 const old=mic;mic=null;if(old)old.abort();$('voice').textContent='Dictate';
}
function view(tab){
 cancelVoice();
 for(const b of document.querySelectorAll('nav button')){
  const on=b.dataset.tab===tab;b.setAttribute('aria-pressed',on);$(b.dataset.tab).hidden=!on;
 }
 note('');
 if(tab==='apps')listApps().catch(e=>note(e.message));
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>view(b.dataset.tab);
function snapshot(){return {space:data.space.id,rev:data.space.rev};}
async function send(fields,success){
 if(busy||!data?.space)return;
 const base=snapshot();busy=true;$('space').disabled=true;clearTimeout(timer);seq++;
 try{
  const result=await api({...base,...fields});
  if(fields.action==='liveCreate'){
   linkId=result.id;$('url').value=$('open').href=new URL(result.url,location.origin).href;$('receipt').hidden=false;
  }
  if(fields.action==='liveRevoke'&&linkId===fields.id)forgetLink();
  if(fields.action==='run'){$('newTask').open=false;$('prompt').value='';}
  note(success);
 }catch(e){note(e.message);}
 finally{busy=false;$('space').disabled=false;await load(base.space);}
}
function review(job){
 const base=snapshot();$('diff').replaceChildren(make('p',data.space.name+' · Revision '+base.rev));
 const visible=s=>s.replace(/[ \t]+(?=\r?$)/gm,m=>'·'.repeat(m.length));
 for(const [path,body] of Object.entries(job.changes)){
  $('diff').append(make('strong',path),make('p','Saved'),make('pre',visible(data.space.files[path]||'')),make('p','Proposed'),make('pre',visible(body)));
 }
 for(const [control,decision] of [['apply','apply'],['reject','decline']]){
  $(control).onclick=()=>{
   $('review').close();
   if(data.space.id!==base.space||data.space.rev!==base.rev){note('Workspace changed. Review the current version.');return;}
   send({action:decision,job:job.id},decision==='apply'?'Applied to the Cloud workspace.':'Rejected. Saved files are unchanged.');
  };
 }
 $('review').showModal();
}
$('close').onclick=()=>$('review').close();
function drawJobs(){
 $('jobs').replaceChildren();$('activity').replaceChildren();
 for(const job of data.jobs){
  const card=make('article',''),row=make('div','','row');
  const title=names[job.kind]||job.kind;
  row.append(make('strong',title),make('span',job.status,'tag'));
  const when='Revision '+job.rev+' · '+new Date(job.created).toLocaleString();
  card.append(row,make('small',when));
  if(job.report)card.append(make('pre',job.report));
  if(running(job))card.append(action('Cancel job',()=>send({action:'cancel',job:job.id},'Job cancelled.')));
  if(job.rev===data.space.rev&&job.status==='completed'&&Object.keys(job.changes).length)card.append(action('Review changes',()=>review(job)));
  if(job.status==='failed'&&job.rev===data.space.rev&&job.attempt<3&&!data.jobs.some(other=>other.retry_parent===job.id)){
   card.append(action('Retry',()=>{
    if(job.kind==='gemini'&&!confirm('Retry with the original models and allowance? Charges may apply.'))return;
    send({action:'retry',job:job.id,confirmModel:job.kind==='gemini',companion:true},'Retry submitted.');
   }));
  }
  $('jobs').append(card);$('activity').append(make('article',title+' · '+job.status+' · '+when));
 }
 if(!data.jobs.length)$('jobs').append(make('p','No jobs yet. Start a scan above.'));
}
function forgetLink(){linkId=null;$('url').value='';$('open').removeAttribute('href');$('receipt').hidden=true;}
async function load(id,quiet=false){
 if(busy)return;
 const ticket=++seq;clearTimeout(timer);
 try{
  const next=await api(null,id);
  if(ticket!==seq)return;
  const changed=next.space?.id!==data?.space?.id;
  const redraw=changed||!data||data.space?.rev!==next.space?.rev||JSON.stringify(next.jobs)!==JSON.stringify(data.jobs);
  data=next;
  if(changed){forgetLink();cancelVoice();$('prompt').value='';$('review').close();}
  $('space').replaceChildren(...next.spaces.map(s=>new Option(s.name,s.id)));
  if(!next.space){note('Create a workspace in Full workspace first.');$('newTask').hidden=true;$('jobs').replaceChildren();$('publish').disabled=true;$('source').textContent='';$('links').replaceChildren();$('activity').replaceChildren();return;}
  $('space').value=next.space.id;$('newTask').hidden=false;
  if(redraw||!quiet){
   const file=$('path').value;
   $('path').replaceChildren(...Object.keys(next.space.files).filter(p=>/\.html?$/i.test(p)).map(p=>new Option(p,p)));
   if(Array.from($('path').options).some(o=>o.value===file))$('path').value=file;
   $('path').onchange();
   const selected=$('model').value;
   $('model').replaceChildren(...next.models.map(m=>new Option(m,m)));
   if(next.models.includes(selected))$('model').value=selected;
   if(next.model&&!$('kind').querySelector('[value=gemini]'))$('kind').add(new Option('AI task','gemini'));
   drawJobs();if(!$('apps').hidden)await listApps();
  }
  if(!quiet&&!$('note').textContent)note('Revision '+next.space.rev+' · '+next.account);
 }catch(e){if(ticket===seq){note(e.message);if(data?.space)$('space').value=data.space.id;}}
 finally{if(ticket===seq)timer=setTimeout(()=>{if(!document.hidden)load(data?.space?.id,true);},data?.jobs.some(running)?1800:15000);}
}
$('space').onchange=()=>{cancelVoice();load($('space').value);};
$('refresh').onclick=()=>load(data?.space?.id);
$('kind').onchange=()=>{cancelVoice();$('modelTask').hidden=$('kind').value!=='gemini';};
$('run').onclick=()=>{
 if(!data?.space||mic||$('space').value!==data.space.id)return;
 const kind=$('kind').value,route=$('model').value,task=$('prompt').value.trim();
 if(kind==='gemini'&&(!task||!route||!confirm('Send this prompt and saved files to '+route+' on your personal allowance? Charges may apply.')))return;
 send({action:'run',kind,route,task,companion:true},'Job started.');
};
$('voice').onclick=async()=>{
 if(mic){cancelVoice();note('Stopped.');return;}
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 const fallback='Local recognition unavailable. Use the keyboard or Codenith Web.';
 let session;
 try{
  if(!Speech?.available){note(fallback);return;}
  session=new Speech();
  if(!('processLocally' in session)){note(fallback);return;}
  session.processLocally=true;session.lang=navigator.language||'en-US';
  if(!session.processLocally){note(fallback);return;}
  mic=session;$('voice').textContent='Cancel dictation';
  const support=await Speech.available({langs:[session.lang],processLocally:true});
  if(mic!==session)return;
  if(support!=='available')throw Error();
  session.onresult=e=>{
   if(mic!==session||!e.results[0].isFinal)return;
   const text=[$('prompt').value,e.results[0][0].transcript].filter(Boolean).join(' ');
   if(text.length>2000){note('Prompt too long. Shorten your task.');return;}
   $('prompt').value=text;note('Review the draft before starting a job.');
  };
  session.onend=()=>{if(mic===session){mic=null;$('voice').textContent='Dictate';}};
  session.onerror=()=>{if(mic===session)note(fallback);};
  note('Listening on this device…');session.start();
 }catch{if(mic===session||!session){cancelVoice();note(fallback);}}
};
$('path').onchange=()=>{
 $('publish').disabled=!$('path').value;
 $('source').textContent=data?.space?.files[$('path').value]||'Save a self-contained HTML file in Full workspace first.';
};
$('publish').onclick=()=>{
 const path=$('path').value,scope=$('scope').value;
 if(!path||!confirm('Share the saved contents of '+path+'? Access — '+$('scope').selectedOptions[0].textContent))return;
 send({action:'liveCreate',confirm:true,path,scope,minutes:Number($('duration').value)},'Preview created.');
};
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('url').value);note('Link copied.');}catch{$('url').select();note('Copy the selected URL.');}};
async function listApps(){
 if(!data?.space)return;
 const base=snapshot(),ticket=seq;
 const {apps}=await api({action:'liveList',...base});
 if(seq!==ticket||data.space?.id!==base.space)return;
 $('links').replaceChildren();
 for(const app of apps){
  const card=make('article',''),row=make('div','','row');
  card.append(make('strong',app.path),make('p',(app.scope==='private'?'Only me':'Signed-in link')+' · Revision '+app.rev+' · Expires '+new Date(app.expires).toLocaleString()));
  if(data.space.files[app.path]&&base.rev!==app.rev)row.append(action('Publish update',()=>{
   if(base.rev!==data.space.rev||base.space!==data.space.id){note('Refresh first.');return;}
   if(confirm('Publish the latest saved '+app.path+' to existing viewers?'))send({action:'liveUpdate',path:app.path,version:app.version,id:app.id,confirm:true},'Preview updated.');
  }));
  row.append(action('Revoke',()=>send({action:'liveRevoke',id:app.id},'Preview revoked.')));
  card.append(row);$('links').append(card);
 }
}
async function configure(enable){
 try{
  if(!('serviceWorker' in navigator)||!window.PushManager||!window.Notification){note('Web Push is unavailable on this device.');return;}
  if(enable&&await Notification.requestPermission()!=='granted'){note('Notifications were not enabled.');return;}
  const {key}=await api({action:'pushConfig'});
  if(enable&&!key){note('Configure Web Push on the Cloud deployment first.');return;}
  const reg=await navigator.serviceWorker.register('/companion/sw.js',{scope:'/companion/'});
  await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  if(enable&&!sub){
   const bytes=Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
   sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
  }
  if(sub){
   await api({action:enable?'pushAdd':'pushRemove',endpoint:sub.endpoint});
   if(!enable)await sub.unsubscribe();
  }
  note(enable?'Alerts enabled for 30 days.':'Alerts off on this device.');
 }catch(e){note(e.message);}
}
$('enable').onclick=()=>configure(true);$('disable').onclick=()=>configure(false);
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelVoice();clearTimeout(timer);}else load(data?.space?.id,true);});
load();
</script></body></html>`;
