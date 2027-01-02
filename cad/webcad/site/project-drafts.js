import {projectRequest} from "./project-api.js";
const browserScope="browser";
const scopeKey="polden-draft-scope";
const accountChannel=typeof BroadcastChannel==="function"?new BroadcastChannel("polden-draft-account"):null;
const newID=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("");

function rememberedScope(){
 try{return sessionStorage.getItem(scopeKey)||browserScope;}
 catch{return browserScope;}
}
function remember(scope){
 try{sessionStorage.setItem(scopeKey,scope);}
 catch{}
}
function openDraftDatabase(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open("polden-drafts",1);
  request.onupgradeneeded=()=>{
   request.result.createObjectStore("drafts",{keyPath:["scope","id"]}).createIndex("scope","scope");
  };
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
  request.onblocked=()=>reject(Error("Закройте другую вкладку Полдень-САПР"));
 });
}
function readDrafts(db,scope){
 return new Promise((resolve,reject)=>{
  const request=db.transaction("drafts").objectStore("drafts").index("scope").getAll(scope);
  request.onsuccess=()=>resolve(request.result.sort((a,b)=>b.modified-a.modified));
  request.onerror=()=>reject(request.error);
 });
}
function changeDraft(db,scope,id,change){
 return new Promise((resolve,reject)=>{
  const transaction=db.transaction("drafts","readwrite"),store=transaction.objectStore("drafts");
  const request=store.get([scope,id]);
  let value;
  request.onsuccess=()=>{
   value=change(request.result);
   if(value)store.put(value);
  };
  transaction.oncomplete=()=>resolve(value);
  transaction.onabort=()=>reject(transaction.error);
 });
}
function eraseDrafts(db,scope){
 return new Promise((resolve,reject)=>{
  const transaction=db.transaction("drafts","readwrite"),store=transaction.objectStore("drafts");
  const request=store.index("scope").openKeyCursor(scope);
  request.onsuccess=()=>{
   const cursor=request.result;
   if(cursor){store.delete(cursor.primaryKey);cursor.continue();}
  };
  transaction.oncomplete=resolve;
  transaction.onabort=()=>reject(transaction.error);
 });
}
async function requestState(path){
 const response=await projectRequest(path,{signal:AbortSignal.timeout(2500)});
 if(response.status>=500)throw Error(response.status);
 if(!response.ok)return null;
 return response.json();
}
async function verifiedScope(){
 const state=await requestState("status");
 if(!state?.projects||!state.installation)return browserScope;
 if(!state.accounts)return state.installation+":local";
 const account=await requestState("account/status");
 return account?.user?state.installation+":account:"+account.user.id:browserScope;
}
const isPrivate=scope=>scope.includes(":account:");

