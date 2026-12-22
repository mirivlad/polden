export function setupProjectSharing({api,query,perform,openModel,downloadModel,selected,folders,copySaved,enabled,signedIn,english}){
 const get=id=>document.getElementById("projects-"+id);
 const tr=(ru,en)=>english?en:ru;
 const panel=get("sharing"),member=get("members"),destination=get("public-folder");
 let selectedProject="",members=[],publication=null,token="",snapshot=null;
 if(english){
  get("sharing-open").textContent="Share…";
  for(const section of [panel,get("public")]){
   section.lang="en";
   for(const node of section.querySelectorAll("[data-en]"))node.textContent=node.dataset.en;
  }
 }
 function clearSharing(){
  panel.hidden=true;selectedProject="";members=[];publication=null;
  member.replaceChildren();
  get("share-email").value="";get("share-role").value="reader";get("public-link").value="";
 }
 function selectOptions(select,options,label){
  const before=select.value;
  select.replaceChildren(new Option(label,""),...options.map(([id,text])=>new Option(text,id)));
  if(options.some(([id])=>id===before))select.value=before;
 }
 function render(busy){
  const {project,revision}=selected();
  const canShare=signedIn()&&project&&!project.deleted&&!project.role;
  get("sharing-open").hidden=!canShare;
  if(!canShare||selectedProject!==project.id)clearSharing();
  get("revoke").disabled=busy||!member.value;
  get("publish").disabled=busy||!revision;
  get("unpublish").disabled=busy||!publication;
  get("public-link-field").hidden=!publication;
  get("public").hidden=!enabled()||!token;
  get("public-name").textContent=snapshot?`${snapshot.name} · № ${snapshot.revision}`:tr("Опубликованная версия","Published version");
  get("public-open").disabled=busy||!snapshot;
  get("public-download").disabled=busy||!snapshot;
  get("public-copy").hidden=!snapshot||!signedIn();
  selectOptions(destination,folders().map(folder=>[folder.id,folder.name]),tr("Выберите папку","Choose a folder"));
 }
 function readHash(){
  const requested=new URLSearchParams(location.hash.slice(1)).get("public-project")||"";
  const next=/^[a-zA-Z0-9_-]{43}$/.test(requested)?requested:"";
  if(next!==token){token=next;snapshot=null;}
  return !!token;
 }
 function publicPath(){return "/public/"+token;}
 async function loadPublic(){
  if(!enabled()||!token)return;
  const requested=token;
  const found=await query(publicPath());
  if(token===requested)snapshot=found;
 }
 function clearPublic(){
  snapshot=null;token="";
  if(new URLSearchParams(location.hash.slice(1)).has("public-project"))
   history.replaceState(null,"",location.pathname+location.search);
 }
 const path=()=>`/projects/${selectedProject}`;
 async function refreshSharing(){
  const info=await query(path()+"/sharing");
  members=info.members;publication=info.publication;
  selectOptions(member,members.map(item=>[item.account,
   `${item.email} · ${item.role==="editor"?tr("редактор","editor"):tr("читатель","reader")}`]),
  tr("Выберите аккаунт","Choose an account"));
  get("public-link").value=publication?new URL("./#public-project="+publication.token,location.href).href:"";
 }
 get("sharing-open").onclick=()=>perform(async()=>{
  if(!panel.hidden){clearSharing();return;}
  selectedProject=selected().project.id;
  await refreshSharing();panel.hidden=false;
 });
 member.onchange=()=>{
  const item=members.find(person=>person.account===member.value);
  get("share-email").value=item?.email||"";
  get("share-role").value=item?.role||"reader";
  get("revoke").disabled=!item;
 };
 get("grant").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   await api(path()+"/members",{method:"PUT",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({email:get("share-email").value,role:get("share-role").value})});
   await refreshSharing();
  });
 };
 get("revoke").onclick=()=>perform(async()=>{
  await api(path()+"/members/"+member.value,{method:"DELETE"});
  await refreshSharing();member.onchange();
 });
 get("publish").onclick=()=>perform(async()=>{
  await api(path()+"/publication/"+selected().revision,{method:"PUT"});
  await refreshSharing();
 });
 get("unpublish").onclick=()=>perform(async()=>{
  await api(path()+"/publication",{method:"DELETE"});
  await refreshSharing();
 });
 get("public-close").onclick=()=>perform(clearPublic);
 get("public-open").onclick=()=>perform(async()=>{
  const response=await api(publicPath()+"/file");
  await openModel(await response.text());
 });
 get("public-download").onclick=()=>perform(async()=>{
  await downloadModel(await api(publicPath()+"/file"),snapshot.name);
 });
 get("public-copy").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   const folder=destination.value;
   const copied=await query(publicPath()+"/copy",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({folder})});
   clearPublic();
   await copySaved(folder,copied);
  });
 };
 return {render,reset:clearSharing,readHash,loadPublic};
}
