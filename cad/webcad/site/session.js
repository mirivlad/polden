// Passwords and cookies stay on the account server. Never read a return URL from the caller.
const form=document.querySelector("form"),section=document.querySelector("section");
const message=document.getElementById("message"),identity=document.getElementById("identity");
const password=document.getElementById("password"),email=document.getElementById("email");
const changes=typeof BroadcastChannel==="function"?new BroadcastChannel("polden-session"):null;
let busy=false;
async function refresh(action="status"){
 if(busy)return;
 busy=true;
 for(const button of document.querySelectorAll("button"))button.disabled=true;
 try{
  if(action!=="status"){
   const formData=action==="login"?{email:email.value,password:password.value}:{};
   password.value="";
   const response=await fetch("./api/v1/account/"+action,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(formData),
    cache:"no-store",redirect:"error"
   });
   if(!response.ok){
    message.textContent=response.status===401?"Проверьте почту, пароль и статус аккаунта.":
     response.status===429?"Слишком много попыток. Повторите через минуту.":"Операция не выполнена.";
    return;
   }
   email.value="";
   changes?.postMessage("refresh");
  }
  const response=await fetch("./api/v1/account/status",{cache:"no-store",redirect:"error"});
  if(!response.ok)throw Error();
  const {user}=await response.json();
  form.hidden=!!user;
  section.hidden=!user;
  identity.textContent=user?.email||"";
  message.textContent=user?"Вход выполнен. Выберите программу или вернитесь в открытую вкладку.":
   action==="logout"?"Вы вышли из Полдня.":"Войдите с существующей учётной записью Полдня.";
 }catch{
  section.hidden=form.hidden=true;
  identity.textContent="";
  message.textContent="Учётные записи недоступны. Проверьте подключение и настройки сервера.";
 }finally{
  for(const button of document.querySelectorAll("button"))button.disabled=false;
  busy=false;
 }
}
form.onsubmit=event=>{event.preventDefault();refresh("login");};
document.getElementById("logout").onclick=()=>refresh("logout");
if(changes)changes.onmessage=()=>refresh();
window.addEventListener("focus",()=>refresh());
window.addEventListener("online",()=>refresh());
const platform=document.querySelector('meta[name="polden-api"]')?.content;
if(platform)location.replace(platform+"/session.html");
else refresh().then(()=>{
 if(location.hash==="#logout"&&!section.hidden)document.getElementById("logout").focus();
});