export function setupDrafts({capture,openModel,clearModel,canEdit}){
 const get=id=>document.getElementById("draft-"+id);
 const modal=get("dialog"),select=get("select");
 let scope=rememberedScope(),working=null,blocked=false,writes=Promise.resolve(),syncing=false,identityRequest=0;
 let disconnected=false,retryTimer=0,probeTimer=0;
 const db=openDraftDatabase();
 const english=navigator.language.toLowerCase().startsWith("en"),tr=(ru,en)=>english?en:ru;
 if(english){
  modal.lang="en";get("menu").textContent="Drafts…";get("menu").lang="en";
  get("close").setAttribute("aria-label","Close drafts");
  for(const label of modal.querySelectorAll("[data-en]"))label.textContent=label.dataset.en;
 }
 function show(message,state){
  const element=get("state");element.textContent=message;element.dataset.state=state;
 }
 function storageError(){
  show(tr("Черновик не сохранён. Сохраните файл .fshape.","Draft not saved. Save a .fshape file."),"error");
 }
 db.catch(storageError);
 function retry(){
  if(retryTimer)return;
  retryTimer=setTimeout(()=>{retryTimer=0;void sync();},4000);
 }
 function checkConnection(){
  if(disconnected||!navigator.onLine){disconnected=true;retry();return;}
  if(probeTimer)return;
  probeTimer=setTimeout(async()=>{
   probeTimer=0;
   if(!await refreshIdentity())retry();
  },600);
 }
 function write(work,content,name,clean){
  writes=writes.catch(()=>{}).then(async()=>{
   const file=await content;
   const saved=await changeDraft(await db,work.scope,work.id,old=>{
    if(old?.content===file)return old;
    return {...work,base:old?.base??work.base,name,content:file,modified:Date.now(),stamp:newID(),
     pending:old?.pending||null,dirty:!!work.project&&!clean};
   });
   if(scope===work.scope&&working?.id===work.id)
    show(tr("Черновик сохранён","Draft saved"),"saved");
   if(saved?.dirty&&scope===work.scope)checkConnection();
  }).catch(storageError);
 }
 function replace(binding=null,record=null){
  blocked=false;
  working=record?{scope,id:record.id,project:record.project,base:record.base}:
   binding?{scope,id:newID(),project:binding.project,base:binding.base}:null;
  show("","");
 }
 function changed(name,clean=false){
  if(blocked)return;
  working ||= {scope,id:newID(),project:"",base:0};
  show(tr("Сохраняю черновик…","Saving draft…"),"saving");
  // Queue serialization before another command can replace the worker's active document.
  const content=capture();
  write({...working},content,name,clean);
  content.catch(()=>{});
 }
 async function associate(project,revision,content,name){
  if(blocked)return;
  const previous=working;
  const target=scope;
  await writes;
  if(scope!==target||working!==previous)return;
  try{
   const next={scope:target,id:newID(),project,base:revision};
   if(previous?.scope===target&&(!previous.project||previous.project===project)){
    const saved=await changeDraft(await db,target,previous.id,old=>{
     // Keep a prepared request intact if a response may have been lost.
     if(old?.pending)return null;
     return {...next,id:previous.id,name,content,modified:Date.now(),stamp:newID(),pending:null,dirty:false};
    });
    if(saved)next.id=saved.id;
   }
   if(scope!==target||working!==previous)return;
   working=next;
   if(previous?.id===next.id)show(tr("Черновик сохранён","Draft saved"),"saved");
   else write(next,content,name,true);
  }catch{storageError();}
 }
 async function switchScope(next,purgeView=true){
  if(scope===next)return;
  const clear=purgeView&&isPrivate(scope);
  scope=next;working=null;remember(next);
  modal.close();show("","");
  blocked=clear;
  if(clear&&canEdit()){
   if(await clearModel())blocked=false;
  }
 }
 async function refreshIdentity(broadcast=false){
  const request=++identityRequest;
  let next;
  try{next=await verifiedScope();}
  catch{if(request===identityRequest)disconnected=true;return false;}
  if(request!==identityRequest)return false;
  const reconnected=disconnected;
  disconnected=false;
  await switchScope(next);
  if(reconnected)window.dispatchEvent(new Event("polden-server-online"));
  if(broadcast)accountChannel?.postMessage(next);
  return true;
 }
 async function upload(record){
  const storage=await db;
  const entry=await changeDraft(storage,record.scope,record.id,old=>{
   if(!old?.dirty)return null;
   return old.pending?old:{...old,pending:{key:newID(),content:old.content,base:old.base,stamp:old.stamp}};
  });
  if(!entry||entry.scope!==scope)return null;
  const prepared=entry.pending;
  const response=await projectRequest(`projects/${entry.project}/versions?base_revision=${prepared.base}`,{
   method:"POST",headers:{"Idempotency-Key":prepared.key},body:prepared.content,signal:AbortSignal.timeout(30000)
  });
  if(response.status>=500)throw new TypeError("project service unavailable");
  if(!response.ok)throw Error(response.status);
  const result=await response.json();
  const remaining=await changeDraft(storage,entry.scope,entry.id,old=>{
   if(old?.pending?.key!==prepared.key)return null;
   return {...old,pending:null,base:result.revision,dirty:old.stamp!==prepared.stamp};
  });
  if(working?.id===entry.id&&working.scope===entry.scope)working.base=result.revision;
  return {version:result,dirty:remaining?.dirty};
 }
 async function sync(){
  if(syncing)return;
  syncing=true;
  try{
   if(!await refreshIdentity()){
    await writes;
    if(scope!==browserScope&&(await readDrafts(await db,scope)).some(record=>record.dirty))retry();
    return;
   }
   if(blocked||scope===browserScope)return;
   await writes;
   const source=scope,records=await readDrafts(await db,source);
   let conflict=false,sent=false,failed=false;
   for(const record of records){
    if(source!==scope)break;
    if(!record.project||!record.dirty)continue;
    try{
     for(let iteration=0;iteration<3;iteration++){
      const result=await upload(record);
      if(!result)break;
      sent=true;conflict ||= !!result.version.conflict;
      if(!result.dirty)break;
      if(iteration===2)failed=true;
     }
    }catch(error){
     if(error instanceof TypeError||error.name==="TimeoutError")disconnected=true;
     failed=true;
    }
   }
   if(source!==scope)return;
   if(failed){
    show(tr("Часть черновиков ждёт синхронизации","Some drafts are awaiting sync"),"pending");
    if(disconnected||!navigator.onLine)retry();
   }
   else if(conflict)show(tr("Конфликт сохранён отдельной версией","Conflict saved as a separate version"),"conflict");
   else if(sent)show(tr("Черновики синхронизированы","Drafts synced"),"synced");
  }catch{storageError();}
  finally{syncing=false;}
 }
 let visible=[];
 async function showDrafts(){
  if(!canEdit())return;
  await initialized;
  await refreshIdentity();
  await writes;
  visible=blocked?[]:await readDrafts(await db,scope);
  select.replaceChildren(new Option(tr("Выберите черновик","Choose a draft"),""),
   ...visible.map(record=>new Option(`${record.name} · ${new Date(record.modified).toLocaleString()}`,record.id)));
  select.value=visible[0]?.id||"";
  get("restore").disabled=!select.value;
  get("erase").disabled=!visible.length;
  get("sync").disabled=syncing||!visible.some(record=>record.dirty);
  modal.showModal();
 }
 get("menu").onclick=()=>showDrafts().catch(storageError);
 get("close").onclick=()=>modal.close();
 select.onchange=()=>{get("restore").disabled=!select.value;};
 get("restore").onclick=async()=>{
  const selected=visible.find(record=>record.id===select.value);
  if(!selected||!canEdit())return;
  await refreshIdentity();
  if(selected.scope!==scope||blocked){modal.close();return;}
  if(await openModel(selected))modal.close();
 };
 get("erase").onclick=async()=>{
  if(!confirm(tr("Удалить все черновики для текущего владельца в этом браузере?","Delete all drafts for the current owner in this browser?")))return;
  const target=scope;
  try{
   await writes;
   await eraseDrafts(await db,target);
   if(scope===target){
    working=null;show("","");modal.close();
    if(isPrivate(scope)&&canEdit())await clearModel();
   }
  }catch{storageError();}
 };
 get("sync").onclick=async()=>{modal.close();await sync();};
 modal.addEventListener("close",()=>{visible=[];select.replaceChildren();});
 async function accountChanged(signedOut=false){
  if(signedOut){
   ++identityRequest;
   await switchScope(browserScope);
   accountChannel?.postMessage(browserScope);
  }else if(await refreshIdentity(true))void sync();
 }
 const initialized=refreshIdentity();
 initialized.then(()=>sync());
 window.addEventListener("online",sync);
 if(accountChannel)accountChannel.onmessage=event=>{
  if(event.data!==scope){
   ++identityRequest;
   switchScope(browserScope).then(()=>refreshIdentity()).catch(storageError);
  }
 };
 return {changed,replace,associate,accountChanged,ready:initialized};
}
