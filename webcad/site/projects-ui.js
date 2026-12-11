export function setupProjects({saveModel, openModel, modelName, canOpen}) {
 const $=id=>document.getElementById("projects-"+id);
 const button=$("menu"),dialog=$("dialog"),login=$("login"),workspace=$("workspace");
 const folders=$("folders"),projectList=$("list"),versionList=$("versions");
 let token="",projects=[],busy=false;

 async function api(path,options={}){
  const response=await fetch("./api/v1"+path,{...options,cache:"no-store",headers:{...options.headers,Authorization:"Bearer "+token}});
  if(response.ok)return response;
  if(response.status===401){token="";throw Error("Проверьте ключ доступа.");}
  if(response.status===403)throw Error("Откройте Polden по настроенному локальному адресу.");
  if(response.status===404)throw Error("Проект или версия больше недоступны.");
  if(response.status===413)throw Error("Файл больше 100 МиБ.");
  if(response.status===400)throw Error("Проверьте название и формат модели .fshape.");
  throw Error("Сервер не смог завершить операцию.");
 }
 async function query(path,options){return (await api(path,options)).json();}
 function selectOptions(select,items,placeholder,preferred=select.value){
  select.replaceChildren(new Option(placeholder,""),...items.map(([value,label])=>new Option(label,value)));
  select.value=items.some(([value])=>value===preferred)?preferred:"";
 }
 function currentProject(){return projects.find(project=>project.id===projectList.value);}
 function render(){
  login.hidden=!!token;workspace.hidden=!token;
  for(const control of dialog.querySelectorAll("button,input,select"))control.disabled=busy;
  if(busy)return;
  const project=currentProject(),readable=project&&!project.deleted;
  folders.disabled=folders.options.length<=1;
  projectList.disabled=!folders.value||!projects.length;
  versionList.disabled=!readable||versionList.options.length<=1;
  $("create").disabled=!folders.value;
  for(const action of ["open-version","download"])$(action).disabled=!readable||!versionList.value;
  $("save-version").disabled=!readable;
  $("delete").hidden=!readable;
  $("restore").hidden=!project?.deleted;
 }
 async function perform(action){
  if(busy)return;
  busy=true;$("message").textContent="";render();
  try{await action();}
  catch(error){$("message").textContent=error.message||"Не удалось связаться с сервером.";}
  finally{busy=false;render();}
 }
 async function refreshVersions(){
  const project=currentProject();
  selectOptions(versionList,[],"Версия");
  if(!project||project.deleted)return;
  const versions=await query(`/projects/${project.id}/versions`);
  const choices=versions.map(version=>[String(version.revision),`№ ${version.revision} · ${new Date(version.created_at).toLocaleString("ru-RU")}`]);
  selectOptions(versionList,choices,"Версия",choices[0]?.[0]);
 }
 async function refreshProjects(preferred=projectList.value){
  projects=folders.value?await query(`/folders/${folders.value}/projects`):[];
  selectOptions(projectList,projects.map(project=>[project.id,project.deleted?`${project.name} · в корзине`:project.name]),"Проект",preferred);
  await refreshVersions();
 }
 async function refreshFolders(preferred=folders.value){
  const list=await query("/folders");
  selectOptions(folders,list.map(folder=>[folder.id,folder.name]),"Выберите папку",preferred||list[0]?.id);
  await refreshProjects();
 }
 function versionPath(){return `/projects/${projectList.value}/versions/${versionList.value}`;}

 button.onclick=()=>{
  if(!canOpen())return;
  $("message").textContent="";
  $("project-name").value=modelName();
  dialog.showModal();render();
  if(token)perform(()=>refreshFolders());
 };
 $("close").onclick=()=>dialog.close();
 dialog.oncancel=event=>{if(busy)event.preventDefault();};
 login.onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   token=$("token").value.trim();$("token").value="";
   try{await refreshFolders();}
   catch(error){token="";throw error;}
  });
 };
 $("logout").onclick=()=>{
  token="";projects=[];selectOptions(folders,[],"Выберите папку");selectOptions(projectList,[],"Проект");selectOptions(versionList,[],"Версия");render();
  $("token").focus();
 };
 $("new-folder").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   const name=$("folder-name").value.trim();
   if(!name)return;
   const folder=await query("/folders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});
   $("folder-name").value="";
   await refreshFolders(folder.id);
  });
 };
 folders.onchange=()=>perform(()=>refreshProjects(""));
 projectList.onchange=()=>perform(refreshVersions);
 versionList.onchange=render;
 $("new-project").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   const name=$("project-name").value.trim();
   if(!name||!folders.value)return;
   const content=await saveModel();
   const project=await query(`/folders/${folders.value}/projects?name=${encodeURIComponent(name)}`,{method:"POST",body:content});
   await refreshProjects(project.id);
   $("message").textContent="Проект сохранён.";
  });
 };
 $("save-version").onclick=()=>perform(async()=>{
  const content=await saveModel();
  await query(`/projects/${projectList.value}/versions`,{method:"POST",body:content});
  await refreshProjects();
  $("message").textContent="Новая версия сохранена.";
 });
 $("open-version").onclick=()=>perform(async()=>{
  const response=await api(versionPath());
  if(await openModel(await response.text()))dialog.close();
  else throw Error("Не удалось открыть выбранную версию.");
 });
 $("download").onclick=()=>perform(async()=>{
  const response=await api(versionPath()),url=URL.createObjectURL(await response.blob());
  const link=document.createElement("a");
  link.href=url;link.download=currentProject().name+".fshape";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
 });
 $("delete").onclick=()=>perform(async()=>{
  await api(`/projects/${projectList.value}`,{method:"DELETE"});
  await refreshProjects();
 });
 $("restore").onclick=()=>perform(async()=>{
  await api(`/projects/${projectList.value}/restore`,{method:"POST"});
  await refreshProjects();
 });
 fetch("./api/v1/status",{cache:"no-store"})
  .then(response=>response.ok?response.json():null)
  .then(status=>{button.hidden=!status?.projects;})
  .catch(()=>{});
}
