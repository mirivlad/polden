import {chromium, firefox} from "playwright";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import fs from "node:fs/promises";
import {createServer} from "node:net";
import os from "node:os";
import path from "node:path";

const image=process.env.POLDEN_TEST_IMAGE||"polden:test";
const engine=process.env.CAD_BROWSER||"chromium";
assert(["chromium","firefox"].includes(engine));
const fixture="polden-projects-e2e-"+randomBytes(6).toString("hex");
const volumes=[fixture+"-live",fixture+"-restored"];
const backupDir=await fs.mkdtemp(path.join(os.tmpdir(),fixture));
const backup=path.join(backupDir,"backup.sqlite");
const socket=createServer().listen(0,"127.0.0.1");
await once(socket,"listening");
const {port}=socket.address(),origin=`http://127.0.0.1:${port}`;
await new Promise(resolve=>socket.close(resolve));
let browser,containerCreated=false;

function docker(args,options={}){
 return execFileSync("docker",args,{encoding:"utf8",timeout:60000,...options});
}
function start(volume){
 docker(["run","-d","--name",fixture,"-p",`127.0.0.1:${port}:8080`,"-v",`${volume}:/data`,
  "-e","POLDEN_DATA_DIR=/data","-e","REGISTRATION_MODE=disabled","-e","POLDEN_BIND=127.0.0.1","-e",`POLDEN_OWNER_ORIGIN=${origin}`,image]);
 containerCreated=true;
}
function stop(){
 if(containerCreated){docker(["stop",fixture]);docker(["rm",fixture]);containerCreated=false;}
}
async function waitServer(){
 for(let attempt=0;attempt<50;attempt++){
  try{if((await fetch(origin+"/healthz",{signal:AbortSignal.timeout(1000)})).ok)return;}
  catch{}
  await new Promise(resolve=>setTimeout(resolve,200));
 }
 throw Error("Polden projects did not become ready");
}

