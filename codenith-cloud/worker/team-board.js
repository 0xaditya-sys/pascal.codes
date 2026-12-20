// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { configScript } from './config-board.js';
export const boardScript=String.raw`
${configScript}
const work=$('workPanel'), bodyWork=$('workBody');
let sessionWork=0, pollWork;
function beginWork(title){
 clearTimeout(pollWork);
 $('workTitle').textContent=title;
 $('workNote').textContent='';
 bodyWork.replaceChildren();
 work.showModal();
 const session=++sessionWork;
 return ()=>session===sessionWork && work.open;
}
$('closeWork').onclick=()=>work.close();
work.onclose=()=>{
 ++sessionWork;
 clearTimeout(pollWork);
 bodyWork.replaceChildren();
 $('workTitle').textContent=$('workNote').textContent='';
 teamRequest();
};
function choice(label,items,value){
 const select=el('select','');
 select.setAttribute('aria-label',label);
 select.append(...items.map(([name,id])=>option(name,id)));
 if(value!==undefined){select.value=value||'';}
 return select;
}
function workRow(...items){
 const row=el('div','','row');
 row.append(...items);
 return row;
}
async function manageMemory(team,project){
 const alive=beginWork('Project memory · '+project.name);
 try{
  const base={team,project:project.id};
  const data=await request({...base,action:'teamHistory'});
  if(!alive()){return;}
  const edit=el('textarea','');
  edit.setAttribute('aria-label','Project memory');
  edit.maxLength=4000;
  edit.value=data.memory;
  const save=async (operation,fields)=>{
   bodyWork.inert=true;
   try{
    await request({...base,action:'teamMemory',version:data.memory_rev,operation,...fields});
    if(alive()){work.close();}
   }catch(error){if(alive()){$('workNote').textContent=error.message;}}
   finally{bodyWork.inert=false;}
  };
  const actions=workRow(button('Save memory',()=>save('save',{body:edit.value})));
  if(data.memory){
   actions.append(button('Delete memory',()=>{
    if(confirm('Delete this project memory and all its previous versions?')){save('delete',{confirm:true});}
   }));
  }
  bodyWork.append(el('p','Visible to everyone on this project. Keep secrets out. Version '+data.memory_rev+'.'),edit,actions);
  if(data.history.length){bodyWork.append(el('h2','Previous versions'));}
  for(const item of data.history){
   const entry=el('details','');
   entry.append(el('summary','Version '+item.version+' · replaced '+new Date(item.replaced).toLocaleString()),
    el('pre',item.body),button('Restore version '+item.version,()=>{
     if(confirm('Replace the current memory with version '+item.version+'?')){save('restore',{restore:item.version});}
    }));
   bodyWork.append(entry);
  }
 }catch(error){if(alive()){$('workNote').textContent=error.message;}}
}
function teamProjects(current,projects){
 const area=$('teamProjects'), team=current.id;
 area.replaceChildren(button('Team settings',()=>configureTeam(current)));
 if(current.role==='owner'){
  const space=state?.space;
  if(space&&!dirty){
   area.append(button('Share saved files',()=>{
    beginWork('Share a copy of '+space.name);
    bodyWork.append(el('p','Check for secrets first. Everyone on this team will see the selected files.'));
    const name=el('input','');
    name.setAttribute('aria-label','Shared project name');
    name.value=space.name;
    name.maxLength=64;
    bodyWork.append(name);
    const boxes=Object.keys(space.files).map(path=>{
     const box=el('input',''), label=el('label','');
     box.type='checkbox';
     box.value=path;
     label.append(box,' '+path);
     bodyWork.append(label);
     return box;
    });
    bodyWork.append(button('Share selected files',async()=>{
     const paths=boxes.filter(box=>box.checked).map(box=>box.value);
     if(!paths.length){$('workNote').textContent='Select at least one file.';return;}
     if(!confirm('Share '+paths.length+' saved files with '+current.name+'?')){return;}
     try{
      await request({action:'teamShare',team,space:space.id,rev:space.rev,paths,name:name.value,confirm:true});
      work.close();
     }catch(error){$('workNote').textContent=error.message;}
    }));
   }));
  }else{area.append(el('p','Open a saved workspace to share selected files.'));}
 }
 for(const project of projects){
  const row=workRow(button(project.name+' · r'+project.rev,()=>{
   const alive=beginWork(project.name);
   async function read(){
    try{
     const data=await request({action:'teamProject',team,project:project.id});
     if(!alive()){return;}
     if(bodyWork.dataset.rev!==data.rev+'/'+data.memory_rev||!bodyWork.children.length){
      bodyWork.dataset.rev=data.rev+'/'+data.memory_rev;
      bodyWork.replaceChildren(el('p','Shared revision '+data.rev));
      if(data.memory){bodyWork.append(el('strong','Project memory'),el('pre',data.memory));}
      for(const [path,text] of Object.entries(data.files)){bodyWork.append(el('strong',path),el('pre',text));}
     }
     pollWork=setTimeout(read,4000);
    }catch(error){if(alive()){work.close();}}
   }
   read();
  }));
  row.append(button('Project settings',()=>configureTeam(current,project)));
  if(current.role==='owner'){
   row.append(button('Project memory',()=>manageMemory(team,project)));
   row.append(button('Stop sharing',()=>{
    if(confirm('Delete this shared copy, its tasks, reviews and comments?')){
     teamRequest('teamUnshare',{project:project.id,rev:project.rev,confirm:true});
    }
   }));
  }
  area.append(row);
 }
}
function openWork(current,task,members,projects){
 const team=current.id, alive=beginWork(task.title);
 const info=el('div',''), controls=el('div',''), artifacts=el('div',''), comments=el('div','');
 const note=el('textarea','');
 note.placeholder='Comment for this team';
 note.maxLength=2000;
 bodyWork.append(info,controls,artifacts,el('h2','Comments'),comments);
 const participants=members.filter(m=>m.role==='editor'&&!m.pending).map(m=>[m.label,m.id]);
 const label=id=>id==='owner'?'Team owner':members.find(m=>m.id===id)?.label||'Unassigned';
 const base={team,task:task.id};
 let updating=false, last, draft, submit;
 const warn=text=>{$('workNote').textContent=text;};
 async function sync(action,fields={}){
  if(!alive()){return;}
  if(updating){
   if(action){warn('Refreshing this task. Try again in a moment.');}
   return;
  }
  clearTimeout(pollWork);
  updating=true;
  try{
   if(action){
    warn('');
    await request({...base,action,...fields});
    if(action==='teamComment'){note.value='';}
    if(action==='teamPropose'){draft?.remove();draft=null;}
   }
   const data=await request({...base,action:'teamDetail'});
   if(!alive()){return;}
   if(submit){submit.disabled=false;}
   comments.replaceChildren(...data.comments.map(c=>el('p',c.author+' · '+new Date(c.created).toLocaleString()+'\n'+c.body,'entry')));
   if(last!==data.version+'/'+data.rev+'/'+data.memory_rev){
    render(data);
    last=data.version+'/'+data.rev+'/'+data.memory_rev;
   }
  }catch(error){
   if(!alive()){return;}
   if(!action||[404,410,401].includes(error.status)){work.close();return;}
   warn(error.message);
  }finally{
   updating=false;
   if(alive()){pollWork=setTimeout(()=>sync(),1500);}
  }
 }
 if(current.role!=='viewer'){
  submit=button('Post comment',()=>sync('teamComment',{body:note.value}));
  submit.disabled=true;
  bodyWork.append(note,submit);
 }
 function render(d){
  const {version,rev,status,project,files}=d, owner=d.role==='owner';
  const running=['running','paused'].includes(status);
  const stale=d.base_rev && d.base_rev!==rev && status!=='approved';
  const paths=Object.keys(files);
  const canRun=project&&(owner||d.assignee===d.me)&&status!=='approved';
  info.replaceChildren(el('p',status+' · '+(d.name||'No project')+' · Assigned to '+label(d.assignee)+' · Review by '+label(d.reviewer)));
  controls.replaceChildren();
  artifacts.replaceChildren();
  if(owner&&status!=='approved'){
   const target=choice('Shared project',[['Choose project',''],...projects.map(p=>[p.name,p.id])],project);
   target.disabled=!!project;
   const assignee=choice('Task assignee',[['Unassigned',''],...participants],d.assignee);
   const reviewer=choice('Review owner',[['Team owner','owner'],...participants],d.reviewer);
   controls.append(el('strong','Project, assignee and review owner'),workRow(target,assignee,reviewer,button('Save assignment',()=>{
    sync('teamAssign',{version,project:target.value,assignee:assignee.value||null,reviewer:reviewer.value});
   })));
  }
  if(!project){return;}
  showContext(info,d);
  if(d.memory){info.append(el('strong','Project memory · v'+d.memory_rev),el('pre',d.memory));}
  if(d.mode){info.append(el('p',d.mode+' · '+(d.focus||'All files')+' · '+d.cursor+' of '+(d.focus?1:paths.length)+' checked'));}
  if(stale){info.append(el('p','Shared files changed. Start again on revision '+rev+'.'));}
  if(status==='stale'){info.append(el('p','Files or settings changed. Review the current settings before restarting.'));}
  if(canRun){controls.append(toolPanel(d,base,alive));}
  if(canRun&&(status!=='review'||stale)){
   const operations=[['Audit','audit'],['Trim whitespace','tidy'],...d.policy.skills.map(s=>[s.id+' · '+s.mode,s.id])];
   const mode=choice('Operation',operations,d.skill||(d.mode==='tidy'?'tidy':'audit'));
   const preview=el('p','');
   mode.onchange=()=>{preview.textContent=d.policy.skills.find(s=>s.id===mode.value)?.instructions||'';};
   mode.onchange();
   controls.append(preview);
   const focus=choice('File to check',[['All files',''],...paths.map(p=>[p,p])],d.focus);
   const steer=command=>sync('teamSteer',{version,rev,command,mode:mode.value,skill:mode.value.includes('/')?mode.value:null,focus:focus.value||null});
   const actions=workRow(mode,focus,button(running?'Redirect and restart':'Start run',()=>steer(running?'redirect':'start')));
   if(running){
    actions.append(status==='running'?button('Pause',()=>steer('pause')):button('Resume',()=>steer('resume')),button('Cancel run',()=>steer('cancel')));
   }else if(status!=='review'){
    actions.append(button('Edit one file',()=>{
     const path=focus.value;
     if(!path){warn('Select a file to edit.');return;}
     if(draft&&!confirm('Discard your previous edit?')){return;}
     draft?.remove();
     draft=el('div','');
     const edit=el('textarea','');
     edit.value=files[path];
     draft.append(el('strong',path+' · r'+rev),edit,button('Submit for review',()=>sync('teamPropose',{path,text:edit.value,rev,version})),
      button('Discard edit',()=>{draft.remove();draft=null;}));
     artifacts.before(draft);
    }));
   }
   controls.append(actions);
  }
  if(d.report){artifacts.append(el('pre',d.report));}
  for(const [path,text] of Object.entries(d.proposal)){
   if(text!==files[path]){artifacts.append(el('strong',path+' · Current'),el('pre',files[path]),el('strong','Proposed'),el('pre',text));}
  }
  if(status==='review'&&d.reviewer===d.me&&!stale){
   const actions=workRow(button('Request changes',()=>sync('teamReview',{version,decision:'changes'})));
   if(d.me!==d.author_id){actions.append(button('Approve review',()=>sync('teamReview',{version,decision:'approved'})));}
   else{actions.append(el('p','The owner must transfer review to another teammate for approval.'));}
   artifacts.append(actions);
  }
 }
 sync();
}
`;
