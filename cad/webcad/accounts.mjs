import {chromium, firefox} from "playwright";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash, randomBytes, X509Certificate} from "node:crypto";
import {once} from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

const engine=process.env.CAD_BROWSER||"chromium";
const image=process.env.POLDEN_TEST_IMAGE||"polden:test";
const name="polden-accounts-"+randomBytes(6).toString("hex");
const directory=await fs.mkdtemp(path.join(os.tmpdir(),name));
const secret="disposable account test password";
const administrator="admin@example.test";
const volumes=[];
let browser,container=false,upstream,dropRevisionResponse=false,didDropRevisionResponse=false;
const docker=(args,options={})=>execFileSync("docker",args,{encoding:"utf8",stdio:["pipe","pipe","pipe"],timeout:60000,...options});
const keyFile=path.join(directory,"key.pem"),certFile=path.join(directory,"cert.pem");
execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=polden-smtp.test",
 "-addext","subjectAltName=IP:127.0.0.1,DNS:polden-smtp.test","-keyout",keyFile,"-out",certFile],{stdio:"ignore"});
const key=await fs.readFile(keyFile),cert=await fs.readFile(certFile),letters=[];
const certPin=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
const proxy=https.createServer({key,cert},(request,response)=>{
 if(!upstream){response.writeHead(503).end();return;}
 const forwarded=http.request({hostname:"127.0.0.1",port:upstream,path:request.url,method:request.method,headers:request.headers},incoming=>{
  if(dropRevisionResponse&&request.headers["idempotency-key"]&&incoming.statusCode===201){
   dropRevisionResponse=false;didDropRevisionResponse=true;
   incoming.resume();
   response.destroy();
   return;
  }
  response.writeHead(incoming.statusCode,incoming.headers);
  incoming.pipe(response);
 });
 forwarded.on("error",()=>response.writeHead(503).end());
 request.pipe(forwarded);
});
const secureContext=tls.createSecureContext({key,cert});
const smtp=net.createServer(socket=>{
 socket.on("error",()=>{});
 socket.write("220 Polden SMTP fixture\r\n");
 connect(socket,false);
 function connect(stream,encrypted){
  let buffer="",inMessage=false,message=[];
  const onData=chunk=>{
   buffer+=chunk.toString("utf8");
   for(let pos; (pos=buffer.indexOf("\r\n"))>=0;){
    const line=buffer.slice(0,pos);
    buffer=buffer.slice(pos+2);
    if(inMessage){
     if(line==="."){letters.push(message.join("\n"));message=[];inMessage=false;stream.write("250 queued\r\n");}
     else message.push(line);
    }else if(line.startsWith("EHLO")){
     stream.write(encrypted?"250 fixture\r\n":"250-fixture\r\n250 STARTTLS\r\n");
    }else if(line==="STARTTLS"&&!encrypted){
     stream.removeListener("data",onData);
     stream.write("220 Begin TLS\r\n",()=>{
      const session=new tls.TLSSocket(socket,{isServer:true,secureContext});
      session.on("error",()=>{});
      connect(session,true);
     });
     return;
    }else if(line==="QUIT"){stream.end("221 bye\r\n");}
    else if(encrypted&&line==="DATA"){inMessage=true;stream.write("354 Send mail\r\n");}
    else if(encrypted&&/^(MAIL FROM|RCPT TO):/.test(line))stream.write("250 OK\r\n");
    else stream.write("500 Unsupported\r\n");
   }
  };
  stream.on("data",onData);
 }
});
const bridge=docker(["network","inspect","bridge","--format","{{(index .IPAM.Config 0).Gateway}}"]).trim();
proxy.listen(0,"127.0.0.1");smtp.listen(0,bridge);
await Promise.all([once(proxy,"listening"),once(smtp,"listening")]);
const origin=`https://127.0.0.1:${proxy.address().port}`;
async function waitFor(condition){
 for(let attempt=0;attempt<80;attempt++){
  const result=await condition();
  if(result)return result;
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 throw Error("Polden fixture did not become ready");
}
function stop(){
 if(container){docker(["rm","-f",name]);container=false;upstream=null;}
}
function newVolume(){
 const volume=name+"-"+volumes.length;
 docker(["volume","create",volume]);volumes.push(volume);
 docker(["run","--rm","-i","-e","POLDEN_DATA_DIR=/data","-v",volume+":/data",image,"bootstrap-admin",administrator],{input:secret+"\n"});
 return volume;
}
async function start(volume,mode,approval=""){
 stop();
 docker(["run","-d","--name",name,"-p","127.0.0.1::8080","-v",volume+":/data","-e","POLDEN_DATA_DIR=/data",
  "-e",`POLDEN_PUBLIC_URL=${origin}`,"-e",`REGISTRATION_MODE=${mode}`,"-e",`REGISTRATION_APPROVAL=${approval}`,
  ...(["email","both"].includes(approval)?["--add-host","polden-smtp.test:"+bridge,"-v",certFile+":/test-ca.pem:ro",
   "-e","SSL_CERT_FILE=/test-ca.pem","-e","SMTP_HOST=polden-smtp.test","-e",`SMTP_PORT=${smtp.address().port}`,"-e","SMTP_FROM=polden@example.test"]:[]),image]);
 container=true;
 upstream=Number(docker(["port",name,"8080/tcp"]).trim().split(":").at(-1));
 await waitFor(async()=>{try{return (await fetch(`http://127.0.0.1:${upstream}/healthz`)).ok;}catch{return false;}});
}
async function pageAt(url=origin,locale="ru-RU"){
 const context=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,locale,viewport:{width:1280,height:900}});
 const page=await context.newPage();
 await page.goto(url);
 await page.waitForFunction(()=>document.body.dataset.ready==="true",null,{timeout:180000});
 return page;
}
const el=(page,id)=>page.locator("#projects-"+id);
async function menu(page,id){
 const button=page.locator("#"+id);
 if(!await button.isVisible())await button.locator("xpath=ancestor::details[1]/summary").click();
 await button.click();
}
async function projects(page){
 const dialog=el(page,"dialog");
 if(await page.locator("#launcher").isVisible())await page.locator("#launch-cad").click();
 if(!await dialog.isVisible())await menu(page,"projects-menu");
 await dialog.waitFor();
}
async function waitReady(page){
 await page.waitForFunction(()=>document.body.dataset.ready==="true",null,{timeout:180000});
}
async function drafts(page){
 await menu(page,"draft-menu");
 await page.locator("#draft-dialog").waitFor();
}
async function volume(page,expected){
 await page.waitForFunction(expected=>Math.abs(Number(document.body.dataset.volume)-expected)<0.01,expected);
}
async function editDepth(page,depth){
 await page.locator("#features button").filter({hasText:/extrude/i}).first().click();
 await page.locator("#depth").fill(String(depth));
 await page.locator("#apply").click();
 await volume(page,1200*depth);
 await page.locator('#draft-state[data-state="saved"]').waitFor();
}
async function selectProject(page,id){
 await projects(page);
 const projectsList=el(page,"list");
 await projectsList.locator(`option[value="${id}"]`).waitFor({state:"attached"});
 await projectsList.selectOption(id);
}
async function sharedProject(page,id){
 await projects(page);
 await el(page,"folders").selectOption("shared");
 await selectProject(page,id);
}
async function verifySharing(owner,recipient,id){
 const email="second@example.test";
 await owner.bringToFront();
 await selectProject(owner,id);
 await el(owner,"sharing-open").click();
 await el(owner,"sharing").waitFor();
 await el(owner,"share-email").fill(email);
 await el(owner,"grant").locator("button").click();
 const member=el(owner,"members").locator("option").filter({hasText:email});
 await member.filter({hasText:"читатель"}).waitFor({state:"attached"});
 await recipient.bringToFront();
 await sharedProject(recipient,id);
 assert(await el(recipient,"save-version").isDisabled());
 assert(await el(recipient,"sharing-open").isHidden());
 await el(recipient,"open-version").click();await volume(recipient,24000);

 await owner.bringToFront();
 await el(owner,"members").selectOption(await member.getAttribute("value"));
 await el(owner,"share-role").selectOption("editor");
 await el(owner,"grant").locator("button").click();
 await member.filter({hasText:"редактор"}).waitFor({state:"attached"});
 await recipient.bringToFront();
 await sharedProject(recipient,id);
 await el(recipient,"open-version").click();await volume(recipient,24000);
 await editDepth(recipient,24);
 await sharedProject(recipient,id);
 await el(recipient,"save-version").click();
 await recipient.getByText("Новая версия сохранена.",{exact:true}).waitFor();
 await owner.bringToFront();
 await el(owner,"members").selectOption(await member.getAttribute("value"));
 await el(owner,"revoke").click();await member.waitFor({state:"detached"});
 assert.equal(await recipient.evaluate(id=>fetch(`/api/v1/projects/${id}/versions/4`).then(r=>r.status),id),404);
 await recipient.close();

 await el(owner,"versions").selectOption("1");
 await el(owner,"publish").click();
 await el(owner,"public-link").waitFor();
 const url=await el(owner,"public-link").inputValue();
 assert(url.startsWith(origin+"/#public-project="));
 const visitor=await pageAt(url);
 await el(visitor,"public-open").click();await volume(visitor,12000);
 await projects(visitor);
 await login(visitor,email);
 await el(visitor,"folder-name").fill("Копии");
 await el(visitor,"create-folder").click();
 const option=el(visitor,"public-folder").locator("option").filter({hasText:"Копии"});
 await option.waitFor({state:"attached"});
 await el(visitor,"public-folder").selectOption(await option.getAttribute("value"));
 await el(visitor,"public-copy").locator("button").click();
 await visitor.getByText("Копия сохранена.",{exact:true}).waitFor();
 const copyID=await el(visitor,"list").inputValue();
 assert(copyID&&copyID!==id);
 assert.equal(await el(visitor,"versions").locator("option").count(),2);
 await el(visitor,"open-version").click();await volume(visitor,12000);
 const visitorContext=visitor.context();
 await visitor.close();

 await owner.bringToFront();
 await el(owner,"unpublish").click();
 await el(owner,"public-link-field").waitFor({state:"hidden"});
 const oldToken=new URLSearchParams(new URL(url).hash.slice(1)).get("public-project");
 assert.equal((await visitorContext.request.get(`${origin}/api/v1/public/${oldToken}/file`)).status(),404);
 await selectProject(owner,id);
 await el(owner,"open-version").click();await volume(owner,28800);
 assert.equal((await visitorContext.request.get(`${origin}/api/v1/projects/${copyID}/versions/1`)).status(),200);
 await visitorContext.close();
 console.log(`PASS ${engine} grants reader and editor access, revokes it, and copies a fixed public revision without changing the source`);
}
async function credentials(page,email,password=secret){
 await el(page,"email").fill(email);
 await el(page,"password").fill(password);
}
async function login(page,email,password=secret){
 await credentials(page,email,password);
 await el(page,"sign-in").click();
 await el(page,"user").filter({hasText:email}).waitFor();
}
async function pending(page,email){
 await credentials(page,email);
 await el(page,"sign-in").click();
 await page.getByText(/Не удалось войти/).waitFor();
}
async function register(page,email){
 await credentials(page,email);
 await el(page,"register").click();
 await page.getByText(/можно войти|войдите/i).waitFor();
}
async function logout(page){
 await el(page,"sign-out").click();
 await el(page,"login").waitFor();
}
async function guest(page,closed=false){
 await page.locator("#account-login").waitFor();
 if(!closed)await page.screenshot({path:"polden-start.png"});
 assert.equal(await page.locator("#account-register").isHidden(),closed);
 await page.locator("#launch-cad").click();
 await el(page,"continue").waitFor();
 if(closed)await page.screenshot({path:"polden-guest-closed.png"});
 assert.equal(await el(page,"register").isHidden(),closed);
 assert(await el(page,"workspace").isHidden());
 await el(page,"continue").click();
 await page.locator(".menubar #account-login").waitFor();
 assert(await page.locator("#launcher").isHidden());
 assert.equal((await page.context().request.get(origin+"/api/v1/folders")).status(),401);
}
async function guestFile(){
 const page=await pageAt();
 await guest(page);
 await menu(page,"demo");await volume(page,12000);
 await menu(page,"drawing");
 await page.locator('#drawing-dialog svg[data-views="4"]').waitFor();
 await page.locator("#drawing-dimension").click();
 const edge=await page.locator("#drawing-dialog svg line[data-owner]").first().evaluate(line=>line.getBoundingClientRect().toJSON());
 await page.mouse.click(edge.x+edge.width/2,edge.y+edge.height/2);
 await page.locator('#drawing-dialog svg[data-annotations="1"]').waitFor();
 await page.locator("#drawing-close").click();
 const download=page.waitForEvent("download");
 await menu(page,"save");
 const file=await download;
 assert(file.suggestedFilename().endsWith(".fshape"));
 const buffer=await fs.readFile(await file.path());
 assert.equal(JSON.parse(buffer).drawing.annots.length,1);
 await page.context().close();
 return {name:file.suggestedFilename(),mimeType:"application/json",buffer};
}
async function visitLink(page,url){
 await page.goto(url);
 await el(page,"confirm-link").waitFor({timeout:180000});
}