try{
 for(const volume of volumes)docker(["volume","create",volume]);
 assert.throws(()=>docker(["run","--rm","-e","POLDEN_BIND=0.0.0.0","-e","POLDEN_DATA_DIR=/data",
  "-e",`POLDEN_OWNER_ORIGIN=${origin}`,image]),error=>error.status!==0&&error.stderr.includes("loopback POLDEN_BIND"));
 start(volumes[0]);await waitServer();
 assert.deepEqual(await (await fetch(origin+"/api/v1/folders")).json(),[]);
 const accountMode=await (await fetch(origin+"/api/v1/status")).json();
 assert.equal(accountMode.accounts,false);
 const disabledRegistration=await fetch(origin+"/api/v1/account/register",{method:"POST",headers:{Origin:origin},body:"{}"});
 assert.equal(disabledRegistration.status,404);
 const forbidden=await fetch(origin+"/api/v1/folders",{method:"POST",headers:{Origin:"https://other.example"},body:'{"name":"Forbidden"}'});
 assert.equal(forbidden.status,403);
 browser=engine==="firefox" ? await firefox.launch({headless:false}) : await chromium.launch({args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
 const page=await browser.newPage({acceptDownloads:true,viewport:{width:1280,height:900}});
 const panel=page.locator("#projects-dialog"),projectList=page.locator("#projects-list"),versionList=page.locator("#projects-versions");
 const error=page.locator("#errors");
 async function menu(id){
  const button=page.locator("#"+id);
  if(!await button.isVisible())await button.locator("xpath=ancestor::details[1]/summary").click();
  await button.click();
 }
 async function ready(){
  await page.waitForFunction(()=>document.body.dataset.ready==="true",null,{timeout:180000});
  await page.locator("#launch-cad:enabled").waitFor();
  assert(await page.locator("#account-nav").isHidden());
  await page.locator("#launch-cad").click();
  assert(await page.locator("#launcher").isHidden());
 }
 async function volume(expected){
  await page.waitForFunction(expected=>Math.abs(Number(document.body.dataset.volume)-expected)<.01||!document.querySelector("#errors").hidden,expected);
  assert(await error.isHidden(),await error.textContent());
 }
 async function openProjects(){await menu("projects-menu");await panel.waitFor({state:"visible"});}
 async function selectSaved(){
  const project=projectList.locator("option").filter({hasText:"Кронштейн"});
  await project.waitFor({state:"attached"});
  await projectList.selectOption(await project.getAttribute("value"));
  await versionList.locator('option[value="2"]').waitFor({state:"attached"});
 }
 async function openVersion(revision,expected){
  await versionList.selectOption(revision);
  await page.locator("#projects-open-version").click();
  await panel.waitFor({state:"hidden"});await volume(expected);
 }
 await page.goto(origin);await ready();
 await menu("demo");await volume(12000);
 await openProjects();
 assert(await page.locator("#projects-account").isHidden());
 await page.locator("#projects-folder-name").fill("Пробные детали");await page.locator("#projects-create-folder").click();
 await page.locator("#projects-project-name").fill("Кронштейн");await page.locator("#projects-create").click();
 await page.getByText("Проект сохранён.",{exact:true}).waitFor();
 const projectId=await projectList.inputValue();assert(projectId);
 await page.locator("#projects-close").click();
 await page.locator("#features button").filter({hasText:/extrude/i}).first().click();
 await page.locator("#depth").fill("20");await page.locator("#apply").click();await volume(24000);
 await openProjects();await page.locator("#projects-save-version").click();
 await page.getByText("Новая версия сохранена.").waitFor();
 await page.screenshot({path:"webcad-personal-projects.png"});
 const original=await fetch(`${origin}/api/v1/projects/${projectId}/versions/1`);assert(original.ok);
 const originalBytes=Buffer.from(await original.arrayBuffer());
 const download=page.waitForEvent("download");
 await versionList.selectOption("1");await page.locator("#projects-download").click();
 const file=await download;
 assert.equal(file.suggestedFilename(),"Кронштейн.fshape");
 assert.deepEqual(await fs.readFile(await file.path()),originalBytes);
 await openVersion("1",12000);
 console.log(`PASS ${engine} personal folder, two revisions, opening and downloading the original .fshape`);

 stop();start(volumes[0]);await waitServer();await page.reload();await ready();
 await openProjects();await selectSaved();await openVersion("2",24000);
 await openProjects();await page.locator("#projects-delete").click();
 await projectList.locator("option").filter({hasText:"в корзине"}).waitFor({state:"attached"});
 assert.equal((await fetch(`${origin}/api/v1/projects/${projectId}/versions/2`)).status,404);
 await page.locator("#projects-restore").click();await versionList.locator('option[value="2"]').waitFor({state:"attached"});
 await openVersion("2",24000);
 console.log(`PASS ${engine} same-volume container recreation and trash restoration`);

 docker(["exec",fixture,"polden","backup","/tmp/polden-backup.sqlite"]);
 docker(["cp",`${fixture}:/tmp/polden-backup.sqlite`,backup]);
 docker(["run","--rm","-i","-v",`${volumes[1]}:/data`,"-e","POLDEN_DATA_DIR=/data",image,"restore","-"],{input:await fs.readFile(backup)});
 stop();start(volumes[1]);await waitServer();await page.reload();await ready();
 await openProjects();await selectSaved();await openVersion("1",12000);
 await openProjects();await openVersion("2",24000);
 const restored=await fetch(`${origin}/api/v1/projects/${projectId}/versions/1`);assert(restored.ok);
 assert.deepEqual(Buffer.from(await restored.arrayBuffer()),originalBytes);
 console.log(`PASS ${engine} live backup and recovery in a clean volume with both valid CAD revisions`);
}finally{
 try{await browser?.close();}
 finally{
  stop();
  for(const volume of volumes)docker(["volume","rm",volume]);
  await fs.unlink(backup).catch(error=>{if(error.code!=="ENOENT")throw error;});
  await fs.rmdir(backupDir);
 }
}
