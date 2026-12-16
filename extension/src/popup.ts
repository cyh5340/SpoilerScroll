import { SITE_ORIGINS, supportedPage } from './policy';
import { LANGUAGES, MODELS, modelFor, type SemanticStatus, type Sensitivity } from './semantic';
import { send, type Settings, type Store } from './types';
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
let state:Store|undefined;
const status=$('status');
// Languages being chosen; kept apart from the saved ones until applied, so polling does not undo clicks.
let draft:string[]|undefined;
for(const [code,name] of LANGUAGES) {
  const label=document.createElement('label'),box=document.createElement('input');
  box.type='checkbox';box.value=code;box.addEventListener('change',()=>{
    draft=[...document.querySelectorAll<HTMLInputElement>('#languages input:checked')].map(b=>b.value);renderMeaning();
  });
  label.append(box,name);$('languages').append(label);
}
let semantic:SemanticStatus={state:'off'};
function renderMeaning() {
  if(!state)return;
  const saved=state.settings.languages,chosen=draft??saved;
  for(const box of document.querySelectorAll<HTMLInputElement>('#languages input'))box.checked=chosen.includes(box.value);
  const model=modelFor(chosen),current=modelFor(saved),changed=[...chosen].sort().join()!==[...saved].sort().join();
  $('model-size').textContent=!model?'No languages chosen: matching uses words only.':
    model==='english'?`English model · ${MODELS.english.size} download.`:`Multilingual model · ${MODELS.multilingual.size} download. One model covers every language chosen and also matches across them.`;
  const apply=$<HTMLButtonElement>('apply-languages');apply.hidden=!changed;
  apply.textContent=!model?'Turn off and delete the model':model===current?'Apply languages (no new download)':`Download and turn on (${MODELS[model].size})`;
  $('sensitivity-label').hidden=!saved.length;$<HTMLSelectElement>('sensitivity').value=state.settings.sensitivity;
  $('remove-model').hidden=!saved.length;
  const label=semantic.model?MODELS[semantic.model].label:'';
  $('semantic-status').textContent=semantic.state==='downloading'?`Downloading the ${label} model… ${semantic.progress??0}%`:
    semantic.state==='indexing'?`Comparing your history by meaning: ${semantic.indexed} of ${semantic.total} titles`:
    semantic.state==='ready'?`On · ${semantic.total} history titles compared by meaning.`:
    semantic.state==='error'?`The model could not load: ${semantic.error}`:'';
}
function render(next:Store,nextSemantic?:SemanticStatus) {
  state=next;
  $('mode').textContent=next.settings.paused?'Paused':next.settings.enabled?'On':'Off';
  for(const key of ['shown','skipped','continued'] as const)$(key).textContent=String(next.stats[key]);
  $<HTMLSelectElement>('range').value=String(next.settings.rangeDays);
  $<HTMLSelectElement>('words').value=String(next.settings.minShared);
  const pause=$<HTMLButtonElement>('pause');pause.disabled=false;pause.textContent=next.settings.paused?'Resume':'Pause';
  status.textContent=next.settings.enabled?'On. Links on every site are matched against your history.':'Off. Nothing is checked until you turn it on above.';
  $('off').hidden=next.settings.enabled;
  $<HTMLButtonElement>('pause').hidden=!next.settings.enabled && !next.settings.paused;
  if(nextSemantic)semantic=nextSemantic;
  renderMeaning();
}
async function update(patch:Partial<Settings>) {
  const reply=await send({type:'SETTINGS',patch});if(!reply.ok)throw new Error(reply.error??'Settings could not be saved');if(reply.state)render(reply.state);
}
function run(fn:()=>Promise<void>) {void fn().catch(error=>{status.textContent=error instanceof Error?error.message:'Extension request failed';});}
$('range').addEventListener('change',()=>run(()=>update({rangeDays:Number($<HTMLSelectElement>('range').value)})));
$('words').addEventListener('change',()=>run(()=>update({minShared:Number($<HTMLSelectElement>('words').value)})));
$('apply-languages').addEventListener('click',()=>run(async()=>{if(draft)await update({languages:draft});draft=undefined;}));
$('remove-model').addEventListener('click',()=>run(async()=>{await update({languages:[]});draft=undefined;semantic={state:'off'};renderMeaning();}));
$('sensitivity').addEventListener('change',()=>run(()=>update({sensitivity:$<HTMLSelectElement>('sensitivity').value as Sensitivity})));
$('pause').addEventListener('click',()=>run(async()=>{if(state)await update({paused:!state.settings.paused});}));
$('enable').addEventListener('click',()=>{
  // Request permissions directly in the user gesture, before any awaits.
  const permission=chrome.permissions.request({permissions:['history'],origins:SITE_ORIGINS});
  run(async()=>{
    if(!await permission){status.textContent='Permission was not granted. SpoilerScroll remains off.';return;}
    await update({enabled:true,paused:false});
    const tabs=await chrome.tabs.query({});
    await Promise.allSettled(tabs.filter(tab=>tab.id!==undefined && tab.url && supportedPage(tab.url)).map(tab=>chrome.scripting.executeScript({target:{tabId:tab.id!},files:['content.js']})));
    status.textContent='On. Refresh the pages you have open.';
  });
});
run(async()=>{
  const reply=await send({type:'STATE'});if(reply.state)render(reply.state,reply.semantic);else throw new Error(reply.error);
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(tab?.id!==undefined && tab.url && supportedPage(tab.url) && state?.settings.enabled) {
    try {
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
      const page=await chrome.tabs.sendMessage(tab.id,{type:'PAGE_STATUS'});
      if(!page?.connected)throw new Error('No page handshake');
      $('tab-status').textContent=page.error || `This tab: ${page.flagged} of ${page.cards} posts match your history.`;
    }catch {$('tab-status').textContent='Page script could not connect. Refresh this tab.';}
  }else $('tab-status').textContent=state?.settings.enabled?'This page cannot be checked.':'Enable SpoilerScroll to check this page.';
});
setInterval(()=>{void send({type:'STATE'}).then(reply=>{if(reply.state)render(reply.state,reply.semantic);}).catch(()=>{});},2000);