try{
 const type=engine==="firefox"?firefox:chromium;
 browser=await type.launch(engine==="firefox"?{headless:false,firefoxUserPrefs:{"network.proxy.type":0}}:
  {args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--no-proxy-server",
   "--ignore-certificate-errors-spki-list="+certPin]});
 const shared=newVolume();
 await start(shared,"open");
 const file=await guestFile();
 const first=await pageAt();
 const uploads=[];
 first.on("request",request=>{
  if(request.method()==="POST"&&/\/api\/v1\/(folders|projects)\//.test(request.url()))uploads.push(request.url());
 });
 await first.locator("#account-register").click();
 await register(first,"first@example.test");
 await el(first,"close").click();
 await guest(first);
 const picker=first.waitForEvent("filechooser");
 await menu(first,"open");await (await picker).setFiles(file);
 await volume(first,12000);await menu(first,"drawing");
 await first.locator('#drawing-dialog svg[data-views="4"][data-annotations="1"]').waitFor();
 await first.locator("#drawing-close").click();
 await first.context().setOffline(true);await editDepth(first,11);
 await first.context().setOffline(false);
 await first.locator("#account-login").click();await login(first,"first@example.test");
 await el(first,"close").click();
 await menu(first,"account-settings");await el(first,"settings").waitFor();
 await el(first,"close").click();
 await menu(first,"account-projects");await el(first,"workspace").waitFor();
 assert.deepEqual(uploads,[]);
 await volume(first,13200);
 console.log(`PASS ${engine} guest file and drawing in a fresh session, reconnect and sign-in without uploads`);
 await el(first,"close").click();await menu(first,"demo");
 await volume(first,12000);
 await projects(first);await el(first,"folder-name").fill("Личная папка");
 await el(first,"create-folder").click();
 await el(first,"folders").locator("option").filter({hasText:"Личная папка"}).waitFor({state:"attached"});
 await el(first,"project-name").fill("Личная модель");await el(first,"create").click();
 await first.getByText("Проект сохранён.",{exact:true}).waitFor();
 const id=await el(first,"list").inputValue();
 assert.equal(await first.evaluate(id=>fetch(`/api/v1/projects/${id}/versions/1`).then(r=>r.status),id),200);
 await el(first,"close").click();
 await menu(first,"offline");
 await first.waitForFunction(()=>document.body.dataset.offline==="ready"||!document.querySelector("#errors").hidden,null,{timeout:180000});
 assert(await first.locator("#errors").isHidden(),await first.locator("#errors").textContent());
 await first.context().setOffline(true);
 assert.equal(await first.evaluate(id=>fetch(`/api/v1/projects/${id}/versions/1`).then(r=>r.status,()=>0),id),0);
 const offlineFile=first.waitForEvent("download");
 await menu(first,"save");
 assert((await offlineFile).suggestedFilename().endsWith(".fshape"));
 await editDepth(first,15);
 await first.reload();await waitReady(first);await first.locator("#launch-cad").click();
 await drafts(first);await first.locator("#draft-restore").click();
 await volume(first,18000);
 const peer=await pageAt();
 await projects(peer);await login(peer,"first@example.test");
 await selectProject(peer,id);await el(peer,"open-version").click();
 await volume(peer,12000);await editDepth(peer,20);
 await selectProject(peer,id);await el(peer,"save-version").click();
 await peer.getByText("Новая версия сохранена.",{exact:true}).waitFor();
 await peer.context().close();
 dropRevisionResponse=true;
 await first.context().setOffline(false);
 await first.locator('#draft-state[data-state="conflict"]').waitFor();
 assert(didDropRevisionResponse);
 await selectProject(first,id);
 await el(first,"versions").locator('option[value="3"]').waitFor({state:"attached"});
 assert.equal(await el(first,"versions").locator("option").count(),4);
 assert.equal(await el(first,"versions").inputValue(),"2");
 assert.match(await el(first,"versions").locator('option[value="3"]').textContent(),/конфликт/);
 await el(first,"versions").selectOption("3");await el(first,"open-version").click();await volume(first,18000);
 const second=await pageAt(),secondContext=second.context();
 await projects(second);await register(second,"second@example.test");await login(second,"second@example.test");
 assert.equal((await secondContext.request.get(`${origin}/api/v1/projects/${id}/versions/1`)).status(),404);
 await verifySharing(first,second,id);
 await projects(first);await logout(first);await login(first,"second@example.test");
 await el(first,"close").click();await drafts(first);
 assert.equal(await first.locator("#draft-select option").count(),1);
 await first.locator("#draft-close").click();await menu(first,"demo");
 await volume(first,12000);await first.locator('#draft-state[data-state="saved"]').waitFor();
 await drafts(first);
 first.once("dialog",confirmation=>confirmation.accept());
 await first.locator("#draft-erase").click();
 await first.locator("#draft-dialog").waitFor({state:"hidden"});await volume(first,0);
 await drafts(first);assert.equal(await first.locator("#draft-select option").count(),1);
 await first.locator("#draft-close").click();
 await projects(first);await logout(first);await login(first,"first@example.test");
 await el(first,"close").click();await drafts(first);
 assert((await first.locator("#draft-select option").count())>1);
 await first.locator("#draft-close").click();
 console.log(`PASS ${engine} restores an edited offline draft, synchronizes a conflict, and clears only the selected account's drafts`);
 await start(shared,"closed");
 await first.reload();await first.waitForFunction(()=>document.body.dataset.ready==="true",null,{timeout:180000});
 await first.locator("#launcher #account-menu").waitFor();
 await menu(first,"account-projects");await el(first,"user").filter({hasText:"first@example.test"}).waitFor();
 await el(first,"close").click();
 await first.locator("#launch-cad").click();
 assert(await first.locator("#launcher").isHidden());
 await projects(first);
 await el(first,"list").locator("option").filter({hasText:"Личная модель"}).waitFor({state:"attached"});
 await el(first,"list").selectOption(id);
 await el(first,"open-version").click();await el(first,"dialog").waitFor({state:"hidden"});
 await volume(first,28800);
 await menu(first,"account-logout");await first.locator(".menubar #account-login").waitFor();
 await first.waitForFunction(()=>Number(document.body.dataset.volume)===0);
 assert.equal(await el(first,"project-name").inputValue(),"");
 const session=await first.context().newPage();
 await session.goto(origin+"/session.html");
 await session.fill("#email","first@example.test");
 await session.fill("#password",secret);
 await session.click("form button");
 await session.locator("#identity").filter({hasText:"first@example.test"}).waitFor();
 await first.bringToFront();
 await first.locator("#account-menu").waitFor();
 await projects(first);
 await el(first,"list").locator("option").filter({hasText:"Личная модель"}).waitFor({state:"attached"});
 await el(first,"list").selectOption(id);
 await el(first,"open-version").click();await el(first,"dialog").waitFor({state:"hidden"});
 await volume(first,28800);
 await session.bringToFront();
 await session.click("#logout");
 await first.bringToFront();
 await first.locator(".menubar #account-login").waitFor();
 await volume(first,0);
 assert.equal((await first.context().request.get(origin+"/api/v1/folders")).status(),401);
 await session.close();
 console.log(`PASS ${engine} workspace sign-in and sign-out update an open CAD project`);
 await first.reload();await waitReady(first);await guest(first,true);
 await drafts(first);
 // Only the pre-login guest draft (11 mm) is available after signing out.
 assert.equal(await first.locator("#draft-select option").count(),2);
 await first.locator("#draft-restore").click();await volume(first,13200);
 await projects(first);assert(await el(first,"workspace").isHidden());
 assert(await el(first,"register").isHidden());
 const admin=await pageAt();
 await projects(admin);await login(admin,administrator);
 assert.equal((await admin.context().request.get(`${origin}/api/v1/projects/${id}/versions/1`)).status(),404);
 await el(admin,"manage").click();await el(admin,"admin").waitFor();
 const secondAccount=el(admin,"users").locator("option").filter({hasText:"second@example.test"});
 await el(admin,"users").selectOption(await secondAccount.getAttribute("value"));
 await admin.locator('[data-account-action="block"]').click();
 await secondAccount.filter({hasText:"заблокирован"}).waitFor({state:"attached"});
 assert.equal((await secondContext.request.get(origin+"/api/v1/folders")).status(),401);
 await admin.locator('[data-account-action="unblock"]').click();
 await secondAccount.filter({hasText:"заблокирован"}).waitFor({state:"detached"});
 assert.equal((await secondContext.request.get(origin+"/api/v1/folders")).status(),401);
 await secondContext.close();
 await el(admin,"invite-email").fill("invited@example.test");
 await el(admin,"invite").locator("button").click();
 await el(admin,"link").waitFor();
 const invitation=await el(admin,"link").inputValue();
 assert(invitation.startsWith(origin+"/#account-reset="));
 await admin.context().close();
 await visitLink(first,invitation);
 await el(first,"new-password").fill(secret);
 await el(first,"apply-link").click();
 await first.getByText(/Готово/).waitFor();
 await login(first,"invited@example.test");
 await first.screenshot({path:"polden-accounts-closed.png"});
 await first.context().close();
 console.log(`PASS ${engine} open, closed, private workspace, persistent session, invitation and local export offline`);
 stop();
 assert.throws(()=>docker(["run","--rm","-v",shared+":/data","-e","POLDEN_DATA_DIR=/data","-e","REGISTRATION_MODE=disabled",
  "-e","POLDEN_BIND=127.0.0.1","-e","POLDEN_OWNER_ORIGIN=http://127.0.0.1:8086",image]),
  error=>error.status!==0&&error.stderr.includes("containing accounts or account-owned projects"));

 for(const approval of ["email","admin","both"]){
  const before=letters.length;
  await start(newVolume(),"approval",approval);
  const page=await pageAt(),email="member-"+approval+"@example.test";
  await page.locator("#account-login").click();
  await el(page,"register").waitFor();
  const policy=await el(page,"policy").textContent();
  assert.equal(policy.includes("из письма"),approval!=="admin");
  assert.equal(policy.includes("администратора"),approval!=="email");
  await register(page,email);await pending(page,email);
  if(approval!=="admin"){
   const letter=await waitFor(()=>letters.at(before));
   const link=letter.split("\n").find(line=>line.startsWith(origin+"/#account-verify="));
   assert(link,letter);
   await visitLink(page,link);await el(page,"apply-link").click();
   await page.getByText(/Готово/).waitFor();
  }
  if(approval!=="email"){
   await pending(page,email);
   const manager=await pageAt();
   await projects(manager);await login(manager,administrator);
   await el(manager,"manage").click();
   const option=el(manager,"users").locator("option").filter({hasText:email});
   await option.waitFor({state:"attached"});
   await el(manager,"users").selectOption(await option.getAttribute("value"));
   await manager.locator('[data-account-action="approve"]').click();
   await option.filter({hasText:"ждёт одобрения"}).waitFor({state:"detached"});
   await manager.context().close();
  }
  await login(page,email);
  if(approval==="email"){
   await logout(page);
   const next=letters.length;
   await el(page,"email").fill(email);
   await el(page,"forgot").click();
   const letter=await waitFor(()=>letters.at(next));
   const reset=letter.split("\n").find(line=>line.startsWith(origin+"/#account-reset="));
   assert(reset,letter);
   await visitLink(page,reset);
   await el(page,"new-password").fill("changed disposable account password");
   await el(page,"apply-link").click();
   await page.getByText(/Готово/).waitFor();
   await login(page,email,"changed disposable account password");
  }
  await page.context().close();
  console.log(`PASS ${engine} approval ${approval}`);
 }
 const english=await pageAt(origin,"en-US");
 await projects(english);
 await english.getByRole("button",{name:"Sign in",exact:true}).waitFor();
 await english.context().close();
}finally{
 try{await browser?.close();}
 finally{
  stop();
  for(const volume of volumes)docker(["volume","rm",volume]);
  proxy.close();smtp.close();proxy.closeAllConnections();
  await fs.unlink(keyFile);await fs.unlink(certFile);await fs.rmdir(directory);
 }
}
