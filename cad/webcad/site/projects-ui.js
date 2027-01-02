import {projectRequest} from "./project-api.js";
import {setupProjectSharing} from "./project-sharing.js";

export function setupProjects({saveModel, openModel, clearAccountModel, modelName, accountChanged, associateDraft, canOpen}) {
 const $=id=>document.getElementById("projects-"+id);
 const button=$("menu"),dialog=$("dialog");
 const folders=$("folders"),projectList=$("list"),versionList=$("versions");
 const launcher=document.getElementById("launcher"),launch=document.getElementById("launch-cad");
 const accountNav=document.getElementById("account-nav");
 const nav=id=>document.getElementById("account-"+id);
 let settings=false,registration=false;
 function enterEditor(){
  if(!launcher.open)return;
  launcher.close();
  nav("register").hidden=true;
  document.querySelector(".menubar").append(accountNav);
  document.title="Полдень-САПР";
 }
 const sharedFolder="shared";
 let projects=[],visibleFolders=[],busy=false;
 let accountsEnabled=false,accountState=null,ownerID="",users=[];
 const sessions=typeof BroadcastChannel==="function"?new BroadcastChannel("polden-session"):null;
 let sessionPending=false;
 const english=navigator.language.toLowerCase().startsWith("en");
 const tr=(ru,en)=>english?en:ru;
 if(english){
  $("account").lang="en";
  for(const label of $("account").querySelectorAll("[data-en]"))label.textContent=label.dataset.en;
 }
 let linkPurpose="",linkToken="";
 function takeLink(){
  const hash=new URLSearchParams(location.hash.slice(1));
  const purpose=hash.has("account-verify")?"verify":hash.has("account-reset")?"reset":"";
  if(!purpose)return false;
  linkPurpose=purpose;linkToken=hash.get("account-"+purpose);
  history.replaceState(null,"",location.pathname+location.search);
  return true;
 }
 takeLink();
 window.addEventListener("hashchange",()=>{
  const accountLink=takeLink(),publicLink=sharing.readHash();
  if(!accountsEnabled)return;
  if(accountLink||publicLink)enterEditor();
  if(dialog.open){
   render();
   if(publicLink)perform(sharing.loadPublic);
  }else if(accountLink||publicLink)button.click();
 });

 async function api(path,options={}){
  const response=await projectRequest(path.slice(1),options);
  if(response.ok)return response;
  if(response.status===401){
   if(accountState)accountState.user=null;
   clearProjects();
   throw Error(path==="/account/login"?tr("Не удалось войти. Проверьте пароль и статус подтверждения.","Sign-in failed. Check your password and approval status."):tr("Войдите в аккаунт.","Sign in to your account."));
  }
  if(response.status===403)throw Error(path.startsWith("/account")?tr("Эта операция недоступна.","This action is unavailable."):"Откройте Полдень-САПР по настроенному адресу.");
  if(response.status===404)throw Error("Проект или версия больше недоступны.");
  if(response.status===413)throw Error("Файл больше 100 МиБ.");
  if(response.status===429)throw Error(tr("Слишком много попыток. Повторите через минуту.","Too many attempts. Try again in a minute."));
  if(response.status===409)throw Error(tr("Аккаунт с таким адресом уже существует.","An account already uses this email."));
  if(response.status===400&&path==="/account/consume-link")throw Error(tr("Проверьте пароль. Ссылка могла устареть или уже использоваться.","Check your password. The link may have expired or already been used."));
  if(response.status===400&&path.startsWith("/account"))throw Error(tr("Проверьте email и пароль длиной от 12 символов.","Check your email and enter at least 12 password characters."));
  if(response.status===400)throw Error("Проверьте название и формат модели .fshape.");
  throw Error("Сервер не смог завершить операцию.");
 }
 async function query(path,options){return (await api(path,options)).json();}
 function postAccount(path,values={}){
  return api("/account"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(values)});
 }
 function selectOptions(select,items,placeholder,preferred=select.value){
  select.replaceChildren(new Option(placeholder,""),...items.map(([value,label])=>new Option(label,value)));
  select.value=items.some(([value])=>value===preferred)?preferred:"";
 }
 function currentProject(){return projects.find(project=>project.id===projectList.value);}
 function clearProjects(){
  projects=[];users=[];visibleFolders=[];
  sharing.reset();
  selectOptions(folders,[],"Выберите папку");
  selectOptions(projectList,[],"Проект");
  selectOptions(versionList,[],"Версия");
  selectOptions($("users"),[],tr("Выберите аккаунт","Choose an account"));
  $("project-name").value="";
  $("admin").hidden=true;$("link").value="";
 }
 function renderAccount(){
  const user=accountState?.user,admin=user?.role==="admin";
  const canRegister=accountState&&accountState.mode!=="closed";
  if(!canRegister||user)registration=false;
  if(!user||linkPurpose)settings=false;
  accountNav.hidden=!accountsEnabled;
  nav("menu").hidden=!user;
  nav("name").textContent=user?.email||"";
  nav("login").hidden=!!user;
  nav("register").hidden=!!user||!canRegister||!launcher.open;
  $("account").hidden=!accountsEnabled;
  $("title").textContent=settings?tr("Настройки","Settings"):
   accountsEnabled&&!user&&!linkPurpose?(registration?tr("Регистрация","Register"):tr("Вход","Sign in")):"Личные проекты";
  $("settings").hidden=!settings;
  $("role").textContent=admin?tr("Администратор","Administrator"):tr("Пользователь","User");
  $("reset-password").hidden=!accountState?.mail;
  $("guest").hidden=!launcher.open||!!user||!!linkPurpose;
  $("policy").hidden=!!user||!!linkPurpose;
  const policy=[];
  if(canRegister)policy.push(tr("Для регистрации нужен пароль от 12 символов.","Use at least 12 characters to register."));
  if(accountState?.mode==="closed")policy.push(tr("Регистрация только по приглашению.","Registration is by invitation only."));
  if(accountState?.email_approval)policy.push(tr("Подтвердите адрес по ссылке из письма.","Verify your email using the link sent to you."));
  if(accountState?.admin_approval)policy.push(tr("Дождитесь одобрения администратора.","Wait for administrator approval."));
  $("policy").textContent=policy.join(" ");
  $("workspace").hidden=accountsEnabled&&(!user||!!linkPurpose||settings);
  $("login").hidden=!!user||!!linkPurpose;
  $("confirm-link").hidden=!linkPurpose;
  $("reset-field").hidden=linkPurpose!=="reset";
  $("new-password").required=linkPurpose==="reset";
  $("apply-link").textContent=linkPurpose==="reset"?tr("Сохранить пароль","Save password"):tr("Подтвердить email","Verify email");
  $("session").hidden=!user||!!linkPurpose;
  $("user").textContent=user?.email||"";
  $("manage").hidden=!admin;
  if(!admin||linkPurpose)$("admin").hidden=true;
  $("register").hidden=!canRegister;
  $("sign-in").hidden=registration;
  $("sign-in").type=registration?"button":"submit";
  $("password").autocomplete=registration?"new-password":"current-password";
  $("password").minLength=registration?12:0;
  $("forgot").hidden=registration||!accountState?.mail;
  $("resend").hidden=registration||!accountState?.mail;
  $("link-field").hidden=!$("link").value;
  const selected=users.find(user=>user.id===$("users").value);
  for(const action of $("account-actions").querySelectorAll("button")){
   const type=action.dataset.accountAction;
   if(type==="reset")action.hidden=!accountState?.mail;
   action.disabled=busy||!selected||(type==="approve"&&!selected.needs_approval)||
    (type==="unblock"&&!selected.blocked)||(["block","reset"].includes(type)&&selected.blocked);
  }
 }
 function render(){
  for(const control of dialog.querySelectorAll("button,input,select"))control.disabled=busy;
  renderAccount();
  sharing.render(busy);
  if(busy)return;
  const project=currentProject(),readable=project&&!project.deleted,shared=!!project?.role;
  folders.disabled=folders.options.length<=1;
  projectList.disabled=!folders.value||!projects.length;
  versionList.disabled=!readable||versionList.options.length<=1;
  $("create").disabled=!folders.value||folders.value===sharedFolder;
  for(const action of ["open-version","download"])$(action).disabled=!readable||!versionList.value;
  $("save-version").disabled=!readable||project.role==="reader";
  $("delete").hidden=!readable||shared;
  $("restore").hidden=shared||!project?.deleted;
 }
 async function perform(action){
  if(busy)return;
  busy=true;$("message").textContent="";render();
  try{await action();}
  catch(error){$("message").textContent=error.message||"Не удалось связаться с сервером.";}
  finally{
   busy=false;render();
   if(sessionPending)void checkSession();
  }
 }
 async function refreshVersions(){
  const project=currentProject();
  selectOptions(versionList,[],"Версия");
  if(!project||project.deleted)return;
  const versions=await query(`/projects/${project.id}/versions`);
  const choices=versions.map(version=>[String(version.revision),`№ ${version.revision} · ${new Date(version.created_at).toLocaleString("ru-RU")}`+
   (version.conflict?tr(` · конфликт с базой № ${version.base_revision}`,` · conflict from base #${version.base_revision}`):"")]);
  selectOptions(versionList,choices,"Версия",choices[0]?.[0]);
 }
 async function refreshProjects(preferred=projectList.value){
  projects=folders.value===sharedFolder?await query("/shared"):folders.value?await query(`/folders/${folders.value}/projects`):[];
  selectOptions(projectList,projects.map(project=>[project.id,project.name+
   (project.deleted?" · в корзине":project.role==="reader"?tr(" · читатель"," · reader"):project.role==="editor"?tr(" · редактор"," · editor"):"")]),"Проект",preferred);
  await refreshVersions();
 }
 async function refreshFolders(preferred=folders.value){
  visibleFolders=await query("/folders");
  const choices=visibleFolders.map(folder=>[folder.id,folder.name]);
  if(accountsEnabled)choices.push([sharedFolder,tr("Доступные мне проекты","Shared with me")]);
  selectOptions(folders,choices,"Выберите папку",preferred||choices[0]?.[0]);
  await refreshProjects();
 }
 function versionPath(){return `/projects/${projectList.value}/versions/${versionList.value}`;}
 async function downloadModel(response,name){
  const url=URL.createObjectURL(await response.blob()),link=document.createElement("a");
  link.href=url;link.download=name+".fshape";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
 }
 const sharing=setupProjectSharing({
  api,query,perform,downloadModel,english,
  enabled:()=>accountsEnabled,
  signedIn:()=>accountsEnabled&&!!accountState?.user,
  selected:()=>({project:currentProject(),revision:versionList.value}),
  folders:()=>visibleFolders,
  openModel:async content=>{
   if(await openModel(content,false)){enterEditor();dialog.close();}
   else throw Error(tr("Не удалось открыть опубликованную версию.","Couldn't open the published version."));
  },
  copySaved:async(folder,copied)=>{
   await refreshFolders(folder);
   await refreshProjects(copied.id);
   $("message").textContent=tr("Копия сохранена.","Copy saved.");
  }
 });
 sharing.readHash();
 async function refreshAccount(loadFolders=true){
  if(accountsEnabled){
   const state=await query("/account/status",{signal:AbortSignal.timeout(2500)});
   const next=state.user?.id||"";
   if(next&&ownerID&&ownerID!==next){
    try{await clearAccountModel();}
    catch(error){await postAccount("/logout");throw error;}
   }
   accountState=state;
   if(next!==ownerID){
    clearProjects();
    if(next)$("project-name").value=modelName();
   }
   ownerID=next||ownerID;
  }
  if(loadFolders&&!settings&&(!accountsEnabled||accountState?.user))await refreshFolders();
 }
 async function refreshUsers(preferred=$("users").value){
  users=(await query("/account/admin/accounts")).filter(user=>user.role!=="admin");
  selectOptions($("users"),users.map(user=>[user.id,[user.email,user.blocked?tr("заблокирован","blocked"):"",
   user.needs_email?tr("ждёт email","awaiting email"):"",user.needs_approval?tr("ждёт одобрения","awaiting approval"):"",
   user.needs_password?tr("ждёт пароль","awaiting password"):""].filter(Boolean).join(" · ")]),
   tr("Выберите аккаунт","Choose an account"),preferred);
 }
 function forgetLink(){linkPurpose="";linkToken="";$("new-password").value="";}

 function openDialog(mode){
  if(!canOpen()||busy)return;
  settings=mode==="settings";
  registration=mode==="register";
  $("message").textContent="";
  $("project-name").value=modelName();
  render();dialog.showModal();
  perform(async()=>{await refreshAccount();await sharing.loadPublic();}).then(()=>{
   if(dialog.open&&!$("login").hidden)$("email").focus();
  });
 }
 button.onclick=()=>openDialog();
 nav("login").onclick=()=>openDialog();
 nav("register").onclick=()=>openDialog("register");
 nav("projects").onclick=()=>openDialog();
 nav("settings").onclick=()=>openDialog("settings");
 $("drafts").onclick=()=>{
  enterEditor();dialog.close();document.getElementById("draft-menu").click();
 };
 $("reset-password").onclick=()=>perform(async()=>{
  await postAccount("/request-link",{email:accountState.user.email,purpose:"reset"});
  $("message").textContent=tr("Проверьте почту.","Check your email.");
 });
 launch.onclick=()=>{
  if(accountsEnabled&&!accountState?.user)openDialog();
  else enterEditor();
 };
 $("continue").onclick=()=>{dialog.close();enterEditor();};
 $("close").onclick=()=>dialog.close();
 dialog.oncancel=event=>{if(busy)event.preventDefault();};
 dialog.addEventListener("close",()=>{
  $("password").value="";$("new-password").value="";$("link").value="";
  $("link-field").hidden=true;$("admin").hidden=true;
  sharing.reset();
 });
 $("login").onsubmit=event=>{
  event.preventDefault();
  const registering=registration||event.submitter===$("register");
  perform(async()=>{
   const values={email:$("email").value,password:$("password").value};
   $("password").value="";
   await postAccount(registering?"/register":"/login",values);
   if(registering){
    registration=false;
    $("message").textContent=accountState.email_approval
     ?tr("Проверьте почту и выполните условия подтверждения, затем войдите.","Check your email and complete any required approvals before signing in.")
     :accountState.admin_approval?tr("После одобрения администратором войдите.","You can sign in once an administrator approves the account."):tr("Теперь можно войти.","You can sign in now.");
   }else{
    enterEditor();
    sessions?.postMessage("refresh");
    await accountChanged();
    await refreshAccount();
   }
  });
 };
 for(const [field,purpose] of [["forgot","reset"],["resend","verify"]])$(field).onclick=()=>perform(async()=>{
  if(!$("email").reportValidity())return;
  await postAccount("/request-link",{email:$("email").value,purpose});
  $("message").textContent=tr("Если для этого адреса доступна операция, письмо придёт на почту.","If the request applies to this address, you will receive an email.");
 });
 $("confirm-link").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   await postAccount("/consume-link",{token:linkToken,purpose:linkPurpose,password:$("new-password").value});
   forgetLink();
   await refreshAccount();
   $("message").textContent=tr("Готово. Можно войти после выполнения условий подтверждения.","Done. You can sign in once any required approvals are complete.");
  });
 };
 $("cancel-link").onclick=()=>{forgetLink();render();};
 nav("logout").onclick=()=>{
  if(!canOpen()||busy)return;
  dialog.showModal();
  perform(async()=>{await signOut();dialog.close();});
 };
 $("sign-out").onclick=()=>perform(signOut);
 async function signOut(){
  await postAccount("/logout");
  sessions?.postMessage("refresh");
  accountState.user=null;clearProjects();
  await accountChanged(true);
  await clearAccountModel();
  ownerID="";$("email").value="";
 }
 $("manage").onclick=()=>perform(async()=>{
  if(!$("admin").hidden){$("admin").hidden=true;$("link").value="";return;}
  await refreshUsers();$("admin").hidden=false;
 });
 $("users").onchange=()=>{$("link").value="";render();};
 $("invite").onsubmit=event=>{
  event.preventDefault();
  perform(async()=>{
   const created=await postAccount("/admin/accounts",{email:$("invite-email").value});
   $("link").value=(await created.json()).link;$("invite-email").value="";
   await refreshUsers();
  });
 };
 $("account-actions").onclick=event=>{
  const action=event.target.dataset.accountAction,id=$("users").value;
  if(!action||!id)return;
  perform(async()=>{
   $("link").value="";
   await postAccount(`/admin/accounts/${id}/${action}`);
   if(action==="reset")$("message").textContent=tr("Запрос на отправку письма принят.","Email requested.");
   await refreshUsers(id);
  });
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
   if(!name||!folders.value||folders.value===sharedFolder)return;
   const content=await saveModel();
   const project=await query(`/folders/${folders.value}/projects?name=${encodeURIComponent(name)}`,{method:"POST",body:content});
   await associateDraft(project.id,project.latest,content,name);
   await refreshProjects(project.id);
   $("message").textContent="Проект сохранён.";
  });
 };
 $("save-version").onclick=()=>perform(async()=>{
  const content=await saveModel();
  const saved=await query(`/projects/${projectList.value}/versions`,{method:"POST",body:content});
  await associateDraft(projectList.value,saved.revision,content,currentProject().name);
  await refreshProjects();
  $("message").textContent="Новая версия сохранена.";
 });
 $("open-version").onclick=()=>perform(async()=>{
  const response=await api(versionPath());
  const binding=currentProject().role==="reader"?null:{project:projectList.value,base:Number(versionList.value)};
  if(await openModel(await response.text(),accountsEnabled,binding)){enterEditor();dialog.close();}
  else throw Error("Не удалось открыть выбранную версию.");
 });
 $("download").onclick=()=>perform(async()=>{
  await downloadModel(await api(versionPath()),currentProject().name);
 });
 $("delete").onclick=()=>perform(async()=>{
  await api(`/projects/${projectList.value}`,{method:"DELETE"});
  await refreshProjects();
 });
 $("restore").onclick=()=>perform(async()=>{
  await api(`/projects/${projectList.value}/restore`,{method:"POST"});
  await refreshProjects();
 });
 async function discoverProjects(){
  try{
   const status=await query("/status",{signal:AbortSignal.timeout(2500)});
   button.hidden=!status.projects;
   accountsEnabled=!!status.accounts;
   if(accountsEnabled)await refreshAccount(false);
   else accountState=null;
   renderAccount();
   if(accountsEnabled&&(linkPurpose||sharing.readHash())&&!dialog.open){
    enterEditor();
    button.click();
   }
  }catch{
   // Cached CAD remains available without the project server.
   if(launcher.open){button.hidden=true;accountsEnabled=false;accountState=null;renderAccount();}
  }finally{
   launch.disabled=false;
   document.getElementById("launch-action").textContent="Открыть САПР";
  }
 }
 if(document.body.dataset.ready==="false"){
  enterEditor();
  return;
 }
 discoverProjects();
 async function checkSession(){
  if(!accountsEnabled)return;
  if(busy){sessionPending=true;return;}
  sessionPending=false;
  const previous=accountState;
  let state;
  try{state=await query("/account/status",{signal:AbortSignal.timeout(2500)});}
  catch{return;} // An offline tab must retain its local drafts.
  if(busy){sessionPending=true;return;}
  if(accountState!==previous||state.user?.id===previous?.user?.id)return;
  await perform(async()=>{
   clearProjects();
   accountState=state;
   ownerID=state.user?.id||"";
   $("email").value=$("password").value="";
   await accountChanged(!state.user);
   if(previous?.user&&canOpen())await clearAccountModel();
   if(state.user&&dialog.open)await refreshFolders();
  });
 }
 if(sessions)sessions.onmessage=checkSession;
 window.addEventListener("focus",checkSession);
 window.addEventListener("online",discoverProjects);
 window.addEventListener("polden-server-online",discoverProjects);
}
