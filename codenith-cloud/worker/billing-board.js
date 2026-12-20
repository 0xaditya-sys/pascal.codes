// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
export const billingScript=String.raw`
const planPanel=$('billingPanel'),planBody=$('billingBody');
let billingSession=0;
function fundingName(id){
 if(id==='personal-key'){return 'Personal provider key';}
 if(!id||id==='personal'){return 'Personal allowance';}
 return state.funding?.teams.find(t=>t.team===id)?.name||'Team allowance';
}
function showFunding(data){
 if(!data){return;}
 state.funding=data;
 const select=$('funding'),previous=select.value;
 select.replaceChildren(option('Personal allowance','personal'));
 if(data.keys.length){select.append(option('Personal key · '+data.keys.join(', '),'personal-key'));}
 for(const t of data.teams){select.append(option('Team · '+t.name,t.team));}
 if(previous){
  if(![...select.options].some(o=>o.value===previous)){select.append(option('Unavailable · choose another allowance',previous));}
  select.value=previous;
 }
 $('billingOpen').textContent='Plans and invoices'+(data.unread?' · '+data.unread+' alerts':'');
}
function invoiceDownload(invoice,label){
 const date=stamp=>new Date(stamp).toISOString().slice(0,10);
 const text=['Codenith Cloud · Sandbox invoice','Simulation only. No payment was taken.',
  'Invoice '+invoice.id,label,'UTC period '+date(invoice.period)+' to '+date(invoice.ends)+' (exclusive)',
  'Included model attempts '+invoice.included,'Attempts used at download '+invoice.used,
  'Simulated flat fee USD '+(invoice.cents/100).toFixed(2),'Amount due USD 0.00'].join('\n');
 const a=el('a','Download');
 a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}));
 a.download='codenith-sandbox-'+invoice.id+'.txt';
 a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
$('billingOpen').onclick=()=>openBilling();
$('billingDone').onclick=()=>planPanel.close();
planPanel.onclose=()=>{++billingSession;planBody.replaceChildren();$('billingNote').textContent='';};
function openBilling(current=null){
 const session=++billingSession;
 const team=current?.id||null,label=team?'Team · '+current.name:'Personal';
 const live=()=>planPanel.open && session===billingSession;
 $('rail').classList.remove('show');
 $('billingHeading').textContent=label+' · Plans and invoices';
 planBody.replaceChildren();
 planPanel.showModal();
 const note=text=>{$('billingNote').textContent=text;};
 let busy=false;
 async function send(action='billingRead',fields={}){
  if(!live()||busy){return;}
  busy=true;
  planBody.inert=true;
  note('Checking plan…');
  try{
   const data=await request({action,team,...fields});
   if(!live()){return;}
   note('');
   if(data.url){
    const link=el('a','Continue to Stripe test mode ↗');
    link.href=data.url;link.target='_blank';link.rel='noopener noreferrer';
    planBody.replaceChildren(link,button('Refresh after returning',()=>send()));
    return;
   }
   draw(data);
   const sources=await request({action:'billingSources'});
   if(live()){showFunding(sources);}
  }catch(error){
   if(live()){note(error.message);if(error.status===403){planBody.replaceChildren();}}
  }finally{busy=false;if(live()){planBody.inert=false;}}
 }
 function draw(data){
  const local=data.mode==='sandbox',version=data.version;
  const active=['active','ending'].includes(data.state);
  const when=n=>new Date(n).toISOString().slice(0,10);
  const actions=workRow(button('Refresh plan',()=>send()));
  planBody.replaceChildren(el('p',local?'Local billing sandbox · No payments':'Stripe test mode · Use test data only'),
   el('h2',label+' · '+data.state),el('p',data.included+' requests per month'+(local?' · Simulated USD '+(data.priceCents/100).toFixed(2):' · Price shown in Stripe')));
  if(!active && data.manager && data.state!=='blocked'){
   actions.append(button(local?'Start sandbox subscription':'Open test checkout',()=>{
    if(confirm('Start a test subscription for '+label+'? No live charge.')){send('billingSubscribe',{confirm:true,mode:data.mode});}
   }));
  }
  if(data.portal){actions.append(button('Manage in Stripe',()=>send('billingPortal')));}
  if(active){
   planBody.append(el('p',(data.state==='ending'?'Ends ':'Renews ')+when(data.ends)+' UTC'));
   const bar=el('progress','');
   bar.max=Math.max(1,data.budget);
   bar.value=Math.min(data.used,bar.max);
   bar.setAttribute('aria-label','Monthly requests used');
   planBody.append(bar,el('p',data.used+' of '+data.budget+' requests used · '+Math.max(0,data.budget-data.used)+' remaining'));
   if(team){planBody.append(el('p','Your share · '+data.mine+' of '+data.memberCap+' requests')); }
   if(data.used>=data.budget||data.mine>=data.memberCap){
    planBody.append(el('p','Limit reached. Further requests on this plan are blocked.','warn'));
   }else if(data.used*100>=data.threshold*data.budget){
    planBody.append(el('p','Budget warning · At least '+data.threshold+'% used.','warn'));
   }
   if(data.manager){
    if(local){
     const ending=data.state==='ending';
     actions.append(button(ending?'Resume renewal':'Cancel at period end',()=>{
      if(confirm(ending?'Resume this sandbox plan?':'Stop renewal at the end of this period?')){
       send(ending?'billingResume':'billingCancel',{version,confirm:true});
      }
     }));
    }
    const form=el('form','');
    function number(name,value,min,max){
     const field=el('input',''),wrap=el('label',name,'row');
     field.type='number';field.min=min;field.max=max;field.step=1;field.value=value;field.required=true;
     field.setAttribute('aria-label',name);wrap.append(field);form.append(wrap);return field;
    }
    const budget=number('Monthly budget',data.budget,0,data.included);
    const per=team?number('Monthly cap per member',data.memberCap,0,data.included):budget;
    const warning=number('Warn at percent',data.threshold,1,100);
    form.append(el('button','Save budget'));
    form.onsubmit=e=>{
     e.preventDefault();
     send('billingBudget',{version,budget:budget.valueAsNumber,memberCap:per.valueAsNumber,threshold:warning.valueAsNumber});
    };
    planBody.append(el('h2','Limits in requests'),form);
   }
  }
  planBody.append(actions);
  if(data.alerts.length){
   planBody.append(el('h2','Budget alerts'));
   for(const item of data.alerts){
    planBody.append(el('p',when(item.created)+' · '+item.level+' · '+item.used+' of '+item.budget+(item.seen?' · read':'')));
   }
   if(data.manager && data.alerts.some(a=>!a.seen)){planBody.append(button('Mark alerts read',()=>send('billingSeen',{period:data.period})));}
  }
  if(data.manager){
   planBody.append(el('h2','Invoices'));
   if(!data.invoices.length){planBody.append(el('p','No invoices yet.'));}
   for(const invoice of data.invoices){
    const row=workRow(el('span',when(invoice.period)+' · '+(invoice.status||'Sandbox')+' · '+(invoice.currency||'USD').toUpperCase()+' '+(invoice.cents/100).toFixed(2)));
    if(local){row.append(button('Download invoice',()=>invoiceDownload(invoice,label)));}
    for(const [url,name] of [[invoice.link,'View invoice'],[invoice.pdf,'PDF']]){
     if(url){const a=el('a',name);a.href=url;a.target='_blank';a.rel='noopener noreferrer';row.append(a);}
    }
    planBody.append(row);
   }
  }
 }
 send();
}
`;
