import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";
import {fileURLToPath} from "node:url";

const output=process.argv[2];
assert(output,"Usage: node browser.mjs OUTPUT_DIRECTORY");
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
try{
 const page=await browser.newPage({viewport:{width:1400,height:900}});
 page.setDefaultTimeout(20000);
 const actions=[];
 async function capture(stage){
  await page.screenshot({path:path.join(output,stage+"-web.png")});
  actions.push(stage);
 }
 const cv=page.locator("#sketch-canvas");
 async function pixel(x,y){
  const b=await cv.boundingBox(),t=JSON.parse(await cv.getAttribute("data-transform"));
  return [b.x+t.width/2+(x-t.center[0])*t.scale,b.y+t.height/2-(y-t.center[1])*t.scale];
 }
 async function hoverLength([x,y],suffix=""){
  await cv.evaluate((canvas,suffix)=>{
   const ctx=canvas.getContext("2d"),fillText=ctx.fillText;
   let length;
   ctx.fillText=function(text,...args){
    const value=String(text);
    if(value.endsWith(suffix)){
     const number=value.slice(0,value.length-suffix.length);
     if(/^\d+(?:[,.]\d+)?$/.test(number))length=Number(number.replace(",","."));
    }
    return fillText.call(this,text,...args);
   };
   canvas.finishLengthCapture=()=>{
    ctx.fillText=fillText;
    delete canvas.finishLengthCapture;
    return length;
   };
  },suffix);
  await page.mouse.move(x,y);
  return cv.evaluate(canvas=>canvas.finishLengthCapture());
 }
 async function startSketch(plane="Top"){
  await page.locator(`[data-plane="${plane}"]`).click();
  await page.locator("#sketch").click();
  await cv.waitFor({state:"visible"});
 }
 async function documentMenu(id){
  const control=page.locator("#"+id);
  if(!(await control.isVisible()))await control.locator("xpath=ancestor::details[1]/summary").click();
  await control.click();
 }
 async function saveDocument(){
  const download=page.waitForEvent("download");await documentMenu("save");
  return fs.readFile(await (await download).path());
 }
 async function openDocument(filename){
  await page.locator("#file").setInputFiles(filename);
  await page.waitForFunction(()=>document.querySelector("#file").files.length===0);
  assert.equal((await page.locator("#errors").textContent()).trim(),"");
 }
 async function historyCases(){
  await openDocument(path.join(process.env.CAD_EXAMPLES,"bracket.fshape"));
  await volume(22426.812073);
  await documentMenu("view-iso");await cubeFaces("front","right","top");
  const row=page.locator('[data-feature="F2"]'),menu=page.locator("#feature-menu"),history={};
  const rollback=page.locator("#rollback-line");
  async function record(stage){
   await capture("F-"+stage);
   const errors=[...(await page.locator("#errors").textContent()).matchAll(/^(F\d+):/gm)].map(m=>m[1]).sort();
   history[stage]={volume_mm3:Number(await page.locator("body").getAttribute("data-volume")),errors,
    features:await page.locator("#features [data-feature]").count(),
    active_features:Number(await rollback.getAttribute("aria-valuenow"))};
  }
  async function command(id,stage,answer,target=row){
   await target.click({button:"right"});
   await menu.waitFor({state:"visible"});
   await capture("F-"+stage+"-menu");
   if(answer!==undefined)page.once("dialog",dialog=>dialog.accept(answer));
   await menu.locator(`[data-feature-command="${id}"]`).click();
  }
  const name="Bracket base",errors=page.locator("#errors");
  await record("10-history-opened");
  const canvas=page.locator("#view > canvas").first(),initial=await canvas.screenshot(),faceMap={};
  const bounds=await canvas.boundingBox();
  for(const id of ["F2","F3","F8"]){
   await page.locator(`[data-feature="${id}"]`).click();
   await page.waitForFunction(()=>document.querySelector("#view > canvas").dataset.featureFaces);
   const faces=JSON.parse(await canvas.getAttribute("data-feature-faces"));
   assert(Object.values(faces).some(indices=>indices.length));
   assert(!initial.equals(await canvas.screenshot()), "No visible highlighted geometry");
   faceMap[id]=faces;
   await capture(`F-feature-faces-${id}`);
   await page.mouse.click(bounds.x+bounds.width-40,bounds.y+bounds.height-40);
   await page.waitForFunction(()=>!document.querySelector("#view > canvas").dataset.featureFaces);
  }
  history.highlighted_faces=faceMap;
  const selectedRows=()=>page.locator("#features [aria-pressed=true]").evaluateAll(rows=>rows.map(b=>b.dataset.feature));
  const feature=id=>page.locator(`[data-feature="${id}"]`);
  await row.click();await feature("F3").click();
  assert.deepEqual(await selectedRows(),["F2","F3"]);
  await page.waitForFunction(()=>document.querySelector("#view > canvas").dataset.featureFaces);
  const merged=JSON.parse(await canvas.getAttribute("data-feature-faces"));
  assert.equal(Object.values(merged).flat().length,9);
  faceMap["F2+F3"]=merged;
  await capture("F-feature-multi-selected");
  await row.click();
  assert.deepEqual(await selectedRows(),["F3"]);
  await page.mouse.click(bounds.x+bounds.width-40,bounds.y+bounds.height-40);
  await row.click();await feature("F4").click({modifiers:["Shift"]});
  assert.deepEqual(await selectedRows(),["F2","F3","F4"]);
  await capture("F-feature-range-selected");
  await page.mouse.click(bounds.x+bounds.width-40,bounds.y+bounds.height-40);
  await feature("F7").click();await feature("F8").click();
  await command("delete","22-multi-delete","",feature("F8"));
  await feature("F7").waitFor({state:"detached"});await feature("F8").waitFor({state:"detached"});
  assert.equal(await page.locator("#features [data-feature]").count(),6);
  await record("22-multi-delete");
  await page.locator("#undo").click();await volume(22426.812073);
  await record("23-multi-delete-undo");
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  await page.mouse.click(bounds.x+bounds.width-40,bounds.y+bounds.height-40);
  await feature("F1").click();await row.click();
  await command("copy-features","24-copy-features");
  await page.waitForFunction(async()=>JSON.parse(await navigator.clipboard.readText()||"null")?.format==="freeshape-features");
  const clipboard=await page.evaluate(()=>navigator.clipboard.readText());
  assert.deepEqual(JSON.parse(clipboard).features.map(f=>f.id),["F1","F2"]);
  await fs.writeFile(path.join(output,"bracket-features-web.txt"),clipboard);
  await record("24-copy-features");
  await command("paste-features","25-paste-features");await volume(44719.022309);
  const installed=JSON.parse(await saveDocument()).features;
  assert.equal(installed[3].params.regions[0].sketch,installed[2].id);
  assert.notEqual(installed[2].id,"F1");assert.notEqual(installed[3].id,"F2");
  await record("25-paste-features");
  await page.locator("#undo").click();await volume(22426.812073);
  await record("26-paste-undo");
  await command("rollback-here","17-rollback-here");await volume(23760);
  assert.equal(await rollback.getAttribute("aria-valuenow"),"2");
  assert.equal(await page.locator("#features .feature-inactive").count(),6);
  await record("17-rollback-here");
  await page.locator("#undo").click();await volume(22426.812073);
  await record("18-rollback-undo");
  await page.locator("#redo").click();await volume(23760);
  await record("19-rollback-redo");
  await command("rollback-end","20-rollback-end");await volume(22426.812073);
  await record("20-rollback-end");
  const bar=await rollback.boundingBox(),target=await page.locator('[data-feature="F3"]').boundingBox();
  await page.mouse.move(bar.x+bar.width/2,bar.y+bar.height/2);await page.mouse.down();
  await page.mouse.move(target.x+target.width/2,target.y+2,{steps:6});await page.mouse.up();
  await volume(23760);
  assert.equal(await rollback.getAttribute("aria-valuenow"),"2");
  await capture("F-rollback-drag");
  const rolledBack=await saveDocument();
  assert.equal(JSON.parse(rolledBack).rollback,2);
  await openDocument({name:"bracket-rolled-back.fshape",mimeType:"application/json",buffer:rolledBack});
  await volume(23760);
  assert.equal(await rollback.getAttribute("aria-valuenow"),"2");
  await rollback.focus();await page.keyboard.press("End");await volume(22426.812073);
  assert.equal(await rollback.getAttribute("aria-valuenow"),"8");
  await row.click({button:"right"});
  await menu.waitFor({state:"visible"});
  await page.keyboard.press("ArrowDown");
  assert(await menu.locator('[data-feature-command="rename"]').evaluate(button=>button===document.activeElement));
  await page.keyboard.press("Escape");
  await menu.waitFor({state:"hidden"});
  await command("rename","11-renamed",name);
  await row.getByText(name,{exact:true}).waitFor();
  await record("11-renamed");
  await command("suppress","12-suppressed");
  await row.getByText(name+" (подавлено)",{exact:true}).waitFor();
  await errors.waitFor({state:"visible"});
  assert(await page.locator('#features [data-feature="F3"].feature-error').getAttribute("title"));
  await record("12-suppressed");
  await command("suppress","13-restored");
  await row.getByText(name,{exact:true}).waitFor();
  await volume(22426.812073);
  await record("13-restored");
  await command("delete","14-deleted","");
  await row.waitFor({state:"detached"});
  await errors.waitFor({state:"visible"});
  await record("14-deleted");
  await page.locator("#undo").click();
  await volume(22426.812073);
  await record("15-history-undo");
  await page.locator("#redo").click();
  await row.waitFor({state:"detached"});
  await errors.waitFor({state:"visible"});
  await record("16-history-redo");
  const qtClipboard=await fs.readFile(path.join(output,"bracket-features-qt.txt"),"utf8").catch(()=>null);
  await documentMenu("new");await volume(0);
  await page.evaluate(text=>navigator.clipboard.writeText(text),qtClipboard||clipboard);
  await canvas.focus();await page.keyboard.press("Control+v");
  await volume(23760);
  const pasted=JSON.parse(await saveDocument()).features;
  assert.deepEqual(pasted.map(f=>f.type),["sketch","extrude"]);
  assert.equal(pasted[1].params.regions[0].sketch,pasted[0].id);
  await capture(qtClipboard?"F-clipboard-from-qt":"F-clipboard-new-document");
  return history;
 }
 async function folderCases(){
  const normalVolume=22426.812,first=page.locator('[data-feature="F1"]'),second=page.locator('[data-feature="F2"]');
  await openDocument(path.join(process.env.CAD_EXAMPLES||".","bracket.fshape"));await volume(normalVolume);
  const folders=page.locator(".tree-folder"),folder=folders.first();
  const toggle=folder.locator(".folder-toggle"),label=folder.locator(".folder-select");
  const modal=page.locator("#folder-name-dialog"),field=page.locator("#folder-name");
  const filter=page.locator("#feature-filter"),rollback=page.locator("#rollback-line"),results={};
  async function record(stage){
   await capture("F-folder-"+stage);
   const errors=[...(await page.locator("#errors").textContent()).matchAll(/^(F\d+):/gm)].map(m=>m[1]).sort();
   results[stage]={volume_mm3:Number(await page.locator("body").getAttribute("data-volume")),errors,
    features:await page.locator("#features [data-feature]").count(),active_features:Number(await rollback.getAttribute("aria-valuenow"))};
  }
  async function command(target,id,stage,confirm=false){
   await target.click({button:"right"});
   const menu=page.locator("#feature-menu");
   await menu.waitFor({state:"visible"});await capture("F-folder-"+stage+"-menu");
   if(confirm)page.once("dialog",dialog=>dialog.accept());
   await menu.locator(`[data-feature-command="${id}"]`).click();
  }
  async function named(text){
   await modal.waitFor({state:"visible"});await field.fill(text);
   await modal.locator('button[value="accept"]').click();await modal.waitFor({state:"hidden"});
   await label.getByText(text,{exact:true}).waitFor();
  }
  const newFolder=page.locator("#new-folder");
  assert.equal(await newFolder.locator("img").getAttribute("src"),"icons/new_folder.png");
  assert(await newFolder.locator("img").evaluate(img=>img.complete&&img.naturalWidth>0));
  await newFolder.click();assert(!(await modal.isVisible()));
  await page.locator("#selection-info").getByText("Выберите операции для папки").waitFor();
  await first.click();await second.click();
  await newFolder.click();await named("Mounting history");
  assert(await first.isVisible()&&await second.isVisible());
  await record("created");
  await page.locator("#undo").click();await folder.waitFor({state:"hidden"});
  await page.locator("#redo").click();await folder.waitFor({state:"visible"});
  await toggle.click();await first.waitFor({state:"hidden"});assert(!(await second.isVisible()));
  await record("collapsed");
  const filename=path.join(output,"bracket-folders-web.fshape"),saved=await saveDocument();
  await fs.writeFile(filename,saved);
  const parsed=JSON.parse(saved),id=Object.keys(parsed.folders)[0];
  assert.deepEqual(parsed.folders[id],{name:"Mounting history",open:false});
  assert.deepEqual(parsed.features.filter(f=>f.folder===id).map(f=>f.id),["F1","F2"]);
  const native=path.join(output,"bracket-folders-qt.fshape");
  await openDocument(await fs.access(native).then(()=>native,()=>filename));await volume(normalVolume);
  await folder.waitFor({state:"visible"});assert(!(await first.isVisible()));
  await filter.fill("Bracket profile");await first.waitFor({state:"visible"});assert(!(await second.isVisible()));
  await command(first,"rollback-here","rollback");await volume(0);
  await filter.fill("");await second.waitFor({state:"visible"});
  assert.equal(await rollback.getAttribute("aria-valuenow"),"1");await record("rollback");
  await page.locator("#undo").click();await volume(normalVolume);assert(!(await first.isVisible()));
  await command(label,"folder-rename","renamed");await named("Bracket base history");
  await command(label,"folder-suppress","suppressed");await volume(0);await record("suppressed");
  await page.locator("#undo").click();await volume(normalVolume);
  await command(label,"folder-ungroup","ungrouped");await folder.waitFor({state:"hidden"});await record("ungrouped");
  await page.locator("#undo").click();await folder.waitFor({state:"visible"});
  await command(label,"folder-open","expanded");await first.waitFor({state:"visible"});
  await command(first,"remove-from-folder","remove-member");
  await page.waitForFunction(()=>!document.querySelector('[data-feature="F1"]').dataset.folder);
  assert.equal(await second.getAttribute("data-folder"),id);
  await page.locator("#undo").click();await page.waitForFunction(()=>document.querySelector('[data-feature="F1"]').dataset.folder);
  await command(label,"folder-delete","deleted",true);await folder.waitFor({state:"hidden"});await volume(0);
  assert.equal(await page.locator("#features [data-feature]").count(),6);
  await record("deleted");
  await page.locator("#undo").click();await volume(normalVolume);await folder.waitFor({state:"visible"});await record("restored");
  await label.click();await first.click();await page.locator('[data-feature="F3"]').click();
  await newFolder.click();await page.locator("#errors").getByText("Выберите соседние операции для папки").waitFor();
  assert.equal(await folders.count(),1);
  assert.equal(await second.getAttribute("data-folder"),id);
  return results;
 }
 async function reorderCases(){
  const normalVolume=22426.812,brokenVolume=22212.210237;
  const source=path.join(process.env.CAD_EXAMPLES||".","bracket.fshape");
  await openDocument(source);await volume(normalVolume);
  const feature=id=>page.locator(`[data-feature="${id}"]`),results={};
  async function move(id,before){
   const from=await feature(id).boundingBox(),to=await feature(before).boundingBox();
   const start=[from.x+from.width/2,from.y+from.height/2],finish=[to.x+to.width/2,to.y+2];
   await page.mouse.move(...start);await page.mouse.down();
   await page.mouse.move(start[0]+10,(start[1]+finish[1])/2,{steps:5});
   await page.mouse.move(...finish,{steps:5});
   await feature(before).and(page.locator(".history-drop-before")).waitFor();
   await page.mouse.up();
   await page.waitForFunction(([id,before])=>{
    const rows=[...document.querySelectorAll("#features [data-feature]")].map(row=>row.dataset.feature);
    return rows.indexOf(id)+1===rows.indexOf(before)&&document.body.dataset.status==="Готово";
   },[id,before]);
  }
  async function record(stage){
   await capture("F-reorder-"+stage);
   const errors=[...(await page.locator("#errors").textContent()).matchAll(/^(F\d+):/gm)].map(m=>m[1]).sort();
   const saved=JSON.parse(await saveDocument());
   results[stage]={ids:saved.features.map(f=>f.id),active:Number(await page.locator("#rollback-line").getAttribute("aria-valuenow")),
    volume_mm3:Number(await page.locator("body").getAttribute("data-volume")),errors,
    folders:Object.fromEntries(Object.keys(saved.folders||{}).map(id=>[id,saved.features.filter(f=>f.folder===id).map(f=>f.id)]))};
  }
  const undo=page.locator("#undo"),redo=page.locator("#redo");
  await move("F4","F2");await volume(normalVolume);await record("independent");
  await move("F3","F2");await volume(brokenVolume);await record("dependent");
  assert.deepEqual(results.dependent.errors,["F3"]);
  await undo.click();await volume(normalVolume);await record("undo");
  assert.deepEqual(results.undo,results.independent);
  await redo.click();await volume(brokenVolume);
  await undo.click();await volume(normalVolume);
  await undo.click();await page.waitForFunction(()=>document.querySelector("#features [data-feature]:nth-child(2)").dataset.feature==="F2");
  await feature("F2").click({button:"right"});
  await page.locator('[data-feature-command="rollback-here"]').click();await volume(23760);
  await move("F4","F2");await volume(23760);await record("rollback");assert.equal(results.rollback.active,3);
  await undo.click();await page.waitForFunction(()=>document.querySelector("#rollback-line").getAttribute("aria-valuenow")==="2");
  await openDocument(path.join(output,"bracket-folders-web.fshape"));await volume(normalVolume);
  await page.locator(".folder-toggle").click();await feature("F2").waitFor();
  await move("F4","F2");await volume(normalVolume);await record("folder");
  assert.deepEqual(Object.values(results.folder.folders),[["F1","F4","F2"]]);
  return results;
 }
 async function activateTool(name){
  const primary=page.locator(`[data-tool-current="${name}"]`);
  if(await primary.isVisible()){await primary.click();return;}
  const control=page.locator(`[data-tool="${name}"]`);
  if(name==="hexagon"&&!(await control.isVisible()))await activateTool("polygon");
  if(!(await control.isVisible()))await control.locator("xpath=ancestor::details[1]/summary").click();
  await control.click();
 }
 async function checkInspector(dialog){
  const [tools,tree,canvas]=await Promise.all([dialog,page.locator(".tree-panel"),page.locator("#view")].map(el=>el.boundingBox()));
  assert(tools.width>=240&&tools.width<=tree.width);
  assert(tools.x+tools.width<=canvas.x+1&&tools.y>=tree.y+tree.height-1);
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),"Panel content must fit its column");
 }
 async function toolbarCases(){
  async function layout(id){
   return page.locator("#"+id).evaluate(bar=>{
    const icon=button=>button.querySelector("img")?.getAttribute("src").split("/").at(-1).replace(".png","")||"finish";
    const tools=[],groups={};
    for(const pack of bar.querySelectorAll(":scope > .tool-group"))for(const item of pack.children){
     if(item.classList.contains("sk-split")){
      const key=icon(item.querySelector(":scope > button"));
      tools.push(key);groups[key]=[...item.querySelectorAll(".menu-items button")].map(icon);
     }else tools.push(icon(item));
    }
    return {tools,groups};
   });
  }
  const model=(await layout("main-tools")).tools;
  await capture("A-model-toolbar");
  await startSketch();
  const {tools:sketch,groups}=await layout("sketch-tools");
  const sketchBar=page.locator("#sketch-tools");
  assert(await sketchBar.locator(":scope .tool img:visible").evaluateAll(images=>images.every(img=>
   img.complete&&img.naturalWidth>0&&img.getBoundingClientRect().width===23)));
  const originalSize=page.viewportSize();
  for(const width of [950,1024,1366,1920]){
   await page.setViewportSize({width,height:768});
   const hiddenTools=await sketchBar.evaluate(bar=>{
    const buttons=bar.querySelectorAll(".tool,summary,#sk-finish-toolbar");
    return [...buttons].filter(button=>{
     const r=button.getBoundingClientRect();
     return r.left<0||r.right>innerWidth||!button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }).map(button=>button.title||button.id);
   });
   assert.deepEqual(hiddenTools,[],"sketch tools out of reach at "+width);
   const canvas=await cv.boundingBox(),panel=await page.locator("#sketch-panel").boundingBox();
   assert(canvas.x+canvas.width<=panel.x+1||panel.x+panel.width<=canvas.x+1,"sketch panel covers canvas at "+width);
  }
  await page.setViewportSize(originalSize);
  await capture("A-sketch-toolbar");
  const rectangleMenu=sketchBar.locator('[data-tool-group="rect"] summary');
  await rectangleMenu.focus();await page.keyboard.press("ArrowDown");await page.keyboard.press("ArrowDown");
  assert(await sketchBar.locator('[data-tool="center_rect"]').evaluate(b=>b===document.activeElement));
  await page.keyboard.press("Escape");
  assert(await rectangleMenu.evaluate(b=>b===document.activeElement&&!b.parentElement.open));
  for(const alternate of ["line_mid","center_rect","polygon_out","ellipse","arc_tan","spline_cp",
   "sk_chamfer","slot","sk_copy","sk_cpattern","extend"]){
   await activateTool(alternate);
   const remembered=sketchBar.locator(`[data-tool-current="${alternate}"]`);
   const icon=alternate==="extend"?"sk_extend":alternate;
   assert((await remembered.locator("img").getAttribute("src")).endsWith("/"+icon+".png"));
   await activateTool("select");
   await remembered.click();
   assert.equal(await remembered.getAttribute("aria-pressed"),"true");
  }
  await capture("A-sketch-toolbar-variant");
  const transition=sketchBar.locator('[data-tool-group="solid"]');
  for(const kind of ["extrude","revolve"]){
   await activateTool("rect");
   await page.mouse.click(...await pixel(10,3));await page.mouse.click(...await pixel(20,13));
   for(const value of ["10","10"]){
    const before=await page.locator("#sk-info").getAttribute("data-revision");
    await offer.fill(value);await offer.press("Enter");await waitSketchRevision(before);
   }
   if(kind==="extrude")await transition.locator(":scope > button").click();
   else{
    await transition.locator("summary").click();
    await transition.locator('[data-sketch-feature="revolve"]').click();
   }
   await cv.waitFor({state:"hidden"});
   await page.locator("#solid-dialog").waitFor({state:"visible"});
   assert.equal(await page.locator("#solid-icon").getAttribute("src"),"icons/"+kind+".png");
   assert.equal(await page.locator("#solid-regions input:checked").count(),1);
   await capture(`E-toolbar-${kind}`);
   await page.locator("#solid-cancel").click();
   await documentMenu("new");await volume(0);
   if(kind==="extrude")await startSketch();
  }
  await startSketch();
  await page.locator("#sk-finish-toolbar").click();
  await cv.waitFor({state:"hidden"});
  assert.equal(await page.locator("#features button").count(),0);
  return {model,sketch,groups};
 }
 async function volume(expected){
  await page.waitForFunction(value=>Math.abs(Number(document.body.dataset.volume)-value)<.01
   && document.body.dataset.status==="Готово",expected);
 }
 async function modelPixel(point,view){
  const {target}=JSON.parse(await page.locator("body").getAttribute("data-camera"));
  const canvas=await page.locator("#view > canvas").first().boundingBox();
  const ruler=page.locator("#scale-bar");
  const scale=(await ruler.locator("span").boundingBox()).width/parseFloat(await ruler.locator("b").textContent());
  const [x,y,z]=point.map((v,i)=>v-target[i]);
  const [u,v]=view==="iso"?[(x+y)/Math.sqrt(2),(x-y-2*z)/Math.sqrt(6)]:[x,view==="bottom"?y:view==="front"?-z:-y];
  return [canvas.x+canvas.width/2+u*scale,canvas.y+canvas.height/2+v*scale];
 }
 async function extrudeTargets(){
  await openDocument(fileURLToPath(new URL("./stop_slab.fshape",import.meta.url)));await volume(12000);
  await page.locator("#extrude").click();
  await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#features [data-feature]").last().click();
  assert.equal(await page.locator("#solid-regions input:checked").count(),1);
  await page.locator('[data-solid-segment="solid-op:new"]').click();
  const results={},targets={};
  for(const [end,reach] of [["up_to_next",30],["up_to_part",30],["up_to_face",26],["up_to_vertex",40]]){
   await page.locator("#solid-end").selectOption(end);
   if(end==="up_to_part")await page.locator("#parts [data-part]").first().click();
   if(end==="up_to_face"){
    await documentMenu("view-bottom");
    await page.mouse.click(...await modelPixel([30,14,30],"bottom"));
    await page.locator("#solid-offset").fill("4");
   }
   if(end==="up_to_vertex"){
    await page.locator('[data-view="iso"]').click();
    await page.mouse.click(...await modelPixel([40,0,40],"iso"));
    await page.locator("#solid-offset").fill("0");
   }
   if(end!=="up_to_next")targets[end]=await page.locator("#solid-target").inputValue();
   const expected=12000+25*Math.PI*reach;
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
   await capture("E-extrude-"+end);
   results[end]=Number(await page.locator("body").getAttribute("data-preview-volume"));
  }
  async function record(name,reach){
   const expected=12000+25*Math.PI*reach;
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
   await capture("E-extrude-"+name);
   results[name]=Number(await page.locator("body").getAttribute("data-preview-volume"));
  }
  const ending=page.locator("#solid-end"),depth=page.locator("#solid-value");
  for(const [end,offset,reach] of [["up_to_face","4",26],["up_to_part",null,30],["up_to_vertex","0",40]]){
   await ending.selectOption(end);
   assert.equal(await page.locator("#solid-target").inputValue(),targets[end],end);
   if(offset!==null)await page.locator("#solid-offset").fill(offset);
   await record("restore-"+end,reach);
  }
  await ending.selectOption("symmetric");
  await depth.fill("10");
  await record("symmetric",10);

  await ending.selectOption("through");
  const through=2*Math.sqrt(2600)+10;
  await record("through",through);
  await page.locator("#solid-both").check();
  await record("through-both",2*through);

  await ending.selectOption("blind");
  await depth.fill("5");
  await page.locator("#solid-second").check();
  await page.locator("#solid-depth2").fill("7");
  await record("two-blind-ends",12);

  const second=page.locator("#solid-end2"),target2=page.locator("#solid-target2");
  await second.selectOption("up_to_face");
  await documentMenu("view-top");
  await page.mouse.click(...await modelPixel([30,14,40],"top"));
  await page.locator("#solid-offset2").fill("4");
  const secondFace=await target2.inputValue();
  assert.notEqual(secondFace,targets.up_to_face);
  await record("second-up-to-face",41);
  await second.selectOption("up_to_part");
  await page.locator("#parts [data-part]").first().click();
  await record("second-up-to-part",35);
  await second.selectOption("up_to_face");
  assert.equal(await target2.inputValue(),secondFace);
  await record("restore-second-up-to-face",41);
  await second.selectOption("blind");
  await page.locator("#solid-second").uncheck();
  await ending.selectOption("up_to_face");
  assert.equal(await page.locator("#solid-target").inputValue(),targets.up_to_face);
  await page.locator("#solid-offset").fill("4");
  await record("restore-first-face-after-second",26);
  await ending.selectOption("blind");
  await depth.fill("10");
  await page.locator('[data-view="iso"]').click();
  await record("before-depth-drag",10);
  const handle=page.locator('#solid-manipulators [data-arrow-key="value"]');
  const box=await handle.boundingBox();
  const [x,y]=[box.x+box.width/2,box.y+box.height/2];
  const base=await modelPixel([20,15,0],"iso"),shift=await modelPixel([20,15,5],"iso");
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+shift[0]-base[0],y+shift[1]-base[1],{steps:5});
  await page.mouse.up();
  const measured=Number(await depth.inputValue());
  assert(measured>=14&&measured<=16,measured);
  await record("depth-drag",measured);
  await depth.fill("10");
  await page.locator("#solid-draft").check();
  await page.locator("#solid-draft-angle").fill("5");
  function taperReach(height,angle){
   const radius=5-height*Math.tan(angle*Math.PI/180);
   return height*(25+5*radius+radius**2)/75;
  }
  const first=taperReach(10,5);
  await record("draft",first);
  await page.locator("#solid-second").check();
  await page.locator("#solid-depth2").fill("7");
  await page.locator("#solid-draft2").check();
  await page.locator("#solid-draft-angle2").fill("-3");
  await record("draft-two-ends",first+taperReach(7,-3));
  await page.locator("#solid-end2").selectOption("symmetric");
  await record("draft-mirror-end",2*first);
  await ending.selectOption("up_to_next");
  await record("mirror-up-to-next",60);
  await page.locator("#solid-cancel").click();
  return results;
 }
 async function openScopeSlab(){
  const fixture=JSON.parse(await fs.readFile(new URL("./stop_slab.fshape",import.meta.url),"utf8"));
  fixture.features[2].params.copy=true;
  await openDocument({name:"scope-slab.fshape",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(fixture))});
  await volume(24000);
 }
 async function extrudeScope(){
  const results={};
  await openScopeSlab();
  for(const [mode,wanted] of [["add",24000+750*Math.PI],["remove",24000-125*Math.PI],["intersect",12000+125*Math.PI]]){
   await volume(24000);
   await page.locator("#extrude").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
   await page.locator("#features [data-feature]").last().click();
   await page.locator(`[data-solid-segment="solid-op:${mode}"]`).click();
   await page.locator("#solid-value").fill("35");
   const scope=page.locator("#solid-scope");
   await scope.selectOption([]);
   await scope.focus();
   await page.locator('[data-part="F3:p1"]').click();
   assert.deepEqual(await scope.locator("option:checked").evaluateAll(nodes=>nodes.map(node=>JSON.parse(node.value))),["F3:p1"]);
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,wanted);
   await capture(`E-extrude-scope-${mode}`);
   const viewport=page.locator("#view > canvas").first();
   const highlighted=await viewport.screenshot();
   const frame=await page.locator("body").getAttribute("data-renders");
   await page.locator("#solid-faces").focus();
   await page.waitForFunction(previous=>document.body.dataset.renders!==previous,frame);
   assert.equal(await page.locator("#solid-pick").inputValue(),"profile");
   assert(!highlighted.equals(await viewport.screenshot()),"Scope highlight stayed over the preview");
   await capture(`E-extrude-scope-${mode}-preview`);
   await page.locator("#solid-apply").click();await volume(wanted);
   const saved=JSON.parse(await saveDocument()).features.at(-1);
   assert.deepEqual(saved.params.scope,["F3:p1"]);
   results["scope-"+mode]=Number(await page.locator("body").getAttribute("data-volume"));
   await page.locator("#undo").click();
   await volume(24000);
  }
  return results;
 }
 async function openProfileCases(tool="extrude"){
  await documentMenu("new");await volume(0);await startSketch();await activateTool("line");
  const initial=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...await pixel(10,-10));await page.mouse.click(...await pixel(10,10));
  await waitSketchRevision(initial);
  const drawn=await page.locator("#sk-info").getAttribute("data-revision");
  await offer.fill("20");await offer.press("Enter");await waitSketchRevision(drawn);
  if(tool==="revolve"){
   await activateTool("dimension");
   // Locate the radius with a horizontal dimension from the origin to the
   // endpoint. Put the label above the segment, clear of the length label.
   for(const [index,point] of [[0,0],[10,10]].entries()){
    await page.mouse.click(...await pixel(...point));
    await page.waitForFunction(n=>document.querySelector("#sk-info").textContent.endsWith("выбрано: "+n),index+1);
   }
   const label=await pixel(5,16);
   await page.mouse.move(...label);
   await page.locator("#sk-dimension-preview").waitFor();
   await capture("E-revolve-open-radius");
   await page.mouse.click(...label);
   const editor=page.locator("#dimension-overlay input");
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await editor.fill("10");await editor.press("Enter");await waitSketchRevision(before);
  }
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await page.locator("#"+tool).click();
  await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator('[data-solid-segment="solid-creation:surface"]').click();
  await page.mouse.click(...await modelPixel([10,0,0],"top"));
  if(tool==="revolve")await page.locator("#solid-axis-std").selectOption("Y");
  else await page.locator("#solid-value").fill("5");
  const expectedArea=tool==="revolve"?400*Math.PI:100;
  await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewArea)-a)<.01,expectedArea);
  const area=Number(await page.locator("body").getAttribute("data-preview-area"));
  await capture(`E-${tool}-open-surface`);
  await page.locator('[data-solid-segment="solid-creation:thin"]').click();
  await page.locator("#solid-thickness").fill("2");
  await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-2*a)<.01,expectedArea);
  await capture(`E-${tool}-open-thin`);
  await page.locator("#solid-apply").click();await volume(2*expectedArea);
  await capture(`E-${tool}-open-thin-committed`);
  return {surface_mm2:area,thin_mm3:Number(await page.locator("body").getAttribute("data-volume"))};
 }
 async function revolveReferences(){
  await documentMenu("new");await volume(0);await startSketch("Front");
  await activateTool("rect");
  const rev=()=>page.locator("#sk-info").getAttribute("data-revision");
  const before=await rev();
  await page.mouse.click(...await pixel(10,0));await page.mouse.click(...await pixel(20,10));
  await waitSketchRevision(before);
  for(const size of ["10","10"]){
   const before=await rev();
   await offer.fill(size);await offer.press("Enter");await waitSketchRevision(before);
  }
  await activateTool("line");
  await page.locator("#construction").check();
  const beforeLine=await rev();
  await page.mouse.click(...await pixel(0,0));await page.mouse.click(...await pixel(0,15));
  await waitSketchRevision(beforeLine);
  if(await offer.isVisible())await offer.press("Escape");
  await activateTool("dimension");
  for(const point of [[0,5],[10,5],[5,13]])await page.mouse.click(...await pixel(...point));
  const editor=page.locator("#dimension-overlay input");
  const beforeOffset=await rev();
  await editor.fill("10");await editor.press("Enter");await waitSketchRevision(beforeOffset);
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await page.locator("#revolve").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#features [data-feature]").last().click();
  await page.locator("#solid-axis").focus();
  await page.mouse.click(...await modelPixel([0,0,3],"front"));
  const axis=JSON.parse(await page.locator("#solid-axis").inputValue());
  assert.equal(axis.kind,"sketch_line");
  async function preview(expected,stage){
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
   await capture(stage);
   return Number(await page.locator("body").getAttribute("data-preview-volume"));
  }
  const full=await preview(3000*Math.PI,"E-revolve-axis-line");
  const axisField=page.locator("#solid-axis");
  await page.getByRole("button",{name:"Очистить выбранную ось"}).click();
  assert.equal(await axisField.inputValue(),"");
  await page.locator("#preview-error").waitFor({state:"visible"});
  await capture("E-revolve-axis-cleared");
  await page.mouse.click(...await modelPixel([0,0,3],"front"));
  assert.deepEqual(JSON.parse(await axisField.inputValue()),axis);
  await preview(full,"E-revolve-axis-repicked");
  const ending=page.locator("#solid-end"),target=page.locator("#solid-target");
  await ending.selectOption("up_to_face");
  await page.locator('[data-plane="Right"]').click();
  const quarter=await preview(full/4,"E-revolve-axis-plane");
  const plane=await target.inputValue();
  await ending.selectOption("full");
  await preview(full,"E-revolve-axis-full-again");
  await ending.selectOption("up_to_face");
  assert.equal(await target.inputValue(),plane);
  const restored=await preview(quarter,"E-revolve-axis-plane-restored");
  await page.locator("#solid-mirror-end").check();
  const both=await preview(full/2,"E-revolve-axis-plane-symmetric");
  await page.locator("#solid-apply").click();await volume(both);
  return {line_axis_mm3:full,plane_mm3:quarter,restored_plane_mm3:restored,mirrored_mm3:both};
 }
 async function revolveEdgeAxis(){
  await openScopeSlab();await startSketch("Front");await activateTool("rect");
  await page.mouse.click(...await pixel(10,12));await page.mouse.click(...await pixel(20,22));
  for(const value of ["10","10"]){
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await offer.fill(value);await offer.press("Enter");await waitSketchRevision(before);
  }
  await activateTool("dimension");
  for(const point of [[0,0],[10,12],[5,-5]])await page.mouse.click(...await pixel(...point));
  const before=await page.locator("#sk-info").getAttribute("data-revision");
  const editor=page.locator("#dimension-overlay input");
  await editor.fill("10");await editor.press("Enter");await waitSketchRevision(before);
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await documentMenu("view-iso");
  await page.locator("#revolve").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#features [data-feature]").last().click();
  const axis=page.locator("#solid-axis");await axis.focus();
  await page.mouse.click(...await modelPixel([0,0,35],"iso"));
  const selected=JSON.parse(await axis.inputValue());
  assert.equal(selected.kind,"edge");assert.equal(selected.part,"F3:p1");
  const expected=24000+3000*Math.PI;
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
  await capture("E-revolve-model-edge-axis");
  const ending=page.locator("#solid-end");
  await ending.selectOption("up_to_vertex");
  const scene=await page.locator("#view > canvas").first().boundingBox();
  const scaleBar=page.locator("#scale-bar span");
  const rulerWidth=(await scaleBar.boundingBox()).width;
  await page.mouse.move(scene.x+scene.width/2,scene.y+scene.height/2);
  await page.mouse.wheel(0,850);
  await page.waitForFunction(width=>Math.abs(document.querySelector("#scale-bar span").getBoundingClientRect().width-width)>1,rulerWidth);
  await page.mouse.click(...await modelPixel([0,30,40],"iso"));
  const target=JSON.parse(await page.locator("#solid-target").inputValue());
  assert.equal(target.kind,"vertex");
  const vertexVolume=24000+750*Math.PI;
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,vertexVolume);
  await capture("E-revolve-edge-axis-to-vertex");
  await ending.selectOption("full");
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
  await page.locator("#solid-apply").click();await volume(expected);
  const saved=JSON.parse(await saveDocument()).features.at(-1);
  assert.equal(saved.params.axis.edge.part,"F3:p1");
  return Number(await page.locator("body").getAttribute("data-volume"));
 }
 async function revolveCases(){
  await documentMenu("new");await volume(0);await startSketch();
  await activateTool("rect");
  await page.mouse.click(...await pixel(10,-8));
  await page.mouse.click(...await pixel(20,8));
  for(const value of ["10","16"]){
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await offer.fill(value);await offer.press("Enter");await waitSketchRevision(before);
  }
  const profile=await pixel(15,0);
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  const revolve={},dialog=page.locator("#solid-dialog"),error=page.locator("#preview-error");
  for(const [end,angle,back] of [["full",360,0],["one",90,0],["symmetric",120,0],["two",60,30]]){
   if(end==="full"){
    await page.locator("#revolve").click();await dialog.waitFor({state:"visible"});
    await page.mouse.click(...profile);
    await error.waitFor({state:"visible"});await capture("E-revolve-missing-axis");
    await page.locator("#solid-axis-std").selectOption("Y");
   }else await page.locator("#features [data-feature]").last().dblclick();
   await dialog.waitFor({state:"visible"});
   await page.locator("#solid-end").selectOption(end);
   if(end!=="full")await page.locator("#solid-value").fill(String(angle));
   if(back){
    await page.locator("#solid-angle2").fill("330");
    await error.waitFor({state:"visible"});await capture("E-revolve-invalid-two");
    await page.locator("#solid-angle2").fill(String(back));
   }
   const expected=(angle+back)*Math.PI/180*2400;
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
   const preview=Number(await page.locator("body").getAttribute("data-preview-volume"));
   await capture(`E-revolve-${end}-preview`);
   await page.locator("#solid-apply").click();await volume(expected);
   const features=JSON.parse(await saveDocument()).features;
   assert.equal(features.length,2);
   const saved=features.at(-1);
   assert.equal(saved.params.end,end);assert.deepEqual(saved.params.axis,{kind:"std",name:"Y"});
   await capture(`E-revolve-${end}-committed`);
   revolve[end]={volume_mm3:Number(await page.locator("body").getAttribute("data-volume")),preview_mm3:preview};
  }
  await page.locator("#features [data-feature]").last().dblclick();
  await dialog.waitFor({state:"visible"});
  await page.locator("#solid-end").selectOption("full");
  await page.locator("#solid-apply").click();await volume(revolve.full.volume_mm3);
  await page.locator('[data-view="iso"]').click();
  await page.locator("#chamfer").click();await dialog.waitFor({state:"visible"});
  const radial=20/Math.sqrt(2);
  await page.mouse.click(...await modelPixel([radial,-8,radial],"iso"));
  await page.locator("#solid-value").fill("1");
  const removed={equal:59/3,two:116/3,angle:20*Math.sqrt(3)-1};
  for(const kind of ["equal","two","angle"]){
   await page.locator("#solid-chamfer-type").selectOption(kind);
   if(kind==="two")await page.locator("#solid-distance2").fill("2");
   if(kind==="angle")await page.locator("#solid-chamfer-angle").fill("60");
   await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,revolve.full.volume_mm3-removed[kind]*Math.PI);
   await capture(`G-bushing-${kind}-preview`);
   revolve["chamfer_"+kind]={preview_mm3:Number(await page.locator("body").getAttribute("data-preview-volume"))};
  }
  await page.locator("#solid-chamfer-type").selectOption("equal");
  await page.locator("#solid-apply").click();await volume(revolve.chamfer_equal.preview_mm3);
  revolve.chamfer_equal.volume_mm3=Number(await page.locator("body").getAttribute("data-volume"));
  const saved=await saveDocument();

  assert.deepEqual(JSON.parse(saved).features.map(f=>f.type),["sketch","revolve","chamfer"]);
  await fs.writeFile(path.join(output,"bushing-web.fshape"),saved);
  await capture("G-bushing-saved");

  if(process.env.CAD_EXAMPLES){
   const filename=path.join(output,"bushing-qt.fshape");
   await openDocument(filename);await volume(revolve.chamfer_equal.volume_mm3);
   assert.deepEqual(JSON.parse(await saveDocument()).features,JSON.parse(await fs.readFile(filename)).features);
   await capture("G-bushing-from-qt");
  }
  return revolve;
 }
 async function viewportPixel(x,y){
  const [left,top]=await pixel(x,y);
  const screenshot=await page.screenshot({clip:{x:Math.floor(left),y:Math.floor(top),width:1,height:1},scale:"css"});
  return page.evaluate(async data=>{
   const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();
   const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
   const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
   return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3);
  },screenshot.toString("base64"));
 }
 async function cubeFaces(...directions){
  await page.waitForFunction(names=>{
   const visible=[...document.querySelectorAll("#view-cube [data-cube-face]:not([hidden])")].map(b=>b.dataset.cubeFace);
   return visible.sort().join()===names.sort().join();
  },directions);
 }
 async function clickCubeFacet(kind,components){
  const at=await page.locator(`#view-cube .cube-${kind}:visible`).first().evaluate(button=>{
   const points=[...button.style.clipPath.matchAll(/([\d.]+)px ([\d.]+)px/g)];
   const rect=button.getBoundingClientRect();
   return [rect.left,rect.top].map((start,i)=>start+points.reduce((sum,p)=>sum+Number(p[i+1]),0)/points.length);
  });
  await page.mouse.click(...at);
  await page.waitForFunction(want=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   return position.filter((value,i)=>Math.abs(value-target[i])>.01).length===want;
  },components);
 }
 async function modelOriginAxes(){
  const marker=page.locator("#model-origin");
  for(const [view,directions,expected] of [["iso",["front","right","top"],["X","Y","Z"]],["top",["top"],["X","Y"]]]){
   await documentMenu("view-"+view);await cubeFaces(...directions);await marker.waitFor();
   const axes=await marker.evaluate(canvas=>{
    const data=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data,axes=new Set();
    for(let i=0;i<data.length;i+=4){
     const [r,g,b,a]=data.subarray(i,i+4);
     if(a<140)continue;
     if(r>g+70&&r>b+70)axes.add("X");
     if(g>r+70&&g>b+70)axes.add("Y");
     if(b>r+70&&b>g+70)axes.add("Z");
    }
    return [...axes].sort();
   });
   assert.deepEqual(axes,expected);
   await capture(`A-model-origin-${view}`);
  }
 }
 async function cubeTurns(){
  const results={};
  for(const [name,back,up] of [
   ["up",[0,0,1],[0,1,0]],["down",[0,0,-1],[0,-1,0]],["left",[-1,0,0],[0,0,1]],
   ["right",[1,0,0],[0,0,1]],["roll_ccw",[0,-1,0],[1,0,0]],["roll_cw",[0,-1,0],[-1,0,0]],
  ]){
   await documentMenu("view-front");await cubeFaces("front");
   await page.locator(`#view-cube [data-cube-turn="${name}"]`).click();
   const result=await page.waitForFunction(([expectedBack,expectedUp])=>{
    const {position,target,up}=JSON.parse(document.body.dataset.camera);
    const offset=position.map((n,i)=>n-target[i]),length=Math.hypot(...offset);
    const back=offset.map(n=>n/length);
    const matches=(v,w)=>Math.hypot(...v.map((n,i)=>n-w[i]))<1e-5;
    return matches(back,expectedBack)&&matches(up,expectedUp)&&{back,up};
   },[back,up]);
   results[name]=await result.jsonValue();
   await capture(`A-cube-${name}`);
  }
  return results;
 }
 async function tiltedSketchPicking(){
  await documentMenu("new");await volume(0);await startSketch();await cubeFaces("top");
  for(const y of [-10,-7]){
   await activateTool("line");
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await page.mouse.click(...await pixel(-18,y));
   await page.mouse.click(...await pixel(17,y));
   await waitSketchRevision(before);
   await offer.press("Escape");
  }
  await activateTool("select");
  const box=await cv.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down({button:"right"});
  await page.mouse.move(x,y+145);await page.mouse.up({button:"right"});
  const tilt=await page.waitForFunction(()=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   const ray=position.map((coordinate,i)=>coordinate-target[i]);
   const cosine=ray[2]/Math.hypot(...ray);
   return cosine>.3&&cosine<.5&&cosine;
  });
  const cosine=await tilt.jsonValue();
  await tilt.dispose();
  async function projected(u,v){
   const [px,py]=await pixel(u,v);
   return [px,y+(py-y)*cosine];
  }
  const lower=await projected(-8,-10),upper=await projected(-8,-7),gap=upper[1]-lower[1];
  assert(Math.abs(gap)>7&&Math.abs(gap)<12,gap);
  const between=[lower[0],lower[1]+gap*.4];
  await page.mouse.move(...between);
  const highlighted=await cv.evaluate((canvas,locations)=>{
   const bounds=canvas.getBoundingClientRect(),ctx=canvas.getContext("2d");
   return locations.map(([x,y])=>{
    const px=Math.round((x-bounds.x)*canvas.width/bounds.width);
    const py=Math.round((y-bounds.y)*canvas.height/bounds.height);
    const pixels=ctx.getImageData(px-2,py-2,5,5).data;
    return pixels.some((channel,i)=>i%4===0&&channel>235&&pixels[i+1]>140&&pixels[i+1]<180&&pixels[i+2]<80&&pixels[i+3]>180);
   });
  },[lower,upper]);
  await capture("A-tilted-sketch-hover");
  await page.mouse.click(...between);
  assert.match(await page.locator("#sk-info").textContent(),/выбрано: 1$/,"Click between curves selects the nearest screen segment");
  assert.deepEqual(highlighted,[true,false],"Hover highlights the same curve as the click");
  await capture("A-tilted-sketch-selection");
  let before=await page.locator("#sk-info").getAttribute("data-revision");
  await page.keyboard.press("Delete");await waitSketchRevision(before);
  const [px,py]=await projected(-18,-7),[movedX]=await projected(-15,-7);
  before=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.move(px,py-6);await page.mouse.down();
  await page.mouse.move(movedX,py-6,{steps:4});await page.mouse.up();
  await waitSketchRevision(before);
  await capture("A-tilted-sketch-endpoint");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const lines=Object.values(sketch.entities);
  assert.equal(lines.length,1);
  assert.equal(lines[0].type,"line");
  for(const [id,target] of [[lines[0].p1,[-15,-7]],[lines[0].p2,[17,-7]]]){
   assert(Math.hypot(...sketch.points[id].map((value,i)=>value-target[i]))<.3,sketch.points[id]);
  }
  return sketch;
 }
 async function orbitInSketch(){
  await documentMenu("new");await volume(0);await startSketch();await cubeFaces("top");
  const b=await cv.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
  const camera=await page.waitForFunction(()=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   return Math.hypot(position[0]-target[0],position[1]-target[1])<.001&&position[2]>target[2];
  });
  await camera.dispose();
  await page.mouse.move(x,y);await page.mouse.down({button:"right"});
  await page.mouse.move(x+70,y+45);await page.mouse.up({button:"right"});
  const ortho=await page.waitForFunction(()=>{
   const {position,target,up}=JSON.parse(document.body.dataset.camera);
   const offset=position.map((n,i)=>n-target[i]),length=Math.hypot(...offset);
   const back=offset.map(n=>n/length);
   return back[2]<.95&&{target,back,up};
  });
  const {target,back,up}=await ortho.jsonValue();
  await ortho.dispose();
  const right=[up[1]*back[2]-up[2]*back[1],up[2]*back[0]-up[0]*back[2],up[0]*back[1]-up[1]*back[0]];
  const hasBlue=offset=>cv.evaluate((canvas,[x,y,radius])=>{
   const data=canvas.getContext("2d").getImageData(canvas.width/2+x-radius,canvas.height/2+y-radius,radius*2+1,radius*2+1).data;
   for(let i=0;i<data.length;i+=4)if(data[i]<120&&data[i+1]<155&&data[i+2]>180&&data[i+2]>data[i+1]+60&&data[i+3]>120)return true;
   return false;
  },offset);
  assert(await hasBlue([right[2]*16,-up[2]*16,3]),"Projected world Z should be visible after rotating");
  const offset=[14,-8,0].map((n,i)=>n-target[i]);
  const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
  const {scale}=JSON.parse(await cv.getAttribute("data-transform"));
  await activateTool("point");
  const revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(x+dot(offset,right)*scale,y-dot(offset,up)*scale);
  await waitSketchRevision(revision);
  await capture("A-sketch-orbit");
  await page.keyboard.press("n");await cubeFaces("top");
  assert(!await hasBlue([0,0,24]),"World Z projects to a point in the Top view");
  const {position,target:center}=JSON.parse(await page.locator("body").getAttribute("data-camera"));
  const ray=position.map((n,i)=>n-center[i]),normal=ray.map(n=>n/Math.hypot(...ray));
  await capture("A-sketch-orbit-normal");
  const turn=page.locator('#view-cube [data-cube-turn="up"]');
  await turn.click();await cubeFaces("back");
  await page.mouse.click(x+80,y+50);
  await page.locator("#sk-normal").click();await cubeFaces("top");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const points=Object.values(sketch.entities).filter(e=>e.type==="point");
  assert.equal(points.length,1);
  const point=sketch.points[points[0].p];
  assert(Math.hypot(point[0]-14,point[1]+8)<.3,point);
  return {back,up,point,normal};
 }
 async function slopedFaceSketch(){
  await documentMenu("new");await volume(0);await startSketch();
  await activateTool("rect");
  const revision=await page.locator("#sk-info").getAttribute("data-revision");
  for(const point of [[-10,-10],[10,10]])await page.mouse.click(...await pixel(...point));
  await waitSketchRevision(revision);
  if(await offer.isVisible())await offer.press("Escape");
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await page.locator("#features [data-feature]").last().click();
  await page.locator("#extrude").click();
  await page.locator("#solid-value").fill("10");
  await page.locator("#solid-draft").check();
  await page.locator("#solid-draft-angle").fill("15");
  const angle=Math.PI/12,width=20-20*Math.tan(angle);
  const expected=10*(400+20*width+width**2)/3;
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
  await capture("A-sloped-extrude");
  await page.locator("#solid-apply").click();await volume(expected);
  await documentMenu("view-front");await cubeFaces("front");
  const scene=await page.locator("#view > canvas").first().boundingBox();
  await page.mouse.click(scene.x+scene.width/3,scene.y+.85*scene.height);
  await page.locator("#sketch").click();
  await page.locator("#sketch-plane-dialog").waitFor({state:"visible"});
  await page.mouse.click(...await modelPixel([0,-10+5*Math.tan(angle),5],"front"));
  await cv.waitFor({state:"visible"});
  assert.equal(await page.locator("#sk-plane").textContent(),"Грань");
  await page.locator("#sk-normal").click();
  const direction=await page.waitForFunction(([y,z])=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   const offset=position.map((n,i)=>n-target[i]),length=Math.hypot(...offset);
   const normal=offset.map(n=>n/length);
   return Math.hypot(normal[0],normal[1]-y,normal[2]-z)<1e-5&&normal;
  },[-Math.cos(angle),Math.sin(angle)]);
  await capture("A-sketch-sloped-face");
  await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});await volume(expected);
  assert.equal(await page.locator("#features [data-feature]").count(),2);
  return {normal:await direction.jsonValue(),volume_mm3:Number(await page.locator("body").getAttribute("data-volume"))};
 }
 const offer=page.locator("#sk-offer-value");
 async function waitSketchRevision(before){
  await page.waitForFunction(r=>document.querySelector("#sk-info").getAttribute("data-revision")!==r
   && document.body.dataset.status==="Готово",before);
 }
 async function mountingPlate(){
  await documentMenu("new");await volume(0);await startSketch();
  async function drawing(tool,points){
   await activateTool(tool);
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   for(const point of points)await page.mouse.click(...await pixel(...point));
   await waitSketchRevision(before);
  }
  async function editNumber(field,value){
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await field.fill(String(value));await field.press("Enter");await waitSketchRevision(before);
  }
  await drawing("rect",[[-30,-18],[30,18]]);
  for(const value of [60,36])await editNumber(offer,value);
  await drawing("circle",[[-20,-10],[-18,-10]]);
  await editNumber(offer,4);
  await activateTool("select");
  const id=await page.locator('#sk-constraints [data-constraint-type="diameter"]').getAttribute("data-constraint-id");
  await page.locator(`#dimension-overlay [data-constraint-id="${id}"]`).dblclick();
  page.once("dialog",dialog=>dialog.accept(dialog.defaultValue()));
  await editNumber(page.locator("#dimension-overlay input"),"#mounting_hole");
  await page.locator("#construction").check();
  await drawing("line",[[-27,12],[27,12]]);
  if(await offer.isVisible())await offer.press("Escape");
  await page.locator("#construction").uncheck();
  await activateTool("select");
  await page.mouse.click(...await pixel(-22,-10));
  await activateTool("sk_lpattern");
  await page.mouse.click(...await pixel(12,12));
  const before=await page.locator("#sk-info").getAttribute("data-revision");
  for(const [name,value] of [["count","3"],["spacing","20"]]){
   const input=page.locator("#sk-op-"+name);
   await input.fill(value);await input.press("Enter");
  }
  await waitSketchRevision(before);
  await capture("G-mount-pattern");
  const dialog=page.locator("#solid-dialog");
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await page.locator("#extrude").click();await dialog.waitFor({state:"visible"});
  assert.equal(await page.locator("#solid-regions input:checked").count(),0);
  await page.locator("#features [data-feature]").last().click();
  assert.equal(await page.locator("#solid-regions input:checked").count(),4);
  for(const x of [-20,0,20])await page.mouse.click(...await modelPixel([x,-10,0],"top"));
  assert.equal(await page.locator("#solid-regions input:checked").count(),1);
  await page.locator("#solid-value").fill("8");
  const length=(2160-12*Math.PI)*8;
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,length);
  await capture("G-mount-extrude");
  await page.locator("#solid-apply").click();await volume(length);
  await page.locator('[data-view="iso"]').click();
  await page.locator("#fillet").click();await dialog.waitFor({state:"visible"});
  await page.mouse.click(...await modelPixel([30,-18,4],"iso"));
  await page.locator("#solid-value").fill("3");
  const rounded=length-9*8*(1-Math.PI/4);
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,rounded);
  await capture("G-mount-fillet");
  await page.locator("#solid-apply").click();await volume(rounded);
  const saved=await saveDocument();

  const features=JSON.parse(saved).features;
  assert.deepEqual(features.map(feature=>feature.type),["measure_value","sketch","extrude","fillet"]);
  assert.equal(features[0].params.name,"mounting_hole");
  assert.equal(Object.values(features[1].params.sketch.entities).filter(e=>e.type==="circle").length,3);
  assert(features[1].params.sketch.constraints.some(c=>c.expr==="#mounting_hole"));
  await fs.writeFile(path.join(output,"mounting_plate-web.fshape"),saved);
  await capture("G-mount-saved");
  await documentMenu("view-top");
  const viewport=await page.locator("#view > canvas").first().boundingBox();
  await page.mouse.click(viewport.x+viewport.width/2,viewport.y+viewport.height/2);
  assert.match(await page.locator("#selection-info").textContent(),/Грань/);
  await page.locator("#sketch").click();await cv.waitFor({state:"visible"});
  assert.equal(await page.locator("#sk-plane").textContent(),"Грань");
  await capture("A-face-sketch");
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  await volume(rounded);
  assert.equal(await page.locator("#features [data-feature]").count(),4);
  await capture("A-face-sketch-finished");
  await page.locator("#sketch").click();
  await page.locator("#sketch-plane-dialog").waitFor({state:"visible"});
  await page.mouse.click(...await modelPixel([0,0,8],"top"));
  await cv.waitFor({state:"visible"});
  assert.equal(await page.locator("#sk-plane").textContent(),"Грань");
  await capture("A-face-after-sketch-command");
  await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});await volume(rounded);
  assert.equal(await page.locator("#features [data-feature]").count(),4);
  await openDocument(path.join(output,"mounting_plate-qt.fshape"));await volume(rounded);
  const native=JSON.parse(await fs.readFile(path.join(output,"mounting_plate-qt.fshape")));
  assert.deepEqual(JSON.parse(await saveDocument()).features,native.features);
  await capture("G-mounting_plate-from-qt");
  return {extruded_mm3:length,finished_mm3:rounded};
 }
 async function filletModes(){
  await openDocument(path.join(output,"mounting_plate-qt.fshape"));await volume(16962.955773);
  await page.locator("#features [data-feature]").last().dblclick();
  await page.locator("#solid-dialog").waitFor({state:"visible"});
  const value=page.locator("#solid-value");
  await value.fill("100");
  await page.locator("#preview-error").waitFor({state:"visible"});
  await page.locator('#solid-manipulators [data-arrow-key="value"]').waitFor({state:"visible"});
  await capture("E-fillet-overlimit");
  await value.fill("3");
  await page.locator("#solid-variable").check();
  await page.locator("#solid-radius2").fill("1");
  await page.waitForFunction(()=>{
   const v=Number(document.body.dataset.previewVolume);
   return v>16963&&v<16978&&document.querySelector("#preview-error").hidden;
  });
  const expected=Number(await page.locator("body").getAttribute("data-preview-volume"));
  await capture("E-fillet-variable");
  await page.locator("#solid-apply").click();await volume(expected);
  const saved=JSON.parse(await saveDocument()).features.at(-1);
  assert(saved.params.variable&&saved.params.radius===3&&saved.params.radius2===1);
  await capture("E-fillet-variable-committed");
  return {variable_mm3:Number(await page.locator("body").getAttribute("data-volume"))};
 }
 async function referenceRepair(){
  const err=page.locator("#errors");

  const damaged=JSON.parse(await fs.readFile(path.join(output,"mounting_plate-qt.fshape")));
  Object.assign(damaged.features.at(-1).params.edges[0],{part:"missing-part",len:1000000});
  const filename=path.join(output,"broken-plate-web.fshape");
  await fs.writeFile(filename,JSON.stringify(damaged));
  await page.locator("#file").setInputFiles(filename);
  await err.waitFor({state:"visible"});
  await volume(16978.407105);
  await page.locator('[data-view="iso"]').click();
  await capture("F-repair-broken");
  await page.locator("#features [data-feature]").last().dblclick();
  await page.locator("#solid-missing-list").waitFor({state:"visible"});
  assert(await page.locator("#solid-apply").isDisabled());
  await capture("F-repair-missing-edge");
  await page.locator("#solid-replace-missing").check();
  await page.mouse.click(...await modelPixel([30,-18,4],"iso"));
  await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-16962.955773)<.01);
  await capture("F-repair-preview");
  await page.locator("#solid-apply").click();await volume(16962.955773);
  assert.equal((await err.textContent()).trim(),"");
  const feature=JSON.parse(await saveDocument()).features.at(-1);
  assert.equal(feature.params.edges.length,1);
  assert.notEqual(feature.params.edges[0].part,"missing-part");
  await capture("F-repair-result");
  await page.locator("#undo").click();await volume(16978.407105);
  await err.waitFor({state:"visible"});
  await page.locator("#redo").click();await volume(16962.955773);
  assert.equal((await err.textContent()).trim(),"");
  return {repaired_mm3:Number(await page.locator("body").getAttribute("data-volume"))};
 }
 async function faceReferenceRepair(){
  const err=page.locator("#errors"),expected=12000+25*Math.PI*26;
  await page.locator("#file").setInputFiles(fileURLToPath(new URL("./missing-face.fshape",import.meta.url)));
  await err.getByText("F5: Missing face reference").waitFor();
  await page.locator('[data-feature="F5"]').dblclick();
  await page.locator("#solid-missing-list").waitFor();
  assert(await page.locator("#solid-apply").isDisabled());
  assert.equal(await page.locator("#solid-target").inputValue(),"");
  await capture("F-repair-missing-face");
  await page.locator("#solid-replace-missing").check();
  assert.equal(await page.locator("#solid-pick").inputValue(),"target");
  await documentMenu("view-bottom");await cubeFaces("bottom");
  await page.mouse.click(...await modelPixel([30,14,30],"bottom"));
  const target=JSON.parse(await page.locator("#solid-target").inputValue());
  assert.equal(target.kind,"face");
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,expected);
  await capture("F-repair-face-preview");
  await page.locator("#solid-apply").click();await volume(expected);
  assert.equal((await err.textContent()).trim(),"");
  const params=JSON.parse(await saveDocument()).features.at(-1).params;
  assert.equal(params.end,"up_to_face");assert.equal(params.offset,4);assert.equal(params.regions.length,1);
  assert.notEqual(params.up_to.ref.part,"missing-part");
  await capture("F-repair-face-result");
  await page.locator("#undo").click();await volume(12000);
  await err.getByText("F5: Missing face reference").waitFor();
  await page.locator("#redo").click();await volume(expected);
  assert.equal((await err.textContent()).trim(),"");
  return {volume_mm3:Number(await page.locator("body").getAttribute("data-volume")),offset_mm:params.offset};
 }
 async function blendFaces(){
  const results={},scene=page.locator("#view > canvas").first(),dialog=page.locator("#solid-dialog");
  const source=fileURLToPath(new URL("./stop_slab.fshape",import.meta.url));
  const picked=expected=>page.waitForFunction(count=>document.querySelectorAll("#solid-edge-picks .solid-edge-choice").length===count,expected);
  for(const kind of ["fillet","chamfer"])for(const preselect of [false,true]){
   const name=kind+(preselect?"-before":"-after");
   await openDocument(source);await volume(12000);await documentMenu("view-top");await cubeFaces("top");
   const facePoint=()=>modelPixel([30,14,40],"top");
   if(preselect)await page.mouse.click(...await facePoint());
   await page.locator("#"+kind).click();await dialog.waitFor({state:"visible"});
   await page.locator("#solid-value").fill("1.5");
   const face=await facePoint(),edge=await modelPixel([40,14,40],"top");
   assert.deepEqual(await page.locator("#solid-pick option").evaluateAll(options=>options.map(o=>o.value)),["edge"]);
   if(!preselect){
    const before=await scene.screenshot();
    await page.mouse.move(...face);await capture(`E-blend-${kind}-face-hover`);
    assert(!before.equals(await scene.screenshot()),"Face boundary hover should be visible");
    await page.mouse.click(...face);
   }
   await picked(4);
   await page.mouse.click(...edge);await picked(3);
   await page.mouse.click(...edge);await picked(4);
   await page.locator("#solid-edges-clear").click();await picked(0);
   await page.mouse.click(...face);await picked(4);
   await page.waitForFunction(()=>{
    const v=Number(document.body.dataset.previewVolume);
    return v>11000&&v<12000;
   });
   const expected=Number(await page.locator("body").getAttribute("data-preview-volume"));
   await capture(`E-blend-${name}-preview`);
   await page.locator("#solid-apply").click();await volume(expected);await dialog.waitFor({state:"hidden"});
   const saved=JSON.parse(await saveDocument()).features.at(-1);
   assert.equal(saved.type,kind);assert.equal(saved.params.edges.length,4);
   results[name]=expected;
  }
  return results;
 }
 async function blendPreviewEdges(){
  const results={},scene=page.locator("#view > canvas").first();
  const source=fileURLToPath(new URL("./stop_slab.fshape",import.meta.url));
  const edges=page.locator("#solid-edge-picks .solid-edge-choice");
  for(const kind of ["fillet","chamfer"]){
   await openDocument(source);await volume(12000);await documentMenu("view-top");await cubeFaces("top");
   await page.locator("#"+kind).click();await page.locator("#solid-value").fill("2");
   await page.mouse.click(...await modelPixel([40,15,40],"top"));
   await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>11000);
   assert.equal(await edges.count(),1);
   const before=await scene.screenshot(),edge=await modelPixel([38,6,40],"top");
   await page.mouse.move(...edge);await capture(`E-${kind}-preview-generated-hover`);
   assert(!before.equals(await scene.screenshot()));
   await page.mouse.click(...edge);await edges.nth(1).waitFor();
   assert.equal(await edges.count(),2);
   await capture(`E-${kind}-preview-generated-selected`);
   await page.locator("#solid-apply").click();await page.locator("#solid-dialog").waitFor({state:"hidden"});
   const saved=JSON.parse(await saveDocument()).features.at(-1),refs=saved.params.edges.map(ref=>ref.c);
   assert.equal(refs.length,2);
   const first=Number(await page.locator("body").getAttribute("data-volume"));
   await page.locator(`[data-feature="${saved.id}"]`).dblclick();await edges.nth(1).waitFor();
   assert.equal(await edges.count(),2);
   await page.locator("#solid-value").fill("1.7");
   await page.locator("#solid-apply").click();await page.locator("#solid-dialog").waitFor({state:"hidden"});
   const edited=Number(await page.locator("body").getAttribute("data-volume"));
   assert(first<edited&&edited<12000);
   results[kind]={edges:refs,volume_mm3:first,edited_mm3:edited};
  }
  return results;
 }
 async function chamferModes(){
  const results={},scene=page.locator("#view > canvas").first();
  const orderIds={edges:"solid-edges-label",type:"solid-chamfer-type-label",distance:"solid-value-row",
   distance2:"solid-distance2-label",angle:"solid-chamfer-angle-label",flip:"solid-flip-label",tangent:"solid-tangent-label"};
  for(const [name,mode,flip,tangent] of [
   ["two","two",false,true],["two-flip","two",true,true],["angle","angle",false,true],["angle-flip","angle",true,true],
   ["local","equal",false,false],["tangent","equal",false,true],
  ]){
   const source=mode==="equal"?"rounded_slab.fshape":"stop_slab.fshape",original=mode==="equal"?11862.654825:12000;
   await openDocument(fileURLToPath(new URL(source,import.meta.url)));await volume(original);
   await documentMenu("view-top");await cubeFaces("top");
   await page.locator("#chamfer").click();await page.locator("#solid-dialog").waitFor();
   await page.locator("#solid-chamfer-type").selectOption(mode);
   await page.locator("#solid-value").fill("1.5");
   if(mode!=="equal")await page.locator(mode==="two"?"#solid-distance2":"#solid-chamfer-angle").fill(mode==="two"?"3":"30");
   if(flip)await page.locator("#solid-flip").check();
   if(!tangent)await page.locator("#solid-tangent").uncheck();
   const edge=await modelPixel([40,15,40],"top");
   await page.mouse.click(...edge);await page.locator("#solid-edge-picks .solid-edge-choice").waitFor();
   await page.waitForFunction(base=>{
    const v=Number(document.body.dataset.previewVolume);
    return v>11000&&v<base&&document.querySelector("#preview-error").hidden;
   },original);
   const v=Number(await page.locator("body").getAttribute("data-preview-volume"));
   const order=await page.evaluate(ids=>Object.entries(ids).map(([k,id])=>[k,document.getElementById(id)])
    .filter(([,el])=>!el.hidden).sort(([,a],[,b])=>a.offsetTop-b.offsetTop).map(([k])=>k),orderIds);
   await capture(`E-chamfer-${name}`);
   if(!flip)await fs.writeFile(path.join(output,`chamfer-${mode}-no-flip.png`),await scene.screenshot());
   else assert(!(await scene.screenshot()).equals(await fs.readFile(path.join(output,`chamfer-${mode}-no-flip.png`))));
   await page.locator("#solid-apply").click();await volume(v);
   const saved=await saveDocument(),p=JSON.parse(saved).features.at(-1).params;
   assert.equal(p.type,mode);assert.equal(p.flip,flip);assert.equal(p.tangent,tangent);assert.equal(p.edges.length,1);
   await fs.writeFile(path.join(output,`chamfer-${name}-web.fshape`),saved);
   results[name]={order,volume_mm3:v};
  }
  assert(results.tangent.volume_mm3<results.local.volume_mm3-100);
  return results;
 }
 async function clickAway(){
  const results={};
  for(const [name,initialValue,count] of [["valid","3",2],["invalid","100",1]]){
   await documentMenu("new");await volume(0);await startSketch();
   const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
   await activateTool("rect");
   const initial=await revision();
   await page.mouse.click(...await pixel(-24,-12));await page.mouse.click(...await pixel(-4,8));
   await waitSketchRevision(initial);
   if(await offer.isVisible())await offer.press("Escape");
   await activateTool("sk_fillet");
   await page.mouse.click(...await pixel(-24,-12));
   const value=page.locator("#sk-op-value");
   await value.fill(initialValue);
   await capture(`D-fillet-first-radius-${name}`);
   const beforeClick=await revision();
   await page.mouse.click(...await pixel(-4,8));
   if(name==="valid")await waitSketchRevision(beforeClick);
   await page.waitForFunction(previous=>{
    const field=document.querySelector("#sk-op-value");
    return field&&field===document.activeElement&&field.value!==previous;
   },initialValue);
   await capture(`D-fillet-click-next-corner-${name}`);
   assert(await value.isVisible(),"Clicking the next corner must open its radius field");
   assert(await value.evaluate(input=>input===document.activeElement));
   const second=await revision();
   await value.fill("3");await value.press("Enter");await waitSketchRevision(second);
   await capture(`D-fillet-after-click-${name}`);
   await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
   const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
   assert.equal(Object.values(sketch.entities).filter(e=>e.type==="arc").length,count);
   results[name]=sketch;
  }
  return results;
 }
 async function offsetRejection(){
  await documentMenu("new");await volume(0);await startSketch();
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  await activateTool("circle");
  let before=await revision();
  await page.mouse.click(...await pixel(-18,0));await page.mouse.click(...await pixel(-12,0));
  await waitSketchRevision(before);
  if(await offer.isVisible())await offer.press("Escape");
  await activateTool("offset");
  const position=await pixel(-12,0),input=page.locator("#sk-op-value"),prompt=page.locator("#sk-op-prompt");
  before=await revision();
  await page.mouse.click(...position);
  await input.fill("-7");
  await page.waitForFunction(()=>document.querySelector("#sk-op-error").textContent.includes("larger than the circle"));
  assert(await page.locator("#sk-op-apply").isDisabled());
  await capture("D-offset-limit-rejected");
  await input.press("Enter");
  await prompt.waitFor({state:"hidden"});
  assert.equal(await revision(),before);
  await page.mouse.click(...position);
  await input.evaluate(field=>{
   field.value="-7";
   field.dispatchEvent(new Event("input",{bubbles:true}));
   field.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
  });
  await prompt.waitFor({state:"hidden"});
  assert.equal(await revision(),before);
  await page.mouse.click(...position);
  await input.fill("-2");await input.press("Enter");await waitSketchRevision(before);
  await capture("D-offset-limit-recovered");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const radii=Object.values(sketch.entities).filter(e=>e.type==="circle").map(e=>e.r).sort((a,b)=>a-b);
  assert.equal(radii.length,2);
  assert(Math.abs(radii[1]-radii[0]-2)<1e-6);
  return sketch;
 }
 async function trimOverlappingText(fid="F1",coordinates=[15,4.6],remaining="l4"){
  await openDocument(fileURLToPath(new URL("./trim_overlapping_text.fshape",import.meta.url)));
  await page.locator(`#features [data-feature="${fid}"]`).dblclick();await cv.waitFor({state:"visible"});
  await zoomForModelDimensions(...coordinates);
  await activateTool("trim");
  const at=await pixel(...coordinates),info=page.locator("#sk-info");
  const stage=remaining==="l4"?"D-trim-overlapping-text":"D-trim-line-beside-text";
  let before=await info.getAttribute("data-revision");
  await page.mouse.move(...at);await capture(stage+"-hover");
  await page.mouse.click(...at);await waitSketchRevision(before);
  await capture(stage+"-result");
  for(const [action,count] of [["undo",2],["redo",1]]){
   before=await info.getAttribute("data-revision");
   await page.locator("#sk-"+action).click();await waitSketchRevision(before);
   assert((await info.textContent()).startsWith(count+" объектов"));
  }
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.find(f=>f.id===fid).params.sketch;
  assert.deepEqual(Object.keys(sketch.entities),[remaining]);
  return sketch;
 }
 async function manualConstraints(){
  const results={};
  const cases=JSON.parse(await fs.readFile(new URL("./manual-constraints.json",import.meta.url),"utf8"));
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  const runs=["before","after"].flatMap(order=>cases.map(test=>[test,order]));
  runs.push(...cases.filter(test=>["parallel","symmetric"].includes(test.kind)).map(test=>[test,"mixed"]));
  for(const [{id,kind,shapes,picks,expected},order] of runs){
   const name=(id||kind)+(order==="before"?"":"-"+order);
   await documentMenu("new");await volume(0);await startSketch();
   for(const [tool,points] of shapes){
    await activateTool(tool);
    const before=await revision();
    for(const point of points)await page.mouse.click(...await pixel(...point));
    await waitSketchRevision(before);
    if(await offer.isVisible())await offer.press("Escape");
   }
   await activateTool("select");
   const preselected=order==="before"?picks.length:Number(order==="mixed");
   for(const point of picks.slice(0,preselected))await page.mouse.click(...await pixel(...point));
   if(preselected)assert.match(await page.locator("#sk-info").textContent(),new RegExp("выбрано: "+preselected+"$"),name);
   await capture(`C-manual-${name}-selected`);
   const before=await revision();
   const button=page.locator(`[data-constraint="${kind}"]`);
   if(!(await button.isVisible()))await button.locator("xpath=ancestor::details[1]/summary").click();
   await button.click();
   if(order!=="before"){
    assert(await button.evaluate(el=>el.classList.contains("active")),name);
    if(preselected)assert.match(await page.locator("#sk-info").textContent(),new RegExp("выбрано: "+preselected+"$"),name);
    for(const point of picks.slice(preselected))await page.mouse.click(...await pixel(...point));
   }
   await waitSketchRevision(before);
   assert.equal(await page.locator("#sk-constraints .bad").count(),0);
   await capture(`C-manual-${name}-solved`);
   await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
   const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
   assert(expected.every(type=>sketch.constraints.some(c=>c.type===type)),kind);
   results[name]=sketch;
  }
  return results;
 }
 async function variableCases(){
  await documentMenu("new");await volume(0);
  const dialog=page.locator("#variable-dialog"),apply=page.locator("#variable-apply"),result=page.locator("#variable-result");
  const values={};
  async function displayed(){
   await page.waitForFunction(()=>!document.querySelector("#variable-apply").disabled);
   return JSON.parse(await result.getAttribute("data-value"));
  }
  for(const [name,kind,expression,unit,expected] of [
   ["span","fixed_length","2.5","cm",25],["turn","fixed_angle",String(Math.PI/2),"rad",90],
   ["pieces","fixed_number","2*3",null,6],["half","expression","#span/2",null,12.5],
   ["mark","expression",'"Label A"',null,"Label A"],
  ]){
   await page.locator("#variable").click();await dialog.waitFor({state:"visible"});
   await checkInspector(dialog);
   await page.locator("#variable-name").fill(name);
   await page.locator("#variable-type").selectOption(kind);
   if(unit)await page.locator(kind==="fixed_length"?"#variable-unit":"#variable-angle-unit").selectOption(unit);
   await page.locator("#variable-expression").fill(expression);
   const entry=await displayed();
   assert(typeof expected==="number"?Math.abs(entry.value-expected)<1e-7:entry.value===expected,name);
   assert.equal(await page.locator("#variable-unit-label").isVisible(),kind==="fixed_length");
   assert.equal(await page.locator("#variable-angle-unit-label").isVisible(),kind==="fixed_angle");
   await capture(`C-variable-${name}`);
   await apply.click();await dialog.waitFor({state:"hidden"});
   values[name]=entry;
  }
  await page.locator("#variable").click();
  await page.locator("#variable-expression").fill("#missing");
  await page.locator("#variable-result.invalid").waitFor({state:"visible"});
  assert(await apply.isDisabled());
  await capture("C-variable-invalid");
  await page.locator("#variable-cancel").click();
  await page.locator("#features [data-feature]").filter({hasText:"#span ="}).dblclick();
  await page.locator("#variable-expression").fill("3");
  assert.equal((await displayed()).value,30);
  await apply.click();await dialog.waitFor({state:"hidden"});
  await page.locator("#features [data-feature]").filter({hasText:"#half ="}).dblclick();
  values.recomputed=await displayed();
  assert.equal(values.recomputed.value,15);
  await capture("C-variable-edit-result");
  await page.locator("#variable-cancel").click();
  await page.locator("#variable").click();
  assert.equal(await page.locator("#variable-name").inputValue(),"v");
  await displayed();await apply.click();await dialog.waitFor({state:"hidden"});
  await page.locator("#variable").click();
  assert.equal(await page.locator("#variable-name").inputValue(),"v2");
  await page.locator("#variable-cancel").click();
  return values;
 }
 async function tiltSketchHorizontally(){
  const box=await cv.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down({button:"right"});
  await page.mouse.move(x-145,y);await page.mouse.up({button:"right"});
  const tilt=await page.waitForFunction(()=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   const ray=position.map((coordinate,i)=>coordinate-target[i]);
   const cosine=ray[2]/Math.hypot(...ray);
   return ray[0]>0&&cosine>.3&&cosine<.5&&cosine;
  });
  const cosine=await tilt.jsonValue();
  await tilt.dispose();
  const {scale}=JSON.parse(await cv.getAttribute("data-transform"));
  return async(u,v,z=0)=>{
   const [px,py]=await pixel(u,v);
   return [x+(px-x)*cosine-z*scale*Math.sqrt(1-cosine*cosine),py];
  };
 }
 async function zoomForModelDimensions(u,v){
  const center=await pixel(u,v),{scale}=JSON.parse(await cv.getAttribute("data-transform"));
  await page.mouse.move(...center);await page.mouse.wheel(0,Math.log(scale/7.5)/.0015);
  await page.waitForFunction(()=>Math.abs(JSON.parse(document.querySelector("#sketch-canvas").dataset.transform).scale-7.5)<.05);
  return center;
 }
 async function tiltedSketchSnapping(){
  await documentMenu("demo");await volume(12000);await startSketch();
  await zoomForModelDimensions(20,15);
  await activateTool("point");
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  let before=await revision();
  await page.mouse.click(...await pixel(32,22));await waitSketchRevision(before);
  const projected=await tiltSketchHorizontally();
  async function offset(u,v,dx){const [x,y]=await projected(u,v);return [x+dx,y];}
  for(const [u,v,dx,name] of [[40,30,6,"corner"],[40,18,5,"edge"]]){
   const at=await offset(u,v,dx);
   await page.mouse.move(...at);await capture(`A-tilted-snap-${name}`);
   before=await revision();await page.mouse.click(...at);await waitSketchRevision(before);
  }
  await activateTool("line");
  const start=await offset(32,22,5),end=await offset(32,7,5);
  await page.mouse.move(...start);await capture("A-tilted-snap-sketch-point");
  await page.mouse.click(...start);
  await page.mouse.move(...end);await capture("A-tilted-snap-guide");
  before=await revision();await page.mouse.click(...end);await waitSketchRevision(before);
  await offer.press("Escape");await activateTool("point");
  before=await revision();await page.keyboard.down("Shift");
  await page.mouse.click(...await offset(40,6,5));await page.keyboard.up("Shift");await waitSketchRevision(before);
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const points=Object.values(sketch.entities).filter(e=>e.type==="point").map(e=>e.p);
  assert.equal(points.length,4);
  const [startId,cornerId,edgeId,freeId]=points,all=sketch.points;
  const [line]=Object.values(sketch.entities).filter(e=>e.type==="line"&&!e.construction);
  const constraints=sketch.constraints;
  assert.equal(line.p1,startId,"The new line shares the existing sketch point");
  assert(constraints.some(c=>c.type==="vertical"&&sketch.entities[c.refs[0]]===line));
  assert(constraints.some(c=>c.type==="fix"&&c.refs[0]===cornerId));
  assert(constraints.some(c=>c.type==="point_on"&&c.refs[0]===edgeId));
  assert(!constraints.some(c=>c.refs.includes(freeId)),"Shift leaves the new point free");
  assert(Math.hypot(all[cornerId][0]-40,all[cornerId][1]-30)<.01,all[cornerId]);
  assert(Math.hypot(all[edgeId][0]-40,all[edgeId][1]-18)<.3,all[edgeId]);
  assert(all[freeId][0]>41,all[freeId]);
  return {start:all[startId],end:all[line.p2],corner:all[cornerId],edge:all[edgeId],free:all[freeId],shift_disables_snap:true};
 }
 async function snapSettingsCases(){
  const panel=page.locator("#sk-snap-settings"),sensitivity=page.locator("#sk-snap-sensitivity"),special=page.locator("#sk-snap-points");
  async function showSettings(){if(await panel.getAttribute("open")===null)await panel.locator("summary").click();}
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  async function drawLine(start,end,offset=0){
   await activateTool("line");
   await page.mouse.click(...await pixel(...start));
   const [x,y]=await pixel(...end),before=await revision();
   await page.mouse.click(x+offset,y);await waitSketchRevision(before);
   await offer.press("Escape");
  }
  const result={};
  for(const [name,value,pointOffset,guideOffset] of [["low","6",8,6],["medium","9",8,6],["high","13",10,8]]){
   await documentMenu("new");await volume(0);await startSketch();
   await showSettings();await sensitivity.selectOption(value);
   await drawLine([-22,-14],[10,-14]);
   await activateTool("point");
   const [x,y]=await pixel(-6,-14),before=await revision();
   await page.mouse.click(x,y-pointOffset);await waitSketchRevision(before);
   await drawLine([16,8],[16,-16],guideOffset);
   await capture(`A-snap-sensitivity-${name}`);
   await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
   const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
   const point=Object.values(sketch.entities).find(e=>e.type==="point").p;
   const [[sourceId],[lineId,line]]=Object.entries(sketch.entities).filter(([,e])=>e.type==="line");
   const midpoint=sketch.constraints.some(c=>c.type==="midpoint"&&c.refs[0]===point&&c.refs[1]===sourceId);
   const vertical=sketch.constraints.some(c=>c.type==="vertical"&&c.refs[0]===lineId);
   assert.equal(midpoint,name!=="low");assert.equal(vertical,name!=="low");
   if(name==="low")assert(!sketch.constraints.some(c=>c.refs.includes(point)),"The outline is outside its fixed snap tolerance");
   result[name]={midpoint,vertical,point:sketch.points[point],end:sketch.points[line.p2]};
  }
  await documentMenu("demo");await volume(12000);await startSketch();
  await showSettings();await special.uncheck();
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  await page.reload();await page.waitForFunction(()=>document.body.dataset.ready==="true");
  await page.locator("#launch-cad").click();
  await documentMenu("demo");await volume(12000);await startSketch();await zoomForModelDimensions(20,15);
  await showSettings();
  assert.equal(await sensitivity.inputValue(),"13");assert.equal(await special.isChecked(),false);
  await activateTool("point");
  const [x,y]=await pixel(40,30),before=await revision();
  await page.mouse.click(x+5,y);await waitSketchRevision(before);
  await capture("A-snap-special-points-disabled");
  await sensitivity.selectOption("9");await special.check();
  await panel.locator("summary").click();
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const point=Object.values(sketch.entities).find(e=>e.type==="point").p;
  assert.deepEqual(sketch.constraints.map(c=>c.type),["fix"]);
  assert.deepEqual(sketch.points[point],[40,30]);
  result.corner=sketch.points[point];
  return result;
 }
 async function modelEdgeDimension(raised=false){
  const stage=raised?"C-raised-model-edge":"C-model-edge";
  await documentMenu("demo");await volume(12000);await startSketch();
  const center=await zoomForModelDimensions(20,15);
  const pixelImage=await page.screenshot({clip:{x:Math.floor(center[0]),y:Math.floor(center[1]),width:1,height:1}});
  const material=await page.evaluate(async data=>{
   const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();
   const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
   const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
   return Array.from(ctx.getImageData(0,0,1,1).data);
  },pixelImage.toString("base64"));
  assert(material[0]<230&&material[2]>material[0]+10,`Expected model material below the sketch, got ${material}`);
  if(!raised)await capture("A-sketch-model-context");
  await activateTool("point");
  let revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...await pixel(32,15));await waitSketchRevision(revision);
  const projected=await tiltSketchHorizontally();
  const count=async(kind,n)=>page.waitForFunction(([k,n])=>document.querySelectorAll(`#sk-constraints [data-constraint-type=${k}]`).length===n,[kind,n],{timeout:5000});
  if(!raised){
   await activateTool("dimension");
   const [px,py]=await projected(40,30);
   await page.mouse.click(px+5,py);
   await count("fix",1);await capture("C-tilted-model-corner-picked");
   await activateTool("select");
   revision=await page.locator("#sk-info").getAttribute("data-revision");
   await page.locator("#sk-undo").click();await waitSketchRevision(revision);
   await count("fix",0);
  }
  await activateTool("dimension");
  await page.mouse.click(...await projected(32,15));
  const [baseX,baseY]=await projected(40,18);
  const target=raised?await projected(40,18,10):[baseX+5,baseY];
  if(raised){
   assert(Math.abs(target[0]-baseX)>30,target);
   const clip={x:Math.floor(target[0])-3,y:Math.floor(target[1])-3,width:7,height:7};
   const before=await page.screenshot({clip});
   await page.mouse.move(...target);
   await capture(`${stage}-hovered`);
   assert(!(await page.screenshot({clip})).equals(before),"The model edge highlights before projection");
  }
  await page.mouse.click(...target);
  await count("fix",2);await count("distance",0);
  await page.locator("#sk-dimension-preview").waitFor();
  await capture(`${stage}-picked`);
  await page.mouse.move(...await projected(35,23));
  await page.locator("#sk-dimension-preview").waitFor();await capture(`${stage}-dim-preview`);
  await page.mouse.click(...await projected(35,23));
  const editor=page.locator("#dimension-overlay .dimension-input");await editor.fill("12");await editor.press("Enter");
  await count("distance",1);await capture(`${stage}-dim-result`);
  for(const [selector,states] of [["#sk-undo",[[2,1],[2,0],[0,0]]],["#sk-redo",[[2,0],[2,1],[2,1]]]]){
   for(const [fix,distance] of states){
    revision=await page.locator("#sk-info").getAttribute("data-revision");
    await page.locator(selector).click();await waitSketchRevision(revision);
    await count("fix",fix);await count("distance",distance);
   }
  }
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const file=await saveDocument();
  if(raised)await fs.writeFile(path.join(output,"raised-model-edge-web.fshape"),file);
  const sketch=JSON.parse(file).features.at(-1).params.sketch;
  const dimension=sketch.constraints.find(c=>c.type==="distance"),point=sketch.points[dimension.refs[0]];
  assert.equal(dimension.value,12);
  assert(sketch.entities[dimension.refs[1]].model_snap);
  assert(Math.hypot(point[0]-28,point[1]-15)<.3,point);
  return {length:dimension.value,point,constraints:sketch.constraints.map(c=>c.type)};
 }
 async function raisedRimDimension(edgeOn=false){
  const stage=edgeOn?"C-edge-on-rim":"C-raised-rim";
  const start=edgeOn?[6,16]:[22,0],label=edgeOn?[16,14]:[12,-10],value=edgeOn?8:18;
  await openDocument(fileURLToPath(new URL("./raised_rim.fshape",import.meta.url)));
  await volume(1440*Math.PI);await startSketch(edgeOn?"Front":"Top");
  await zoomForModelDimensions(0,edgeOn?5:0);
  await activateTool("point");
  let revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...await pixel(...start));await waitSketchRevision(revision);
  const projected=edgeOn?pixel:await tiltSketchHorizontally();
  await activateTool("dimension");
  await page.mouse.click(...await projected(...start));
  const q=12/Math.sqrt(2),pick=edgeOn?await pixel(6,10):await projected(q,q,10);
  await page.mouse.move(...pick);await capture(`${stage}-hover`);
  revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...pick);await waitSketchRevision(revision);
  const position=await projected(...label);
  await page.mouse.move(...position);
  await page.locator("#sk-dimension-preview").waitFor();await page.mouse.click(...position);
  const editor=page.locator("#dimension-overlay .dimension-input");await editor.fill(String(value));await editor.press("Enter");
  await page.locator('#sk-constraints [data-constraint-type="distance"]').waitFor({state:"attached"});
  await capture(`${stage}-dimension`);
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const dimension=sketch.constraints.find(c=>c.type==="distance"),point=sketch.points[dimension.refs[0]];
  assert.equal(dimension.value,value);
  if(edgeOn){
   const line=sketch.entities[dimension.refs[1]],a=sketch.points[line.p1],b=sketch.points[line.p2];
   assert(line.type==="line"&&line.helper&&line.construction);
   assert(Math.abs(a[1]-10)<1e-6&&Math.abs(b[1]-10)<1e-6);
   assert(Math.abs(Math.abs(a[0]-b[0])-24)<.1);
   assert(Math.hypot(point[0]-6,point[1]-18)<.3,point);
   return {length:dimension.value,span:Math.abs(a[0]-b[0]),point};
  }
  const circle=Object.values(sketch.entities).find(e=>e.type==="circle"&&e.construction&&e.helper);
  assert.equal(circle.r,12);assert.equal(dimension.refs[1],circle.c);
  assert(Math.hypot(point[0]-18,point[1])<.3,point);
  return {length:dimension.value,radius:circle.r,point};
 }
 async function adjacentModelEdges(){
  await openDocument(fileURLToPath(new URL("./adjacent_edges.fshape",import.meta.url)));
  await volume(13500);await startSketch();await zoomForModelDimensions(0,0);
  await activateTool("point");
  let revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...await pixel(5,18));await waitSketchRevision(revision);
  await activateTool("dimension");
  const [a,y]=await pixel(10,18),x=Math.round(a),anchor=Math.round((await pixel(-5,18))[0]);
  // Place the left edge 0.32 px from an integer pointer position inside the gap.
  const zoom=(x-.32-anchor)/(a-anchor);
  await page.mouse.move(anchor,y);await page.mouse.wheel(0,-Math.log(zoom)/.0015);
  const left=await page.waitForFunction(({x})=>{
   const canvas=document.querySelector("#sketch-canvas"),{width,scale,center}=JSON.parse(canvas.dataset.transform);
   return Math.abs(x-(canvas.getBoundingClientRect().left+width/2+(10-center[0])*scale)-.32)<.02;
  },{x});
  await left.dispose();
  const [l]=await pixel(10,18),[r,gapY]=await pixel(10.1,18);
  assert(0<x-l&&x-l<r-x&&r-x<.5,{l,x,r});
  await page.mouse.click(...await pixel(5,18));
  await page.mouse.move(x,gapY);await capture("C-adjacent-edge-hovered");
  revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(x,gapY);await waitSketchRevision(revision);
  const position=await pixel(15,24);
  await page.mouse.move(...position);
  await page.locator("#sk-dimension-preview").waitFor();await page.mouse.click(...position);
  await page.locator("#dimension-overlay .dimension-input").press("Escape");
  await capture("C-adjacent-edge-dimension");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const dimension=sketch.constraints.find(c=>c.type==="distance"),line=sketch.entities[dimension.refs[1]];
  const edgeX=sketch.points[line.p1][0];
  assert(Math.abs(edgeX-10)<1e-6,edgeX);
  return {edgeX,length:dimension.value};
 }
 async function coincidentModelEdges(){
  const file=fileURLToPath(new URL("./coincident_edges.fshape",import.meta.url));
  const hidden=path.join(output,"coincident-edges-front-hidden.fshape");
  const document=JSON.parse(await fs.readFile(file,"utf8"));
  await fs.writeFile(hidden,JSON.stringify({...document,hidden:["F2:p1"]}));
  const results={};
  for(const [name,source,offset,expected] of [["inside",file,-2,"F2:p1"],["outside",file,2,"F2:p1"],["front-hidden",hidden,-2,"F4:p1"]]){
   await openDocument(source);await volume(24000);await startSketch();await zoomForModelDimensions(20,15);
   await activateTool("point");
   let revision=await page.locator("#sk-info").getAttribute("data-revision");
   await page.mouse.click(...await pixel(32,15));await waitSketchRevision(revision);
   await activateTool("dimension");await page.mouse.click(...await pixel(32,15));
   const [x,y]=await pixel(40,18);
   await page.mouse.move(x+offset,y);await capture(`C-coincident-edge-${name}-hover`);
   revision=await page.locator("#sk-info").getAttribute("data-revision");
   await page.mouse.click(x+offset,y);await waitSketchRevision(revision);
   const label=await pixel(36,24);await page.mouse.move(...label);
   await page.locator("#sk-dimension-preview").waitFor();await page.mouse.click(...label);
   await page.locator("#dimension-overlay .dimension-input").press("Escape");
   await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
   const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
   const dimension=sketch.constraints.find(c=>c.type==="distance"),line=sketch.entities[dimension.refs[1]];
   const part=line.model_snap.split(":").slice(0,2).join(":");
   assert.equal(part,expected);
   assert(Math.abs(dimension.value-8)<.3,dimension);
   results[name]={part,length:dimension.value};
  }
  return results;
 }
 async function dimensionCases(){
  await documentMenu("new");await volume(0);await startSketch();
  for(const [tool,points] of [
   ["circle",[[-25,10],[-19,10]]],["arc",[[-2,8],[10,8],[4,14]]],
   ["line",[[-26,-18],[-12,-18]]],["line",[[5,-20],[16,-12]]]
  ]){
   await activateTool(tool);
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   for(const point of points)await page.mouse.click(...await pixel(...point));
   await waitSketchRevision(before);
   if(await offer.isVisible())await offer.press("Escape");
  }
  for(const [kind,points,expression] of [
   ["diameter",[[-19,10],[-16,19]],"2 * 7"],["radius",[[8.24,12.24],[15,20]],"7"],
   ["angle",[[-20,-18],[11,-16],[0,-5]],"90 / 2"]
  ]){
   await activateTool("dimension");
   for(const point of points.slice(0,-1))await page.mouse.click(...await pixel(...point));
   const position=await pixel(...points.at(-1));
   await page.mouse.move(...position);
   await page.locator("#sk-dimension-preview").waitFor({state:"visible"});
   await capture(`C-${kind}-preview`);
   await page.mouse.click(...position);
   const editor=page.locator("#dimension-overlay input");
   await editor.fill(expression);
   await capture(`C-${kind}-editor`);
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await editor.press("Enter");await waitSketchRevision(before);
   await capture(`C-${kind}-result`);
  }
  await activateTool("select");
  const angleRow=page.locator('#sk-constraints [data-constraint-type="angle"]');
  const angleId=await angleRow.getAttribute("data-constraint-id");
  const angleLabel=page.locator(`#dimension-overlay button[data-constraint-id="${angleId}"]`);
  const angleEditor=page.locator("#dimension-overlay input");
  await angleLabel.click();
  await page.waitForFunction(id=>{
   const label=document.querySelector(`#dimension-overlay button[data-constraint-id="${id}"]`);
   return label?.getAttribute("aria-pressed")==="true"&&getComputedStyle(label).color==="rgb(217, 138, 30)";
  },angleId,{timeout:3000});
  await capture("C-angle-selected");
  await angleLabel.dblclick();
  await angleEditor.fill("60 + 10");
  const beforeAngle=await page.locator("#sk-info").getAttribute("data-revision");
  await angleEditor.press("Enter");await waitSketchRevision(beforeAngle);
  assert.equal(await angleLabel.textContent(),"70°");
  await capture("C-angle-edited");
  for(const [action,value] of [["undo","45°"],["redo","70°"]]){
   const before=await page.locator("#sk-info").getAttribute("data-revision");
   await page.locator("#sk-"+action).click();await waitSketchRevision(before);
   assert.equal(await angleLabel.textContent(),value);
  }
  await activateTool("dimension");
  const revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.click(...await pixel(-32,10));
  await page.mouse.click(...await pixel(-35,20));
  const error=page.locator("#errors");
  await error.waitFor({state:"visible"});
  assert.match(await error.textContent(),/размер уже задан/);
  assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
  await capture("C-diameter-overdefined");
  await activateTool("circle");
  await page.mouse.click(...await pixel(25,-7));
  await page.mouse.click(...await pixel(29,-7));
  await waitSketchRevision(revision);
  const beforeDiameter=await page.locator("#sk-info").getAttribute("data-revision");
  await offer.fill("8");await offer.press("Enter");await waitSketchRevision(beforeDiameter);
  await activateTool("select");
  await page.mouse.click(...await pixel(-32,10));
  await page.mouse.click(...await pixel(21,-7));
  assert.match(await page.locator("#sk-info").textContent(),/выбрано: 2/);
  const beforeConflict=await page.locator("#sk-info").getAttribute("data-revision");
  await page.locator('[data-constraint="equal"]').click();
  await waitSketchRevision(beforeConflict);
  const constraint=page.locator('#sk-constraints [data-constraint-type="equal"]');
  const id=await constraint.getAttribute("data-constraint-id");
  await page.locator("#constraint-overlay .constraint-badge.bad").first().waitFor();
  await capture("C-manual-conflict");
  await page.locator(`#constraint-overlay [data-constraint-id="${id}"]`).first().click();
  await page.keyboard.press("Delete");
  await constraint.waitFor({state:"detached"});
  assert.equal(await page.locator("#constraint-overlay .constraint-badge.bad").count(),0);
  await capture("C-manual-conflict-removed");
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  const features=JSON.parse(await saveDocument()).features;
  const manual_dimensions={};
  for(const c of features.at(-1).params.sketch.constraints){
   if(["diameter","radius","angle"].includes(c.type)&&!(c.type in manual_dimensions))manual_dimensions[c.type]=c.value;
  }
  assert.deepEqual(manual_dimensions,{diameter:14,radius:7,angle:70});
  return manual_dimensions;
 }
 async function anglePlacementCases(){
  const results={};
  for(const [angle,direction] of [[45,[[4,0],[16,12]]],[135,[[16,12],[4,0]]]]){
   for(const [side,position] of [['upper',[0,18]],['lower',[0,-22]]]){
    await documentMenu("new");await volume(0);await startSketch();
    for(const points of [[[-22,-12],[-8,-12]],direction]){
     await activateTool("line");
     const before=await page.locator("#sk-info").getAttribute("data-revision");
     for(const point of points)await page.mouse.click(...await pixel(...point));
     await waitSketchRevision(before);
     await offer.press("Escape");
    }
    await activateTool("dimension");
    for(const pick of [[-15,-12],[10,6]])await page.mouse.click(...await pixel(...pick));
    const cursor=await pixel(...position);
    await page.mouse.move(...cursor);
    const preview=page.locator("#sk-dimension-preview");
    await preview.waitFor({state:"visible"});
    assert.equal(await preview.evaluate(label=>getComputedStyle(label).color),"rgb(31, 41, 55)");
    const name=`C-angle-placement-${angle}-${side}`;
    await capture(name);
    await page.mouse.click(...cursor);
    const editor=page.locator("#dimension-overlay input");
    const initial=Number(await editor.inputValue());
    assert(Math.abs(initial-angle)<.5,{angle,initial});
    const limit=angle===45?0:180;
    if(side==="lower"){
     await editor.fill(`${limit} deg`);
     await editor.press("Enter");
     await page.waitForFunction(value=>document.querySelector("#dimension-overlay button")?.textContent===`${value}°`,limit,{timeout:5000});
     await capture(`C-angle-limit-${limit}`);
    }else await editor.press("Escape");
    await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
    const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
    const dimension=sketch.constraints.find(c=>c.type==="angle");
    if(side==="lower"){
     assert.equal(dimension.value,limit);
     const [a,b]=dimension.refs.map(id=>{
      const {p1,p2}=sketch.entities[id],start=sketch.points[p1],end=sketch.points[p2];
      return [end[0]-start[0],end[1]-start[1]];
     });
     assert(Math.min(Math.hypot(...a),Math.hypot(...b))>5);
     const measured=Math.atan2(Math.abs(a[0]*b[1]-a[1]*b[0]),a[0]*b[0]+a[1]*b[1])*180/Math.PI;
     assert(Math.abs(measured-limit)<.0001,{limit,measured});
     results[`C-angle-limit-${limit}`]={value:dimension.value,pos:dimension.pos};
    }else assert(Math.abs(dimension.value-angle)<.5,dimension);
    results[name]={value:initial,pos:dimension.pos};
   }
  }
  return results;
 }
 async function ellipseRadius(arc=false){
  const tool=arc?"ellipse_arc":"ellipse",stage=arc?"C-ellipse-arc-radius":"C-ellipse-radius";
  const definition=[[0,0],[12,9],[-4.8,6.4]];
  if(arc)definition.push([12,9],[-12,-9]);
  await documentMenu("new");await volume(0);await startSketch();await activateTool(tool);
  let before=await page.locator("#sk-info").getAttribute("data-revision");
  for(const point of definition)await page.mouse.click(...await pixel(...point));
  await waitSketchRevision(before);
  await offer.waitFor({state:"visible"});await offer.press("Escape");
  await activateTool("dimension");
  await page.mouse.click(...await pixel(-4.8,6.4));
  const position=await pixel(12,-9);
  await page.mouse.move(...position);
  await page.locator("#sk-dimension-preview").waitFor({state:"visible"});
  async function checkLeader(x,y,highlighted=false){
   const [px,py]=await pixel(x,y);
   assert(await cv.evaluate((canvas,[x,y,highlighted])=>{
    const box=canvas.getBoundingClientRect();
    const cx=Math.round((x-box.left)*canvas.width/box.width),cy=Math.round((y-box.top)*canvas.height/box.height);
    const pixels=canvas.getContext("2d").getImageData(cx-2,cy-2,5,5).data;
    return pixels.some((red,i)=>{
     if(i%4!==0||pixels[i+3]<100)return false;
     const green=pixels[i+1],blue=pixels[i+2];
     return highlighted?red>180&&green<175&&blue<110:red<145&&green<155&&blue<165;
    });
   },[px,py,highlighted]),`Missing ${highlighted?"highlighted":"neutral"} leader at ${x}, ${y}`);
  }
  await checkLeader(3.2,-2.4);await checkLeader(8.8,-6.6);
  await capture(`${stage}-preview`);
  await page.mouse.click(...position);
  const editor=page.locator("#dimension-overlay input");
  const expected=arc?10:8;
  await editor.fill(arc?"4 + 6":"4 + 4");
  before=await page.locator("#sk-info").getAttribute("data-revision");
  await editor.press("Enter");await waitSketchRevision(before);
  await activateTool("select");
  const label=page.locator("#dimension-overlay button");
  const box=await label.boundingBox();
  before=await page.locator("#sk-info").getAttribute("data-revision");
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(...await pixel(12,16),{steps:4});
  await page.mouse.up();await waitSketchRevision(before);
  const clear=await pixel(17,-13);
  await page.mouse.move(...clear);
  await checkLeader(3,4);
  await capture(`${stage}-moved`);
  if(arc){
   const color=()=>label.evaluate(node=>getComputedStyle(node).color);
   assert.equal(await color(),"rgb(31, 41, 55)");
   await label.hover();
   assert.equal(await color(),"rgb(217, 138, 30)","The radius label highlights on hover");
   await checkLeader(3,4,true);
   assert.equal(await label.getAttribute("aria-pressed"),"false");
   await capture(`${stage}-hovered`);
   await page.mouse.move(...clear);
   assert.equal(await color(),"rgb(31, 41, 55)");
   await checkLeader(3,4);
  }
  await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const radius=sketch.constraints.find(c=>c.type==="radius");
  assert.equal(radius.value,expected);
  const curve=sketch.entities[radius.refs[0]];
  assert.equal(curve.type,tool);
  assert(Math.abs(curve.r-expected)<1e-6,curve);
  assert(Math.hypot(radius.pos[0]-12,radius.pos[1]-16)<.3,radius.pos);
  return {value:radius.value,pos:radius.pos};
 }
 async function textEngrave(){
  await documentMenu("demo");await volume(12000);
  await startSketch();await zoomForModelDimensions(20,15);
  await activateTool("text");
  const rev=await page.locator("#sk-info").getAttribute("data-revision"),size=page.locator("#sk-op-size");
  await page.mouse.click(...await pixel(5,5));
  const source=page.locator("#sk-op-text"),result=page.locator("#sk-text-result");
  const expression=' "Ф"'+' + ""'.repeat(65)+' + "8" ';
  await page.locator("#sk-op-expression").check();
  await source.fill(expression);
  await page.locator("#sk-op-font").selectOption("Liberation Sans");
  await size.fill("6*2");
  await page.locator("#sk-op-angle").fill("0");
  const showsText=()=>page.waitForFunction(()=>document.querySelector("#sk-text-result")?.textContent==="Результат: Ф8");
  await showsText();
  await page.locator("#sk-op-expression").uncheck();await result.waitFor({state:"hidden"});
  await page.locator("#sk-op-expression").check();await showsText();
  await source.fill("#missing");
  await page.waitForFunction(()=>document.querySelector("#sk-op-error").textContent.includes("missing"));
  assert(await result.isHidden()&&await page.locator("#sk-op-apply").isDisabled());
  await source.fill(expression);await showsText();
  const resolved_text=(await result.textContent()).slice("Результат: ".length);
  await page.locator("#sk-text-modal").screenshot({path:path.join(output,"G-text-engrave-parameters-web.png")});
  actions.push("G-text-engrave-parameters");
  await page.locator("#sk-op-apply").click();await waitSketchRevision(rev);
  const defaults=[];
  async function checkSize(expected){
   await page.mouse.click(...await pixel(27,17));
   const initial=Number(await size.inputValue());
   assert.equal(initial,expected);
   defaults.push(initial);
   await size.fill("24");
   await page.keyboard.press("Escape");
  }
  await checkSize(12);await checkSize(12);
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  await page.locator("#features [data-feature]").last().click();
  await page.locator("#extrude").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  const glyphs=page.locator("#solid-regions input:checked");
  assert.equal(await glyphs.count(),2);
  const area=await glyphs.evaluateAll(nodes=>nodes.reduce((total,node)=>total+Number(node.dataset.area),0));
  const wanted=12000-2*area;
  await page.locator('[data-solid-segment="solid-op:remove"]').click();
  await page.locator("#solid-value").fill("2");
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,wanted);
  await capture("G-text-engrave-preview");
  await page.locator("#solid-apply").click();await volume(wanted);
  await documentMenu("view-bottom");await cubeFaces("bottom");
  await capture("G-text-engrave-result");
  const data=await saveDocument(),saved=JSON.parse(data);
  assert.equal(saved.features.at(-1).params.op,"remove");
  assert.equal(saved.features.at(-1).params.regions.length,2);
  const text=Object.values(saved.features.at(-2).params.sketch.entities).find(e=>e.type==="text");
  assert.equal(text.expr,expression);assert.equal(text.text,"Ф8");
  const filename=path.join(output,"engraved-web.fshape");
  await fs.writeFile(filename,data);await openDocument(filename);await volume(wanted);
  const measured=Number(await page.locator("body").getAttribute("data-volume"));
  await startSketch();await zoomForModelDimensions(20,15);await activateTool("text");
  await checkSize(10);
  await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});
  return {defaults,area,volume:measured,resolved_text};
 }
 async function centerArcPreview(){
  await documentMenu("new");await volume(0);await startSketch();
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  await activateTool("point");
  let before=await revision();
  await page.mouse.click(...await pixel(0,16));await waitSketchRevision(before);
  await activateTool("arc_center");
  await page.mouse.click(...await pixel(0,0));await page.mouse.click(...await pixel(10,0));
  await cv.evaluate(canvas=>canvas.addEventListener("pointermove",()=>{
   const {center,scale,width,height}=JSON.parse(canvas.dataset.transform);
   const context=canvas.getContext("2d");
   function hasPreview(radius){
    const q=radius/Math.sqrt(2);
    const x=Math.round((width/2+(q-center[0])*scale)*canvas.width/width);
    const y=Math.round((height/2-(q-center[1])*scale)*canvas.height/height);
    const rgba=context.getImageData(x-2,y-2,5,5).data;
    for(let i=0;i<rgba.length;i+=4)if(rgba[i+3]>=128&&rgba[i+2]-rgba[i]>65)return true;
    return false;
   }
   canvas.dataset.testArcPreview=JSON.stringify({initial_visible:hasPreview(10),solved_visible:hasPreview(13)});
  },{once:true}));
  await page.mouse.move(...await pixel(0,16));
  const measured=JSON.parse(await cv.getAttribute("data-test-arc-preview"));
  assert(measured?.initial_visible,"The original arc must appear during pointer movement");
  const preview={initial:10,solved_visible:measured.solved_visible};
  assert.equal(preview.solved_visible,false);
  await capture("B-center-arc-preview-radius");
  before=await revision();
  await page.mouse.click(...await pixel(0,16));await waitSketchRevision(before);
  if(await offer.isVisible())await offer.press("Escape");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const arc=Object.values(sketch.entities).find(e=>e.type==="arc");
  const point=Object.values(sketch.entities).find(e=>e.type==="point");
  assert.equal(arc.p2,point.p);
  const a=sketch.points[arc.c],b=sketch.points[arc.p1],radius=Math.hypot(b[0]-a[0],b[1]-a[1]);
  assert(Math.abs(radius-13)<.15,radius);
  return {...preview,radius};
 }
 async function arcModelSnaps(){
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  async function startOnModel(){
   await documentMenu("demo");await volume(12000);await startSketch();await zoomForModelDimensions(20,15);
  }
  async function finish(){
   if(await offer.isVisible())await offer.press("Escape");
   await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
   return JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  }
  await startOnModel();
  await activateTool("line");
  let before=await revision();
  await page.mouse.click(...await pixel(6,8));await page.mouse.click(...await pixel(22,8));
  await waitSketchRevision(before);
  if(await offer.isVisible())await offer.press("Escape");
  await activateTool("arc_tan");
  const start=await pixel(22,8),[x,y]=await pixel(40,8),end=[x+4,y-5];
  await page.mouse.move(...start);await page.mouse.click(...start);
  await page.mouse.move(...end);
  await page.waitForFunction(()=>document.querySelector("#sketch-canvas").dataset.snap==="Ребро модели");
  await capture("B-tangent-model-edge-hover");
  before=await revision();await page.mouse.click(...end);await waitSketchRevision(before);
  for(const [action,count] of [["undo",0],["redo",1]]){
   before=await revision();await page.locator("#sk-"+action).click();await waitSketchRevision(before);
   assert.equal(await page.locator('#sk-constraints [data-constraint-type="point_on"]').count(),count);
  }
  await capture("B-tangent-model-edge-result");
  const sketch=await finish();
  const arc=Object.values(sketch.entities).find(e=>e.type==="arc"&&!e.helper);
  const line=Object.values(sketch.entities).find(e=>e.type==="line"&&!e.construction);
  assert.equal(arc.p1,line.p2);
  const constraints=sketch.constraints;
  assert(constraints.some(c=>c.type==="normal_at"&&c.refs[2]===arc.p1));
  assert(constraints.some(c=>c.type==="point_on"&&c.refs[0]===arc.p2&&sketch.entities[c.refs[1]].model_snap));
  const tangent={start:sketch.points[arc.p1],end:sketch.points[arc.p2]};
  assert(Math.abs(tangent.end[0]-40)<1e-6&&tangent.end[1]>tangent.start[1]+.4);

  await startOnModel();
  await activateTool("ellipse_arc");
  before=await revision();
  for(const [u,v,dx] of [[40,30,4],[40,19,4],[49,30,0],[40,19,0],[49,30,0]]){
   const [px,py]=await pixel(u,v);await page.mouse.click(px+dx,py);
  }
  await waitSketchRevision(before);
  await capture("B-ellipse-arc-model-anchors");
  const ellipse=await finish();
  const ellipseArc=Object.values(ellipse.entities).find(e=>e.type==="ellipse_arc");
  assert(ellipse.constraints.some(c=>c.type==="fix"&&c.refs[0]===ellipseArc.c));
  assert(ellipse.constraints.some(c=>c.type==="point_on"&&c.refs[0]===ellipseArc.a));

  await startOnModel();await activateTool("arc_center");
  before=await revision();
  for(const [u,v,dx,dy] of [[40,30,4,0],[40,20,4,0],[30,30,0,-4]]){
   const [px,py]=await pixel(u,v);await page.mouse.move(px+dx,py+dy);
   if(u===30)await capture("B-center-arc-model-preview");
   await page.mouse.click(px+dx,py+dy);
  }
  await waitSketchRevision(before);
  const center=await finish();
  const centeredArc=Object.values(center.entities).find(e=>e.type==="arc"&&!e.helper);
  assert(center.constraints.some(c=>c.type==="fix"&&c.refs[0]===centeredArc.c));
  const attached=center.constraints.filter(c=>c.type==="point_on"&&[centeredArc.p1,centeredArc.p2].includes(c.refs[0]));
  assert.equal(attached.length,1);
  assert(center.entities[attached[0].refs[1]].model_snap);
  assert(Math.abs(center.points[attached[0].refs[0]][0]-40)<1e-6);
  const projected=[centeredArc.p1,centeredArc.p2].find(point=>point!==attached[0].refs[0]);
  assert(Math.hypot(center.points[projected][0]-30,center.points[projected][1]-30)<.3);
  return {tangent,ellipse,center};
 }
 async function conicExpression(){
  await documentMenu("new");await volume(0);
  await page.locator("#variable").click();await page.locator("#variable-dialog").waitFor({state:"visible"});
  await page.locator("#variable-name").fill("rho");await page.locator("#variable-type").selectOption("fixed_number");
  await page.locator("#variable-expression").fill("0.6");
  await page.locator("#variable-apply").click();await page.locator("#variable-dialog").waitFor({state:"hidden"});
  await startSketch();await activateTool("conic");
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision"),field=page.locator("#sk-op-value");
  let before=await revision();
  for(const p of [[-16,-6],[14,-6],[-1,11]])await page.mouse.click(...await pixel(...p));
  assert.equal(Number(await field.inputValue()),.5);
  await field.fill("#rho");await field.press("Enter");await waitSketchRevision(before);
  await activateTool("select");
  await page.mouse.dblclick(...await pixel(-1,4.2));
  assert.equal(Number(await field.inputValue()),.6);
  await field.fill("1");
  await page.waitForFunction(()=>document.querySelector("#sk-op-error").textContent.includes("Rho must"));
  assert(await page.locator("#sk-op-apply").isDisabled());
  await capture("B-conic-invalid-edit");
  before=await revision();
  await field.fill("0.5");await field.press("Enter");await waitSketchRevision(before);
  await capture("B-conic-recovered-edit");
  for(const action of ["undo","redo"]){
   before=await revision();await page.locator("#sk-"+action).click();await waitSketchRevision(before);
  }
  for(const [current,next] of [[.5,"0.000001"],[.000001,"0.999999"]]){
   await page.mouse.dblclick(...await pixel(-1,-6+17*current));
   assert.equal(Number(await field.inputValue()),current,"The editor preserves the stored rho");
   before=await revision();
   await field.fill(next);await field.press("Enter");await waitSketchRevision(before);
  }
  await page.mouse.dblclick(...await pixel(-1,-6+17*.999999));
  assert.equal(Number(await field.inputValue()),.999999,"Reopening a conic must not round rho to 1");
  await capture("B-conic-precise-rho");
  before=await revision();
  await field.press("Enter");await waitSketchRevision(before);
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const saved=await saveDocument(),sketch=JSON.parse(saved).features.at(-1).params.sketch;
  const conic=Object.values(sketch.entities).find(e=>e.type==="spline");
  assert.equal(conic.rho,.999999);assert.deepEqual(conic.weights,[1,conic.rho/(1-conic.rho),1]);assert(conic.poles);
  await openDocument({name:"conic.fshape",mimeType:"application/json",buffer:saved});
  await page.locator("#features [data-feature]").last().dblclick();await cv.waitFor({state:"visible"});
  await page.mouse.dblclick(...await pixel(-1,-6+17*conic.rho));
  assert.equal(Number(await field.inputValue()),conic.rho,"Reloading a document preserves the editable rho");
  await field.press("Enter");await field.waitFor({state:"hidden"});
  await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});
  return sketch;
 }
 async function hexagonCases(){
  const results={},revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  for(const [name,corner,angle,orientation,side] of [
   ["click",[12,0],0,"horizontal",1],
   ["drag",[12,7],Math.PI/6,"vertical",5],
   ["free",[-12,-4],Math.atan2(-4,-12),null,null]
  ]){
   await documentMenu("new");await volume(0);await startSketch();
   await activateTool("polygon");await page.locator("#sk-hexagon").click();
   let before=await revision();
   if(name==="drag"){
    await page.mouse.move(...await pixel(0,0));await page.mouse.down();
   }else{
    await page.mouse.click(...await pixel(0,0));await page.mouse.click(...await pixel(0,0));
    assert.equal(await revision(),before);
   }
   const cornerPosition=await pixel(...corner),outerRadius=Math.hypot(...corner);
   const measured=await hoverLength(cornerPosition," A/F");
   assert(Math.abs(measured-outerRadius*Math.sqrt(3))<.2,measured);
   assert.equal(await revision(),before);
   const vertices=await Promise.all(Array.from({length:6},(_,i)=>
    pixel(outerRadius*Math.cos(angle+i*Math.PI/3),outerRadius*Math.sin(angle+i*Math.PI/3))));
   const outline=await cv.evaluate((canvas,vertices)=>{
    const bounds=canvas.getBoundingClientRect(),ctx=canvas.getContext("2d");
    return vertices.every(([x,y])=>{
     const px=Math.round((x-bounds.x)*canvas.width/bounds.width);
     const py=Math.round((y-bounds.y)*canvas.height/bounds.height);
     return ctx.getImageData(px-4,py-4,9,9).data.some((red,i,p)=>i%4===0&&red<150&&p[i+2]>175&&p[i+2]>red+60);
    });
   },vertices);
   assert(outline,`${name}: the preview must show all six corners`);
   await capture(`B-hexagon-${name}-live-size`);
   if(name==="drag")await page.mouse.up();else await page.mouse.click(...cornerPosition);
   await waitSketchRevision(before);
   await offer.waitFor({state:"visible"});
   const offered=Number(await offer.inputValue());
   assert(Math.abs(offered-Math.hypot(...corner)*Math.sqrt(3))<.2,offered);
   const [cx,cy]=await pixel(0,0),[px,py]=await pixel(...corner);
   const radius=Math.hypot(px-cx,py-cy)+14;
   const bisector=angle+Math.PI/6;
   const box=await offer.boundingBox();
   assert(Math.hypot(box.x+box.width/2-cx-Math.cos(bisector)*radius,
    box.y+box.height/2-cy+Math.sin(bisector)*radius)<3,`${name}: the size offer must sit outside the hexagon`);
   await capture(`B-hexagon-${name}-dimension`);
   before=await revision();
   await offer.fill("24");await offer.press("Enter");await waitSketchRevision(before);
   await capture(`B-hexagon-${name}-result`);
   await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
   const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
   const sides=Object.keys(sketch.entities).filter(id=>sketch.entities[id].type==="line");
   assert.equal(sides.length,6);
   const level=sketch.constraints.filter(c=>["horizontal","vertical"].includes(c.type));
   assert.deepEqual(level.map(c=>[c.type,c.refs]),orientation?[[orientation,[sides[side]]]]:[]);
   const size=sketch.constraints.find(c=>c.type==="distance");
   assert.equal(size.value,24);
   assert(Math.abs(Math.atan2(size.pos[1],size.pos[0])-Math.atan2(Math.sin(bisector),Math.cos(bisector)))<.03);
   results[name]={offered,offerPos:size.pos,sketch};
  }
  return results;
 }
 async function midlineModel(){
  await documentMenu("demo");await volume(12000);
  await startSketch();await zoomForModelDimensions(20,15);
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  const middle=await pixel(24,10);
  await activateTool("point");
  let before=await revision();
  await page.mouse.click(...middle);await waitSketchRevision(before);
  await activateTool("line_mid");
  before=await revision();
  await page.mouse.click(...middle);await page.mouse.click(...middle);
  const [x,y]=await pixel(40,10);
  const liveLength=await hoverLength([x+4,y-5]);
  assert(Math.abs(liveLength-32)<.2,`Expected live midpoint-line length of 32 mm, got ${liveLength}`);
  assert.equal(await revision(),before);
  await capture("B-midline-model-hover");
  await page.mouse.click(x+4,y-5);await waitSketchRevision(before);
  await offer.waitFor({state:"visible"});
  const offered=Number(await offer.inputValue());
  assert(Math.abs(offered-32)<.2,offered);
  before=await revision();
  await offer.fill("34");await offer.press("Enter");await waitSketchRevision(before);
  await capture("B-midline-model-dimension");
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const point=Object.values(sketch.entities).find(e=>e.type==="point").p;
  const [id,line]=Object.entries(sketch.entities).find(([,e])=>e.type==="line"&&!e.construction);
  const edge=sketch.constraints.find(c=>c.type==="point_on"&&[line.p1,line.p2].includes(c.refs[0]));
  assert(edge&&sketch.entities[edge.refs[1]].model_snap);
  assert(Math.abs(sketch.points[edge.refs[0]][0]-40)<1e-6);
  assert(sketch.constraints.some(c=>c.type==="midpoint"&&c.refs[0]===point&&c.refs[1]===id));
  assert(sketch.constraints.some(c=>c.type==="horizontal"&&c.refs[0]===id));
  assert(sketch.constraints.some(c=>c.type==="distance"&&c.refs[0]===id&&c.value===34));
  return {offered,liveLength,sketch};
 }
 async function splineModelGuide(){
  await documentMenu("demo");await volume(12000);
  await startSketch();await zoomForModelDimensions(20,15);
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  await activateTool("point");
  let before=await revision();
  await page.mouse.click(...await pixel(16,18));await waitSketchRevision(before);
  await activateTool("spline_cp");
  before=await revision();
  for(const p of [[16,18],[24,24],[31,23]])await page.mouse.click(...await pixel(...p));
  const [u,v]=await pixel(16,18);await page.mouse.move(u+4,v);
  const [x,y]=await pixel(40,18);await page.mouse.move(x+4,y-5);
  assert.equal(await cv.getAttribute("data-snap"),"Пересечение с направляющей");
  await capture("B-control-spline-model-guide-hover");
  await page.mouse.click(x+4,y-5);await page.keyboard.press("Enter");
  await waitSketchRevision(before);
  await activateTool("select");
  before=await revision();
  await page.mouse.move(...await pixel(24,24));await page.mouse.down();
  await page.mouse.move(...await pixel(25,11),{steps:6});await page.mouse.up();
  await waitSketchRevision(before);
  await capture("B-control-spline-model-guide-dragged");
  for(const action of ["undo","redo"]){
   before=await revision();
   await page.locator("#sk-"+action).click();await waitSketchRevision(before);
  }
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const data=await saveDocument(),sketch=JSON.parse(data).features.at(-1).params.sketch;
  const spline=Object.values(sketch.entities).find(e=>e.type==="spline");
  const point=Object.values(sketch.entities).find(e=>e.type==="point");
  assert(spline.poles&&!spline.closed&&spline.pts.length===4);
  const [start,moved,,end]=spline.pts;
  assert.equal(start,point.p);
  assert(sketch.constraints.some(c=>c.type==="horizontal"&&c.refs.includes(start)&&c.refs.includes(end)));
  assert(sketch.constraints.some(c=>c.type==="point_on"&&c.refs[0]===end&&sketch.entities[c.refs[1]]?.model_snap));
  assert(Math.hypot(sketch.points[moved][0]-25,sketch.points[moved][1]-11)<.3,sketch.points[moved]);
  return sketch;
 }
 async function slotModelGuide(){
  await documentMenu("demo");await volume(12000);await startSketch();await zoomForModelDimensions(20,15);
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  await activateTool("point");
  let before=await revision();
  await page.mouse.click(...await pixel(16,18));await waitSketchRevision(before);
  await activateTool("slot");
  const [u,v]=await pixel(16,18);
  await page.mouse.click(u+4,v);
  const [x,y]=await pixel(40,18);
  await page.mouse.move(x+4,y-5);await capture("D-slot-model-guide-hover");
  await page.mouse.click(x+4,y-5);
  const input=page.locator("#sk-op-value");
  before=await revision();
  await input.fill("6");await input.press("Enter");await waitSketchRevision(before);
  await capture("D-slot-model-guide-result");
  const count=async n=>page.waitForFunction(count=>document.querySelectorAll('#sk-constraints [data-constraint-type="point_on"]').length===count,n);
  await count(1);
  for(const [selector,expected] of [["#sk-undo",0],["#sk-redo",1]]){
   before=await revision();await page.locator(selector).click();await waitSketchRevision(before);await count(expected);
  }
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  const axis=Object.values(sketch.entities).find(e=>e.type==="line"&&e.construction&&!e.helper);
  const start=Object.values(sketch.entities).find(e=>e.type==="point").p;
  assert.equal(axis.p1,start);
  const [a,b]=[sketch.points[axis.p1],sketch.points[axis.p2]];
  const attached=sketch.constraints.some(c=>c.type==="point_on"&&c.refs[0]===axis.p2&&sketch.entities[c.refs[1]].model_snap);
  const radius=sketch.constraints.find(c=>c.type==="radius").value;
  assert(attached);assert.equal(radius,3);
  assert(Math.abs(a[1]-b[1])<.02&&Math.abs(b[0]-40)<1e-6,{a,b});
  return {start:a,end:b,width:2*radius};
 }
 async function overlappingSketchCurves(){
  await documentMenu("new");await volume(0);await startSketch();
  const revision=()=>page.locator("#sk-info").getAttribute("data-revision");
  for(const [tool,coords] of [["line",[[-23,10.7],[22,10.7]]],["circle",[[-4,-2],[8,-2]]],["line",[[29,3],[29,18]]]]){
   await activateTool(tool);
   const before=await revision();
   for(const p of coords)await page.mouse.click(...await pixel(...p));
   await waitSketchRevision(before);
   if(await offer.isVisible())await offer.press("Escape");
  }
  for(const [tool,point,rejected] of [["split",[-4,10],true],["extend",[20,10.7],false],["extend",[-4,10],true],["split",[14,10.7],false]]){
   await activateTool(tool);
   const before=await revision(),position=await pixel(...point);
   await page.mouse.move(...position);
   if(rejected)await capture(`D-${tool}-overlapping-circle-hover`);
   await page.mouse.click(...position);
   if(rejected){
    await page.waitForFunction(old=>document.body.dataset.status==="Ошибка"||document.querySelector("#sk-info").dataset.revision!==old,before);
    assert.equal(await revision(),before,`${tool} must leave the nearby line intact`);
    assert.match(await page.locator("#errors").textContent(),/Select a curve supported by this tool/);
    await capture(`D-${tool}-overlapping-circle-rejected`);
   }else await waitSketchRevision(before);
  }
  await page.locator("#sk-finish-toolbar").click();await cv.waitFor({state:"hidden"});
  const sketch=JSON.parse(await saveDocument()).features.at(-1).params.sketch;
  assert.equal(Object.values(sketch.entities).filter(e=>e.type==="line").length,3);
  assert.equal(sketch.constraints.filter(c=>c.type==="point_on").length,1);
  return sketch;
 }
 async function drawingCases(editOnly){
  const drawing={};
  for(const test of JSON.parse(await fs.readFile(new URL("./drawing.json",import.meta.url),"utf8"))){
   if(editOnly&&test.stage!=="D")continue;
   const name=test.tool,id=test.id||name,prefix=`${test.stage||"B"}-${id}`;
   await documentMenu("new");await volume(0);await startSketch();
   const setup=test.line?[{tool:"line",points:test.line}]:test.setup||[];
   for(const shape of setup){
    await activateTool(shape.tool);
    if(shape.construction)await page.locator("#construction").check();
    const before=await page.locator("#sk-info").getAttribute("data-revision");
    for(const point of shape.points)await page.mouse.click(...await pixel(...point));
    if(shape.enter)await page.keyboard.press("Enter");
    await waitSketchRevision(before);
    if(await offer.isVisible())await offer.press("Escape");
    if(shape.construction)await page.locator("#construction").uncheck();
   }
   if(test.select){
    await activateTool("select");
    for(const point of test.select)await page.mouse.click(...await pixel(...point));
   }
   let project=pixel;
   if(test.tiltedSplineFinish){
    await cubeFaces("top");
    const projected=await tiltSketchHorizontally();
    project=async(...point)=>(await projected(...point)).map(Math.round);
   }
   await activateTool(name);await capture(`${prefix}-ready`);
   const revision=await page.locator("#sk-info").getAttribute("data-revision");
   if(test.invalidEllipseArc){
    for(const point of test.invalidEllipseArc)await page.mouse.click(...await pixel(...point));
    await page.waitForFunction(old=>document.querySelector("#errors").textContent.includes("Ellipse arc ends must differ")||
     document.querySelector("#sk-info").dataset.revision!==old,revision);
    assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision,`${id}: coincident directions cannot create a curve`);
    assert(!(await offer.isVisible()));
    await capture(`${prefix}-reject-coincident-rays`);
   }
   if(test.invalidTangent){
    const [interior,start,straight]=test.invalidTangent;
    await page.mouse.click(...await pixel(...interior));
    await page.waitForFunction(()=>document.querySelector("#errors").textContent==="Выберите конец существующей кривой");
    await capture(`${prefix}-reject-interior`);
    await page.mouse.click(...await pixel(...start));
    assert(await page.locator("#errors").isHidden(),`${id}: a valid source clears the warning`);
    await page.mouse.click(...await pixel(...straight));
    await page.waitForFunction(()=>document.querySelector("#errors").textContent.includes("The end is straight on from the start"));
    await capture(`${prefix}-reject-straight-end`);
    assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
    assert(!(await offer.isVisible()));
   }
   if(test.invalidConic){
    for(const point of test.invalidConic)await page.mouse.click(...await pixel(...point));
    await capture(`${prefix}-reject-coincident-ends`);
    assert(!(await page.locator("#sk-op-prompt").isVisible()),`${id}: coincident ends must not open the rho field`);
    assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
   }
   const selection=[];
   async function selectionCount(){
    return Number((await page.locator("#sk-info").textContent()).match(/выбрано: (\d+)/)[1]);
   }
   for(const [index,[point,expected]] of (test.selection||[]).entries()){
    await page.mouse.click(...await pixel(...point));
    await capture(`${prefix}-selection-${index+1}`);
    selection.push(await selectionCount());
    assert.equal(selection.at(-1),expected,`${name} selection step ${index+1}`);
   }
   const boxCounts=[];
   for(const [index,box] of (test.boxes||[]).entries()){
    const [start,end]=await Promise.all(box.points.map(point=>pixel(...point)));
    if(box.shiftStart)await page.keyboard.down("Shift");
    await page.mouse.move(...start);await page.mouse.down();await page.mouse.move(...end,{steps:4});
    await capture(`${prefix}-preview-${index+1}`);
    if(box.shiftStart&&!box.shiftEnd)await page.keyboard.up("Shift");
    await page.mouse.up();
    if(box.shiftEnd)await page.keyboard.up("Shift");
    await capture(`${prefix}-selected-${index+1}`);
    boxCounts.push(await selectionCount());
    assert.equal(boxCounts.at(-1),box.selected,`${name} box ${index+1}`);
   }
   if(test.drag){
    await page.mouse.move(...await pixel(...test.drag[0]));await page.mouse.down();
    const before=await cv.getAttribute("data-drag-preview");
    await page.mouse.move(...await pixel(...test.drag[1]),{steps:4});
    await page.waitForFunction(r=>document.querySelector("#sketch-canvas").getAttribute("data-drag-preview")!==r,before);
    await capture(`${prefix}-drag-preview`);await page.mouse.up();
    await waitSketchRevision(revision);
    assert.equal(await selectionCount(),selection.at(-1));
   }
   if(test.drawDrag){
    if(test.drawStart)await page.mouse.click(...await pixel(...test.drawStart));
    const [start,end]=await Promise.all(test.points.map(point=>pixel(...point)));
    await page.mouse.move(...start);await page.mouse.down();
    await page.mouse.move(...end,{steps:4});
    if(!test.drawStart)assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
    await capture(`${prefix}-draw-preview`);
    await page.mouse.up();
    const expected=Number(revision||0)+1;
    await page.waitForFunction(count=>Number(document.querySelector("#sk-info").dataset.revision)===count,expected);
    await offer.waitFor({state:"visible"});
   }else{
    for(const [index,point] of test.points.entries()){
     const step=String(index+1).padStart(2,"0"),position=await project(...point);
     if(index===test.points.length-1){
      for(const waypoint of test.movesBeforeLast||[])await page.mouse.move(...await pixel(...waypoint));
     }
     if(test.liveLength&&index===1){
      const measured=await hoverLength(position);
      assert(Math.abs(measured-test.liveLength)<.2,`${id}: expected ${test.liveLength}, got ${measured}`);
      assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
     }else await page.mouse.move(...position);
     await page.waitForTimeout(180);await capture(`${prefix}-${step}-move`);
     if(test.ellipseArcGuide?.[index+1]){
      const locations=await Promise.all(test.ellipseArcGuide[index+1].map(point=>pixel(...point)));
      const visible=await cv.evaluate((canvas,locations)=>{
       const bounds=canvas.getBoundingClientRect(),ctx=canvas.getContext("2d");
       return locations.every(([x,y])=>{
        const px=Math.round((x-bounds.x)*canvas.width/bounds.width);
        const py=Math.round((y-bounds.y)*canvas.height/bounds.height);
        const pixels=ctx.getImageData(px-5,py-5,11,11).data;
        return pixels.some((channel,i)=>i%4===0&&channel<145&&pixels[i+2]>180&&pixels[i+2]>channel+65&&pixels[i+3]>175);
       });
      },locations);
      assert(visible,`${id}: full ellipse guide is visible at step ${step}`);
      assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
     }
     if(name==="conic"&&index===2){
      const [start,end,shoulder]=test.points;
      const towards=(p,q,t)=>p.map((v,i)=>v+(q[i]-v)*t);
      const samples=[towards(start,shoulder,.65),towards(end,shoulder,.65),towards(start,end,.5)];
      const locations=await Promise.all(samples.map(point=>pixel(...point)));
      const guide=await cv.evaluate((canvas,locations)=>{
       const bounds=canvas.getBoundingClientRect(),ctx=canvas.getContext("2d");
       return locations.map(([x,y])=>{
        const px=Math.round((x-bounds.x)*canvas.width/bounds.width);
        const py=Math.round((y-bounds.y)*canvas.height/bounds.height);
        const pixels=ctx.getImageData(px-5,py-5,11,11).data;
        return pixels.some((channel,i)=>i%4===0&&Math.abs(channel-164)<=5&&
         Math.abs(pixels[i+1]-172)<=5&&Math.abs(pixels[i+2]-184)<=5&&pixels[i+3]>35);
       });
      },locations);
      assert.deepEqual(guide,[true,true,false],`${id}: tangent guides join the shoulder to both ends`);
      assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
     }
     if(test.tiltedSplineFinish)await page.keyboard.down("Shift");
     await page.mouse.click(...position);
     if(test.invalidEllipseArc&&index===0)
      assert(await page.locator("#errors").isHidden(),`${id}: choosing a new center clears the warning`);
     if(test.invalidTangent&&index===0)
      assert(await page.locator("#errors").isHidden(),`${id}: a new attempt clears the previous endpoint error`);
     if(test.tiltedSplineFinish)await page.keyboard.up("Shift");
     await page.waitForTimeout(180);await capture(`${prefix}-${step}-click`);
    }
   }
   if(test.tiltedSplineFinish){
    const [index,offset]=test.tiltedSplineFinish,[x,y]=await project(...test.points[index]);
    await page.mouse.move(x+offset,y);await capture(`${prefix}-finish-move`);
    await page.keyboard.down("Shift");
    await page.mouse.click(x+offset,y);
    await page.keyboard.up("Shift");
   }
   if(test.webParameter){
    await page.locator("#sk-op-value").fill(test.webParameter);await page.locator("#sk-op-value").press("Enter");
   }
   if(name==="polygon"||name==="polygon_out"){
    const sides=page.locator("#sk-sides");await sides.waitFor({state:"visible"});
    assert(await sides.evaluate(input=>input===document.activeElement));
    await capture(`${prefix}-parameters`);
    await sides.fill(test.qtParameter);await sides.press("Enter");
   }
   if(test.text){
    await page.locator("#sk-op-font").selectOption(test.font);
    await page.locator("#sk-op-text").fill(test.text);
    if(test.textStyle){
     for(const [key,value] of Object.entries(test.textStyle)){
      const input=page.locator("#sk-op-"+key);
      if(typeof value==="boolean")await input.setChecked(value);
      else await input.fill(String(value));
     }
    }
    const stage=`${prefix}-parameters`;
    const form=page.locator("#sk-op-prompt");
    const modal=page.locator("#sk-text-modal:modal");
    await modal.waitFor();
    const toolbar=await page.locator("#sketch-tools").boundingBox();
    await page.mouse.click(toolbar.x+toolbar.width/2,toolbar.y+toolbar.height/2);
    assert(await modal.isVisible());
    const [dialog,canvas,text,font,size,bold,italic,cancel,apply]=await Promise.all(
     [form,cv,...["text","font","size","bold","italic","cancel","apply"].map(id=>page.locator("#sk-op-"+id))].map(el=>el.boundingBox()));
    assert.equal(dialog.width,438);
    assert(Math.abs(dialog.x+dialog.width/2-canvas.x-canvas.width/2)<2);
    assert.equal(text.x,font.x);assert.equal(font.x,size.x);
    assert.equal(bold.y,italic.y);
    assert(cancel.x+cancel.width<=apply.x&&dialog.x+dialog.width-apply.x-apply.width<16);
    await page.waitForFunction(()=>!document.querySelector("#sk-op-apply").disabled);
    await form.screenshot({path:path.join(output,stage+"-web.png")});actions.push(stage);
    if(test.textStyle)await page.locator("#sk-op-text").press("Enter");
    else await page.locator("#sk-op-apply").click();
   }
   for(const [key,value] of test.parameters||[]){
    const input=page.locator("#sk-op-"+key);
    await input.waitFor({state:"visible"});
    assert.equal(await page.locator("#sk-op-fields input:visible").count(),1,`${name} ${key}`);
    assert(await input.evaluate(el=>el===document.activeElement));
    await capture(`${prefix}-parameter-${key}`);
    await input.fill(value);
    await page.waitForFunction(()=>!document.querySelector("#sk-op-apply").disabled);
    await capture(`${prefix}-preview-${key}`);
    await input.press("Enter");
   }
   if(test.enter)await page.keyboard.press("Enter");
   if(test.escape)await page.keyboard.press("Escape");
   if(test.boxes)assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),revision);
   else await waitSketchRevision(revision);
   if(test.rect3Offers){
    for(const [index,label] of ["Длина","Ширина"].entries()){
     await offer.waitFor({state:"visible"});
     await page.waitForFunction(label=>document.querySelector("#sk-offer-label").textContent.startsWith(label),label);
     await capture(`${prefix}-offer-${index+1}`);
     const before=await page.locator("#sk-info").getAttribute("data-revision");
     await offer.press("Enter");await waitSketchRevision(before);
    }
    await offer.waitFor({state:"hidden"});
   }
   if(await offer.isVisible()){await capture(`${prefix}-offer`);await offer.press("Escape");}
   if(test.editPoint){
    const {index,target}=test.editPoint;
    await activateTool("select");
    const previous=await cv.getAttribute("data-drag-preview");
    const original=await page.locator("#sk-info").getAttribute("data-revision");
    await page.mouse.move(...await pixel(...test.points[index]));await page.mouse.down();
    await page.mouse.move(...await pixel(...target),{steps:6});
    await page.waitForFunction(value=>document.querySelector("#sketch-canvas").getAttribute("data-drag-preview")!==value,previous);
    const guide=[];
    for(const delta of [0,.25,.5,.75])guide.push(await viewportPixel(-15+delta,-3+delta));
    assert(guide.some(([red,,blue])=>red<215&&blue-red<50),`Missing dashed spline guide: ${JSON.stringify(guide)}`);
    await capture(`${prefix}-control-preview`);
    await page.mouse.up();await waitSketchRevision(original);
    for(const action of ["undo","redo"]){
     const before=await page.locator("#sk-info").getAttribute("data-revision");
     await page.locator("#sk-"+action).click();await waitSketchRevision(before);
    }
   }
   if(test.textEdit){
    const edit=test.textEdit,at=await pixel(...edit.point),field=page.locator("#sk-op-text");
    await activateTool("select");await page.mouse.dblclick(...at);
    assert.equal(await field.inputValue(),test.text);
    await field.fill(edit.text);
    for(const [key,value] of Object.entries(edit.textStyle)){
     const input=page.locator("#sk-op-"+key);
     if(typeof value==="boolean")await input.setChecked(value);else await input.fill(String(value));
    }
    await page.waitForFunction(()=>!document.querySelector("#sk-op-apply").disabled);
    const stage=`${prefix}-edit-parameters`;
    await page.locator("#sk-op-prompt").screenshot({path:path.join(output,stage+"-web.png")});actions.push(stage);
    let before=await page.locator("#sk-info").getAttribute("data-revision");
    await field.press("Enter");await waitSketchRevision(before);
    before=await page.locator("#sk-info").getAttribute("data-revision");
    await page.locator("#sk-undo").click();await waitSketchRevision(before);
    await page.mouse.dblclick(...at);assert.equal(await field.inputValue(),test.text);await field.press("Escape");
    before=await page.locator("#sk-info").getAttribute("data-revision");
    await page.locator("#sk-redo").click();await waitSketchRevision(before);
   }
   await capture(`${prefix}-result`);
   await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
   const saved=JSON.parse(await saveDocument());
   const sketch=saved.features.find(feature=>feature.type==="sketch").params.sketch;
   const types=Object.values(sketch.entities).map(entity=>entity.type);
   assert(types.includes(test.type),`${name}: ${types}`);
   if(test.count)assert.equal(types.filter(type=>type===test.type).length,test.count,name);
   if(test.alignedExisting){
    const entities=Object.values(sketch.entities),line=entities.find(entity=>entity.type==="line");
    const points=entities.filter(entity=>entity.type==="point").map(entity=>entity.p);
    assert.equal(points.length,2,id);
    assert.equal(line.p2,points[1],id);
    if(name==="rect3")assert.equal(line.p1,points[0],id);
    else assert(sketch.constraints.some(c=>c.type==="midpoint"&&c.refs[0]===points[0]),id);
    assert(!sketch.constraints.some(c=>["horizontal","vertical"].includes(c.type)),`${id}: existing points must stay free to rotate`);
   }
   if(test.inferredAxis){
    const edge=Object.keys(sketch.entities).find(id=>sketch.entities[id].type==="line");
    const axes=sketch.constraints.filter(c=>["horizontal","vertical"].includes(c.type));
    assert.deepEqual(axes.map(c=>[c.type,c.refs]),[[test.inferredAxis,[edge]]],id);
   }
   if(test.text){
    const expected=test.textEdit||test;
    const entity=Object.values(sketch.entities).find(entity=>entity.text===expected.text);
    assert(entity);
    for(const [key,value] of Object.entries(expected.textStyle||{}))assert.equal(entity[key],value);
    if(test.textEdit)drawing[id]={text_settings:Object.fromEntries(["text","size","angle","bold","italic"].map(key=>[key,entity[key]]))};
   }
   if(Object.hasOwn(test,"closed"))assert(Object.values(sketch.entities).some(entity=>entity.type==="spline"&&entity.closed===test.closed));
   if(test.poles)assert(Object.values(sketch.entities).some(entity=>entity.type==="spline"&&entity.poles));
   if(test.tangentSource){
    const entities=Object.values(sketch.entities);
    const source=entities.find(entity=>entity.type===test.tangentSource);
    const arc=entities.find(entity=>entity.type==="arc");
    const ends=source.type==="spline"?[source.pts[0],source.pts.at(-1)]:[source.p1,source.p2];
    assert(ends.some(point=>[arc.p1,arc.p2].includes(point)),`${id}: tangent arc shares a source endpoint`);
   }
   if(Object.hasOwn(test,"arcSweep")){
    const arc=Object.values(sketch.entities).find(entity=>entity.type==="arc");
    const [cx,cy]=sketch.points[arc.c];
    const [start,end]=[arc.p1,arc.p2].map(pid=>Math.atan2(sketch.points[pid][1]-cy,sketch.points[pid][0]-cx));
    let angle=end-start;
    while(angle<=1e-9)angle+=2*Math.PI;
    const sweep=angle*180/Math.PI;
    assert(Math.abs(sweep-test.arcSweep)<2,`${id}: sweep ${sweep}`);
    if(test.sharedEnd){
     const point=Object.values(sketch.entities).find(entity=>entity.type==="point");
     assert([arc.p1,arc.p2].includes(point.p),`${id}: expected the existing point ID at an arc end`);
     if(test.arcSweep===360)assert.equal(arc.p1,arc.p2,`${id}: both ends share the point`);
    }
   }
   if(test.sharedSplinePoint){
    const entities=Object.values(sketch.entities);
    const spline=entities.find(entity=>entity.type==="spline"),point=entities.find(entity=>entity.type==="point");
    assert.equal(spline.pts.length,test.points.length,id);
    for(const [i,pid] of spline.pts.entries()){
     const [x,y]=sketch.points[pid],expected=test.points[i];
     assert(Math.hypot(x-expected[0],y-expected[1])<.3,id);
    }
    for(const index of test.sharedSplinePoint)assert.equal(spline.pts[index],point.p,id);
   }
   if(test.tiltedSplineFinish){
    const spline=Object.values(sketch.entities).find(entity=>entity.type==="spline");
    assert.equal(spline.pts.length,test.points.length,id);
   }
   if(test.rect3Offers){
    const dimensions=sketch.constraints.filter(c=>c.type==="distance");
    assert.equal(dimensions.length,2,id);
    const signedOffset=(dimension,neighbour)=>{
     const edge=sketch.entities[dimension.refs[0]],other=sketch.entities[neighbour.refs[0]];
     const ends=[edge.p1,edge.p2],adjacent=ends.includes(other.p1)?other.p2:other.p1;
     const shared=ends.includes(other.p1)?other.p1:other.p2;
     const [a,b]=ends.map(key=>sketch.points[key]);
     const delta=sketch.points[adjacent].map((value,i)=>value-sketch.points[shared][i]);
     return delta.reduce((n,value,i)=>n+value*(dimension.pos[i]-(a[i]+b[i])/2),0)/Math.hypot(...delta);
    };
    const [length,width]=dimensions;
    const {scale}=JSON.parse(await cv.getAttribute("data-transform"));
    assert(Math.abs(signedOffset(length,width)*scale+14)<1,`${id}: length annotation sits outside the rectangle`);
    assert(Math.abs(signedOffset(width,length)*scale+28)<1,`${id}: width annotation sits outside the rectangle`);
   }
   if(test.editPoint){
    const spline=Object.values(sketch.entities).find(entity=>entity.type==="spline");
    const pt=sketch.points[spline.pts[test.editPoint.index]],target=test.editPoint.target;
    assert(Math.hypot(pt[0]-target[0],pt[1]-target[1])<.3,pt);
   }
   drawing[id]={...drawing[id],types,constraints:sketch.constraints.map(c=>c.type)};
   if(test.stage==="D"||test.poles||test.sharedSplinePoint||test.drawDrag||test.alignedExisting||Object.hasOwn(test,"arcSweep")||["arc_tan","rect3","ellipse_arc"].includes(name))drawing[id].sketch=sketch;
   if(test.selection)drawing[id].selection=selection;
   if(boxCounts.length)drawing[id].box_counts=boxCounts;
  }
  return drawing;
 }
 await page.goto(process.env.CAD_URL||"http://127.0.0.1:18086");
 await page.waitForFunction(()=>document.body.dataset.ready==="true",{},{timeout:240000});
 await page.locator("#launch-cad").click();
 await capture("A-00-launch");
 await documentMenu("new");
 await page.waitForFunction(()=>document.body.dataset.status==="Готово");
 await capture("A-01-document");
 if(process.argv.includes("--drawing-only")){
  const drawing=await drawingCases(false);
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,drawing},null,2));
 }else if(process.argv.includes("--face-repair-only")){
  const face_repair=await faceReferenceRepair();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,face_repair},null,2));
 }else if(process.argv.includes("--blend-faces-only")){
  const blend_faces=await blendFaces(),chamfer_modes=await chamferModes(),blend_preview_edges=await blendPreviewEdges();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,blend_faces,chamfer_modes,blend_preview_edges},null,2));
 }else if(process.argv.includes("--folders-only")||process.argv.includes("--reorder-only")){
  const folders=await folderCases();
  const reorder=process.argv.includes("--reorder-only")?await reorderCases():null;
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,folders,...(reorder?{reorder}:{})},null,2));
 }else if(process.argv.includes("--navigation-only")){
  await modelOriginAxes();
  const cube_turns=await cubeTurns(),sloped_face_sketch=await slopedFaceSketch(),sketch_orbit=await orbitInSketch(),tilted_sketch_picking=await tiltedSketchPicking(),tilted_sketch_snapping=await tiltedSketchSnapping(),snap_settings=await snapSettingsCases();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,cube_turns,sloped_face_sketch,sketch_orbit,tilted_sketch_picking,tilted_sketch_snapping,snap_settings},null,2));
 }else if(process.argv.includes("--toolbar-only")){
  const toolbars=await toolbarCases();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,toolbars},null,2));
 }else if(process.argv.includes("--projects-only")){
  const plate=await mountingPlate();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,plate},null,2));
 }else if(process.argv.includes("--dimensions-only")){
  const variables=await variableCases(),manual_constraints=await manualConstraints();
  const manual_dimensions=await dimensionCases(),model_edge_dimension=await modelEdgeDimension(),ellipse_radius=await ellipseRadius(),ellipse_arc_radius=await ellipseRadius(true);
  const raised_model_edge_dimension=await modelEdgeDimension(true),raised_rim_dimension=await raisedRimDimension(),edge_on_rim_dimension=await raisedRimDimension(true),adjacent_model_edges=await adjacentModelEdges(),coincident_model_edges=await coincidentModelEdges(),angle_placement=await anglePlacementCases();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,variables,manual_constraints,manual_dimensions,model_edge_dimension,raised_model_edge_dimension,raised_rim_dimension,edge_on_rim_dimension,adjacent_model_edges,coincident_model_edges,ellipse_radius,ellipse_arc_radius,angle_placement},null,2));
 }else if(process.argv.includes("--solids-only")){
  const revolve=await revolveCases(),extrude_targets={...await extrudeTargets(),...await extrudeScope()},open_profile=await openProfileCases();
  const open_revolve=await openProfileCases("revolve"),revolve_references={...await revolveReferences(),edge_axis_mm3:await revolveEdgeAxis()};
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,revolve,extrude_targets,open_profile,open_revolve,revolve_references},null,2));
 }else if(process.argv.includes("--history-only")){
  const history=await historyCases();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,history},null,2));
 }else if(process.argv.includes("--edit-only")){
  const drawing=await drawingCases(true),slot_model_guide=await slotModelGuide(),overlapping_sketch_curves=await overlappingSketchCurves(),click_away=await clickAway(),offset_rejection=await offsetRejection(),trim_text=await trimOverlappingText();
  const trim_line_beside_text=await trimOverlappingText("F2",[16.57,2],"t5");
  const arc_model_snaps=await arcModelSnaps(),center_arc_preview=await centerArcPreview();
  const text_engrave=await textEngrave(),spline_model_guide=await splineModelGuide(),hexagons=await hexagonCases(),conic_expression=await conicExpression(),midline_model=await midlineModel();
  await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,drawing,slot_model_guide,overlapping_sketch_curves,click_away,offset_rejection,trim_text,trim_line_beside_text,arc_model_snaps,center_arc_preview,text_engrave,spline_model_guide,hexagons,conic_expression,midline_model},null,2));
 }else await auditAll();

 async function auditAll(){
 const toolbars=await toolbarCases();
 await modelOriginAxes();
 const cube_turns=await cubeTurns(),sloped_face_sketch=await slopedFaceSketch(),sketch_orbit=await orbitInSketch(),tilted_sketch_picking=await tiltedSketchPicking(),tilted_sketch_snapping=await tiltedSketchSnapping(),snap_settings=await snapSettingsCases();
 await page.mouse.move(640,420);await page.mouse.down({button:"middle"});
 await page.mouse.move(825,430,{steps:6});await page.mouse.up({button:"middle"});
 await page.waitForFunction(()=>Math.hypot(...JSON.parse(document.body.dataset.camera).target)>1e-6);
 await documentMenu("new");await volume(0);
 await documentMenu("view-iso");
 await cubeFaces("front","right","top");
 assert.deepEqual(JSON.parse(await page.locator("body").getAttribute("data-camera")).target,[0,0,0]);
 assert.equal(await page.locator("#view-cube .cube-face").count(),6);
 assert.equal(await page.locator("#view-cube .cube-edge").count(),12);
 assert.equal(await page.locator("#view-cube .cube-corner").count(),8);
 await page.locator('#view-cube [data-cube-face="top"]').click();await cubeFaces("top");
 await capture("A-05-cube-top");
 const scene=await page.locator("#view > canvas").first().boundingBox();
 const pivot=[scene.x+.6*scene.width,scene.y+.5*scene.height];
 await page.mouse.move(...pivot);await page.mouse.down({button:"right"});
 await page.mouse.move(pivot[0]+160,pivot[1]-100,{steps:7});await page.mouse.up({button:"right"});
 await page.waitForFunction(()=>document.querySelectorAll("#view-cube [data-cube-face]:not([hidden])").length>1);
 await capture("A-06-cube-orbit");
 await documentMenu("view-iso");await cubeFaces("front","right","top");
 await clickCubeFacet("edge",2);await capture("A-07-cube-edge");
 await clickCubeFacet("corner",3);await capture("A-08-cube-corner");
 await documentMenu("view-iso");
 const planeDialog=page.locator("#sketch-plane-dialog"),sketchButton=page.locator("#sketch");
 await sketchButton.click();
 await planeDialog.waitFor({state:"visible"});
 assert(!(await cv.isVisible()));
 const planes=page.locator("[data-plane] img");
 assert.deepEqual(await planes.evaluateAll(images=>images.map(img=>img.getAttribute("src"))),
  ["icons/plane_top.png","icons/plane_front.png","icons/plane_right.png"]);
 assert(await planes.evaluateAll(images=>images.every(img=>img.complete&&img.naturalWidth>0)));
 await capture("A-sketch-choose-plane");
 const planeCanvas=page.locator("#view > canvas").first(),plain=await planeCanvas.screenshot();
 for(const name of ["Top","Front","Right"]){
  const row=page.locator(`[data-plane="${name}"]`);
  await row.hover();
  assert(await row.evaluate(b=>b.classList.contains("plane-hover")));
  assert(!plain.equals(await planeCanvas.screenshot()),"Missing plane highlight for "+name);
 }
 await page.keyboard.press("Escape");
 await planeDialog.waitFor({state:"hidden"});
 assert.equal(await page.locator(".plane-hover").count(),0);
 assert.equal(await page.locator("#features button").count(),0);
 await sketchButton.click();
 await page.locator('[data-plane="Front"]').click();
 await cv.waitFor({state:"visible"});await cubeFaces("front");
 await capture("A-sketch-plane-from-tree");
 await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});
 await documentMenu("view-top");await cubeFaces("top");
 await sketchButton.click();
 await planeDialog.waitFor({state:"visible"});
 const planeView=await planeCanvas.boundingBox();
 const planePoint=[planeView.x+planeView.width/2+60,planeView.y+planeView.height/2+55];
 const canvas=page.locator("#view > canvas").first(),unhovered=await canvas.screenshot();
 async function movePlanePointer(x,y,expected){
  await canvas.hover({position:{x:x-planeView.x,y:y-planeView.y}});
  await page.waitForFunction(plane=>(document.querySelector(".plane-hover")?.dataset.plane??null)===plane,expected);
  return canvas.screenshot();
 }
 assert(!unhovered.equals(await movePlanePointer(...planePoint,"Top")));
 assert.equal(await page.locator(".plane-hover").getAttribute("data-plane"),"Top");
 assert(unhovered.equals(await movePlanePointer(planeView.x+planeView.width-40,planeView.y+planeView.height-40,null)));
 assert.equal(await page.locator(".plane-hover").count(),0);
 await page.mouse.click(...planePoint);
 await cv.waitFor({state:"visible"});
 assert.equal(await page.locator("#sk-plane").textContent(),"Top");
 await capture("A-sketch-plane-from-viewport");
 await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});
 await documentMenu("view-iso");
 await startSketch();
 await cubeFaces("top");
 assert(await page.locator('#view-cube [data-cube-face="top"]').isEnabled());
 await capture("A-02-sketch");
 for(const [button,stage] of [["sk-finish","A-03-finish-empty"],["sk-cancel","A-04-cancel-sketch"]]){
  await page.locator("#"+button).click();await cv.waitFor({state:"hidden"});
  assert.equal(await page.locator("#features button").count(),0);
  assert(await page.locator("#undo").isDisabled());
  await capture(stage);
  if(button==="sk-finish")await startSketch();
 }
 for(const plane of ["Front","Right"]){
  await startSketch(plane);
  await cubeFaces(plane.toLowerCase());
  assert(await page.locator('[data-tool-current="line"].active').isVisible());
  assert(!(await page.locator("#construction").isChecked()),plane);
  await capture(`A-${plane.toLowerCase()}-sketch`);
  if(plane==="Front"){
   await page.locator("#construction").check();
   assert(await page.locator("#construction").isChecked());
  }
  await page.locator("#sk-cancel").click();await cv.waitFor({state:"hidden"});
  await cubeFaces(plane.toLowerCase());
  assert.equal(await page.locator("#features button").count(),0);
 }
 await startSketch();
 const viewport=JSON.parse(await cv.getAttribute("data-transform"));
 const background=await viewportPixel(25.5,28.5);
 assert(background.every(channel=>channel>=230),`Sketch background RGB ${background}`);
 const scaleBar=page.locator("#scale-bar");
 assert.equal(await scaleBar.locator("b").textContent(),"10 мм");
 assert(Math.abs((await scaleBar.locator("span").boundingBox()).width-10*viewport.scale)<1);
 await activateTool("rect");
 await capture("B-01-rectangle-ready");
 await page.mouse.click(...await pixel(-16,-10));
 await page.mouse.move(...await pixel(14,10));
 const preview=await viewportPixel(0,10);
 assert(preview[2]>200&&preview[0]<100,`Rectangle preview RGB ${preview}`);
 await capture("B-02-rectangle-preview");
 await page.mouse.click(...await pixel(14,10));
 await offer.waitFor({state:"visible"});
 async function checkOffer(x,y,dx,dy){
  const point=await pixel(x,y),box=await offer.boundingBox();
  assert(Math.abs(box.x+box.width/2-point[0]-dx)<2,`Inline field x (${box.x}, ${point[0]})`);
  assert(Math.abs(box.y+box.height/2-point[1]-dy)<2,`Inline field y (${box.y}, ${point[1]})`);
  assert(await offer.evaluate(input=>input===document.activeElement && input.selectionEnd-input.selectionStart===input.value.length));
 }
 await checkOffer(-1,10,0,-14);
 await capture("B-03-rectangle-width");
 const dims=[];
 for(const [value,stage] of [["30","B-04-rectangle-height"],["20","B-05-rectangle-dimensioned"]]){
  await offer.fill(value);await offer.press("Enter");
  await page.waitForFunction(n=>document.querySelectorAll('#sk-constraints [data-constraint-type="distance"]').length===n
   && document.body.dataset.status==="Готово",dims.length+1);
  if(!dims.length)await checkOffer(14,0,28,0);
  await capture(stage);
  dims.push(Number(value));
 }
 const constraints=await page.locator("#sk-constraints [data-constraint-type]").evaluateAll(rows=>rows.map(r=>r.dataset.constraintType));
 const badges=page.locator("#constraint-overlay .constraint-badge");
 assert.equal(await badges.count(),4);
 assert.equal(await page.locator("#dimension-overlay .dimension-label").count(),2);
 await activateTool("select");
 await capture("C-01-constraints");
 const label=page.locator("#dimension-overlay").getByRole("button",{name:"30",exact:true});
 const labelBefore=await label.boundingBox();
 const [lx,ly]=[labelBefore.x+labelBefore.width/2,labelBefore.y+labelBefore.height/2];
 await page.mouse.move(lx,ly);await page.mouse.down();await page.mouse.move(lx+20,ly-25,{steps:4});await page.mouse.up();
 await page.waitForFunction(x=>Math.abs([...document.querySelectorAll(".dimension-label")].find(n=>n.textContent==="30").getBoundingClientRect().x-x)>15,labelBefore.x);
 await capture("C-02-dimension-moved");
 await page.locator("#sk-undo").click();
 await page.waitForFunction(x=>Math.abs([...document.querySelectorAll(".dimension-label")].find(n=>n.textContent==="30").getBoundingClientRect().x-x)<1,labelBefore.x);
 await capture("C-03-dimension-undo");
 await label.click();
 assert.equal(await label.getAttribute("aria-pressed"),"true");
 assert.equal(await page.locator("#dimension-overlay input").count(),0);
 await page.keyboard.press("Delete");
 await label.waitFor({state:"detached"});
 await capture("C-dimension-deleted-from-label");
 await page.locator("#sk-undo").click();
 await label.waitFor({state:"visible"});
 await badges.first().click();
 assert.equal(await badges.first().getAttribute("aria-pressed"),"true");
 await page.keyboard.press("Delete");await badges.nth(3).waitFor({state:"detached"});
 await capture("C-04-constraint-removed");
 await page.locator("#sk-undo").click();await badges.nth(3).waitFor({state:"visible"});
 await capture("C-05-constraint-restored");
 await page.locator("#sk-finish").click();await cv.waitFor({state:"hidden"});
 await page.waitForFunction(scale=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  const ruler=document.querySelector("#scale-bar span").getBoundingClientRect();
  return Math.hypot(position[0]-target[0],position[1]-target[1])<.001
   && position[2]>target[2]&&Math.abs(ruler.width-10*scale)<1;
 },viewport.scale);
 const sketchCamera=JSON.parse(await page.locator("body").getAttribute("data-camera"));
 function viewDirection({position,target}){
  const offset=position.map((n,i)=>n-target[i]),length=Math.hypot(...offset);
  return offset.map(n=>n/length);
 }
 async function preservesSketchAngleAndScale(expectedTarget){
  const camera=JSON.parse(await page.locator("body").getAttribute("data-camera"));
  const expected=viewDirection(sketchCamera);
  assert(Math.hypot(...camera.target.map((value,i)=>value-expectedTarget[i]))<.01,
   "Unexpected orbit center: "+camera.target);
  assert(viewDirection(camera).every((n,i)=>Math.abs(n-expected[i])<1e-6));
  assert(Math.abs((await scaleBar.locator("span").boundingBox()).width-10*viewport.scale)<1);
 }
 await capture("F-01-sketch-committed");
 await page.locator("#extrude").click();
 const solidDialog=page.locator("#solid-dialog");await solidDialog.waitFor({state:"visible"});
 await checkInspector(solidDialog);
 const creation=solidDialog.getByRole("radiogroup",{name:"Тип тела"});
 const body=creation.getByRole("radio",{name:"Тело",exact:true});
 assert(await body.isChecked());
 await body.focus();
 await page.keyboard.press("ArrowRight");
 assert(await creation.getByRole("radio",{name:"Поверхность"}).isChecked());
 assert.equal(await page.locator("#solid-creation").inputValue(),"surface");
 await page.keyboard.press("ArrowLeft");
 assert(await body.isChecked());
 const resultMode=solidDialog.getByRole("radiogroup",{name:"Операция с телом"});
 const [creationBox,resultBox,profileBox]=await Promise.all(
  [creation,resultMode,page.locator("#solid-sketch-label")].map(el=>el.boundingBox()));
 assert(creationBox.y+creationBox.height<=resultBox.y && resultBox.y+resultBox.height<=profileBox.y);
 assert(!(await page.locator("#solid-faces-label").isVisible()));
 assert(!(await page.locator("#solid-pick-label").isVisible()));
 assert.equal(await page.locator("#solid-value").inputValue(),"25");
 assert.equal(await page.locator("#solid-regions input:checked").count(),0);
 assert.equal(await page.locator("body").getAttribute("data-preview-volume"),null);
 await capture("E-01-extrude-dialog");
 const model=await page.locator("#view > canvas").first().boundingBox();
 await page.mouse.click(model.x+model.width/2-44,model.y+model.height/2+38);
 const area=Number(await page.locator("#solid-regions input:checked").getAttribute("data-area"));
 await page.locator("#solid-value").fill("10");
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-6000)<.01);
 await capture("E-02-extrude-preview");
 await preservesSketchAngleAndScale(sketchCamera.target);
 await page.locator("#solid-apply").click();await volume(6000);
 await capture("E-03-extrude-committed");
 await preservesSketchAngleAndScale([-1,0,5]);
 for(const [control,expected,stage] of [["undo",0,"F-02-undo"],["redo",6000,"F-03-redo"]]){
  await page.locator("#"+control).click();await volume(expected);await capture(stage);
 }
 await page.locator("#features [data-feature]").first().dblclick();
 await cv.waitFor({state:"visible"});
 assert.equal(await page.locator("body").getAttribute("data-meshes"),"0","Only bodies above the sketch feature are displayed");
 await label.dblclick();
 const editDimension=page.locator("#dimension-overlay input");
 await editDimension.fill("36");
 await capture("F-04-early-sketch-dimension");
 const beforeEdit=await page.locator("#sk-info").getAttribute("data-revision");
 await editDimension.press("Enter");
 await waitSketchRevision(beforeEdit);
 await page.locator("#sk-finish").click();await volume(7200);
 const rebuilt=Number(await page.locator("body").getAttribute("data-volume"));
 await capture("F-05-early-sketch-rebuilt");
 assert(Math.abs(area-600)<1e-4);
 const drawing=await drawingCases(false),slot_model_guide=await slotModelGuide(),overlapping_sketch_curves=await overlappingSketchCurves(),click_away=await clickAway(),offset_rejection=await offsetRejection(),trim_text=await trimOverlappingText();
 const trim_line_beside_text=await trimOverlappingText("F2",[16.57,2],"t5");
 const arc_model_snaps=await arcModelSnaps(),center_arc_preview=await centerArcPreview();
 const text_engrave=await textEngrave(),spline_model_guide=await splineModelGuide(),hexagons=await hexagonCases(),conic_expression=await conicExpression(),midline_model=await midlineModel();
 const projects={};
 if(process.env.CAD_EXAMPLES){
  const settings={bracket:{before:22426.812073,edited:23621.542165,operations:[["F3","fillet"],["F8","chamfer"],["F2","extrude",42,24948]]},
   hinge_parts:{before:28229.261008,edited:27990.342887,operations:[["F6","extrude",25,27990.342887]]}};
  for(const [name,{before,edited,operations}] of Object.entries(settings)){
   await openDocument(path.join(process.env.CAD_EXAMPLES,name+".fshape"));
   await volume(before);await capture(`G-${name}-opened`);
   for(const [id,tool,depth,previewVolume] of operations){
    await page.locator(`[data-feature="${id}"]`).dblclick();
    await page.locator("#solid-dialog").waitFor({state:"visible"});
    await page.waitForFunction(()=>document.body.dataset.previewVolume!==undefined);
    await capture(`G-${name}-${tool}-edit`);
    if(depth){
     await page.locator("#solid-value").fill(String(depth));
     await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,previewVolume);
     await page.locator("#solid-apply").click();await volume(edited);
    }else await page.locator("#solid-cancel").click();
   }
   const saved=await saveDocument(),after=Number(await page.locator("body").getAttribute("data-volume"));
   const qtFile=path.join(output,`${name}-qt.fshape`);
   await fs.writeFile(path.join(output,`${name}-web.fshape`),saved);
   await capture(`G-${name}-saved`);
   await openDocument(qtFile);await volume(after);
   const reexported=JSON.parse(await saveDocument()),fromQt=JSON.parse(await fs.readFile(qtFile));
   assert.deepEqual(reexported.features,fromQt.features);
   await capture(`G-${name}-from-qt`);
   projects[name]={before_mm3:before,after_mm3:after,parts:Number(await page.locator("body").getAttribute("data-meshes"))};
  }
 }
 const plate=process.env.CAD_EXAMPLES?await mountingPlate():null;
 const fillet_modes=plate?await filletModes():null;
 const blend_faces=await blendFaces(),chamfer_modes=await chamferModes(),blend_preview_edges=await blendPreviewEdges();
 const reference_repair=plate?await referenceRepair():null;
 const face_repair=await faceReferenceRepair();
 const history=process.env.CAD_EXAMPLES?await historyCases():{};
 const folders=process.env.CAD_EXAMPLES?await folderCases():null;
 const reorder=folders?await reorderCases():null;
 const revolve=await revolveCases();
 const extrude_targets={...await extrudeTargets(),...await extrudeScope()};
 const open_profile=await openProfileCases();
 const open_revolve=await openProfileCases("revolve");
 const revolve_references={...await revolveReferences(),edge_axis_mm3:await revolveEdgeAxis()};
 const variables=await variableCases(),manual_constraints=await manualConstraints(),manual_dimensions=await dimensionCases(),model_edge_dimension=await modelEdgeDimension(),ellipse_radius=await ellipseRadius(),ellipse_arc_radius=await ellipseRadius(true);
 const raised_model_edge_dimension=await modelEdgeDimension(true),raised_rim_dimension=await raisedRimDimension(),edge_on_rim_dimension=await raisedRimDimension(true),adjacent_model_edges=await adjacentModelEdges(),coincident_model_edges=await coincidentModelEdges(),angle_placement=await anglePlacementCases();
 await fs.writeFile(path.join(output,"browser.json"),JSON.stringify({actions,viewport,dimensions_mm:dims,area_mm2:area,
  volume_mm3:6000,rebuilt_mm3:rebuilt,constraints,background,preview,toolbars,cube_turns,sloped_face_sketch,sketch_orbit,tilted_sketch_picking,tilted_sketch_snapping,snap_settings,drawing,slot_model_guide,overlapping_sketch_curves,click_away,offset_rejection,trim_text,trim_line_beside_text,arc_model_snaps,center_arc_preview,text_engrave,spline_model_guide,hexagons,conic_expression,midline_model,projects,history,folders,reorder,revolve,extrude_targets,open_profile,open_revolve,revolve_references,blend_faces,chamfer_modes,blend_preview_edges,face_repair,variables,manual_constraints,manual_dimensions,model_edge_dimension,raised_model_edge_dimension,raised_rim_dimension,edge_on_rim_dimension,adjacent_model_edges,coincident_model_edges,ellipse_radius,ellipse_arc_radius,angle_placement,...(plate?{plate,fillet_modes,reference_repair}:{})},null,2));
 }
}catch(error){
 const page=browser.contexts()[0]?.pages()[0];
 if(page&&!page.isClosed())await page.screenshot({path:path.join(output,"failure-web.png")}).catch(()=>{});
 throw error;
}finally{
 await browser.close();
}
