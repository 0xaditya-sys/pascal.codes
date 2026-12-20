// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
export const configScript=String.raw`
const entryKinds={rule:'Rule',skill:'Skill',hook:'Hook',plugin:'Plugin',mcp:'MCP server',knowledge:'Knowledge'};
function configText(label,value='',multiline=false){
 const field=el(multiline?'textarea':'input','');
 field.value=value;
 field.placeholder=label;
 field.setAttribute('aria-label',label);
 return field;
}
function configDetails(title,text){
 const root=el('details','');
 root.append(el('summary',title),el('pre',text));
 return root;
}
function explainPolicy(policy){
 const box=el('div','');
 if(policy.conflicts.length){box.append(el('p','Conflicting rules · Deny wins for '+policy.conflicts.join(', ')));}
 for(const rule of policy.rules){
  box.append(el('p',rule.scope+' · '+rule.name+' · '+(rule.action==='guide'?'Guidance':rule.effect+' '+rule.action)+' — '+rule.body));
 }
 for(const hook of policy.hooks){box.append(el('p',hook.scope+' · '+hook.name+' · Check '+hook.check+' before '+hook.event));}
 return box;
}
async function configureTeam(current,project){
 const owner=current.role==='owner',team=current.id;
 const alive=beginWork((project?project.name:current.name)+' · Shared settings');
 const base={team,project:project?.id||''};
 try{
  const data=await request({...base,action:'teamConfig'});
  if(!alive()){return;}
  const {entries,history,version,parentVersion,policy}=data;
  if(!owner){
   const refresh=async()=>{
    if(!alive()){return;}
    try{
     const next=await request({...base,action:'teamConfig'});
     if(!alive()){return;}
     if(next.version!==version||next.parentVersion!==parentVersion){work.close();return;}
     pollWork=setTimeout(refresh,4000);
    }catch(error){if(alive()){work.close();}}
   };
   pollWork=setTimeout(refresh,4000);
  }
  const note=text=>{$('workNote').textContent=text;};
  const save=async changes=>{
   bodyWork.inert=true;
   try{
    await request({...base,action:'teamConfigure',version,parentVersion,...changes});
    if(alive()){work.close();}
   }catch(error){if(alive()){note(error.message);}}
   finally{bodyWork.inert=false;}
  };
  bodyWork.append(el('p',(project?'Project v'+version+' · Inherits team v'+parentVersion:'Team v'+version)+' · '+entries.length+' of 40 entries'));
  if(owner){
   bodyWork.append(el('p','Changes invalidate open runs and reviews in this scope. Keep secrets out of shared text and history.'));
   if(!project){bodyWork.append(configDetails('Deployment team ID',team));}
  }
  const kind=choice('Setting type',Object.entries(entryKinds).map(([id,name])=>[name,id]));
  const list=el('div',''),form=el('div','');
  bodyWork.append(workRow(kind),list,form);
  const toolsOf=field=>field.value.split(',').map(s=>s.trim()).filter(Boolean);
  function edit(index=-1){
   note('');
   const old=entries[index]||{},type=kind.value;
   const name=configText('Entry name',old.name);
   name.maxLength=48;
   form.replaceChildren(el('h2',(index<0?'New ':'Edit ')+entryKinds[type]),name);
   const fields=(label,control)=>{const wrap=el('label',label+' ');wrap.append(control);form.append(wrap);return control;};
   let value;
   if(type==='rule'){
    const action=fields('Operation',choice('Rule operation',[['Guidance','guide'],['Audit','audit'],['Cleanup','tidy'],['Manual edit','edit'],['MCP tools','mcp']],old.action));
    const effect=fields('Decision',choice('Rule decision',[['Allow','allow'],['Deny','deny']],old.effect));
    const body=fields('Instructions',configText('Rule text',old.body,true));
    value=()=>({action:action.value,effect:effect.value,body:body.value});
   }else if(type==='skill'){
    const mode=fields('Run',choice('Skill operation',[['Audit','audit'],['Trim whitespace','tidy']],old.mode));
    const instructions=fields('Instructions',configText('Skill instructions',old.instructions,true));
    const tools=fields('Allowed tools',configText('server/tool, server/tool',(old.tools||[]).join(', ')));
    value=()=>({mode:mode.value,instructions:instructions.value,tools:toolsOf(tools)});
   }else if(type==='hook'){
    const event=fields('Before',choice('Hook event',[['Start','start'],['Approval','approval']],old.event));
    const check=fields('Block on',choice('Hook check',[['Merge markers','conflicts'],['TODO or FIXME','todos'],['Trailing spaces','whitespace']],old.check));
    value=()=>({event:event.value,check:check.value});
   }else if(type==='knowledge'){
    const body=fields('Reference',configText('Knowledge text',old.body,true));
    value=()=>({body:body.value});
   }else if(type==='plugin'){
    const manifest=fields('Codenith skill bundle',configText('Plugin JSON',JSON.stringify({skills:old.skills||[{name:'Inspect',instructions:'Check unfinished work.',mode:'audit',tools:[]}]},null,2),true));
    form.append(el('p','Paste a skill-only .codenith.json manifest. Set an entry name or use the manifest name.'));
    value=()=>{
     const data=JSON.parse(manifest.value);
     if(data.commands){throw Error('Executable commands cannot be shared.');}
     return {name:name.value||data.name,skills:data.skills};
    };
   }else{
    form.append(el('p','Use the exact deployment alias as the name. '+(project?'Select a subset of team tools.':'Configure the endpoint and token in TEAM_MCP on the private worker.')));
    const tools=fields('Tool names',configText('search, lookup',(old.tools||[]).join(', ')));
    value=()=>({tools:toolsOf(tools)});
   }
   form.append(workRow(button('Save entry',()=>{
    try{
     const next=entries.slice();
     next[index<0?next.length:index]={kind:type,name:name.value,...value()};
     save({entries:next});
    }catch(error){note(error.message);}
   }),button('Cancel edit',()=>form.replaceChildren())));
   name.focus();
  }
  function show(){
   form.replaceChildren();
   list.replaceChildren();
   entries.forEach((item,index)=>{
    if(item.kind!==kind.value){return;}
    const card=configDetails(item.name,JSON.stringify(item,null,2));
    if(owner){card.append(workRow(button('Edit',()=>edit(index)),button('Remove',()=>{
     if(confirm('Remove '+item.name+' from this scope? Earlier versions remain in history.')){save({entries:entries.filter((_,i)=>i!==index)});}
    })));}
    list.append(card);
   });
   if(!list.children.length){list.append(el('p','No entries of this type in this scope.'));}
   if(owner){list.append(button('Add entry',()=>edit()));}
  }
  kind.onchange=show;
  show();
  bodyWork.append(el('h2','Effective settings'),explainPolicy(policy));
  for(const skill of policy.skills){bodyWork.append(configDetails(skill.scope+' · '+skill.id,skill.instructions+'\n'+skill.mode+' · '+skill.tools.join(', ')));}
  for(const entry of policy.knowledge){bodyWork.append(configDetails(entry.scope+' · '+entry.name,entry.body));}
  bodyWork.append(el('p','Eligible tools · '+(policy.tools.join(', ')||'None')));
  if(history.length){bodyWork.append(el('h2','Version history'));}
  for(const past of history){
   const panel=configDetails('Version '+past.version+' · replaced '+new Date(past.replaced).toLocaleString(),JSON.stringify(JSON.parse(past.body),null,2));
   panel.append(button('Restore v'+past.version,()=>{
    if(confirm('Restore this scope, including previous tool permissions, as a new version?')){save({restore:past.version,confirm:true});}
   }));
   bodyWork.append(panel);
  }
 }catch(error){if(alive()){$('workNote').textContent=error.message;}}
}
function showContext(container,d){
 const policy=d.policy;
 container.append(explainPolicy(policy));
 if(policy.knowledge.length){
  const search=configText('Search shared knowledge');
  const results=el('div','');
  search.oninput=()=>{
   const matches=policy.knowledge.filter(k=>(k.name+' '+k.body).toLowerCase().includes(search.value.trim().toLowerCase()));
   results.replaceChildren(...matches.map(k=>configDetails(k.scope+' · '+k.name,k.body)));
  };
  search.oninput();
  container.append(search,results);
 }
 const skill=policy.skills.find(s=>s.id===d.skill);
 if(skill){container.append(el('p','Active skill · '+skill.id),el('pre',skill.instructions));}
}
function toolPanel(d,base,alive){
 const selected=d.policy.skills.find(s=>s.id===d.skill);
 const tools=d.skill?(selected?.tools||[]):d.policy.tools;
 const root=el('details','');
 if(!tools.length){root.hidden=true;return root;}
 const tool=choice('MCP tool',tools.map(t=>[t,t]));
 const args=configText('Tool arguments','{}',true),result=el('pre','');
 const run=button('Run tool',async()=>{
  try{
   const input=JSON.parse(args.value);
   const target=tool.value;
   if(!confirm('Send these arguments to '+target+'? The tool may change external data.\n'+JSON.stringify(input))){return;}
   run.disabled=true;
   result.textContent='Waiting for server…';
   const response=await request({...base,action:'teamTool',version:d.version,tool:target,args:input,confirm:true});
   if(alive()&&root.isConnected){result.textContent=response.output||'No text returned.';}
  }catch(error){result.textContent=error.message;}
  finally{run.disabled=false;}
 });
 root.append(el('summary','MCP tools'),el('p','Only these arguments are sent. Results remain on this screen until the task changes.'),tool,args,run,result);
 return root;
}
`;
