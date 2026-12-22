import { chromium, firefox } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const engine=process.env.CAD_BROWSER||"chromium";
assert(["chromium","firefox"].includes(engine),"CAD_BROWSER must be chromium or firefox");
const browser=engine==="firefox"
 ?await firefox.launch({headless:false})
 :await chromium.launch({headless:true,args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
try {
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:1280,height:900}});
 const page=await context.newPage();
 page.on("console",msg=>console.log("browser",msg.type(),msg.text()));
 page.on("pageerror",err=>console.error("page",err));
 page.on("requestfailed",req=>console.error("request",req.url(),req.failure()));
 async function noError(){const err=await page.locator("#errors").textContent();assert.equal(err.trim(),"",err);}
 async function volume(v,tol=1){await page.waitForFunction(([v,tol])=>Math.abs(Number(document.body.dataset.volume)-v)<tol&&document.body.dataset.status==="Готово"||document.querySelector("#errors").textContent.trim().length>0,[v,tol],{timeout:30000}).catch(async e=>{throw Error("Expected volume "+v+"; got "+await page.locator("body").getAttribute("data-volume")+"; status "+await page.locator("#status").textContent()+"; "+await page.locator("#errors").textContent(),{cause:e});});await noError();assert(Math.abs(Number(await page.locator("body").getAttribute("data-volume"))-v)<tol);}
 async function ready(){await page.waitForFunction(()=>document.body.dataset.ready!==undefined,{},{timeout:240000});assert.equal(await page.locator("body").getAttribute("data-ready"),"true",await page.locator("#errors").textContent());}
 async function menuCommand(id){const button=page.locator("#"+id);if(!(await button.isVisible()))await button.locator("xpath=ancestor::details[1]/summary").click();await button.click();}
 async function createVariable(name,kind,expression){
  await menuCommand("variable");
  await page.locator("#variable-dialog").waitFor({state:"visible"});
  await page.locator("#variable-name").fill(name);
  await page.locator("#variable-type").selectOption(kind);
  await page.locator("#variable-expression").fill(expression);
  await page.locator("#variable-apply").click();
  await page.locator("#variable-dialog").waitFor({state:"hidden"});
  await page.locator("#features [data-feature]").filter({hasText:"#"+name+" ="}).waitFor();
 }
 async function pickDemoTopEdge(){
  await page.locator("#solid-dialog").waitFor({state:"visible"});
  assert.equal(await page.locator("#solid-edge-picks .solid-edge-choice").count(),0);
  await menuCommand("view-top");
  await page.waitForFunction(()=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   return Math.hypot(position[0]-target[0],position[1]-target[1])<.001&&position[2]>target[2];
  });
  const {target}=JSON.parse(await page.locator("body").getAttribute("data-camera"));
  const scene=await page.locator("#view > canvas").first().boundingBox(),ruler=page.locator("#scale-bar");
  const scale=(await ruler.locator("span").boundingBox()).width/parseFloat(await ruler.locator("b").textContent());
  await page.mouse.click(scene.x+scene.width/2+(40-target[0])*scale,scene.y+scene.height/2-(15-target[1])*scale);
  await page.locator("#solid-edge-picks .solid-edge-choice").waitFor();
 }
 async function save(){const pending=page.waitForEvent("download",{timeout:90000});await menuCommand("save");return fs.readFile(await (await pending).path());}
 async function open(data){
  await page.locator("#file").setInputFiles({name:"test.fshape",mimeType:"application/json",buffer:data});
  await page.waitForFunction(()=>document.querySelector("#file").files.length===0);
 }
 async function beginSketch(){
  await page.locator("#sketch").click();
  await page.locator("#sketch-plane-dialog:visible,#sketch-canvas:visible").waitFor({state:"visible"});
  if(await page.locator("#sketch-plane-dialog").isVisible())await page.locator('[data-plane="Top"]').click();
  await page.locator("#sketch-canvas").waitFor({state:"visible"});
 }
 async function sketchTool(name){
  const primary=page.locator(`[data-tool-current="${name}"]`);
  if(await primary.isVisible()){await primary.click();return;}
  const command=page.locator(`[data-tool="${name}"]`);
  if(!(await command.isVisible()))await command.locator("xpath=ancestor::details[1]/summary").click();
  await command.click();
 }
 async function extrudeSketch(){
  await page.locator('#features button:has(img[src="icons/sketch.png"])').last().click();
  await page.locator("#extrude").click();
 }
 await page.goto(process.env.CAD_URL||"http://localhost:8086");
 await ready();await page.locator("#launch-cad").click();await volume(0);
 assert(await page.locator("#main-tools").isVisible());assert(!(await page.locator("#sketch-tools").isVisible()));
 await page.waitForFunction(()=>[...document.querySelectorAll(".tool img,.brand img")].every(i=>i.complete&&i.naturalWidth>0));
 await page.screenshot({path:"webcad-model.png"});
 // Finishing an untouched new sketch must return to modeling without a feature or undo entry.
 for(const action of ["sk-finish","sk-cancel"]){
  await beginSketch();
  await page.locator("#"+action).click();
  await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  await page.locator("#main-tools").waitFor({state:"visible"});
  await noError();
  assert.equal(await page.locator("#features button").count(),0);
  assert(await page.locator("#undo").isDisabled());
 }
 console.log("PASS close empty sketch and cancel without changing document");
 await page.locator(".menu").filter({hasText:"Документ"}).locator("summary").first().click();await menuCommand("demo");await volume(12000);
 assert.equal(await page.locator("body").getAttribute("data-meshes"),"1");
 console.log("PASS native demo");
 // Check event-driven rendering and immediate camera response.
 const box=await page.locator("#view > canvas").first().boundingBox();
 const initial=await page.locator("body").getAttribute("data-camera");
 await page.mouse.move(box.x+box.width*.45,box.y+box.height*.55);
 await page.mouse.down({button:"middle"});await page.mouse.move(box.x+box.width*.45,box.y+box.height*.55+70,{steps:6});await page.mouse.up({button:"middle"});
 await page.waitForFunction(initial=>document.body.dataset.camera!==initial,initial);
 await page.waitForTimeout(150);
 const camera=await page.locator("body").getAttribute("data-camera"),renders=await page.locator("body").getAttribute("data-renders");
 await page.waitForTimeout(350);
 assert.equal(await page.locator("body").getAttribute("data-camera"),camera,"camera must not drift after release");
 assert.equal(await page.locator("body").getAttribute("data-renders"),renders,"idle rendering must stop");
 console.log("PASS immediate pan and idle rendering");
 await page.locator("#features button").filter({hasText:/extrude/i}).click();
 await page.locator("#depth").fill("20");await page.locator("#apply").click();
 await volume(24000);console.log("PASS existing feature edit");
 await page.locator("#undo").click();await volume(12000);
 await page.locator("#redo").click();await volume(24000);
 const saved=await save();assert.equal(JSON.parse(saved.toString()).format,"freeshape");
 await menuCommand("demo");await volume(12000);await open(saved);await volume(24000);
 console.log("PASS undo, redo and native file roundtrip");
 for(const ext of ["step","stl"]){
  const pending=page.waitForEvent("download",{timeout:90000});await menuCommand(ext);
  const data=await fs.readFile(await (await pending).path());assert(data.length>100,ext+" export too small");
  if(ext==="step")assert(data.toString("ascii",0,30).includes("ISO-10303-21"));
 }
 console.log("PASS STEP and STL");
 await menuCommand("new");await volume(0);
 await beginSketch();
 assert(await page.locator("#sketch-tools").isVisible());assert(!(await page.locator("#main-tools").isVisible()));assert(await page.locator(".tree-panel").isVisible());
 await page.screenshot({path:"webcad-sketch.png"});
 await sketchTool("rect");
 await page.waitForTimeout(150);
 const sk=await page.locator("#sketch-canvas").boundingBox(),unit=Math.min(sk.width,sk.height)/100;
 await page.mouse.click(sk.x+sk.width/2,sk.y+sk.height/2);
 await page.mouse.click(sk.x+sk.width/2+30*unit,sk.y+sk.height/2-20*unit);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("4 объектов")||document.querySelector("#errors").textContent.trim());
 await noError();
 assert(await page.locator("#sk-show-regions").isChecked());
 await page.locator("#sk-show-regions").uncheck();await page.locator("#sk-show-regions").check();
 // Select top edge midpoint, add a length, edit it, undo and redo.
 await sketchTool("select");
 await page.mouse.click(sk.x+sk.width/2+15*unit,sk.y+sk.height/2-20*unit);
 await page.locator("#sk-constraint-list summary").click();
 await page.locator("#sk-value").fill("30");
 await page.locator('[data-constraint="distance"]').click();
 await page.locator("#sk-constraints input").waitFor({state:"visible"});
 await noError();
 await page.locator("#dimension-overlay .dimension-label").waitFor({state:"visible"});
 await page.locator("#dimension-overlay .dimension-label").dblclick();
 await page.locator("#dimension-overlay .dimension-input").fill("40");
 await page.locator("#dimension-overlay .dimension-input").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="40"&&document.body.dataset.status==="Готово");
 await page.locator("#sk-undo").click();
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="30");
 console.log("PASS edit dimension in sketch viewport");
 await page.locator("#sk-constraints input").fill("40");
 await page.locator("#sk-constraints input").press("Tab");
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="40"&&document.body.dataset.status==="Готово");
 await noError();
 await page.locator("#sk-undo").click();
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="30");
 await page.locator("#sk-redo").click();
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="40");
 await page.locator("#sk-undo").click();
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="30");
 console.log("PASS editable sketch dimension and sketch undo/redo");
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});assert(await page.locator("#main-tools").isVisible());
 await page.locator("#extrude").click();await page.locator("#solid-value").fill("10");
 assert.equal(await page.locator("#solid-regions input:checked").count(),0);
 assert.equal(await page.locator("body").getAttribute("data-preview-volume"),null);
 assert.equal(await page.locator("#features button").count(),1);
 assert.equal(Number(await page.locator("body").getAttribute("data-volume")),0);
 assert.equal(await page.locator("body").getAttribute("data-regions"),"1");
 await menuCommand("view-top");await page.locator("#fit").click();
 const vp=await page.locator("#view > canvas").first().boundingBox();
 await page.mouse.click(vp.x+vp.width/2,vp.y+vp.height/2);
 await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>0);
 const pv=Number(await page.locator("body").getAttribute("data-preview-volume"));
 await page.keyboard.down("Shift");await page.mouse.click(vp.x+vp.width/2,vp.y+vp.height/2);await page.keyboard.up("Shift");
 assert(!(await page.locator("#solid-regions input").isChecked()));
 await page.waitForFunction(()=>document.body.dataset.previewVolume===undefined);
 await page.mouse.click(vp.x+vp.width/2,vp.y+vp.height/2);
 assert(await page.locator("#solid-regions input").isChecked());
 await page.waitForFunction(pv=>Math.abs(Number(document.body.dataset.previewVolume)-pv)<.1,pv);
 console.log("PASS viewport region picking");
 await page.locator("#solid-value").fill("20");
 await page.waitForFunction(pv=>Math.abs(Number(document.body.dataset.previewVolume)-pv*2)<.1,pv);
 await page.locator("#solid-cancel").click();
 assert.equal(await page.locator("body").getAttribute("data-preview-volume"),null);
 assert.equal(await page.locator("#features button").count(),1);
 await extrudeSketch();await page.locator("#solid-value").fill("10");await page.locator("#solid-apply").click();
 console.log("PASS live solid preview and cancel");
 const created=await save();const model=JSON.parse(created.toString());assert.equal(model.features.length,2);const pts=Object.values(model.features[0].params.sketch.points);const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);const width=Math.max(...xs)-Math.min(...xs),height=Math.max(...ys)-Math.min(...ys);assert(Math.abs(width-30)<0.01,"width constraint");const expected=width*height*10;await volume(expected,0.1);
 console.log("PASS create rectangle sketch and extrude through UI");
 await page.locator("#features button").filter({hasText:/sketch/i}).dblclick();
 await page.locator("#sketch-canvas").waitFor({state:"visible"});
 await page.locator("#sk-cancel").click();
 await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await volume(expected,0.1);
 assert.equal(await page.locator("#features button").count(),2);
 console.log("PASS cancel existing sketch edit");
 // Centre rectangle and its real midpoint constraint, plus two separate regions.
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("center_rect");await page.waitForTimeout(100);
 const sr=await page.locator("#sketch-canvas").boundingBox(),su=Math.min(sr.width,sr.height)/100;
 const origin=[sr.x+sr.width/2,sr.y+sr.height/2];
 await page.mouse.click(...origin);await page.mouse.click(origin[0]+10*su,origin[1]-10*su);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("5 объектов")||document.querySelector("#errors").textContent.trim());await noError();
 await sketchTool("rect");
 await page.mouse.click(origin[0]+22*su,origin[1]-10*su);
 await page.mouse.click(origin[0]+32*su,origin[1]-20*su);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("9 объектов")||document.querySelector("#errors").textContent.trim());await noError();
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 assert.equal(await page.locator("body").getAttribute("data-regions"),"2");
 const profile=JSON.parse((await save()).toString()).features[0].params.sketch;
 const helper=Object.entries(profile.entities).find(([,e])=>e.helper);
 assert(helper&&helper[1].construction);
 assert(profile.constraints.some(c=>c.type==="midpoint"&&c.refs[0]==="origin"&&c.refs[1]===helper[0]));
 await extrudeSketch();await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>0);
 assert.equal(await page.locator("#solid-regions input").count(),2);
 const regionAreas=await page.locator("#solid-regions input").evaluateAll(els=>els.map(e=>Number(e.dataset.area)));
 assert(regionAreas.every(a=>a>0));
 await volume(0);
 const allVolume=regionAreas.reduce((a,b)=>a+b,0)*25;
 assert(Math.abs(Number(await page.locator("body").getAttribute("data-preview-volume"))-allVolume)<.01);
 await page.locator("#solid-regions input").first().uncheck();
 const oneVolume=regionAreas[1]*25;
 await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.01,oneVolume);
 await page.locator("#solid-apply").click();
 await page.waitForFunction(()=>document.querySelector("#solid-dialog").hidden);
 await noError();assert.equal(await page.locator("#features button").count(),2);
 const finalVolume=Number(await page.locator("body").getAttribute("data-volume"));
 assert(Math.abs(finalVolume-oneVolume)<.01,"only one solved profile is extruded: "+finalVolume+" vs "+oneVolume);
 assert.equal(JSON.parse((await save()).toString()).features[1].params.regions.length,1);
 console.log("PASS centre rectangle helper and selective multi-region extrusion");
 // Extended tools: actual clicks, native entities, and independently closed profiles.
 for(const tool of ["ellipse","polygon","polygon_out","spline"]){
  await menuCommand("new");await volume(0);
  await beginSketch();
  await sketchTool(tool);
  const canvas=await page.locator("#sketch-canvas").boundingBox(),u=Math.min(canvas.width,canvas.height)/100;
  const o=[canvas.x+canvas.width/2,canvas.y+canvas.height/2];
  async function at(x,y){await page.mouse.click(o[0]+x*u,o[1]-y*u);}
  if(tool==="ellipse"){await at(0,0);await at(-20,0);await at(0,10);}
  else if(tool==="spline"){
   await at(0,0);await at(-20,0);await at(-20,20);await at(0,20);
   await at(0,0);
  }else{
   await at(0,0);await at(-15,0);
   const sides=page.locator("#sk-sides");await sides.waitFor({state:"visible"});
   assert(await sides.evaluate(input=>input===document.activeElement));
   await sides.fill("2");await sides.press("Enter");
   assert.equal(await sides.getAttribute("aria-invalid"),"true");
   assert(await sides.isVisible());
   await sides.fill("6");await sides.press("Enter");
  }
  const count=tool==="ellipse"?2:tool==="spline"?1:tool==="polygon"?7:8;
  await page.waitForFunction(n=>document.querySelector("#sk-info").textContent.startsWith(n+" объектов"),count);
  await page.locator("#sk-undo").click();
  await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.startsWith("0 объектов"));
  await page.locator("#sk-redo").click();
  await page.waitForFunction(n=>document.querySelector("#sk-info").textContent.startsWith(n+" объектов"),count);
  await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  await noError();assert.equal(await page.locator("body").getAttribute("data-regions"),"1",tool);
  const shape=JSON.parse((await save()).toString()).features[0].params.sketch;
  const entities=Object.values(shape.entities);
  if(tool==="ellipse")assert(entities.some(e=>e.type==="ellipse"));
  else if(tool==="spline")assert(entities.some(e=>e.type==="spline"&&e.closed&&e.pts.length===4));
  else assert.equal(entities.filter(e=>e.type==="line").length,6);
  await extrudeSketch();await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>0);
  await page.locator("#solid-apply").click();
  await page.waitForFunction(()=>Number(document.body.dataset.volume)>0);await noError();
  console.log("PASS "+tool+" sketch, history and extrusion");
 }
 // Editing tools: click geometry, not just the toolbar. Verify native saved segments.
 await menuCommand("new");await volume(0);
 await beginSketch();
 const mc=await page.locator("#sketch-canvas").boundingBox(),mu=Math.min(mc.width,mc.height)/100;
 const mo=[mc.x+mc.width/2,mc.y+mc.height/2];
 async function modAt(x,y){await page.mouse.click(mo[0]+x*mu,mo[1]-y*mu);}
 async function objects(n){await page.waitForFunction(n=>document.querySelector("#sk-info").textContent.startsWith(n+" объектов")&&document.body.dataset.status==="Готово",n);}
 await sketchTool("line");
 await modAt(-30,-5);await modAt(-10,-5);await objects(1);
 await sketchTool("line");
 await modAt(-5,-15);await modAt(-5,5);await objects(2);
 await sketchTool("extend");await modAt(-11,-5);
 await page.waitForFunction(()=>document.querySelector("#sk-constraints").textContent.includes("point_on"));
 await sketchTool("split");await modAt(-20,-5);await objects(3);
 await page.locator("#sk-undo").click();await objects(2);
 await sketchTool("line");
 await modAt(-20,-15);await modAt(-20,5);await objects(3);
 await sketchTool("trim");const rev=await page.locator("#sk-info").getAttribute("data-revision");await modAt(-12,-5);await page.waitForFunction(rev=>document.querySelector("#sk-info").dataset.revision!==rev,rev);await objects(3);
 assert.equal(await page.locator('#sk-constraints [data-constraint-type="point_on"]').count(),0);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await noError();
 const edited=JSON.parse((await save()).toString()).features[0].params.sketch;
 const horizontals=Object.values(edited.entities).filter(e=>e.type==="line"&&Math.abs(edited.points[e.p1][1]-edited.points[e.p2][1])<.01);
 assert.equal(horizontals.length,1);
 const span=horizontals.map(e=>Math.abs(edited.points[e.p1][0]-edited.points[e.p2][0]))[0];
 assert(Math.abs(span-10)<1,"trimmed length "+span);
 console.log("PASS extend, split, undo and trim through UI");
 // Drawing parity: line chain, optional dimensions and parametric third arc point.
 await menuCommand("new");await volume(0);
 await beginSketch();
 async function screenPoint(x,y){
  const cv=page.locator("#sketch-canvas");await cv.waitFor({state:"visible"});
  const b=await cv.boundingBox(),t=JSON.parse(await cv.getAttribute("data-transform"));
  return [b.x+t.width/2+(x-t.center[0])*t.scale,b.y+t.height/2-(y-t.center[1])*t.scale];
 }
 async function parityAt(x,y){await page.mouse.click(...await screenPoint(x,y));}
 await sketchTool("line");
 await parityAt(0,0);await parityAt(-20,0);await objects(1);
 await page.locator("#sk-offer-value").fill("20");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-draw-dims").hidden&&document.querySelector("#sk-constraints input")?.value==="20");
 await parityAt(-20,-20);await objects(2);
 await parityAt(0,-20);await objects(3);
 await parityAt(0,0);await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await noError();assert.equal(await page.locator("body").getAttribute("data-regions"),"1");
 const chain=JSON.parse((await save()).toString()).features[0].params.sketch;
 const cl=Object.values(chain.entities);assert.equal(cl.length,4);assert.equal(new Set(cl.flatMap(e=>[e.p1,e.p2])).size,4);
 assert(chain.constraints.some(c=>c.type==="distance"&&c.value===20));
 console.log("PASS chained lines, close onto existing point and inline length");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("rect");await parityAt(0,0);await parityAt(-20,-20);await objects(4);
 await page.locator("#sk-offer-value").fill("25");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-offer-label").textContent.includes("Высота"));
 await page.locator("#sk-offer-value").fill("15");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-draw-dims").hidden);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await noError();await extrudeSketch();await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-9375)<.1);
 await page.locator("#solid-cancel").click();
 console.log("PASS rectangle drawing dimensions set exact profile area");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("arc");await parityAt(0,0);await parityAt(-20,0);await parityAt(-10,10);await objects(2);
 await sketchTool("select");
 const dragRev=await page.locator("#sk-info").getAttribute("data-revision");
 await page.mouse.move(...await screenPoint(-9.5,10.5));await page.mouse.down();await page.mouse.move(...await screenPoint(-9.5,6.5),{steps:5});await page.mouse.up();
 await page.waitForFunction(rev=>document.querySelector("#sk-info").dataset.revision!==rev&&document.body.dataset.status==="Готово",dragRev);await noError();
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const arcShape=JSON.parse((await save()).toString()).features[0].params.sketch;
 const [aid]=Object.entries(arcShape.entities).find(([,e])=>e.type==="arc");
 const third=Object.values(arcShape.entities).find(e=>e.type==="point").p;
 assert(arcShape.constraints.some(c=>c.type==="point_on"&&c.refs[0]===third&&c.refs[1]===aid));
 assert(Math.abs(arcShape.points[third][1]-6)<.1,JSON.stringify(arcShape.points));
 console.log("PASS editable third point of three-point arc");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("spline");await parityAt(0,0);await parityAt(-20,0);
 await page.mouse.dblclick(...await screenPoint(-20,-20));await objects(1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const openSpline=Object.values(JSON.parse((await save()).toString()).features[0].params.sketch.entities)[0];
 assert.equal(openSpline.pts.length,3);assert(!openSpline.closed);
 console.log("PASS open spline double-click completion");
 // Constraint parity: native constraints applied from toolbar and through direct picking.
 await menuCommand("new");await volume(0);
 await beginSketch();
 async function conAt(x,y,shift=false){if(shift)await page.keyboard.down("Shift");try{await parityAt(x,y);}finally{if(shift)await page.keyboard.up("Shift");}}
 async function conCount(kind,n){await page.waitForFunction(([kind,n])=>document.querySelectorAll("#sk-constraints [data-constraint-type="+kind+"]").length===n&&document.body.dataset.status==="Готово",[kind,n]);await noError();}
 await sketchTool("circle");
 await conAt(-25,0);await conAt(-19,0);await objects(1);
 await conAt(-7,0,true);await conAt(-3,0,true);await objects(2);
 await sketchTool("select");await conAt(-25,6);
 await page.locator('[data-constraint="fix"]').click();await conCount("fix",1);await conCount("radius",1);
 async function sketchCenterColors(x,y){
  const p=await screenPoint(x,y);
  return page.locator("#sketch-canvas").evaluate((cv,[px,py])=>{
   const r=cv.getBoundingClientRect();
   const X=Math.round((px-r.x)*cv.width/r.width),Y=Math.round((py-r.y)*cv.height/r.height);
   // The marker can land at a fractional pixel when the toolbar height changes.
   const pixels=cv.getContext("2d").getImageData(X-2,Y-2,5,5).data;
   return Array.from({length:25},(_,i)=>[...pixels.slice(i*4,i*4+3)]);
  },p);
 }
 const fixedColors=await sketchCenterColors(-25,0),freeColors=await sketchCenterColors(-7,0);
 const closeColor=(actual,expected)=>actual.every((channel,i)=>Math.abs(channel-expected[i])<=8);
 assert(fixedColors.some(color=>closeColor(color,[20,20,26])),"fixed geometry must use the constrained color");
 assert(freeColors.some(color=>closeColor(color,[31,107,217])),"free geometry must stay blue");
 await page.screenshot({path:"webcad-sketch-dof.png"});
 await page.locator("#sketch-canvas").focus();await page.keyboard.press("e");
 assert(await page.locator('[data-constraint="equal"]').evaluate(b=>b.classList.contains("active")));
 await conAt(-25,6);await conAt(-7,4);await conCount("equal",1);
 // After equal, the second radius is 6. The two-circle tangent must bring the centers 12 apart.
 await page.locator('[data-constraint="tangent"]').click();
 await conAt(-25,6);await conAt(-7,6);await conCount("tangent",1);
 await page.locator("#sk-undo").click();await conCount("tangent",0);
 await page.locator("#sk-redo").click();await conCount("tangent",1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const constrained=JSON.parse((await save()).toString()).features[0].params.sketch;
 const cc=Object.values(constrained.entities).filter(e=>e.type==="circle");
 assert.equal(cc.length,2);assert(Math.abs(cc[0].r-cc[1].r)<1e-6);
 assert(Math.abs(Math.hypot(...constrained.points[cc[0].c].map((v,i)=>v-constrained.points[cc[1].c][i]))-cc[0].r-cc[1].r)<1e-6);
 console.log("PASS circle fixation, equal radii, tangent, undo/redo and native save");
 await menuCommand("new");await volume(0);
 await beginSketch();
 // The mirrored endpoint can double subpixel rounding of the first click.
 // Compare the rotation with the actual lengths shown before applying it.
 const originalLengths=[];
 for(const x of [-25,-10]){
  await sketchTool("line");await conAt(x,-10);await conAt(x,10);await objects(originalLengths.length+1);
  originalLengths.push(Number(await page.locator("#sk-offer-value").inputValue()));
 }
 await sketchTool("select");await conAt(-25,0);await conAt(-10,0,true);
 await page.locator('[data-constraint="horizontal"]').click();await conCount("horizontal",2);await conCount("vertical",0);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const hv=JSON.parse((await save()).toString()).features[0].params.sketch;
 for(const [i,e] of Object.values(hv.entities).entries()){
  const a=hv.points[e.p1],b=hv.points[e.p2];
  assert(Math.abs(a[1]-b[1])<1e-6);
  assert(Math.abs(originalLengths[i]-20)<.3);
  assert(Math.abs(Math.hypot(b[0]-a[0],b[1]-a[1])-originalLengths[i])<1e-4);
 }
 console.log("PASS group horizontal replaces vertical without collapse");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");
 await conAt(-20,-15);await conAt(-20,15);await objects(1);
 await sketchTool("point");
 await conAt(-28,5);await objects(2);await conAt(-10,5);await objects(3);
 await sketchTool("select");
 await conAt(-20,0);await page.locator('[data-constraint="fix"]').click();await conCount("fix",2);
 await page.locator('[data-constraint="symmetric"]').click();await conAt(-28,5);await conAt(-10,5);await conAt(-20,0);
 await conCount("symmetric",1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const sy=JSON.parse((await save()).toString()).features[0].params.sketch;
 const sc=sy.constraints.find(c=>c.type==="symmetric");
 const axis=sy.entities[sc.refs[2]];
 const [a,b]=[axis.p1,axis.p2].map(id=>sy.points[id]);
 const [first,second]=sc.refs.slice(0,2).map(id=>sy.points[id]);
 assert(Math.abs(a[0]+20)<.2&&Math.abs(a[0]-b[0])<1e-6);
 assert(Math.abs(first[0]+second[0]-2*a[0])<1e-6);
 assert(Math.abs(first[1]-second[1])<1e-6);
 console.log("PASS symmetry of two points about a selected fixed axis");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("circle");await conAt(-25,0);await conAt(-20,0);await objects(1);
 await sketchTool("line");await conAt(-15,8);await conAt(-5,8);await objects(2);
 await sketchTool("select");await conAt(-25,5);await page.locator('[data-constraint="fix"]').click();await conCount("fix",1);
 await page.locator('[data-constraint="perpendicular"]').click();await conAt(-10,8);await conAt(-25,5);await conCount("normal",1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const ns=JSON.parse((await save()).toString()).features[0].params.sketch;
 const nc=ns.constraints.find(c=>c.type==="normal"),nl=ns.entities[nc.refs[0]],ne=ns.entities[nc.refs[1]];
 const np=ns.points[nl.p1],nq=ns.points[nl.p2],no=ns.points[ne.c];
 assert(Math.abs((nq[0]-np[0])*(no[1]-np[1])-(nq[1]-np[1])*(no[0]-np[0]))/Math.hypot(nq[0]-np[0],nq[1]-np[1])<1e-6);
 console.log("PASS normal through the center of a fixed circle");
 // Smart snapping: actual hover acquisition, guide constraint and virtual center.
 await menuCommand("new");await volume(0);
 await beginSketch();
 async function hoverSnap(x,y,label){await page.mouse.move(...await screenPoint(x,y));await page.waitForFunction(label=>document.querySelector("#sketch-canvas").dataset.snap.includes(label),label,{timeout:10000}).catch(async e=>{throw Error("Expected snap "+label+" at "+x+","+y+"; got "+await page.locator("#sketch-canvas").getAttribute("data-snap"),{cause:e});});}
 await sketchTool("rect");await parityAt(-30,-15);await parityAt(-10,5);await objects(4);
 await sketchTool("point");
 await hoverSnap(-20,-5,"Центр прямоугольника");await parityAt(-20,-5);await objects(6);
 await conCount("midpoint",1);
 await hoverSnap(-30, -15,"Точка");
 await hoverSnap(-29.5,20,"Вертикаль");await parityAt(-29.5,20);await objects(7);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const snaps=JSON.parse((await save()).toString()).features[0].params.sketch;
 assert(Object.values(snaps.entities).some(e=>e.helper&&e.construction));
 assert(snaps.constraints.some(c=>c.type==="vertical"&&c.refs.length===2));
 console.log("PASS rectangle center and persistent awakened point guide");
 await menuCommand("new");await volume(0);await beginSketch();
 await sketchTool("circle");await parityAt(0,0);await conAt(6,0,true);await objects(1);
 await sketchTool("line");await conAt(-22,14,true);await parityAt(-22,-10);await objects(2);
 await parityAt(24,-10);await objects(3);
 for(const y of [6,0,-6,14])await hoverSnap(24.4,y+.4,"Вертикаль + Горизонталь");
 await page.keyboard.down("Shift");await page.mouse.move(...await screenPoint(24.3,14.2));
 assert.equal(await page.locator("#sketch-canvas").getAttribute("data-snap"),"");
 await page.keyboard.up("Shift");
 await parityAt(24.4,14.4);await objects(4);
 await page.locator("#sk-finish-toolbar").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const aligned=JSON.parse((await save()).toString()).features.at(-1).params.sketch;
 const [leftSide,,rightSide]=Object.values(aligned.entities).filter(e=>e.type==="line");
 assert(Math.abs(aligned.points[rightSide.p2][1]-aligned.points[leftSide.p1][1])<1e-6);
 assert(Math.abs(aligned.points[rightSide.p2][0]-aligned.points[rightSide.p1][0])<1e-6);
 assert(!aligned.constraints.some(c=>c.type==="horizontal"&&c.refs.length===2));
 console.log("PASS automatic endpoint and circle guides, Shift bypass and exact vertical alignment");
 await menuCommand("new");await volume(0);await beginSketch();
 await sketchTool("rect");await parityAt(0,0);await conAt(3,-12.59,true);await objects(4);
 const widthOffer=page.locator("#sk-offer-value");
 await widthOffer.fill("3");await widthOffer.press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-offer-label").textContent.includes("Высота"));
 await widthOffer.fill("12.59");await widthOffer.press("Enter");await widthOffer.waitFor({state:"hidden"});
 await sketchTool("rect");await parityAt(0,0);
 await hoverSnap(-3.2,-12.35,"Горизонталь + Равная ширина");
 await parityAt(-3.2,-12.35);await objects(8);await noError();
 await page.locator("#sk-finish-toolbar").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const pair=JSON.parse((await save()).toString()).features.at(-1).params.sketch;
 assert(Object.values(pair.points).some(([x,y])=>Math.abs(x+3)<1e-6&&Math.abs(y+12.59)<1e-6));
 assert(!pair.constraints.some(c=>c.type==="equal"));
 console.log("PASS adjacent rectangle matches 3 mm width and bottom guide independently");
 // Inferred dimensions only place geometry. Check the saved coordinates after each pick.
 {
  const cv=page.locator("#sketch-canvas");
  async function checkPoint(x,y){
   const sk=await finishDrawing();
   const id=Object.values(sk.entities).filter(e=>e.type==="point").at(-1).p;
   assert(Math.hypot(sk.points[id][0]-x,sk.points[id][1]-y)<.25,JSON.stringify(sk.points[id]));
  }
  await startDrawing("circle");
  await conAt(-25,8,true);await conAt(-22,8,true);await objects(1);
  await conAt(-10,8,true);await conAt(-5,8,true);await objects(2);
  await sketchTool("point");
  await hoverSnap(-17.4,8.2,"Середина между объектами");
  await hoverSnap(5.2,8.2,"Равный шаг");
  await hoverSnap(7.2,8.2,"Равный зазор");
  await parityAt(7.2,8.2);await objects(3);
  const row=await finishDrawing(),[c1,c2,last]=Object.values(row.entities);
  const gap=row.points[c2.c][0]-row.points[c1.c][0]-c1.r-c2.r;
  assert(Math.abs(row.points[last.p][0]-row.points[c2.c][0]-2*c2.r-gap)<1e-6);
  await startDrawing("circle");await conAt(-18,10,true);await conAt(-14,10,true);await objects(1);
  await conAt(10,-6,true);await hoverSnap(14.4,-6,"Равный диаметр");await parityAt(14.4,-6);await objects(2);
  const repeated=await finishDrawing(),[ca,cb]=Object.values(repeated.entities);
  assert(Math.abs(ca.r-cb.r)<1e-6);
  assert(!repeated.constraints.some(c=>c.type==="equal"));
  await startDrawing("line");
  await conAt(-22,12,true);await conAt(-12,12,true);await objects(1);
  await sketchTool("line");await conAt(8,-15,true);await conAt(8,1,true);await objects(2);
  await sketchTool("point");await hoverSnap(8.3,12.3,"Пересечение продолжений");
  await parityAt(8.3,12.3);await objects(3);await checkPoint(8,12);
  await startDrawing("line");await page.locator("#construction").check();
  await conAt(-10,-12,true);await conAt(-10,14,true);await objects(1);
  await page.locator("#construction").uncheck();await sketchTool("point");
  await conAt(-23,6,true);await objects(2);
  await hoverSnap(3.2,6.3,"Зеркальная точка");
  await parityAt(3.2,6.3);await objects(3);await checkPoint(3,6);
  for(const angle of [30,45,60]){
   await startDrawing("line");await parityAt(0,0);
   const rad=angle*Math.PI/180,x=20*Math.cos(rad),y=20*Math.sin(rad)+.35;
   await hoverSnap(x,y,"Угол");await parityAt(x,y);await objects(1);
   const sk=await finishDrawing(),line=Object.values(sk.entities)[0],p=sk.points[line.p2];
   assert(Math.abs(Math.atan2(p[1],p[0])-rad)<1e-7);
  }
  await startDrawing("rect");
  await conAt(-26,12,true);await conAt(-16,-8,true);await objects(4);
  await conAt(6,12,true);await conAt(18,-8,true);await objects(8);
  await sketchTool("rect");await conAt(-12,12,true);
  await hoverSnap(2.3,-7.7,"Равные зазоры");
  await parityAt(2.3,-7.7);await objects(12);
  const rects=await finishDrawing(),edges=Object.values(rects.entities);
  const corner=i=>rects.points[edges[i].p1];
  assert(Math.abs((corner(8)[0]-corner(2)[0])-(corner(4)[0]-corner(10)[0]))<1e-6);
  assert(Math.abs(corner(10)[1]-corner(2)[1])<1e-6);
  await startDrawing("slot");
  for(const [x,count] of [[-25,5],[-10,10]]){
   await conAt(x,-10,true);await conAt(x,10,true);await opField("value",4);await acceptOp(count);
  }
  await hoverSnap(5.3,-10.2,"Равный шаг");await parityAt(5.3,-10.2);
  await hoverSnap(5.3,10.2,"Равный шаг");await parityAt(5.3,10.2);
  await opField("value",4);await acceptOp(15);
  const slots=await finishDrawing();
  const centers=Object.values(slots.entities).filter(e=>e.type==="arc").map(e=>slots.points[e.c]);
  for(const y of [-10,10])assert(centers.some(([u,v])=>Math.hypot(u-5,v-y)<.3));
  await startDrawing("point");await conAt(12,16,true);await objects(1);await conAt(13.5,16,true);await objects(2);
  await cv.focus();await hoverSnap(12.65,16,"Точка");
  await page.keyboard.press("Tab");
  assert.equal(await cv.getAttribute("data-snap"),"Середина между объектами");
  await page.keyboard.press("Shift+Tab");assert.equal(await cv.getAttribute("data-snap"),"Точка");
  await page.keyboard.press("Tab");await parityAt(12.65,16);await objects(3);await checkPoint(12.75,16);
  console.log("PASS pitch, gaps, equal diameter, extensions, mirror, angle guides and Tab pick");
 }
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");await parityAt(-30,-20);await parityAt(-10,-10);await objects(1);
 await sketchTool("line");
 await hoverSnap(-20,-15,"Середина");
 await parityAt(-25,5);
 await hoverSnap(-2,17,"Параллельно");await parityAt(-2,17);await objects(2);await conCount("parallel",1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 console.log("PASS awakened parallel inference persists as native constraint");
 await menuCommand("demo");await volume(12000);
 await beginSketch();
 await sketchTool("point");
 await hoverSnap(20,0,"Середина ребра модели");await parityAt(20,0);await objects(1);await conCount("fix",1);
 await hoverSnap(10,30,"Ребро модели");await parityAt(10,30);await objects(3);await conCount("point_on",1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const ms=JSON.parse((await save()).toString()).features.at(-1).params.sketch;
 assert(Object.values(ms.entities).some(e=>e.model_snap&&e.helper&&e.construction));
 console.log("PASS coplanar model midpoint and edge constraints");
 // Dimension directly from a model edge. Selection, placement and value have their own undo steps.
 await beginSketch();
 await sketchTool("point");await conAt(32,15,true);await objects(1);
 await page.locator("#sketch-canvas").focus();await page.keyboard.press("d");
 await conAt(32,15);await conAt(40,18);await conCount("fix",2);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("выбрано: 2"));
 await page.mouse.move(...await screenPoint(35,23));
 await page.locator("#sk-dimension-preview").waitFor({state:"visible"});
 assert.match(await page.locator("#sk-dimension-preview").textContent(),/ mm$/);
 await conCount("distance",0);
 await conAt(35,23);
 await page.locator("#dimension-overlay .dimension-input").fill("12");
 await page.locator("#dimension-overlay .dimension-input").press("Enter");
 await conCount("distance",1);await conCount("fix",2);
 await page.locator("#sk-undo").click();await conCount("distance",1);
 await page.locator("#sk-undo").click();await conCount("distance",0);await conCount("fix",2);
 await page.locator("#sk-undo").click();await conCount("fix",0);await objects(1);
 await page.locator("#sk-redo").click();await conCount("fix",2);await conCount("distance",0);
 await page.locator("#sk-redo").click();await conCount("distance",1);
 await page.locator("#sk-redo").click();await conCount("fix",2);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const fromModel=JSON.parse((await save()).toString()).features.at(-1).params.sketch;
 const annotation=fromModel.constraints.find(c=>c.type==="distance");
 assert.equal(annotation.value,12);
 assert(fromModel.entities[annotation.refs[1]].model_snap);
 assert(Math.abs(fromModel.points[annotation.refs[0]][0]-28)<.001);
 console.log("PASS auto dimension directly to a model edge with native undo and redo");

 await beginSketch();
 await sketchTool("circle");await conAt(14,5,true);await conAt(21,5,true);await objects(1);
 await sketchTool("trim");await conAt(21,5);await objects(0);
 await page.locator("#sk-undo").click();await objects(1);
 await page.locator("#sk-cancel").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 console.log("PASS trim removes a whole circular curve and Undo restores it");

 await menuCommand("demo");await volume(12000);
 await beginSketch();await sketchTool("use");
 const projectedEdges=[[40,15],[20,30],[0,15],[20,0]];
 for(const [index,[x,y]] of projectedEdges.entries()){
  await parityAt(x,y);await objects(index+1);
 }
 await conCount("fix",8);
 await page.locator("#sk-undo").click();await objects(3);
 await page.locator("#sk-redo").click();await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const projectedFile=await save();
 const projected=JSON.parse(projectedFile).features.at(-1).params.sketch;
 assert.equal(Object.keys(projected.entities).length,4);
 assert(Object.values(projected.entities).every(e=>e.type==="line"&&!e.construction&&!e.helper));
 await open(projectedFile);await volume(12000);
 await extrudeSketch();
 const projectedRegion=page.locator("#solid-regions input:checked");
 await projectedRegion.waitFor({state:"visible"});
 assert.equal(await projectedRegion.count(),1);
 assert(Math.abs(Number(await projectedRegion.getAttribute("data-area"))-1200)<.1);
 await page.locator('[data-solid-segment="solid-op:new"]').click();
 await page.locator("#solid-value").fill("2");
 await page.locator("#solid-apply").click();await volume(14400,.1);
 console.log("PASS Use projects model edges, survives native reload, and gives a 2400 mm³ extrusion");

 await menuCommand("demo");await volume(12000);
 await page.locator("#sketch").click();
 await page.locator('[data-plane="Front"]').click();
 await page.locator("#sketch-canvas").waitFor({state:"visible"});
 await sketchTool("use_intersect");
 await parityAt(20,5);await objects(4);await conCount("fix",8);
 await page.locator("#sk-undo").click();await objects(0);
 await page.locator("#sk-redo").click();await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const sectionFile=await save();
 const section=JSON.parse(sectionFile).features.at(-1).params.sketch;
 assert.equal(Object.keys(section.entities).length,4);
 assert(Object.values(section.entities).every(e=>e.type==="line"&&e.construction));
 await open(sectionFile);await volume(12000);
 await page.locator('#features button:has(img[src="icons/sketch.png"])').last().dblclick();
 await page.locator("#sketch-canvas").waitFor({state:"visible"});await objects(4);
 await page.locator("#sketch-canvas").focus();
 const sectionRevision=Number(await page.locator("#sk-info").getAttribute("data-revision"));
 await page.keyboard.press("Control+a");await page.keyboard.press("q");
 await page.waitForFunction(revision=>Number(document.querySelector("#sk-info").dataset.revision)>revision,sectionRevision);
 await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await extrudeSketch();
 const sectionRegion=page.locator("#solid-regions input:checked");
 await sectionRegion.waitFor({state:"visible"});
 assert.equal(await sectionRegion.count(),1);
 assert(Math.abs(Number(await sectionRegion.getAttribute("data-area"))-400)<.1);
 await page.locator('[data-solid-segment="solid-op:new"]').click();
 await page.locator("#solid-value").fill("2");
 await page.locator("#solid-apply").click();await volume(12800,.1);
 console.log("PASS Use Intersect saves fixed section curves and gives an 800 mm³ extrusion");

 async function checkTiltedProjections(){
  const sample=JSON.parse(await fs.readFile(new URL("../examples/polden_tilted_projection.fshape",import.meta.url),"utf8"));
  const [baseSketch,base,datum,section]=sample.features;
  const original={...sample,features:[baseSketch,{...base,params:{...base.params,depth:10}},datum]};
  await open(Buffer.from(JSON.stringify(original)));await volume(12000,.1);
  await page.locator(`#features button[data-feature="${datum.id}"]`).click();await beginSketch();
  const canvas=page.locator("#sketch-canvas");
  async function pickFromView(name,direction,point){
   await menuCommand("view-"+name);
   await page.waitForFunction(direction=>{
    const {position,target}=JSON.parse(document.body.dataset.camera),ray=position.map((p,i)=>p-target[i]);
    return ray.reduce((sum,v,i)=>sum+v*direction[i],0)/Math.hypot(...ray)>.99999;
   },direction);
   const {target,up}=JSON.parse(await page.locator("body").getAttribute("data-camera"));
   const delta=point.map((p,i)=>p-target[i]);
   const right=[up[1]*direction[2]-up[2]*direction[1],up[2]*direction[0]-up[0]*direction[2],up[0]*direction[1]-up[1]*direction[0]];
   const dot=axis=>delta.reduce((sum,v,i)=>sum+v*axis[i],0);
   const {scale}=JSON.parse(await canvas.getAttribute("data-transform"));
   const box=await canvas.boundingBox();
   await page.mouse.click(box.x+box.width/2+dot(right)*scale,box.y+box.height/2-dot(up)*scale);
  }
  await sketchTool("use_intersect");
  for(const [index,[name,direction,point]] of [
   ["front",[0,-1,0],[20,0,5]], ["right",[1,0,0],[40,15,5]],
   ["back",[0,1,0],[20,30,5]], ["left",[-1,0,0],[0,5,5]],
  ].entries()){
   await pickFromView(name,direction,point);await objects(index+1);
  }
  await page.locator("#sk-undo").click();await objects(3);
  await page.locator("#sk-redo").click();await objects(4);
  await sketchTool("select");await canvas.focus();await page.keyboard.press("Control+a");
  const revision=await page.locator("#sk-info").getAttribute("data-revision");
  await page.keyboard.press("q");
  await page.waitForFunction(revision=>document.querySelector("#sk-info").dataset.revision!==revision,revision);
  await sketchTool("use");await page.locator("#construction").check();
  await pickFromView("top",[0,0,1],[20,0,10]);await objects(5);await conCount("fix",10);
  await page.locator("#sk-finish").click();await canvas.waitFor({state:"hidden"});
  const savedSketch=await save(),captured=JSON.parse(savedSketch).features.at(-1);
  assert.deepEqual(captured.params.sketch,section.params.sketch);
  await open(savedSketch);await volume(12000,.1);
  await extrudeSketch();
  const area=1200/Math.cos(10*Math.PI/180),region=page.locator("#solid-regions input:checked");
  await region.waitFor({state:"visible"});assert.equal(await region.count(),1);
  assert(Math.abs(Number(await region.getAttribute("data-area"))-area)<.02);
  await page.locator('[data-solid-segment="solid-op:new"]').click();
  await page.locator("#solid-value").fill("2");await page.locator("#solid-apply").click();await volume(12000+2*area,.1);
  await open(await save());await volume(12000+2*area,.1);
  await page.locator(`#features button[data-feature="${base.id}"]`).click();
  await page.locator("#depth").fill("14");await page.locator("#apply").click();await volume(16800+2*area,.1);
  const editedFile=await save();
  assert.deepEqual(JSON.parse(editedFile).features.find(f=>f.id===captured.id).params.sketch,captured.params.sketch);
  await page.locator("#undo").click();await volume(12000+2*area,.1);
  await page.locator("#redo").click();await volume(16800+2*area,.1);
  await fs.writeFile("webcad-tilted-projection.fshape",editedFile);
 }
 await checkTiltedProjections();
 console.log("PASS Use and Use Intersect on a tilted plane with fixed curves through history and source edits");

 await menuCommand("new");await volume(0);
 const planeDialog=page.locator("#datum-plane-dialog");
 await page.locator("#datum-plane").click();await planeDialog.waitFor({state:"visible"});
 await page.locator("#datum-plane-cancel").click();await planeDialog.waitFor({state:"hidden"});
 assert.equal(await page.locator("#features button").count(),0);
 await page.locator("#datum-plane").click();await planeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#datum-plane-base").inputValue(),"Top");
 await page.locator("#datum-plane-offset").fill("15");
 await page.locator("#datum-plane-apply").click();await planeDialog.waitFor({state:"hidden"});
 const offsetPlane=page.locator('#features button:has(img[src="icons/plane.png"])');
 await offsetPlane.click();
 const datumId=await offsetPlane.getAttribute("data-feature");
 await beginSketch();await sketchTool("rect");
 await parityAt(-10,-5);await parityAt(10,5);await objects(4);
 await page.locator("#sk-offer-value").fill("20");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-offer-label").textContent.includes("Высота"));
 await page.locator("#sk-offer-value").fill("10");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-draw-dims").hidden);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await extrudeSketch();await page.locator("#solid-value").fill("5");
 await page.locator("#solid-apply").click();await volume(1000,.1);
 await offsetPlane.dblclick();await planeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#datum-plane-offset").inputValue(),"15");
 await page.locator("#datum-plane-offset").fill("25");
 await page.locator("#datum-plane-apply").click();await planeDialog.waitFor({state:"hidden"});await volume(1000,.1);
 async function savedOffset(){return JSON.parse(await save()).features.find(f=>f.id===datumId).params.offset;}
 assert.equal(await savedOffset(),25);
 await page.locator("#undo").click();await volume(1000,.1);assert.equal(await savedOffset(),15);
 await page.locator("#redo").click();await volume(1000,.1);assert.equal(await savedOffset(),25);
 const datumDocument=await save();
 assert.deepEqual(JSON.parse(datumDocument).features.find(f=>f.type==="sketch").params.plane,{kind:"plane",fid:datumId});
 await open(datumDocument);await volume(1000,.1);
 await offsetPlane.dblclick();await planeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#datum-plane-offset").inputValue(),"25");
 await page.locator("#datum-plane-cancel").click();await planeDialog.waitFor({state:"hidden"});
 await offsetPlane.click();
 await page.locator("#datum-plane").click();await planeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#datum-plane-base").inputValue(),datumId);
 await page.locator("#datum-plane-offset").fill("-5");
 await page.locator("#datum-plane-apply").click();await planeDialog.waitFor({state:"hidden"});
 await page.locator(`[data-feature="${datumId}"]`).click({button:"right"});
 await page.locator('[data-feature-command="suppress"]').click();
 await page.waitForFunction(()=>document.querySelector("#errors").textContent.includes("Missing plane"));
 await offsetPlane.last().dblclick();await planeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#datum-plane-base").inputValue(),"");
 assert(await page.locator("#datum-plane-base").evaluate(select=>select.validity.valueMissing));
 await page.locator("#datum-plane-cancel").click();await planeDialog.waitFor({state:"hidden"});
 await page.locator("#undo").click();await volume(1000,.1);
 console.log("PASS offset planes preserve dependent sketches through editing, history, and native reload");

 await menuCommand("demo");await volume(12000);
 await menuCommand("view-top");
 await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  return Math.hypot(position[0]-target[0],position[1]-target[1])<.001&&position[2]>target[2];
 });
 const faceView=await page.locator("#view > canvas").first().boundingBox();
 await page.mouse.click(faceView.x+faceView.width/2,faceView.y+faceView.height/2);
 await page.waitForFunction(()=>document.querySelector("#selection-info").textContent.startsWith("Грань"));
 await beginSketch();await sketchTool("point");
 const holeSketch=await page.locator("#sketch-canvas").boundingBox();
 await page.mouse.click(holeSketch.x+holeSketch.width/2,holeSketch.y+holeSketch.height/2);await objects(1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const holeDialog=page.locator("#hole-dialog");
 const throughHoleVolume=12000-90*Math.PI,blindHoleVolume=12000-36*Math.PI;
 async function holePreview(v){
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1||!document.querySelector("#hole-error").hidden,v);
  assert(await page.locator("#hole-error").isHidden(),await page.locator("#hole-error").textContent());
 }
 await page.locator("#hole").click();await holeDialog.waitFor({state:"visible"});
 assert.equal(JSON.parse(await page.locator("#hole-scope").inputValue()).length,1);
 await page.locator("#hole-diameter").fill("6");await holePreview(throughHoleVolume);
 await page.locator("#hole-cancel").click();await holeDialog.waitFor({state:"hidden"});await volume(12000);
 assert.equal(await page.locator('#features img[src="icons/hole.png"]').count(),0);
 await page.locator("#hole").click();await holeDialog.waitFor({state:"visible"});
 await page.locator("#hole-diameter").fill("6");await holePreview(throughHoleVolume);
 await page.locator("#hole-apply").click();await holeDialog.waitFor({state:"hidden"});await volume(throughHoleVolume,.1);
 const holeFeature=page.locator('#features button:has(img[src="icons/hole.png"])');
 await holeFeature.dblclick();await holeDialog.waitFor({state:"visible"});
 assert.equal(await page.locator("#hole-diameter").inputValue(),"6");
 await page.locator("#hole-end").selectOption("blind");
 await page.locator("#hole-depth").fill("4");await page.locator("#hole-tip").uncheck();
 await holePreview(blindHoleVolume);
 await page.locator("#hole-apply").click();await holeDialog.waitFor({state:"hidden"});await volume(blindHoleVolume,.1);
 await page.locator("#undo").click();await volume(throughHoleVolume,.1);
 await page.locator("#redo").click();await volume(blindHoleVolume,.1);
 const drilledFile=await save(),drilled=JSON.parse(drilledFile).features.at(-1);
 assert.equal(drilled.type,"hole");assert.equal(drilled.params.depth,4);assert.equal(drilled.params.scope.length,1);
 await open(drilledFile);await volume(blindHoleVolume,.1);
 const drilledStep=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
 assert.match(await fs.readFile(await (await drilledStep).path(),"utf8"),/CYLINDRICAL_SURFACE/);
 console.log("PASS scoped through and blind holes preview, edit, rebuild, and export STEP");

 const measureDialog=page.locator("#measure-dialog"),measureMode=page.locator("#measure-mode");
 const measurement=(label)=>page.locator("#measure-results dt").filter({hasText:label}).locator("xpath=following-sibling::dd[1]");
 const waitMeasurement=(label,value)=>page.waitForFunction(([label,value])=>
  [...document.querySelectorAll("#measure-results dt")].some(term=>term.textContent===label&&term.nextElementSibling.textContent===value),[label,value]);
 await page.locator("#measure").click();await measureDialog.waitFor({state:"visible"});
 await page.locator("#parts button").first().click();
 await waitMeasurement("Габариты X × Y × Z","40 × 30 × 10 mm");
 await page.locator("#units").selectOption("cm");
 await waitMeasurement("Объём","11.89 cm³");
 await waitMeasurement("Габариты X × Y × Z","4 × 3 × 1 cm");
 await page.locator("#units").selectOption("mm");
 await waitMeasurement("Объём","11886.9 mm³");
 await page.locator("#measure-clear").click();
 await menuCommand("view-top");
 await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  return Math.hypot(position[0]-target[0],position[1]-target[1])<.001&&position[2]>target[2];
 });
 const measureView=await page.locator("#view > canvas").first().boundingBox();
 const measureRuler=page.locator("#scale-bar");
 const measureScale=(await measureRuler.locator("span").boundingBox()).width/parseFloat(await measureRuler.locator("b").textContent());
 const {target:measureTarget}=JSON.parse(await page.locator("body").getAttribute("data-camera"));
 async function pickMeasureAt(x,y){
  await page.mouse.click(measureView.x+measureView.width/2+(x-measureTarget[0])*measureScale,
                        measureView.y+measureView.height/2-(y-measureTarget[1])*measureScale);
 }
 await measureMode.selectOption("edge");await pickMeasureAt(23,15);
 await waitMeasurement("Диаметр","6 mm");
 await page.screenshot({path:"webcad-measurement.png"});
 await page.locator("#measure-selection button").click();
 await measureMode.selectOption("vertex");await pickMeasureAt(40,0);
 await waitMeasurement("Координаты","(40, 0, 10) mm");
 await pickMeasureAt(40,30);await waitMeasurement("Минимальное расстояние","30 mm");
 assert.equal(await measurement("ΔX · ΔY · ΔZ").textContent(),"0 · 30 · 0 mm");
 await page.keyboard.press("Escape");await measureDialog.waitFor({state:"hidden"});
 const measuredFile=JSON.parse(await save()),beforeMeasurements=JSON.parse(drilledFile);
 assert.deepEqual(measuredFile.features,beforeMeasurements.features);
 assert.equal(measuredFile.units,beforeMeasurements.units);
 assert(await page.locator("#undo").isDisabled());
 console.log("PASS measure exact hole diameter, vertex distance, part volume and units without editing history");

 const threadTool=page.locator("#thread"),solidDialog=page.locator("#solid-dialog");
 const threadFeature=page.locator('#features button:has(img[src="icons/thread.png"])');
 const threadApply=page.locator("#solid-apply"),threadFaces=page.locator("#solid-faces");
 async function threadPreview(){
  await page.waitForFunction(()=>Number.isFinite(Number(document.body.dataset.previewVolume))||!document.querySelector("#preview-error").hidden);
  assert(await page.locator("#preview-error").isHidden(),await page.locator("#preview-error").textContent());
  assert(await threadApply.isEnabled());
  return Number(await page.locator("body").getAttribute("data-preview-volume"));
 }
 await holeFeature.dblclick();await holeDialog.waitFor({state:"visible"});
 await page.locator("#hole-diameter").fill("5");await holePreview(12000-25*Math.PI);
 await page.locator("#hole-apply").click();await holeDialog.waitFor({state:"hidden"});await volume(12000-25*Math.PI,.1);
 await threadTool.click();await solidDialog.waitFor({state:"visible"});
 assert(await threadApply.isDisabled());
 assert.equal(await threadFaces.locator("option").count(),1);
 await threadFaces.selectOption({index:0});
 await page.locator("#solid-thread-size").selectOption("M6");
 const tappedVolume=await threadPreview();
 assert(tappedVolume<12000-25*Math.PI-5&&tappedVolume>12000-36*Math.PI-1,tappedVolume);
 await page.locator("#solid-cancel").click();await volume(12000-25*Math.PI,.1);
 assert.equal(await threadFeature.count(),0);
 await threadTool.click();await threadFaces.selectOption({index:0});
 await page.locator("#solid-thread-size").selectOption("M6");
 assert(Math.abs(await threadPreview()-tappedVolume)<.01);
 await threadApply.click();await volume(tappedVolume,.01);
 assert.equal(await threadFeature.count(),1);
 console.log("PASS internal M6 thread on a drilled hole with preview and cancel");

 await menuCommand("new");await volume(0);
 await beginSketch();await sketchTool("circle");await conAt(0,0,true);await conAt(3,0,true);await objects(1);
 await page.locator("#sk-offer-value").fill("6");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-draw-dims").hidden&&document.querySelector('[data-constraint-type=diameter] input')?.value==="6");
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await extrudeSketch();await page.locator("#solid-value").fill("4");await page.locator("#solid-apply").click();await volume(36*Math.PI,.01);
 await menuCommand("fit-menu");await menuCommand("view-front");
 await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  return Math.hypot(position[0]-target[0],position[2]-target[2])<.001;
 });
 await threadTool.click();await solidDialog.waitFor({state:"visible"});
 const shaftView=await page.locator("#view > canvas").first().boundingBox();
 await page.mouse.click(shaftView.x+shaftView.width/2,shaftView.y+shaftView.height/2);
 assert.equal(await threadFaces.locator("option:checked").count(),1);
 const fullThread=await threadPreview();
 assert(Math.abs(fullThread-91.8277)<.5,fullThread);
 await threadApply.click();await volume(fullThread,.01);
 await threadFeature.dblclick();await solidDialog.waitFor({state:"visible"});
 assert.equal(await threadFaces.locator("option:checked").count(),1);
 await page.locator("#solid-thread-size").selectOption("M4");
 await page.locator("#preview-error").waitFor({state:"visible"});
 assert(await threadApply.isDisabled());await volume(fullThread,.01);
 await page.locator("#solid-thread-size").selectOption("custom");
 await page.locator("#solid-thread-major").fill("6");await page.locator("#solid-thread-pitch").fill("1");
 await page.locator("#solid-thread-length-mode").selectOption("length");
 await page.locator("#solid-thread-length").fill("2");
 await page.locator("#solid-thread-left-hand").check();await page.locator("#solid-thread-clearance").fill("0.1");
 const partialThread=await threadPreview();
 assert(partialThread>fullThread&&partialThread<36*Math.PI,partialThread);
 const modelRender=Number(await page.locator("body").getAttribute("data-renders"));
 await menuCommand("view-iso");
 await page.waitForFunction(count=>Number(document.body.dataset.renders)>count,modelRender);
 await threadPreview();
 await page.screenshot({path:"webcad-thread-preview.png"});
 await threadApply.click();await volume(partialThread,.01);
 await page.locator("#undo").click();await volume(fullThread,.01);
 await page.locator("#redo").click();await volume(partialThread,.01);
 const threadedFile=await save(),threadParams=JSON.parse(threadedFile).features.at(-1).params;
 assert.equal(threadParams.length,2);assert.equal(threadParams.clearance,.1);assert.equal(threadParams.left_hand,true);
 await open(threadedFile);await volume(partialThread,.01);
 const threadedStep=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
 assert.match(await fs.readFile(await (await threadedStep).path(),"utf8"),/B_SPLINE_SURFACE_WITH_KNOTS/);
 console.log("PASS external thread on a picked shaft, editing, invalid size, undo, reload and STEP");

 // Shell and Draft use the existing solid workflow and the native operation runners.
 {
  const faces=page.locator("#solid-faces"),apply=page.locator("#solid-apply"),dial=page.locator("#solid-dialog");
  const field=page.locator("#solid-value"),previewError=page.locator("#preview-error");
  const hasPreview=expected=>page.waitForFunction(v=>
   Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&!document.querySelector("#solid-apply").disabled,expected);
  const history=kind=>page.locator(`#features button:has(img[src="icons/${kind}.png"])`);
  await menuCommand("demo");await volume(12000);
  await menuCommand("view-top");
  await page.waitForFunction(()=>{
   const {position,target}=JSON.parse(document.body.dataset.camera);
   return Math.hypot(position[0]-target[0],position[1]-target[1])<.001&&position[2]>target[2];
  });
  await page.locator("#shell").click();await dial.waitFor({state:"visible"});
  const scene=await page.locator("#view > canvas").first().boundingBox();
  await page.mouse.click(scene.x+scene.width/2,scene.y+scene.height/2);
  await hasPreview(4512);
  const opening=await faces.inputValue();
  await field.fill("20");await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator("#solid-cancel").click();await dial.waitFor({state:"hidden"});await volume(12000);
  assert.equal(await history("shell").count(),0);
  await page.locator("#shell").click();await faces.selectOption(opening);await hasPreview(4512);
  await apply.click();await volume(4512,.1);
  await history("shell").dblclick();await dial.waitFor({state:"visible"});assert.equal(await faces.inputValue(),opening);
  await field.fill("1");await hasPreview(2424);await page.locator("#solid-outward").check();
  await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>2500&&!document.querySelector("#solid-apply").disabled);
  const outward=Number(await page.locator("body").getAttribute("data-preview-volume"));
  await apply.click();await volume(outward,.1);
  const shelledFile=await save();assert.equal(JSON.parse(shelledFile).features.at(-1).params.outward,true);
  await open(shelledFile);await volume(outward,.1);

  await menuCommand("demo");await volume(12000);
  await page.locator("#draft").click();await dial.waitFor({state:"visible"});
  await faces.selectOption([{index:0},{index:1},{index:2},{index:3}]);
  const neutral=page.locator("#solid-neutral");
  assert.deepEqual(JSON.parse(await neutral.inputValue()),{kind:"plane",name:"Top"});
  const slope=Math.tan(5*Math.PI/180),tapered=12000-7000*slope+4000/3*slope**2;
  await field.fill("unknown_angle");await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await field.fill("5");await hasPreview(tapered);
  await page.locator("#solid-cancel").click();await dial.waitFor({state:"hidden"});await volume(12000);
  assert.equal(await history("draft").count(),0);
  await page.locator("#draft").click();await faces.selectOption([{index:0},{index:1},{index:2},{index:3}]);
  await field.fill("5");await hasPreview(tapered);await apply.click();await volume(tapered,.1);
  await history("draft").dblclick();await dial.waitFor({state:"visible"});
  assert.equal(await faces.locator("option:checked").count(),4);
  const faceNeutral=await neutral.locator("option").evaluateAll(options=>options.find(option=>{
   if(!option.value)return false;
   const ref=JSON.parse(option.value);
   return ref.kind==="face"&&ref.index===4;
  })?.value);
  assert(faceNeutral);
  await neutral.selectOption(faceNeutral);await field.fill("8");await page.locator("#solid-flip").check();
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)>1&&
   !document.querySelector("#solid-apply").disabled,tapered);
  const reversed=Number(await page.locator("body").getAttribute("data-preview-volume"));
  await apply.click();await volume(reversed,.1);
  const draftedFile=await save(),params=JSON.parse(draftedFile).features.at(-1).params;
  assert.equal(params.neutral.kind,"face");assert.equal(params.angle,8);assert.equal(params.flip,true);
  await open(draftedFile);await volume(reversed,.1);
  const draftStep=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
  assert.match(await fs.readFile(await (await draftStep).path(),"utf8"),/MANIFOLD_SOLID_BREP/);
  console.log("PASS Shell and Draft picking, preview, invalid input, cancel, edit, reload and STEP");
 }

 // Sweep and Loft exercise ordered references and native geometry on prepared sketches.
 {
  const dialog=page.locator("#solid-dialog"),apply=page.locator("#solid-apply"),previewError=page.locator("#preview-error");
  const sectionList=page.locator("#solid-section-list"),pathList=page.locator("#solid-path-list");
  const preview=expected=>page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&
   !document.querySelector("#solid-apply").disabled,expected);
  const history=kind=>page.locator(`#features button:has(img[src="icons/${kind}.png"])`);
  const pick=async (name,kind,id)=>{
   const field=page.locator(`#solid-${name}-add`);
   const match=await field.locator("option").evaluateAll((choices,[kind,id])=>choices.find(o=>{
    const ref=o.value&&JSON.parse(o.value);return ref.kind===kind&&ref.sketch===id;
   })?.value,[kind,id]);
   assert(match,`Missing ${kind} pick for ${id}`);
   await field.selectOption(match);
  };
  const std=name=>({kind:"std",name});
  function sketchFeature(id,name,plane,coordinates,closed=false){
   const points=Object.fromEntries(coordinates.map((xy,i)=>[`p${i+1}`,xy]));
   const entities=Object.fromEntries(coordinates.slice(0,closed?coordinates.length:-1).map((_,i)=>[`l${i+1}`,
    {type:"line",p1:`p${i+1}`,p2:`p${(i+1)%coordinates.length+1}`,construction:false}]));
   return {id,type:"sketch",name,params:{plane,sketch:{points:{origin:[0,0],...points},entities,constraints:[]}}};
  }
  const square=half=>[[-half,-half],[half,-half],[half,half],[-half,half]];
  const first=sketchFeature("F1","Base",std("Top"),square(1),true);
  const path20=sketchFeature("F2","Short path",std("Front"),[[0,0],[0,20]]);
  const path30=sketchFeature("F3","Long path",std("Front"),[[0,0],[0,30]]);
  const load=(name,features)=>open(Buffer.from(JSON.stringify({version:2,format:"freeshape",name,features})));
  await load("Sweep profiles",[first,path20,path30]);await volume(0);
  await page.locator("#sweep").click();await dialog.waitFor({state:"visible"});
  await pick("section","region","F1");await pick("path","sketch_chain","F2");await preview(80);
  await page.locator("#solid-control").selectOption("guide");await previewError.waitFor({state:"visible"});
  assert(await apply.isDisabled());
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(0);
  assert.equal(await history("sweep").count(),0);
  await page.locator("#sweep").click();await pick("section","region","F1");await pick("path","sketch_chain","F2");
  await preview(80);await apply.click();await volume(80,.1);
  await history("sweep").dblclick();await dialog.waitFor({state:"visible"});
  assert.match(await pathList.textContent(),/Short path/);
  await pathList.getByRole("button",{name:/Удалить/}).click();await pick("path","sketch_chain","F3");
  await page.locator("#solid-control").selectOption("lock_direction");
  await page.locator("#solid-lock-dir").selectOption(JSON.stringify(std("Y")));
  await preview(120);await apply.click();await volume(120,.1);
  const swept=await save(),sweepParams=JSON.parse(swept).features.at(-1).params;
  assert.equal(sweepParams.path[0].sketch,"F3");assert.deepEqual(sweepParams.lock_dir,std("Y"));
  await open(swept);await volume(120,.1);

  const loftSeed=[sketchFeature("F1","Base",std("Top"),square(5),true)];
  for(const [plane,id,label,height,half] of [["F2","F3","Middle",12,3],["F4","F5","End",20,4]]){
   loftSeed.push({id:plane,name:label+" plane",type:"plane",params:{type:"offset",refs:[{k:"plane",ref:std("Top")}],offset:height}},
    sketchFeature(id,label,{kind:"plane",fid:plane},square(half),true));
  }
  await load("Loft profiles",loftSeed);await volume(0);
  await page.locator("#loft").click();await dialog.waitFor({state:"visible"});
  await pick("section","region","F1");assert(await apply.isDisabled());
  await pick("section","region","F3");await pick("section","region","F5");
  await page.locator("#solid-ruled").check();
  const full=(100+60+36)*12/3+(36+48+64)*8/3;
  await page.locator('[data-solid-segment="solid-creation:thin"]').click();
  await page.locator("#solid-thickness").fill("unknown_thickness");
  await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator('[data-solid-segment="solid-creation:solid"]').click();await preview(full);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(0);
  assert.equal(await history("loft").count(),0);
  await page.locator("#loft").click();await dialog.waitFor({state:"visible"});
  await pick("section","region","F1");await pick("section","region","F3");await pick("section","region","F5");
  await page.locator("#solid-ruled").check();await preview(full);await apply.click();await volume(full,.1);
  await history("loft").dblclick();await dialog.waitFor({state:"visible"});
  assert.equal(await sectionList.locator("li").count(),3);
  await sectionList.getByRole("button",{name:/Удалить: Middle/}).click();
  await sectionList.getByRole("button",{name:/Поднять: End/}).click();
  const edited=(100+80+64)*20/3;
  await preview(edited);await apply.click();await volume(edited,.1);
  const lofted=await save();assert.deepEqual(JSON.parse(lofted).features.at(-1).params.profiles.map(p=>p.ref.sketch),["F5","F1"]);
  await open(lofted);await volume(edited,.1);
  const loftStep=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
  assert.match(await fs.readFile(await (await loftStep).path(),"utf8"),/MANIFOLD_SOLID_BREP/);
  console.log("PASS Sweep and Loft preview, validation, cancel, ordered references, history edit, reload and STEP");
 }

 // Split and Mirror use the native cutters, selection references and edit history.
 {
  const dialog=page.locator("#solid-dialog"),apply=page.locator("#solid-apply"),previewError=page.locator("#preview-error");
  const tools=page.locator("#solid-split-tool-list");
  const history=kind=>page.locator(`#features button:has(img[src="icons/${kind}.png"])`);
  const preview=expected=>page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&
   !document.querySelector("#solid-apply").disabled,expected);
  const plane=(key,ref)=>({kind:"plane",[key]:ref});
  const tool=ref=>page.locator("#solid-split-tool-add").selectOption(JSON.stringify(ref));
  await menuCommand("demo");await volume(12000);
  const seed=JSON.parse(await save());
  for(const [id,label,base,offset] of [["F3","Top 5","Top",5],["F4","Right 20","Right",20],["F5","Right 10","Right",10]]){
   seed.features.push({id,name:label,type:"plane",params:{type:"offset",refs:[{k:"plane",ref:{kind:"std",name:base}}],offset}});
  }
  const source=Buffer.from(JSON.stringify(seed));
  await open(source);await volume(12000,.1);await page.locator('[data-feature="F5"]').waitFor();
  await page.locator("#split").click();await dialog.waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await tool(plane("name","Top"));await previewError.waitFor({state:"visible"});
  assert(await apply.isDisabled());assert.match(await previewError.textContent(),/don't cut through/);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  assert.equal(await history("split").count(),0);
  await page.locator("#split").click();await dialog.waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await tool(plane("id","F3"));await tool(plane("id","F4"));await preview(12000);
  await apply.click();await volume(12000,.1);await page.waitForFunction(()=>document.body.dataset.meshes==="4");
  await history("split").dblclick();await dialog.waitFor({state:"visible"});
  assert.equal(await tools.locator("li").count(),2);
  await tools.getByRole("button",{name:/Удалить: Right 20/}).click();await tool(plane("id","F5"));
  await tools.getByRole("combobox",{name:/Top 5/}).selectOption("front");
  await tools.getByRole("combobox",{name:/Right 10/}).selectOption("back");
  await preview(1500);
  await page.waitForFunction(()=>document.querySelectorAll('[data-arrow-key="split"]').length===2);
  await apply.click();await volume(1500,.1);
  const splitFile=await save(),cut=JSON.parse(splitFile).features.at(-1);
  assert.deepEqual(cut.params.tools.map(t=>[t.ref.fid,t.both,t.flip]),[["F3",false,false],["F5",false,true]]);
  await open(splitFile);await volume(1500,.1);

  await open(source);await volume(12000,.1);
  await page.locator("#mirror").click();await dialog.waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await page.locator('[data-solid-segment="solid-op:intersect"]').click();
  await page.locator("#solid-scope").selectOption({index:0});
  await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator('[data-solid-segment="solid-op:new"]').click();await preview(24000);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  assert.equal(await history("mirror").count(),0);
  await page.locator("#mirror").click();await dialog.waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await preview(24000);await apply.click();await volume(24000,.1);
  await history("mirror").dblclick();await dialog.waitFor({state:"visible"});
  assert.deepEqual(JSON.parse(await page.locator("#solid-mirror-plane").inputValue()),plane("name","Right"));
  await page.locator("#solid-mirror-plane").selectOption(JSON.stringify(plane("id","F5")));
  await page.locator('[data-solid-segment="solid-op:remove"]').click();
  await page.locator("#solid-scope").selectOption({index:0});
  await preview(6000);await apply.click();await volume(6000,.1);
  const mirrorFile=await save(),params=JSON.parse(mirrorFile).features.at(-1).params;
  assert.equal(params.plane.fid,"F5");assert.equal(params.op,"remove");assert.equal(params.scope.length,1);
  await open(mirrorFile);await volume(6000,.1);
  const step=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
  assert.match(await fs.readFile(await (await step).path(),"utf8"),/MANIFOLD_SOLID_BREP/);
  await history("mirror").dblclick();await dialog.waitFor({state:"visible"});
  await page.locator("#solid-mirror-type").selectOption("features");
  await page.locator("#solid-body-features").selectOption(JSON.stringify("F2"));
  await page.locator("#solid-mirror-plane").selectOption(JSON.stringify(plane("name","Right")));
  await preview(24000);await apply.click();await volume(24000,.1);
  assert.deepEqual(JSON.parse(await save()).features.at(-1).params.features,["F2"]);
  console.log("PASS Split and Mirror validation, cancel, multi-cuts, edited sides and planes, feature replication, reload and STEP");
 }

 // Body patterns and transformations reuse the native geometry and the feature history.
 {
  const dialog=page.locator("#solid-dialog"),apply=page.locator("#solid-apply"),previewError=page.locator("#preview-error");
  const history=kind=>page.locator(`#features button:has(img[src="icons/${kind}.png"])`);
  const preview=expected=>page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&
   !document.querySelector("#solid-apply").disabled,expected);
  const std=name=>JSON.stringify({kind:"std",name});
  const pickBody=async kind=>{
   await page.locator("#"+kind).click();await dialog.waitFor({state:"visible"});
   await page.locator("#parts button").first().click();
  };
  const setupGrid=async ()=>{
   await page.locator("#solid-count").fill("2");await page.locator("#solid-spacing").fill("60");
   await page.locator("#solid-grid").check();await page.locator("#solid-count2").fill("2");await page.locator("#solid-spacing2").fill("50");
  };
  await menuCommand("demo");await volume(12000);
  await pickBody("linear_pattern");await page.locator("#solid-count").fill("2.5");
  await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await setupGrid();await preview(48000);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  assert.equal(await history("linear_pattern").count(),0);
  await pickBody("linear_pattern");await setupGrid();await preview(48000);await apply.click();await volume(48000,.1);
  await history("linear_pattern").dblclick();await dialog.waitFor({state:"visible"});
  assert(await page.locator("#solid-grid").isChecked());
  await page.locator("#solid-grid").uncheck();await page.locator("#solid-placement-axis").selectOption(std("Y"));
  await page.locator("#solid-count").fill("3");await page.locator("#solid-spacing").fill("40");
  await page.locator("#solid-placement-flip").check();await preview(36000);await apply.click();await volume(36000,.1);
  const grid=await save(),pattern=JSON.parse(grid).features.at(-1).params;
  assert.equal(pattern.count,3);assert.equal(pattern.spacing,40);assert.equal(pattern.flip,true);assert.equal(pattern.direction.name,"Y");
  await open(grid);await volume(36000,.1);

  await menuCommand("demo");await volume(12000);
  await pickBody("circular_pattern");await page.locator("#solid-count").fill("1");
  await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator("#solid-count").fill("4");await preview(48000);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  assert.equal(await history("circular_pattern").count(),0);
  await pickBody("circular_pattern");await page.locator("#solid-count").fill("4");await preview(48000);
  await apply.click();await volume(48000,.1);
  await history("circular_pattern").dblclick();await dialog.waitFor({state:"visible"});
  await page.locator("#solid-placement-axis").selectOption(std("Y"));
  await page.locator("#solid-count").fill("3");await page.locator("#solid-pattern-angle").fill("90");
  await preview(36000);await apply.click();await volume(36000,.1);
  const circular=await save(),arc=JSON.parse(circular).features.at(-1).params;
  assert.equal(arc.angle,90);assert.equal(arc.axis.name,"Y");await open(circular);await volume(36000,.1);

  await menuCommand("demo");await volume(12000);
  await pickBody("move");await page.locator("#solid-move-type").selectOption("scale");
  await page.locator("#solid-scale").fill("0");await previewError.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator("#solid-scale").fill("2");await preview(96000);
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  assert.equal(await history("move").count(),0);
  await pickBody("move");await page.locator("#solid-dx").fill("-10");await page.locator("#solid-rotation").fill("45");
  await preview(12000);await apply.click();await dialog.waitFor({state:"hidden"});await volume(12000,.1);
  await history("move").dblclick();await dialog.waitFor({state:"visible"});
  assert.equal(await page.locator("#solid-dx").inputValue(),"-10");assert.equal(await page.locator("#solid-rotation").inputValue(),"45");
  await page.locator("#solid-move-type").selectOption("scale");await page.locator("#solid-scale").fill("2");
  await page.locator("#solid-copy").check();await preview(108000);await apply.click();await volume(108000,.1);
  const moved=await save(),transform=JSON.parse(moved).features.at(-1).params;
  assert.equal(transform.type,"scale");assert.equal(transform.scale,2);assert.equal(transform.copy,true);
  await open(moved);await volume(108000,.1);
  const step=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
  assert.match(await fs.readFile(await (await step).path(),"utf8"),/MANIFOLD_SOLID_BREP/);
  console.log("PASS body patterns and Transform validation, cancel, grid, edited axes and parameters, reload and STEP");
 }

 // Import STEP in the workbench, including units embedded in the source file.
 {
  await menuCommand("demo");await volume(12000);
  const download=page.waitForEvent("download",{timeout:90000});await menuCommand("step");
  const step=await fs.readFile(await (await download).path(),"utf8");
  assert.match(step,/SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
  const centimeters=step.replace("SI_UNIT(.MILLI.,.METRE.)","SI_UNIT(.CENTI.,.METRE.)");
  const load=(name,text)=>page.locator("#step-file").setInputFiles({name,mimeType:"application/step",buffer:Buffer.from(text)});
  await menuCommand("new");await volume(0);
  await page.locator("#units").selectOption("cm");
  const picker=page.waitForEvent("filechooser");await menuCommand("import-step");
  await (await picker).setFiles({name:"centimeters.STP",mimeType:"application/step",buffer:Buffer.from(centimeters)});
  await volume(12000000,.1);
  const feature=page.locator("#features button").filter({hasText:"Импорт centimeters.STP"});
  await feature.waitFor();
  await page.locator("#undo").click();await volume(0);await page.locator("#redo").click();await volume(12000000,.1);
  const imported=await save(),stored=JSON.parse(imported).features.at(-1);
  assert.equal(stored.type,"import");assert(stored.params.brep);assert.equal(stored.params.data,undefined);
  await open(imported);await volume(12000000,.1);assert.equal(await page.locator("#units").inputValue(),"cm");
  await page.locator("#mirror").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-24000000)<.1&&
   !document.querySelector("#solid-apply").disabled);
  await page.locator("#solid-apply").click();await volume(24000000,.1);
  const mirrored=await save();
  await load("broken.step","This is not STEP");await page.locator("#errors").waitFor({state:"visible"});
  assert.match(await page.locator("#errors").textContent(),/Не удалось прочитать STEP/);
  assert.deepEqual(JSON.parse(await save()).features,JSON.parse(mirrored).features);
  console.log("PASS STEP source units, undo/redo, BREP roundtrip, modeling and invalid file rollback");
 }

 // Insert a closed DXF contour and circular hole using the drawing's units.
 {
  const dxf=[0,"SECTION",2,"HEADER",9,"$ACADVER",1,"AC1015",9,"$INSUNITS",70,5,0,"ENDSEC",
   0,"SECTION",2,"ENTITIES",0,"LWPOLYLINE",100,"AcDbEntity",8,"0",100,"AcDbPolyline",90,4,70,1,
   10,0,20,0,10,3,20,0,10,3,20,2,10,0,20,2,
   0,"CIRCLE",100,"AcDbEntity",8,"0",100,"AcDbCircle",10,1.5,20,1,40,.5,0,"ENDSEC",0,"EOF",""];
  await menuCommand("new");await volume(0);
  await page.locator("#units").selectOption("mm");await beginSketch();
  const file=page.waitForEvent("filechooser");await page.locator("#sk-import-dxf").click();
  await (await file).setFiles({name:"profile.dxf",mimeType:"image/vnd.dxf",buffer:Buffer.from(dxf.join("\n"))});
  await objects(5);
  const before=await page.locator("#sk-info").getAttribute("data-revision");
  await page.locator("#sk-dxf-file").setInputFiles({name:"broken.dxf",mimeType:"image/vnd.dxf",buffer:Buffer.from("bad DXF")});
  await page.locator("#errors").waitFor({state:"visible"});
  assert.match(await page.locator("#errors").textContent(),/Не удалось прочитать DXF/);
  assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),before);
  await page.locator("#sk-undo").click();await objects(0);
  await page.locator("#sk-redo").click();await objects(5);
  await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  const profile=await save(),entities=Object.values(JSON.parse(profile).features[0].params.sketch.entities);
  assert.equal(entities.filter(e=>e.type==="line").length,4);
  assert.equal(entities.find(e=>e.type==="circle").r,5);
  await open(profile);await volume(0);await extrudeSketch();
  await page.locator("#solid-value").fill("10");
  const area=600-25*Math.PI;
  for(const region of await page.locator("#solid-regions input").all()){
   await region.setChecked(Math.abs(Number(await region.getAttribute("data-area"))-area)<.01);
  }
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&
   !document.querySelector("#solid-apply").disabled,area*10);
  await page.locator("#solid-apply").click();await volume(area*10,.1);
  console.log("PASS DXF units, sketch undo/redo, malformed file rollback, re-open and extrude with hole");
 }

 // Import an SVG profile with a native elliptical hole and a physical viewport size.
 {
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="4cm" height="30mm" viewBox="10 20 80 60">
   <g transform="translate(20 30)"><rect width="60" height="40"/>
    <path d="M20 20 a10 8 0 0 1 20 0 a10 8 0 0 1 -20 0 Z"/>
   </g></svg>`;
  await menuCommand("new");await volume(0);await page.locator("#units").selectOption("mm");await beginSketch();
  const file=page.waitForEvent("filechooser");await page.locator("#sk-import-svg").click();
  await (await file).setFiles({name:"profile.svg",mimeType:"image/svg+xml",buffer:Buffer.from(svg)});
  await objects(6);
  const before=await page.locator("#sk-info").getAttribute("data-revision");
  await page.locator("#sk-svg-file").setInputFiles({name:"broken.svg",mimeType:"image/svg+xml",
   buffer:Buffer.from('<svg><rect width="20" height="20"/><path d="M0 0 L"/></svg>')});
  await page.locator("#errors").waitFor({state:"visible"});
  assert.match(await page.locator("#errors").textContent(),/Не удалось прочитать SVG/);
  assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),before);
  await page.locator("#sk-undo").click();await objects(0);
  await page.locator("#sk-redo").click();await objects(6);
  await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  const profile=await save(),entities=Object.values(JSON.parse(profile).features[0].params.sketch.entities);
  assert.equal(entities.filter(e=>e.type==="ellipse_arc").length,2);
  assert.equal(entities.filter(e=>e.type==="line").length,4);
  await open(profile);await volume(0);await extrudeSketch();
  await page.locator("#solid-value").fill("10");
  const area=600-20*Math.PI;
  for(const region of await page.locator("#solid-regions input").all()){
   await region.setChecked(Math.abs(Number(await region.getAttribute("data-area"))-area)<.01);
  }
  await page.waitForFunction(v=>Math.abs(Number(document.body.dataset.previewVolume)-v)<.1&&
   !document.querySelector("#solid-apply").disabled,area*10);
  await page.locator("#solid-apply").click();await volume(area*10,.1);
  console.log("PASS SVG physical size and viewBox, native ellipse, failed partial import rollback, undo/redo and extrusion");
 }

 // The unitless STL uses millimeters even when the workbench displays centimeters.
 {
  await menuCommand("demo");await volume(12000);
  const download=page.waitForEvent("download",{timeout:90000});await menuCommand("stl");
  const mesh=await fs.readFile(await (await download).path());
  assert.equal(mesh.length,84+50*mesh.readUInt32LE(80));
  await menuCommand("new");await volume(0);await page.locator("#units").selectOption("cm");
  const file=page.waitForEvent("filechooser");await menuCommand("import-stl");
  await (await file).setFiles({name:"geometry.STL",mimeType:"model/stl",buffer:mesh});
  await volume(12000,.1);
  await page.locator("#features button").filter({hasText:"Импорт geometry.STL"}).waitFor();
  await page.locator("#undo").click();await volume(0);
  await page.locator("#redo").click();await volume(12000,.1);
  const stored=await save(),feature=JSON.parse(stored).features[0];
  assert.equal(feature.type,"import");assert(feature.params.brep);assert.equal(feature.params.data,undefined);
  await open(stored);await volume(12000,.1);assert.equal(await page.locator("#units").inputValue(),"cm");
  await page.locator("#mirror").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-24000)<.1&&
   !document.querySelector("#solid-apply").disabled);
  await page.locator("#solid-apply").click();await volume(24000,.1);
  const mirrored=await save();
  await page.locator("#stl-file").setInputFiles({name:"broken.stl",mimeType:"model/stl",buffer:Buffer.from("bad STL")});
  await page.locator("#errors").waitFor({state:"visible"});
  assert.match(await page.locator("#errors").textContent(),/Не удалось прочитать STL/);
  assert.deepEqual(JSON.parse(await save()).features,JSON.parse(mirrored).features);
  console.log("PASS STL millimeter coordinates, undo/redo, BREP roundtrip, mirror and malformed file rollback");
 }

 // The 3MF download contains a solid in millimeters, independent of display units.
 {
  await menuCommand("demo");await volume(12000);await page.locator("#units").selectOption("cm");
  const download=page.waitForEvent("download",{timeout:90000});await menuCommand("export-3mf");
  const model=await download;assert.equal(model.suggestedFilename(),"model.3mf");
  const {execFileSync}=await import("node:child_process");
  const reader=`import json, sys, zipfile, xml.etree.ElementTree as ET
with zipfile.ZipFile(sys.argv[1]) as archive:
    root = ET.fromstring(archive.read('3D/3dmodel.model'))
ns = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
vertices = root.findall('.//m:vertex', ns)
dimensions = [max(float(v.get(a)) for v in vertices) - min(float(v.get(a)) for v in vertices) for a in 'xyz']
print(json.dumps([root.get('unit'), dimensions, len(root.findall('.//m:triangle', ns)), len(root.findall('.//m:item', ns))]))`;
  const result=JSON.parse(execFileSync("python3",["-c",reader,await model.path()],{encoding:"utf8"}));
  assert.deepEqual(result,["millimeter",[40,30,10],12,1]);
  await volume(12000);
  console.log("PASS 3MF export from the workbench, millimeter model and 12 triangles");
 }

 // The gear is native feature history with dimensional input and an editable reference plane.
 {
  await menuCommand("new");await volume(0);await page.locator("#units").selectOption("cm");
  const dialog=page.locator("#solid-dialog"),apply=page.locator("#solid-apply"),
   error=page.locator("#preview-error"),teeth=page.locator("#solid-gear-teeth");
  const preview=()=>page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>0&&
   !document.querySelector("#solid-apply").disabled);
  await page.locator("#spur_gear").click();await dialog.waitFor({state:"visible"});
  assert.equal(await page.locator("#solid-gear-module").inputValue(),"0.2");
  await teeth.fill("20.5");await error.waitFor({state:"visible"});assert(await apply.isDisabled());
  await teeth.fill("20");await preview();
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(0);
  assert.equal(await page.locator('#features button:has(img[src="icons/spur_gear.png"])').count(),0);
  await page.locator("#spur_gear").click();await preview();
  const before=Number(await page.locator("body").getAttribute("data-preview-volume"));
  await apply.click();await volume(before,.1);
  const original=await save(),feature=JSON.parse(original).features[0];
  assert.equal(feature.type,"spur_gear");assert.equal(feature.params.module,2);assert.equal(feature.params.teeth,20);
  await open(original);await volume(before,.1);
  await page.locator(`#features button[data-feature="${feature.id}"]`).dblclick();await dialog.waitFor({state:"visible"});
  assert.equal(await teeth.inputValue(),"20");
  await teeth.fill("24");await page.locator("#solid-gear-thickness").fill("1");
  await page.locator("#solid-gear-plane").selectOption(JSON.stringify({kind:"plane",name:"Front"}));
  await page.waitForFunction(v=>Number(document.body.dataset.previewVolume)>v*1.5&&
   !document.querySelector("#solid-apply").disabled,before);
  const after=Number(await page.locator("body").getAttribute("data-preview-volume"));
  await apply.click();await volume(after,.1);
  const edited=JSON.parse(await save()).features[0];
  assert.equal(edited.id,feature.id);assert.equal(edited.params.thickness,10);assert.equal(edited.params.teeth,24);
  assert.equal(edited.params.plane.name,"Front");
  await menuCommand("print-check");
  await page.locator('#print-check-status[data-state="ok"]').waitFor({timeout:90000});
  assert.match(await page.locator("#print-check-parts").textContent(),/5,2 × 1 × 5,2 см/);
  await page.locator("#print-check-close").click();
  const download=page.waitForEvent("download",{timeout:90000});await menuCommand("export-3mf");
  const model=await download;assert.equal(model.suggestedFilename(),"model.3mf");
  assert.equal((await fs.readFile(await model.path())).subarray(0,2).toString(),"PK");
  console.log("PASS native gear validation, cancel, dimensions, reopened plane and parameter edit, and 3MF");
 }

 // The catalog builds an editable physical screw and nut on a shared axis.
 {
  await menuCommand("new");await volume(0);await page.locator("#units").selectOption("cm");
  const dialog=page.locator("#solid-dialog"),apply=page.locator("#solid-apply"),
   error=page.locator("#preview-error"),family=page.locator("#solid-standard-family"),
   size=page.locator("#solid-standard-size"),length=page.locator("#solid-standard-length"),
   threaded=page.locator("#solid-standard-threaded");
  const preview=()=>page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>0&&
   !document.querySelector("#solid-apply").disabled);
  const previewVolume=async()=>{await preview();return Number(await page.locator("body").getAttribute("data-preview-volume"));};
  const start=async()=>{await page.locator("#standard_part").click();await dialog.waitFor({state:"visible"});};
  await start();await family.selectOption("iso7089");
  assert(await length.isHidden()&&await threaded.isHidden());
  await family.selectOption("iso4017");await size.selectOption("M3");
  await length.fill("-1");await error.waitFor({state:"visible"});assert(await apply.isDisabled());
  await page.locator("#solid-cancel").click();await dialog.waitFor({state:"hidden"});await volume(0);
  await start();await size.selectOption("M3");await length.fill("0.5");await threaded.check();
  assert.match(await page.locator("#solid-standard-pitch").textContent(),/0,5 мм/);
  const screw=await previewVolume();await apply.click();await volume(screw,.1);
  await start();await family.selectOption("iso4032");await size.selectOption("M3");await threaded.check();
  await page.locator("#solid-standard-offset").fill("-0.45");await page.locator("#solid-standard-clearance").fill("0.015");
  const pair=await previewVolume();assert(pair>screw);await apply.click();await volume(pair,.1);
  const original=await save(),parts=JSON.parse(original).features;
  assert.equal(parts[0].params.length,5);assert.equal(parts[1].params.offset,-4.5);assert.equal(parts[1].params.clearance,.15);
  await open(original);await volume(pair,.1);
  await page.locator(`#features button[data-feature="${parts[0].id}"]`).dblclick();await dialog.waitFor({state:"visible"});
  assert.equal(await length.inputValue(),"0.5");assert(await threaded.isChecked());
  await length.fill("0.6");const edited=await previewVolume();assert(edited>screw);
  await apply.click();await volume(edited+pair-screw,.1);
  assert.equal(JSON.parse(await save()).features[0].params.length,6);
  await menuCommand("print-check");
  await page.locator('#print-check-status[data-state="ok"]').waitFor({timeout:90000});
  assert.match(await page.locator("#print-check-parts").textContent(),/× 0,8 см/);
  await page.locator("#print-check-close").click();
  const download=page.waitForEvent("download",{timeout:90000});await menuCommand("export-3mf");
  const model=await download;assert.equal(model.suggestedFilename(),"model.3mf");
  assert.equal((await fs.readFile(await model.path())).subarray(0,2).toString(),"PK");
  console.log("PASS catalog sizes, validation, threaded connection, reopened edit and 3MF");
 }

 // The print report gives exact dimensions and separates surfaces and touching from overlapping solids.
 {
  await menuCommand("demo");await volume(12000);await page.locator("#units").selectOption("mm");
  await menuCommand("print-check");
  await page.locator('#print-check-status[data-state="ok"]').waitFor();
  assert.match(await page.locator("#print-check-parts").textContent(),/40 × 30 × 10 мм/);
  await page.keyboard.press("Escape");await page.locator("#print-check-dialog").waitFor({state:"hidden"});
  await page.locator("#linear_pattern").click();await page.locator("#solid-dialog").waitFor({state:"visible"});
  await page.locator("#parts button").first().click();
  await page.locator("#solid-count").fill("2");await page.locator("#solid-spacing").fill("20");
  await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-24000)<.1&&
   !document.querySelector("#solid-apply").disabled);
  await page.locator("#solid-apply").click();await volume(24000,.1);
  const surface=`solid surface
facet normal 0 0 1
outer loop
vertex 100 0 0
vertex 110 0 0
vertex 100 10 0
endloop
endfacet
endsolid surface
`;
  await page.locator("#stl-file").setInputFiles({name:"surface.stl",mimeType:"model/stl",buffer:Buffer.from(surface)});
  await page.waitForFunction(()=>document.body.dataset.meshes==="3");
  await volume(24000,.1);
  const before=JSON.parse(await save()).features;
  await menuCommand("print-check");await page.locator("#print-check-dialog").waitFor({state:"visible"});
  await page.waitForFunction(()=>document.querySelectorAll("#print-check-parts button").length===3);
  assert.match(await page.locator("#print-check-parts").textContent(),/40 × 30 × 10 мм/);
  assert.match(await page.locator("#print-check-parts").textContent(),/Открытая поверхность или кривая/);
  assert.match(await page.locator("#print-check-overlaps").textContent(),/6\s?000 мм³/);
  await page.locator('#print-check-overlaps button[aria-pressed="true"]').waitFor();
  const surfaceRow=page.locator("#print-check-parts button").last();
  assert.match(await surfaceRow.textContent(),/Проблемных рёбер — 3/);
  await page.screenshot({path:"webcad-print-overlap.png"});
  await surfaceRow.click();assert.equal(await surfaceRow.getAttribute("aria-pressed"),"true");
  await page.screenshot({path:"webcad-print-boundary.png"});
  await page.locator("#print-check-close").click();await page.locator("#print-check-dialog").waitFor({state:"hidden"});
  assert.deepEqual(JSON.parse(await save()).features,before);
  console.log("PASS print check detects open geometry and overlap, reports dimensions, and leaves history intact");
 }

 // Create a hinge from the two upper circular edges in the fitted 1280 × 900 view.
 {
  const waitAssembly=async()=>{
   await page.locator('#asm-dialog[aria-busy="false"]').waitFor();
   assert.equal(await page.locator("#asm-status.asm-warning").count(),0,await page.locator("#asm-status").textContent());
  };
  async function action(id){await page.locator("#asm-"+id).click();await waitAssembly();}
  async function saveAssembly(){
   const download=page.waitForEvent("download");
   await action("save");
   return JSON.parse(await fs.readFile(await (await download).path(),"utf8"));
  }
  await menuCommand("new");await volume(0);
  const buffer=await fs.readFile(new URL("../examples/hinge_parts.fshape",import.meta.url));
  await page.locator("#file").setInputFiles({name:"hinge_parts.fshape",mimeType:"application/json",buffer});
  await page.locator('#parts [data-part="F6:p1"]').waitFor();
  await menuCommand("drawing");
  const drawingDialog=page.locator("#drawing-dialog"),paper=drawingDialog.locator("svg");
  await paper.waitFor({state:"visible"});
  assert.equal(await paper.getAttribute("viewBox"),"0 0 297 210");
  assert.match(await drawingDialog.locator("output").textContent(),/1:2/);
  assert(await paper.locator("circle").count()>0&&await paper.locator("[stroke-dasharray]").count()>0);
  assert.equal(await paper.getAttribute("data-views"),"4");
  const paperClick=async(x,y)=>{
   const r=await paper.boundingBox();
   await page.mouse.click(r.x+x/297*r.width,r.y+(1-y/210)*r.height);
  };
  // Project another view from the front view and place it to its right.
  await drawingDialog.locator("#drawing-projection").click();
  await paperClick(92,159.5);
  await paperClick(145,160);
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.views==="5");
  // Dimension the plate depth edge at 10 mm, then undo and redo it.
  await drawingDialog.locator("#drawing-dimension").click();
  await paperClick(71.6437,154.5234);
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.annotations==="1");
  assert.equal(await drawingDialog.locator('svg text[data-layer="DIM"]').textContent(),"10");
  await drawingDialog.locator("#drawing-undo").click();
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.annotations==="0");
  await drawingDialog.locator("#drawing-redo").click();
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.annotations==="1");
  page.once("dialog",dialog=>dialog.accept());
  await drawingDialog.locator("#drawing-reset").click();
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.views==="4");
  await drawingDialog.locator("#drawing-undo").click();
  await page.waitForFunction(()=>document.querySelector("#drawing-dialog svg")?.dataset.annotations==="1");
  for(const [id,header] of [["drawing-dxf","AC1024"],["drawing-pdf","%PDF-1.4"]]){
   const pending=page.waitForEvent("download",{timeout:90000});
   await drawingDialog.locator("#"+id).click();
   const data=await fs.readFile(await (await pending).path());
   assert(data.toString("latin1",0,120).includes(header),id+" export header");
  }
  await drawingDialog.locator("#drawing-close").click();
  await paper.waitFor({state:"detached"});
  const withSheet=await save();
  assert.equal(JSON.parse(withSheet).drawing.views.length,5);
  await menuCommand("new");await volume(0);
  await open(withSheet);
  await page.locator('#parts [data-part="F6:p1"]').waitFor();
  await page.locator('#features button[data-feature="F2"]').dblclick();
  await page.locator("#solid-value").fill("14");await page.locator("#solid-apply").click();
  await page.locator("#solid-dialog").waitFor({state:"hidden"});
  await menuCommand("drawing");
  await paper.waitFor({state:"visible"});
  assert.equal(await paper.getAttribute("data-views"),"5");
  assert.equal(await paper.getAttribute("data-annotations"),"1");
  assert.equal(await drawingDialog.locator('svg text[data-layer="DIM"]').textContent(),"14");
  await page.keyboard.press("Escape");await paper.waitFor({state:"detached"});
  await page.locator('#features button[data-feature="F2"]').dblclick();
  await page.locator("#solid-value").fill("10");await page.locator("#solid-apply").click();
  await page.locator("#solid-dialog").waitFor({state:"hidden"});
  console.log("PASS linked drawing views, rebuilt dimensions and verified PDF/DXF exports");
  await page.locator("#assembly").click();await waitAssembly();
  for(const part of ["F2:p1","F4:p1"]){
   await page.selectOption("#asm-source",part);await action("insert");
  }
  await action("start");await action("edge");
  await page.selectOption("#asm-type","revolute");
  const canvas=await page.locator("#asm-canvas").boundingBox();
  for(const [x,y] of [[.252,.339],[.584,.51]]){
   await page.mouse.click(canvas.x+canvas.width*x,canvas.y+canvas.height*y);
  }
  await action("mate");
  assert.match(await page.locator("#asm-dof").textContent(),/· 1$/);
  await action("forward");
  assert.match(await page.locator("#asm-position").textContent(),/30°/);
  await action("undo");await page.locator("[data-mate]").click();
  assert.match(await page.locator("#asm-position").textContent(),/^Угол 0°/);
  await action("redo");
  const saved=await saveAssembly();
  await action("new");
  await page.locator("#asm-file").setInputFiles({name:"hinge.fasm",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(saved))});
  await page.locator("[data-mate]").waitFor();await waitAssembly();
  assert(await page.locator("#asm-copy").isHidden());
  await page.locator("#asm-close").click();
  await page.locator('#features button[data-feature="F2"]').dblclick();
  await page.locator("#solid-value").fill("14");await page.locator("#solid-apply").click();
  await page.locator("#solid-dialog").waitFor({state:"hidden"});
  await page.locator("#assembly").click();await waitAssembly();
  await page.locator("[data-mate]").click();
  assert.match(await page.locator("#asm-position").textContent(),/30°/);
  assert.match(await page.locator("#asm-dof").textContent(),/· 1$/);
  const rebuilt=await saveAssembly();
  assert(Math.abs(rebuilt.instances[1].T[2][3]-saved.instances[1].T[2][3]-4)<1e-5);
  await action("check");assert.match(await page.locator("#asm-report").textContent(),/· 0$/);
  await page.locator("#asm-close").click();
  await menuCommand("demo");await volume(12000);
  await page.locator("#assembly").click();await waitAssembly();
  await action("insert");await action("insert");
  const dx=(await saveAssembly()).instances[1].T[0][3];
  await page.locator("#asm-x").fill(String(20-dx));await action("move");await action("check");
  assert.match(await page.locator("#asm-report").textContent(),/6000 мм³/);
  await action("undo");assert.equal(await page.locator("#asm-report").textContent(),"");
  await saveAssembly();await page.locator("#asm-close").click();
  console.log("PASS assembly edge picks, hinge motion, source rebuild after reopening, overlap and undo");
 }

 // Interaction parity: box selection, live native drag and dimensions with expressions.
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");await conAt(-30,-10,true);await conAt(-10,-10,true);await objects(1);
 await sketchTool("line");await conAt(-30,10,true);await conAt(-10,10,true);await objects(2);
 await sketchTool("select");
 async function dragAt(x1,y1,x2,y2){await page.mouse.move(...await screenPoint(x1,y1));await page.mouse.down();await page.mouse.move(...await screenPoint(x2,y2),{steps:8});await page.mouse.up();}
 await dragAt(-35,-5,-5,-15);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("выбрано: 1"));
 await dragAt(-15,15,-25,5);
 await page.waitForFunction(()=>document.querySelector("#sk-info").textContent.includes("выбрано: 1"));
 await page.mouse.move(...await screenPoint(-20,-10));await page.mouse.down();
 const liveRev=Number(await page.locator("#sketch-canvas").getAttribute("data-drag-preview")||0);
 await page.mouse.move(...await screenPoint(-15,-20),{steps:8});
 await page.waitForFunction(n=>Number(document.querySelector("#sketch-canvas").dataset.dragPreview)>n,liveRev);
 const committedRev=await page.locator("#sk-info").getAttribute("data-revision");
 await page.mouse.up();await page.waitForFunction(r=>document.querySelector("#sk-info").dataset.revision!==r&&document.body.dataset.status==="Готово",committedRev);
 await page.locator("#sk-undo").click();await objects(2);await page.locator("#sk-redo").click();await objects(2);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const moved=JSON.parse((await save()).toString()).features[0].params.sketch,ml=Object.values(moved.entities)[0];
 assert(Math.abs(moved.points[ml.p1][0]+25)<.15);assert(Math.abs(moved.points[ml.p1][1]+20)<.15);
 console.log("PASS window and crossing selection, live native entity drag and undo/redo");
 await menuCommand("new");await volume(0);
 await createVariable("width","fixed_length","20");
 await beginSketch();
 await sketchTool("line");await conAt(-30,-10,true);await conAt(-10,-10,true);await objects(1);
 await page.locator("#sk-offer-value").fill("#width + 5 mm");await page.locator("#sk-offer-value").press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="#width + 5 mm");
 await sketchTool("select");
 const label=page.locator("#dimension-overlay .dimension-label").first(),lb=await label.boundingBox();
 const posRev=await page.locator("#sk-info").getAttribute("data-revision");
 await page.mouse.move(lb.x+lb.width/2,lb.y+lb.height/2);await page.mouse.down();await page.mouse.move(...await screenPoint(-20,-25),{steps:6});await page.mouse.up();
 await page.waitForFunction(r=>document.querySelector("#sk-info").dataset.revision!==r&&document.body.dataset.status==="Готово",posRev);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const vs=JSON.parse((await save()).toString()),vc=vs.features[1].params.sketch.constraints.find(c=>c.type==="distance");
 assert.equal(vc.expr,"#width + 5 mm");assert.equal(vc.value,25);assert(Math.abs(vc.pos[1]+25)<.15);
 console.log("PASS variable expression dimension and draggable annotation");
 // Inline creation and completion must work without leaving the sketch.
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");await conAt(-30,-10,true);await conAt(-10,-10,true);await objects(1);
 const offer=page.locator("#sk-offer-value");
 await offer.fill("#span + 5 mm");
 page.once("dialog",async d=>{assert(d.message().includes("#span"));await d.accept("20");});
 await offer.press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-pending-variables").textContent.includes("#span = 20")&&document.querySelector("#sk-constraints input")?.value==="#span + 5 mm");
 await page.locator("#sk-undo").click();
 await page.waitForFunction(()=>document.querySelector("#sk-pending-variables").hidden&&document.querySelectorAll("#sk-constraints input").length===0);
 await page.locator("#sk-redo").click();
 await page.waitForFunction(()=>!document.querySelector("#sk-pending-variables").hidden&&document.querySelector("#sk-constraints input")?.value==="#span + 5 mm");
 await sketchTool("select");
 await page.locator("#dimension-overlay .dimension-label").first().dblclick();
 const dimInput=page.locator("#dimension-overlay .dimension-input");
 await dimInput.fill("2 * #sp");
 await page.locator("#variable-completion [data-variable-name=span]").waitFor({state:"visible"});
 await dimInput.press("ArrowDown");await dimInput.press("Enter");
 assert.equal(await dimInput.inputValue(),"2 * #span");
 await dimInput.press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="2 * #span");
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const iv=JSON.parse((await save()).toString());
 assert.equal(iv.features[0].type,"measure_value");assert.equal(iv.features[0].params.name,"span");
 assert.equal(iv.features[1].params.sketch.constraints.find(c=>c.type==="distance").value,40);
 assert.equal(iv.features[1].params.sketch.constraints.find(c=>c.type==="distance").expr,"2 * #span");
 console.log("PASS inline variable creation, keyboard completion, sketch undo/redo and native feature order");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");await conAt(-30,-10,true);await conAt(-10,-10,true);await objects(1);
 await offer.fill("#discarded");page.once("dialog",async d=>d.dismiss());await offer.press("Enter");
 assert(await page.locator("#sk-pending-variables").isHidden());
 await offer.fill("#discarded");page.once("dialog",async d=>d.accept("20"));await offer.press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-pending-variables").textContent.includes("#discarded"));
 await page.locator("#sk-cancel").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 const cv=JSON.parse((await save()).toString());assert.equal(cv.features.length,0);
 console.log("PASS cancelled inline prompt and cancelled sketch leave no orphan variables");
 // Solid dialog parity: two-sided extrusion, existing feature edit, open curves,
 // arbitrary axis and edge operations with real native previews.
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("rect");await conAt(-30,-10,true);await conAt(-10,0,true);await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await extrudeSketch();await page.locator("#solid-value").fill("5");
 await page.locator("#solid-second").check();await page.locator("#solid-depth2").fill("7");
 const area=Number(await page.locator("#solid-regions input").getAttribute("data-area"));
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-a*12)<.1,area);
 await page.locator("#solid-apply").click();await volume(area*12,.1);
 await page.locator("#features button").last().dblclick();await page.locator("#solid-dialog").waitFor({state:"visible"});
 assert(await page.locator("#solid-second").isChecked());assert.equal(await page.locator("#solid-depth2").inputValue(),"7");
 await page.locator("#solid-end").selectOption("symmetric");await page.locator("#solid-value").fill("10");
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-a*10)<.1,area);
 await page.locator("#solid-apply").click();await volume(area*10,.1);
 const sf=JSON.parse((await save()).toString());assert.equal(sf.features.length,2);assert.equal(sf.features[1].params.end,"symmetric");
 console.log("PASS two-sided extrusion, edit with original history position and symmetric end");
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("line");await conAt(-20,-10,true);await conAt(-20,10,true);await objects(1);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await page.locator("#extrude").click();await page.locator('[data-solid-segment="solid-creation:surface"]').click();
 await page.locator("#solid-curves").selectOption({index:0});await page.locator("#solid-value").fill("5");
 await page.waitForFunction(()=>Number(document.body.dataset.previewArea)>90);
 await page.locator('[data-solid-segment="solid-creation:thin"]').click();await page.locator("#solid-thickness").fill("2");
 await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>190);
 await page.locator("#solid-cancel").click();
 await page.locator("#revolve").click();await page.locator('[data-solid-segment="solid-creation:surface"]').click();
 await page.locator("#solid-curves").selectOption({index:0});await page.locator("#solid-axis-std").selectOption("Y");
 await page.waitForFunction(()=>Number(document.body.dataset.previewArea)>2400);
 await page.locator("#solid-cancel").click();
 console.log("PASS surface and thin open-sketch profiles; full revolve preview");
 await menuCommand("demo");await volume(12000);
 await page.locator("#fillet").click();await pickDemoTopEdge();await page.locator("#solid-variable").check();
 await page.locator("#solid-value").fill("1");await page.locator("#solid-radius2").fill(".5");
 await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>11000&&Number(document.body.dataset.previewVolume)<12000);
 await page.locator("#solid-cancel").click();
 await page.locator("#chamfer").click();await pickDemoTopEdge();await page.locator("#solid-chamfer-type").selectOption("two");await page.locator("#solid-distance2").fill(".5");
 await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>11000&&Number(document.body.dataset.previewVolume)<12000);
 await page.locator("#solid-apply").click();await page.waitForFunction(()=>document.querySelector("#solid-dialog").hidden);await noError();
 const blend=JSON.parse((await save()).toString()).features.at(-1);assert.equal(blend.params.type,"two");assert.equal(blend.params.distance2,.5);
 console.log("PASS variable fillet and two-distance chamfer");
 await menuCommand("demo");await volume(12000);
 await menuCommand("view-top");
 const modelView=await page.locator("#view").boundingBox();
 const centre=[modelView.x+modelView.width/2,modelView.y+modelView.height/2];
 await page.mouse.click(...centre);
 const firstFace=await page.locator("#selection-info").textContent();
 assert.match(firstFace,/^Грань /);
 await page.keyboard.press("Tab");
 await page.screenshot({path:"webcad-overlapping-face.png"});
 await page.mouse.click(...centre);
 const hiddenFace=await page.locator("#selection-info").textContent();
 assert.match(hiddenFace,/^Грань /);assert.notEqual(hiddenFace,firstFace);
 await page.mouse.click(...centre);
 assert.equal(await page.locator("#selection-info").textContent(),firstFace);
 console.log("PASS Tab selects a face behind another face in the viewport");

 await page.locator("#extrude").click();
 await page.locator("#solid-end").selectOption("up_to_face");
 await page.locator('[data-plane="Top"]').click();
 await page.locator('[data-solid-segment="solid-op:new"]').click();
 await page.locator("#solid-offset").fill("2 mm");
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-21600)<.1);
 await page.locator("#solid-second").check();
 await page.locator("#solid-end2").selectOption("symmetric");
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-31200)<.1);
 // Docking the operation panel changes the width of the picking surface.
 const solidView=await page.locator("#view").boundingBox();
 const pixelsPerMm=()=>page.locator("#scale-bar").evaluate(bar=>
  new Promise(resolve=>requestAnimationFrame(()=>resolve(Number(bar.dataset.pixelsPerMm)))));
 const viewScale=await pixelsPerMm(),worldSpan=solidView.height/viewScale;
 await page.mouse.click(solidView.x+solidView.width/2+(worldSpan*.24-20)*viewScale,solidView.y+solidView.height/2+15*viewScale);
 assert.equal(await page.locator("#solid-target").inputValue(),"");
 console.log("PASS viewport face profile, offset to a plane, mirrored second end and removing the plane");
 await page.locator("#solid-second").uncheck();
 await page.locator("#solid-end").selectOption("up_to_vertex");
 await page.locator("#solid-offset").fill("0");
 const corner=[solidView.x+solidView.width/2+20*viewScale,solidView.y+solidView.height/2-15*viewScale];
 await page.mouse.move(...corner);
 await page.locator("#view > canvas").first().focus();
 await page.keyboard.press("Tab");
 await page.mouse.click(...corner);
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-24000)<.1);
 await page.locator("#solid-cancel").click();await volume(12000);
 console.log("PASS Tab selects a model vertex under a nearer vertex for an up-to extrusion");

 // The back vertical edge lies behind the top face in this isometric view.
 await page.locator('[data-view="iso"]').click();
 const mode=page.locator("#edge-mode");
 const viewMenu=mode.locator("xpath=ancestor::details[1]/summary");
 await viewMenu.click();await mode.check();
 const isoView=await page.locator("#view").boundingBox(),ppu=await pixelsPerMm();
 const hiddenEdge=[
  isoView.x+isoView.width/2+(-20+15)/Math.sqrt(2)*ppu,
  isoView.y+isoView.height/2-(20+15-2)/Math.sqrt(6)*ppu
 ];
 await page.mouse.click(...hiddenEdge);
 assert.equal(await page.locator("#selection-info").textContent(),"");
 await page.keyboard.press("Tab");
 await page.screenshot({path:"webcad-hidden-edge.png"});
 await page.mouse.click(...hiddenEdge);
 assert.equal(await page.locator("#selection-info").textContent(),"Рёбра: 1");
 await viewMenu.click();await mode.uncheck();
 console.log("PASS ordinary edge picking respects occlusion and Tab can choose the hidden edge");

 await menuCommand("new");await volume(0);
 for(const [x1,x2] of [[-26,-12],[12,26]]){
  await beginSketch();
  await sketchTool("rect");await conAt(x1,-6,true);await conAt(x2,6,true);await objects(4);
  await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 }
 await extrudeSketch();
 await page.locator("#solid-value").fill("10");
 const rightArea=Number(await page.locator("#solid-regions input:checked").getAttribute("data-area"));
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-10*a)<.1,rightArea);
 await menuCommand("view-top");
 await page.locator("#fit").click();
 const multiView=await page.locator("#view").boundingBox(),multiScale=await pixelsPerMm();
 await page.mouse.click(multiView.x+multiView.width/2-19*multiScale,multiView.y+multiView.height/2);
 const leftArea=Number(await page.locator("#solid-regions input:checked").getAttribute("data-area"));
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-10*a)<.1,rightArea+leftArea);
 await page.locator("#solid-apply").click();await volume(10*(rightArea+leftArea),.1);
 const selectedRegions=JSON.parse((await save()).toString()).features.at(-1).params.regions;
 assert.equal(new Set(selectedRegions.map(r=>r.sketch)).size,2);
 console.log("PASS extrude regions from two sketches using the viewport");

 // Convert a picked face to individual boundary edges and persist the original face.
 await menuCommand("demo");await volume(12000);
 await menuCommand("view-top");
 await page.locator("#extrude").click();
 await page.locator("#solid-dialog").waitFor({state:"visible"});
 assert.equal(await page.locator("#solid-regions input:checked").count(),0);
 await page.locator("#solid-sketch").selectOption("");
 const viewBox=await page.locator("#view").boundingBox();
 await page.mouse.click(viewBox.x+viewBox.width/2,viewBox.y+viewBox.height/2);
 assert.equal(await page.locator("#solid-faces option:checked").count(),1);
 await page.locator('[data-solid-segment="solid-creation:surface"]').click();
 assert.equal(await page.locator("#solid-curves option:checked").count(),4);
 await page.waitForFunction(()=>Number(document.body.dataset.previewArea)>0);
 await page.locator("#solid-apply").click();
 await page.locator("#solid-dialog").waitFor({state:"hidden"});
 const surfaceFile=await save();
 const faceCurves=JSON.parse(surfaceFile.toString()).features.at(-1).params.curves;
 assert.deepEqual(faceCurves.map(r=>r.from?.of),Array(4).fill("face"));
 assert(faceCurves.every(r=>r.from.ref.part===faceCurves[0].from.ref.part&&r.from.n===4));
 await open(surfaceFile);await volume(12000);
 await page.locator("#features button").last().dblclick();
 await page.locator("#solid-dialog").waitFor({state:"visible"});
 await page.locator('[data-solid-segment="solid-creation:thin"]').click();
 assert.equal(await page.locator("#solid-curves option:checked").count(),4);
 await page.locator('[data-solid-segment="solid-creation:solid"]').click();
 assert.equal(await page.locator("#solid-faces option:checked").count(),1);
 await page.locator('[data-solid-segment="solid-creation:surface"]').click();
 await menuCommand("view-top");
 await page.screenshot({path:"webcad-solid-profile.png"});
 const fitted=await page.locator("#view").boundingBox();
 const ruler=page.locator("#scale-bar");
 const projection=(await ruler.locator("span").boundingBox()).width/parseFloat(await ruler.locator("b").textContent());
 await page.mouse.click(fitted.x+fitted.width/2,fitted.y+fitted.height/2-15*projection);
 assert.equal(await page.locator("#solid-curves option:checked").count(),3);
 await page.locator('[data-solid-segment="solid-creation:solid"]').click();
 assert.equal(await page.locator("#solid-faces option:checked").count(),0);
 assert.match(await page.locator("#solid-profile-notice").textContent(),/Неполные контуры/);
 await page.locator("#solid-cancel").click();
 assert.deepEqual(JSON.parse((await save()).toString()).features.at(-1).params.curves,faceCurves);
 console.log("PASS face-boundary provenance across body modes, native save/open and cancel");

 const broken=JSON.parse(surfaceFile.toString());
 broken.features.at(-1).params.curves.push({kind:"edge",edge:{...faceCurves[0].edge,part:"missing-part",len:1000000}});
 await open(Buffer.from(JSON.stringify(broken)));
 await page.waitForFunction(()=>document.querySelector("#errors").textContent.includes("Missing edge reference"));
 await page.locator("#features button").last().dblclick();
 await page.locator("#solid-missing-list").waitFor({state:"visible"});
 assert(await page.locator("#solid-apply").isDisabled());
 await page.locator("#solid-cancel").click();
 assert.equal(JSON.parse((await save()).toString()).features.at(-1).params.curves.length,5);
 await page.locator("#features button").last().dblclick();
 await page.locator("#solid-replace-missing").check();
 await page.waitForFunction(()=>Number(document.body.dataset.previewArea)>0);
 await page.locator("#solid-apply").click();
 await page.locator("#solid-dialog").waitFor({state:"hidden"});
 assert.deepEqual(JSON.parse((await save()).toString()).features.at(-1).params.curves,faceCurves);
 console.log("PASS lost-reference warning, cancel and explicit repair");

 // In an inch document the uncommitted preview and editor use inches; the .fshape stores millimetres.
 await menuCommand("new");await volume(0);
 await page.locator("#units").selectOption("in");
 await page.waitForFunction(()=>document.querySelector("#units").value==="in"&&document.body.dataset.status==="Готово");
 assert.equal(JSON.parse((await save()).toString()).units,"in");
 await beginSketch();
 await sketchTool("line");await conAt(-25,-10,true);await conAt(-5,-10,true);await objects(1);
 await sketchTool("dimension");
 const beforeDimension=await page.locator("#sk-info").getAttribute("data-revision");
 await conAt(-15,-10,true);
 await page.mouse.move(...await screenPoint(-15,-20));
 const ghost=page.locator("#sk-dimension-preview");
 await ghost.waitFor({state:"visible"});assert.match(await ghost.textContent(),/ in$/);
 assert.equal(await page.locator("#sk-info").getAttribute("data-revision"),beforeDimension);
 assert.equal(await page.locator("#sk-constraints input").count(),0);
 await conAt(-15,-20,true);
 const inchDimension=page.locator("#dimension-overlay .dimension-input");
 await inchDimension.fill("2");await inchDimension.press("Enter");
 await page.waitForFunction(()=>document.querySelector("#sk-constraints input")?.value==="2"&&document.body.dataset.status==="Готово");
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 assert.equal(JSON.parse((await save()).toString()).features[0].params.sketch.constraints.at(-1).value,50.8);
 console.log("PASS dimension placement preview, native inches and exact millimetres in saved sketch");
 await menuCommand("demo");await volume(12000);
 await page.locator("#units").selectOption("in");
 await page.waitForFunction(()=>document.body.dataset.status==="Готово");
 await page.locator("#features button").last().click();
 assert.match(await page.locator("#quick-depth-label").textContent(),/ in$/);
 assert(Math.abs(Number(await page.locator("#depth").inputValue())-10/25.4)<1e-7);
 await page.locator("#depth").fill("2");await page.locator("#apply").click();await volume(60960,.1);
 console.log("PASS quick depth preserves inch input and native extrusion volume");

 // Parity follow-up: native arrows, expression variables and switching profile types.
 await menuCommand("new");await volume(0);
 await beginSketch();
 await sketchTool("rect");await conAt(-30,-10,true);await conAt(-10,0,true);await objects(4);
 await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
 await extrudeSketch();await page.locator("#solid-value").fill("10");
 const aarea=Number(await page.locator("#solid-regions input").getAttribute("data-area"));
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-a*10)<.1,aarea);
 await page.locator('[data-view="iso"]').click();
 // The camera and projected SVG handles are updated together on the next frame.
 const handle=await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  const [x,y,z]=position.map((v,i)=>v-target[i]);
  if(x<=0||Math.abs(x+y)>.001||Math.abs(x-z)>.001)return false;
  const hit=document.querySelector('#solid-manipulators [data-arrow-key="value"]');
  if(!hit)return false;
  const r=hit.getBoundingClientRect(),cx=r.x+r.width/2,cy=r.y+r.height/2;
  if(document.elementFromPoint(cx,cy)!==hit)return false;
  const line=hit.parentNode.querySelector("line");
  return {cx,cy,dx:line.x2.baseVal.value-line.x1.baseVal.value,dy:line.y2.baseVal.value-line.y1.baseVal.value};
 });
 const {cx,cy,dx,dy}=await handle.jsonValue();
 const len=Math.hypot(dx,dy);assert(len>1);
 await page.mouse.move(cx,cy);
 await page.evaluate(()=>document.addEventListener("pointerdown",event=>{
  const hit=document.querySelector('#solid-manipulators [data-arrow-key="value"]');
  window.arrowPress={target:event.target.outerHTML.slice(0,160),x:event.clientX,y:event.clientY,handle:hit?.getBoundingClientRect().toJSON()};
 },{once:true,capture:true}));
 await page.mouse.down();
 await page.mouse.move(cx+dx/len*35,cy+dy/len*35,{steps:6});await page.mouse.up();
 const dragged=Number(await page.locator("#solid-value").inputValue());
 const press=await page.evaluate(()=>({press:window.arrowPress,volume:document.body.dataset.previewVolume}));
 assert(dragged>10,"arrow must increase depth "+JSON.stringify({cx,cy,dragged,...press}));
 await page.waitForFunction(([a,d])=>Math.abs(Number(document.body.dataset.previewVolume)-a*d)<.1,[aarea,dragged]);
 await page.locator('[data-solid-segment="solid-creation:surface"]').click();
 assert.equal(await page.locator("#solid-curves option:checked").count(),4);
 await page.waitForFunction(()=>Number(document.body.dataset.previewArea)>0&&Math.abs(Number(document.body.dataset.previewVolume))<.1);
 await page.locator('[data-solid-segment="solid-creation:solid"]').click();
 assert.equal(await page.locator("#solid-regions input:checked").count(),1);
 await page.locator("#solid-value").fill("5");
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-a*5)<.1,aarea);
 await page.locator("#solid-value").fill("#depth_var * 2");
 await page.locator("#solid-new-variable").click();
 await page.waitForFunction(a=>Math.abs(Number(document.body.dataset.previewVolume)-a*10)<.1,aarea);
 await page.locator("#solid-value").fill("#dep");
 await page.locator("#solid-variable-completion button").first().click();
 assert.equal(await page.locator("#solid-value").inputValue(),"#depth_var");
 await page.locator("#solid-value").fill("#depth_var * 2");
 await page.locator("#solid-apply").click();await volume(aarea*10,.1);
 const aresult=JSON.parse((await save()).toString());
 assert.equal(aresult.features[1].type,"measure_value");assert.equal(aresult.features[2].params.depth,"#depth_var * 2");
 console.log("PASS draggable solid arrow, profile roundtrip and native variable expression");
 await menuCommand("demo");await volume(12000);
 await page.locator("#fillet").click();await pickDemoTopEdge();await page.locator("#solid-value").fill("100");
 await page.locator("#preview-error").waitFor({state:"visible"});await page.locator('#solid-manipulators [data-arrow-key="value"]').waitFor({state:"visible"});
 await page.locator("#solid-value").fill("1");
 await page.waitForFunction(()=>Number(document.body.dataset.previewVolume)>11000&&Number(document.body.dataset.previewVolume)<12000);
 await page.locator("#solid-cancel").click();await volume(12000);
 console.log("PASS fillet diagnostics and recovery");
 // 0.4.0: native corner operations, offset, slot and pick-first copy tools.
 async function freshSketch(){await menuCommand("new");await volume(0);await beginSketch();}
 async function opField(key,value){await page.locator("#sk-op-"+key).fill(String(value));}
 async function opPreview(n){await page.waitForFunction(n=>Number(document.querySelector("#sketch-canvas").dataset.opEntities)===n&&!document.querySelector("#sk-op-apply").disabled,n);}
 async function acceptOp(n,key="value"){await opPreview(n);await page.locator("#sk-op-"+key).press("Enter");await objects(n);}
 async function nextOpField(key,value){await opField(key,value);await page.locator("#sk-op-"+key).press("Enter");}
 async function finishNative(){await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});await noError();return JSON.parse((await save()).toString()).features[0].params.sketch;}
 await freshSketch();
 await sketchTool("rect");await conAt(-30,-15,true);await conAt(-10,5,true);await objects(4);
 await sketchTool("sk_fillet");await conAt(-30,-15);
 await page.locator("#sk-op-value").waitFor();await opField("value",2);await opPreview(6);
 await opField("value",100);await page.waitForFunction(()=>document.querySelector("#sk-op-error").textContent.length>0);
 await page.locator("#sk-op-value").press("Escape");await objects(4);
 await conAt(-30,-15);await opField("value",2);await opPreview(6);
 await page.locator("#sk-op-value").press("Escape");await objects(6);
 await page.locator("#sk-undo").click();await objects(4);
 await conAt(-30,-15);await opField("value",2);await acceptOp(6);
 await page.locator("#sk-undo").click();await objects(4);await page.locator("#sk-redo").click();await objects(6);
 await sketchTool("sk_chamfer");await conAt(-10,5);await opField("value",2);await acceptOp(10);
 const corners=await finishNative();assert(corners.constraints.some(c=>c.type==="radius"&&Math.abs(c.value-2)<1e-6));assert.equal(Object.values(corners.entities).filter(e=>e.virtual).length,2);
 console.log("PASS corner fillet/chamfer live native preview, invalid radius, cancel and undo");
 await freshSketch();
 await sketchTool("circle");await conAt(-20,0,true);await conAt(-15,0,true);await objects(1);
 await sketchTool("offset");await conAt(-15,0);await opField("value",-2);await acceptOp(2);
 await sketchTool("slot");await conAt(5,-15,true);await conAt(25,-15,true);await opField("value",4);await acceptOp(7);
 const slots=await finishNative();assert.equal(Object.values(slots.entities).filter(e=>e.type==="arc").length,2);assert(slots.constraints.some(c=>c.type==="radius"&&Math.abs(c.value-2)<1e-6));
 console.log("PASS inward offset and straight slot");
 for(const tool of ["sk_mirror","sk_lpattern","sk_cpattern","sk_transform","sk_copy"]){
  await freshSketch();
  await sketchTool("circle");await conAt(-20,0,true);await conAt(-15,0,true);await objects(1);
  const sourceRadius=Number(await page.locator("#sk-offer-value").inputValue())/2;
  assert(Math.abs(sourceRadius-5)<.2);
  await sketchTool("line");await page.locator("#construction").check();await conAt(0,-20,true);await conAt(0,20,true);await objects(2);await page.locator("#construction").uncheck();
  await sketchTool("select");await conAt(-15,0);await sketchTool(tool);
  if(tool==="sk_mirror"){await conAt(0,10);await objects(3);}
  else if(tool==="sk_lpattern"){await conAt(0,10);await nextOpField("count",3);await opField("spacing",12);await acceptOp(4,"spacing");}
  else if(tool==="sk_cpattern"){await conAt(0,0);await nextOpField("count",4);await opField("angle",360);await acceptOp(5,"angle");}
  else {await conAt(0,0);await nextOpField("dx",10);await nextOpField("dy",5);await opField("angle",90);await acceptOp(tool==="sk_transform"?2:3,"angle");}
  const native=await finishNative();const circles=Object.values(native.entities).filter(e=>e.type==="circle");
  assert.equal(circles.length,{sk_mirror:2,sk_lpattern:3,sk_cpattern:4,sk_transform:1,sk_copy:2}[tool]);
  assert(circles.every(e=>Math.abs(e.r-sourceRadius)<.001));
  console.log("PASS "+tool+" native file");
 }
 // The remaining desktop drawing tools use the same native entities and constraints.
 async function startDrawing(tool){
  await menuCommand("new");await volume(0);
  await beginSketch();
  if(tool==="hexagon")await sketchTool("polygon");
  await sketchTool(tool);
 }
 async function finishDrawing(){
  await page.locator("#sk-finish").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  return JSON.parse((await save()).toString()).features.at(-1).params.sketch;
 }
 await startDrawing("line_mid");await conAt(-10,5,true);await conAt(5,8,true);await objects(1);
 const midline=await finishDrawing(),midRule=midline.constraints.find(c=>c.type==="midpoint");
 const centredLine=midline.entities[midRule.refs[1]];
 // Browser clicks land on whole pixels. Test both picks, then the exact reflected endpoint.
 const mid=midline.points[midRule.refs[0]],pickedEnd=midline.points[centredLine.p2],reflected=midline.points[centredLine.p1];
 for(const axis of [0,1]){
  assert(Math.abs(mid[axis]-[-10,5][axis])<.15);
  assert(Math.abs(pickedEnd[axis]-[5,8][axis])<.15);
  assert(Math.abs(reflected[axis]-(2*mid[axis]-pickedEnd[axis]))<1e-6);
 }
 console.log("PASS midpoint line uses a native editable midpoint constraint");

 await startDrawing("rect3");await conAt(-18,-12,true);await conAt(-6,0,true);await conAt(-12,6,true);await objects(4);
 const rotated=await finishDrawing();assert.equal(rotated.constraints.filter(c=>c.type==="perpendicular").length,3);
 await extrudeSketch();
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-3600)<50);
 await page.locator("#solid-cancel").click();
 console.log("PASS oriented three-point rectangle gives a native extrudable area");

 await startDrawing("rect3");
 for(const point of [[-12,4],[12,4],[8,14]])await conAt(...point,true);
 await objects(4);await sketchTool("select");
 const rectangleRevision=await page.locator("#sk-info").getAttribute("data-revision");
 await dragAt(12,4,12,12);
 await page.waitForFunction(rev=>document.querySelector("#sk-info").dataset.revision!==rev,rectangleRevision);
 const draggedRectangle=await finishDrawing();
 const sides=Object.values(draggedRectangle.entities).filter(entity=>entity.type==="line");
 const sideLengths=sides.map(side=>{
  const [a,b]=[side.p1,side.p2].map(id=>draggedRectangle.points[id]);
  return Math.hypot(a[0]-b[0],a[1]-b[1]);
 });
 assert.equal(sides.length,4);
 assert(Math.hypot(draggedRectangle.points[sides[0].p2][0]-12,draggedRectangle.points[sides[0].p2][1]-12)<.15);
 assert(Math.min(...sideLengths)>1);
 assert(Math.abs(sideLengths[0]-sideLengths[2])<.001&&Math.abs(sideLengths[1]-sideLengths[3])<.001);
 const extrudedVolume=10*sideLengths[0]*sideLengths[1];
 await extrudeSketch();
 await page.locator("#solid-value").fill("10");
 await page.waitForFunction(value=>Math.abs(Number(document.body.dataset.previewVolume)-value)<.1,extrudedVolume);
 await page.locator("#solid-apply").click();await volume(extrudedVolume,.1);
 console.log("PASS dragged three-point rectangle keeps four sides and an extrudable area");

 await startDrawing("hexagon");await conAt(-8,0,true);await conAt(2,0,true);await objects(7);
 await page.locator("#sk-offer-value").fill("20");await page.locator("#sk-offer-value").press("Enter");
 await conCount("distance",1);
 const hex=await finishDrawing();
 const flat=hex.constraints.find(c=>c.type==="distance");
 assert.equal(flat.value,20);assert.equal(flat.refs.length,2);
 await extrudeSketch();
 await page.waitForFunction(()=>Math.abs(Number(document.body.dataset.previewVolume)-5000*Math.sqrt(3))<.1);
 await page.locator("#solid-cancel").click();
 console.log("PASS dedicated hexagon and exact across-flats dimension");

 await startDrawing("arc_center");await conAt(-10,0,true);await conAt(0,0,true);
 await page.keyboard.down("Shift");
 for(const pos of [[-10,-10],[-20,0],[-10,10]])await page.mouse.move(...await screenPoint(...pos),{steps:5});
 await page.mouse.click(...await screenPoint(-10,10));await page.keyboard.up("Shift");await objects(1);
 const swept=await finishDrawing(),ac=Object.values(swept.entities)[0];
 assert(Math.abs(swept.points[ac.p1][1]-10)<.2&&Math.abs(swept.points[ac.p2][0])<.2);
 console.log("PASS centre arc follows the clockwise sweep over 180 degrees");

 await startDrawing("arc_center");await conAt(0,0,true);await conAt(12,0,true);
 await page.keyboard.down("Shift");
 for(const pos of [[0,12],[-12,0],[0,-12],[12,0]])await page.mouse.move(...await screenPoint(...pos),{steps:5});
 await page.mouse.click(...await screenPoint(12,0));await page.keyboard.up("Shift");await objects(1);
 const fullArcSketch=await finishDrawing(),fullArc=Object.values(fullArcSketch.entities)[0];
 assert.equal(fullArc.type,"arc");
 const center=fullArcSketch.points[fullArc.c],start=fullArcSketch.points[fullArc.p1],end=fullArcSketch.points[fullArc.p2];
 assert(Math.hypot(start[0]-end[0],start[1]-end[1])<1e-7);
 const fullArcVolume=5*Math.PI*((start[0]-center[0])**2+(start[1]-center[1])**2);
 await extrudeSketch();await page.locator("#solid-value").fill("5");
 await page.waitForFunction(value=>Math.abs(Number(document.body.dataset.previewVolume)-value)<.1,fullArcVolume);
 await page.locator("#solid-apply").click();await volume(fullArcVolume,.1);
 const fullArcFile=await save();
 await menuCommand("new");await volume(0);
 await open(fullArcFile);await volume(fullArcVolume,.1);
 const reopenedSketch=JSON.parse((await save()).toString()).features.find(f=>f.type==="sketch").params.sketch;
 assert.deepEqual(Object.values(reopenedSketch.entities),[fullArc]);
 console.log("PASS full centre arc extrudes and reopens as an editable arc");

 const arcCanvas=page.locator("#sketch-canvas"),arcRadius=Math.hypot(start[0]-center[0],start[1]-center[1]);
 await page.locator("#features button[data-feature]").first().dblclick();
 await arcCanvas.waitFor({state:"visible"});await sketchTool("point");
 const quadrant=[center[0],center[1]+arcRadius];
 for(const [x,y,label] of [
  [center[0]+arcRadius/Math.SQRT2,center[1]+arcRadius/Math.SQRT2,"Точка на кривой"],
  [...quadrant,"Квадрант"],
 ]){
  await page.mouse.move(...await screenPoint(x,y));
  assert.equal(await arcCanvas.getAttribute("data-snap"),label);
 }
 await conAt(...quadrant);await objects(2);
 await page.locator("#sk-finish").click();await arcCanvas.waitFor({state:"hidden"});await volume(fullArcVolume,.1);
 const snappedArc=JSON.parse((await save()).toString()).features.find(f=>f.type==="sketch").params.sketch;
 const onArc=snappedArc.constraints.find(c=>c.type==="point_on");
 assert.deepEqual(snappedArc.entities[onArc.refs[1]],fullArc);
 assert(snappedArc.constraints.some(c=>c.type==="vertical"&&c.refs.includes(onArc.refs[0])));
 const snappedPoint=snappedArc.points[onArc.refs[0]];
 assert(Math.hypot(snappedPoint[0]-quadrant[0],snappedPoint[1]-quadrant[1])<1e-5);
 console.log("PASS full centre arc keeps curve and quadrant snaps after reopening");

 await page.locator("#features button[data-feature]").first().dblclick();
 await arcCanvas.waitFor({state:"visible"});await sketchTool("point");
 const arcMidpoint=[2*center[0]-start[0],2*center[1]-start[1]];
 await page.mouse.move(...await screenPoint(...arcMidpoint));
 assert.equal(await arcCanvas.getAttribute("data-snap"),"Середина дуги");
 await conAt(...arcMidpoint);await objects(3);await conCount("midpoint",1);
 await sketchTool("select");
 await conAt(center[0]+arcRadius/Math.SQRT2,center[1]+arcRadius/Math.SQRT2);
 await page.locator("#sk-constraint-list summary").click();
 await page.locator("#sk-value").fill(String(arcRadius));
 await page.locator('[data-constraint="radius"]').click();await conCount("radius",1);
 const fullRadiusInput=page.locator('#sk-constraints [data-constraint-type="radius"] input');
 await fullRadiusInput.fill("16");await fullRadiusInput.press("Enter");
 await page.waitForFunction(()=>document.querySelector('#sk-constraints [data-constraint-type="radius"] input')?.value==="16"&&document.body.dataset.status==="Готово");
 await noError();
 await page.locator("#sk-finish").click();await arcCanvas.waitFor({state:"hidden"});await volume(5*Math.PI*16**2,.1);
 const resizedArcSketch=JSON.parse((await save()).toString()).features.find(f=>f.type==="sketch").params.sketch;
 const midpointRule=resizedArcSketch.constraints.find(c=>c.type==="midpoint");
 assert.deepEqual(resizedArcSketch.entities[midpointRule.refs[1]],fullArc);
 const arcCoincidences=resizedArcSketch.constraints.filter(c=>c.type==="coincident"&&c.refs.includes(fullArc.p1)&&c.refs.includes(fullArc.p2));
 assert.equal(arcCoincidences.length,Number(fullArc.p1!==fullArc.p2));
 const resizedCenter=resizedArcSketch.points[fullArc.c],resizedStart=resizedArcSketch.points[fullArc.p1];
 const resizedMidpoint=resizedArcSketch.points[midpointRule.refs[0]];
 assert(Math.hypot(...resizedCenter.map((v,i)=>2*v-resizedStart[i]-resizedMidpoint[i]))<1e-5);
 console.log("PASS full centre arc keeps its midpoint and extrusion after a radius edit");

 await startDrawing("arc_tan");await sketchTool("line");
 await conAt(-15,10,true);await conAt(-5,10,true);await objects(1);
 await sketchTool("arc_tan");
 await conAt(-5,10);
 const tangentCanvas=page.locator("#sketch-canvas"),diagonal=10/Math.SQRT2;
 async function expectSketchPreview(cursor,probe,pixel=screenPoint){
  await tangentCanvas.evaluate((canvas,[px,py])=>{
   delete canvas.dataset.testCurvePreview;
   canvas.addEventListener("pointermove",()=>{
    const bounds=canvas.getBoundingClientRect();
    const x=Math.round((px-bounds.x)*canvas.width/bounds.width);
    const y=Math.round((py-bounds.y)*canvas.height/bounds.height);
    const rgba=canvas.getContext("2d").getImageData(x-3,y-3,7,7).data;
    let visible=false;
    for(let i=0;i<rgba.length;i+=4)if(rgba[i+3]>=128&&rgba[i+2]-rgba[i]>65)visible=true;
    canvas.dataset.testCurvePreview=String(visible);
   },{once:true});
  },await pixel(...probe));
  await page.mouse.move(...await pixel(...cursor));
  assert.equal(await tangentCanvas.getAttribute("data-test-curve-preview"),"true",`Sketch preview at ${cursor}`);
 }
 await page.keyboard.down("Shift");
 await expectSketchPreview([5,20],[-5+diagonal,20-diagonal]);
 await expectSketchPreview([5,0],[-5+diagonal,diagonal]);
 await expectSketchPreview([-15,20],[5,20]);
 await page.keyboard.up("Shift");
 const tangentBounds=await tangentCanvas.boundingBox();
 const tangentX=tangentBounds.x+tangentBounds.width/2,tangentY=tangentBounds.y+tangentBounds.height/2;
 await page.mouse.move(tangentX,tangentY);await page.mouse.down({button:"right"});
 await page.mouse.move(tangentX,tangentY+145);await page.mouse.up({button:"right"});
 const tiltHandle=await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  const ray=position.map((coordinate,i)=>coordinate-target[i]);
  const cosine=ray[2]/Math.hypot(...ray);
  return cosine>.3&&cosine<.5&&cosine;
 });
 const tangentTilt=await tiltHandle.jsonValue();await tiltHandle.dispose();
 async function tangentPixel(u,v){
  const [x,y]=await screenPoint(u,v);
  return [x,tangentY+(y-tangentY)*tangentTilt];
 }
 await page.keyboard.down("Shift");
 await expectSketchPreview([5,10],[0,10],tangentPixel);
 await page.mouse.click(...await tangentPixel(5,20));await page.keyboard.up("Shift");
 await objects(2);await conCount("tangent",1);
 const tangentArc=await finishDrawing(),tangentRule=tangentArc.constraints.find(c=>c.type==="tangent");
 assert.equal(tangentArc.entities[tangentRule.refs[0]].type,"arc");
 console.log("PASS tangent arc previews immediately and continues the selected line endpoint");

 await startDrawing("conic");await conAt(-15,-5,true);await conAt(5,-5,true);
 await page.keyboard.down("Shift");
 await expectSketchPreview([-7,10],[-6,2.5]);
 await expectSketchPreview([-5,-15],[-5,-10]);
 await page.keyboard.up("Shift");await conAt(-5,8,true);
 await page.locator("#sk-op-value").fill("1");
 await page.waitForFunction(()=>document.querySelector("#sk-op-error").textContent.includes("Rho"));
 await page.locator("#sk-op-value").fill("0.6");
 await page.locator("#sk-op-value").press("Enter");await objects(1);
 await sketchTool("select");
 await page.mouse.dblclick(...await screenPoint(-5,2.8));
 assert.equal(await page.locator("#sk-op-value").inputValue(),"0.6");
 await page.locator("#sk-op-value").fill("0.5");
 const conic=Object.values((await finishDrawing()).entities)[0];
 assert(conic.poles);assert.equal(conic.rho,.5);assert(Math.abs(conic.weights[1]-1)<1e-12);
 console.log("PASS conic previews immediately, validates rho and saves native rational weights");

 await startDrawing("spline_cp");await conAt(-16,-5,true);await conAt(-6,10,true);await conAt(7,-4,true);
 await page.locator("#sk-spline-closed").check();await page.locator("#sk-spline-done").click();await objects(1);
 const poleSpline=Object.values((await finishDrawing()).entities)[0];assert(poleSpline.poles&&poleSpline.closed);
 assert.equal(poleSpline.pts.length,3);
 await startDrawing("spline_cp");
 assert(!(await page.locator("#sk-spline-closed").isChecked()));
 await conAt(-16,-5,true);await conAt(-6,10,true);await conAt(7,-4,true);
 await page.keyboard.press("Enter");await objects(1);
 const openPoleSpline=Object.values((await finishDrawing()).entities)[0];
 assert(openPoleSpline.poles&&!openPoleSpline.closed);
 console.log("PASS closed control-point spline saves its poles and the next sketch starts open");

 await startDrawing("spline_cp");
 await page.keyboard.down("Shift");
 try{
  for(let i=0;i<130;i++){
   const row=Math.floor(i/12),column=i%12;
   await parityAt(-33+6*(row%2?11-column:column),-30+6*row);
  }
 }finally{await page.keyboard.up("Shift");}
 await objects(0);
 await page.keyboard.press("Enter");await objects(1);
 const longSpline=Object.values((await finishDrawing()).entities)[0];
 assert(longSpline.poles&&!longSpline.closed);
 assert.equal(longSpline.pts.length,130);
 console.log("PASS control-point spline keeps all 130 points until Enter");

 await startDrawing("ellipse_arc");
 for(const p of [[-11,0],[1,0],[-11,5],[5,0],[-11,8]])await conAt(...p,true);
 await objects(2);
 const ellArc=Object.values((await finishDrawing()).entities).find(e=>e.type==="ellipse_arc");
 assert(Math.abs(ellArc.r-5)<.2);
 console.log("PASS elliptical arc preserves its native minor radius");

 await menuCommand("new");await volume(0);
 await createVariable("mark","expression",'"Ф8"');
 await beginSketch();
 await sketchTool("text");
 await conAt(-18,-6,true);
 await page.locator("#sk-text-modal:modal").waitFor();
 await page.locator("#sk-op-cancel").focus();
 await page.keyboard.press("Shift+E");
 assert(await page.locator("#sk-text-modal:modal").isVisible()&&!(await page.locator("#solid-dialog").isVisible()));
 await page.keyboard.press("Escape");
 await page.locator("#sk-text-modal").waitFor({state:"hidden"});
 await conAt(-18,-6,true);
 await page.locator("#sk-op-text").fill("#ma");
 await page.locator("#variable-completion [data-variable-name=mark]").click();
 await page.locator("#sk-op-expression").check();
 await page.locator("#sk-op-font").selectOption("Liberation Serif");
 await page.locator("#sk-op-size").fill("12");
 await page.locator("#sk-op-bold").check();await page.locator("#sk-op-italic").check();
 await page.locator("#sk-op-angle").fill("15");
 await page.locator("#sk-op-apply").click();await objects(1);
 await page.screenshot({path:"webcad-native-text.png"});
 await page.locator("#sk-undo").click();await objects(0);
 await page.locator("#sk-redo").click();await objects(1);
 await sketchTool("select");await page.mouse.dblclick(...await screenPoint(-14,0));
 assert.equal(await page.locator("#sk-op-text").inputValue(),"#mark");
 await page.waitForFunction(()=>document.querySelector("#sk-text-result")?.textContent==="Результат: Ф8");
 await page.locator("#sk-op-angle").fill("0");await page.locator("#sk-op-apply").click();
 await page.locator("#sk-op-prompt").waitFor({state:"hidden"});
 const cadText=Object.values((await finishDrawing()).entities)[0];
 assert.equal(cadText.text,"Ф8");assert.equal(cadText.expr,"#mark");assert.equal(cadText.angle,0);
 assert(cadText.bold&&cadText.italic);assert.equal(cadText.font,"Liberation Serif");
 await extrudeSketch();
 await page.locator("#solid-dialog").waitFor({state:"visible"});
 const glyphs=page.locator("#solid-regions input:checked");
 assert.equal(await glyphs.count(),2);
 const glyphArea=await glyphs.evaluateAll(nodes=>nodes.reduce((total,node)=>total+Number(node.dataset.area),0));
 await page.locator("#solid-value").fill("2");await page.locator("#solid-apply").click();await volume(glyphArea*2,.1);
 const textFile=await save();await open(textFile);await volume(glyphArea*2,.1);
 console.log("PASS Cyrillic font contours with expression, style, editing, extrusion and native reload");

 {
  const longLabel="AB12".repeat(66),textInput=page.locator("#sk-op-text");
  const variableSource=value=>'"'+value+'"';
  const sketchRow=page.locator('#features button:has(img[src="icons/sketch.png"])').last();
  await menuCommand("new");await volume(0);
  await createVariable("long_label","expression",variableSource(longLabel));
  await beginSketch();await sketchTool("text");await conAt(-18,-6,true);
  await page.locator("#sk-op-font").selectOption("Liberation Sans");
  await page.locator("#sk-op-size").fill("1");
  await textInput.fill(longLabel);
  await page.locator("#sk-op-apply").click();await objects(1);
  const firstLabel=await finishDrawing(),label=Object.values(firstLabel.entities)[0];
  assert.equal(label.text,longLabel);
  await open(await save());
  await sketchRow.dblclick();
  const [labelX,labelY]=firstLabel.points[label.p];
  await page.mouse.dblclick(...await screenPoint(labelX+1.1,labelY+.35));
  assert.equal(await textInput.inputValue(),longLabel);
  const labelRev=await page.locator("#sk-info").getAttribute("data-revision");
  await page.locator("#sk-op-expression").check();
  await textInput.fill("#long_label");
  await page.locator("#sk-op-angle").fill("15");
  await page.locator("#sk-op-apply").click();
  await page.waitForFunction(rev=>document.querySelector("#sk-info").dataset.revision!==rev,labelRev);
  const rotatedLabel=Object.values((await finishDrawing()).entities)[0];
  assert.equal(rotatedLabel.text,longLabel);
  assert.equal(rotatedLabel.expr,"#long_label");
  assert.equal(rotatedLabel.angle,15);

  const changedLabel="AP12".repeat(66);
  await page.locator("#features button[data-feature]").first().dblclick();
  await page.locator("#variable-expression").fill(variableSource(changedLabel));
  await page.locator("#variable-apply").click();
  await page.locator("#variable-dialog").waitFor({state:"hidden"});
  await open(await save());await noError();
  assert.equal(await page.locator("body").getAttribute("data-regions"),"264");
  await sketchRow.dblclick();
  await page.mouse.dblclick(...await screenPoint(labelX+1.1,labelY+.6));
  await page.waitForFunction(value=>document.querySelector("#sk-text-result")?.textContent==="Результат: "+value,changedLabel);
  await page.locator("#sk-op-cancel").click();
  await page.locator("#sk-cancel").click();await page.locator("#sketch-canvas").waitFor({state:"hidden"});
  console.log("PASS long CAD label follows a long text variable through editing and reopening");
 }

 // A previous fit of a small model leaves the orthographic camera close to the next part.
 await menuCommand("new");await volume(0);
 await page.locator('[data-plane="Top"]').click();
 await page.locator("#sketch").click();
 await sketchTool("center_rect");
 await conAt(0,0);await conAt(7.5,7.5,true);await objects(5);
 await finishDrawing();
 await page.locator("#fit").click();
 await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  return Math.hypot(...position.map((value,i)=>value-target[i]))<45;
 });
 await menuCommand("new");await volume(0);
 await page.locator('[data-plane="Top"]').click();await page.locator("#sketch").click();
 await sketchTool("center_rect");
 await conAt(0,0);await conAt(40,34,true);await objects(5);
 await sketchTool("circle");
 await conAt(0,0);await conAt(14,0,true);await objects(6);
 const plateScale=JSON.parse(await page.locator("#sketch-canvas").getAttribute("data-transform")).scale;
 await finishDrawing();await extrudeSketch();
 const plateRegions=page.locator("#solid-regions input");
 await plateRegions.nth(1).waitFor({state:"visible"});
 const plateAreas=await plateRegions.evaluateAll(els=>els.map(n=>Number(n.dataset.area)));
 assert.equal(plateAreas.length,2);
 await plateRegions.nth(plateAreas.indexOf(Math.min(...plateAreas))).uncheck();
 await page.locator("#solid-value").fill("10");
 const plateVolume=Math.max(...plateAreas)*10;
 await page.locator("#solid-apply").click();await volume(plateVolume,.01);
 await page.locator('[data-plane="Top"]').click();
 await menuCommand("view-iso");
 await page.waitForFunction(()=>{
  const {position,target}=JSON.parse(document.body.dataset.camera);
  const [x,y,z]=position.map((n,i)=>n-target[i]);return x>0&&Math.abs(x+y)<.01&&Math.abs(x-z)<.01;
 });
 const plateView=await page.locator("#view > canvas").first().boundingBox();
 const plateShot=await page.screenshot({path:"webcad-isometric-through-hole.png"});
 const plateTarget=JSON.parse(await page.locator("body").getAttribute("data-camera")).target;
 assert(Math.hypot(plateTarget[0],plateTarget[1],plateTarget[2]-5)<.01,"orbit center after extrusion");
 const isoPlatePixel=point=>{
  const [x,y,z]=point.map((coordinate,i)=>coordinate-plateTarget[i]);
  return [
   plateView.x+plateView.width/2+(x+y)/Math.SQRT2*plateScale,
   plateView.y+plateView.height/2-(-x+y+2*z)/Math.sqrt(6)*plateScale,
  ];
 };
 const [frontCorner,throughHole]=await page.evaluate(async ({png,points})=>{
  const image=new Image();image.src="data:image/png;base64,"+png;await image.decode();
  const cv=document.createElement("canvas");cv.width=cv.height=1;
  const ctx=cv.getContext("2d");
  return points.map(([x,y])=>{
   ctx.drawImage(image,Math.round(x),Math.round(y),1,1,0,0,1,1);
   return [...ctx.getImageData(0,0,1,1).data].slice(0,3);
  });
 },{png:plateShot.toString("base64"),points:[[38,-32,10],[0,0,5]].map(isoPlatePixel)});
 assert(frontCorner[0]<235&&frontCorner[2]>frontCorner[0],"isometric view must render the front corner: "+frontCorner);
 assert(throughHole.every(value=>value>=250),"the center of the through hole must show the background: "+throughHole);
 await volume(plateVolume,.01);
 console.log("PASS isometric through-hole plate keeps its front corner and volume");

 const installedTextFaces=[];
 const systemFace=process.env.CAD_TEST_SYSTEM_FONT;
 if(process.env.CAD_TEST_FONT||process.env.CAD_TEST_TYPE1_FONT||systemFace){
  const model=JSON.parse(textFile);
  const text=Object.values(model.features.find(f=>f.type==="sketch").params.sketch.entities).find(e=>e.type==="text");
  async function openWithMissingFont(){
   await open(Buffer.from(JSON.stringify(model)));
   assert((await page.locator("#font-notice").textContent()).includes(text.font));
   return Number(await page.locator("body").getAttribute("data-volume"));
  }
  async function waitForInstalledFont(){
   await page.waitForFunction(family=>document.querySelector("#font-notice").hidden
      &&document.querySelector("#status").textContent.includes(`Добавлен шрифт «${family}»`),text.font);
   await noError();
  }
  async function installFontFile(path){
   const file=page.waitForEvent("filechooser");
   await menuCommand("import-font");
   await (await file).setFiles(path);
   await waitForInstalledFont();
  }
  async function importAndCheckFace(path){
   const fallbackVolume=await openWithMissingFont();
   await installFontFile(path);
   const volume=Number(await page.locator("body").getAttribute("data-volume"));
   assert(volume>0&&Math.abs(volume-fallbackVolume)>.5);
   installedTextFaces.push({data:Buffer.from(JSON.stringify(model)),volume});
  }
  async function extrudeImportedText(){
   await extrudeSketch();
   const regions=page.locator("#solid-regions input:checked");
   await regions.last().waitFor({state:"visible"});
   assert.equal(await regions.count(),2);
   const area=await regions.evaluateAll(nodes=>nodes.reduce((total,node)=>total+Number(node.dataset.area),0));
   await page.locator("#solid-value").fill("2");await page.locator("#solid-apply").click();
   await volume(2*area,.1);
   installedTextFaces.push({data:await save(),volume:2*area});
  }
  const sketchTextExpression=' "C" + "A" ';
  async function beginFontText(){
   await startDrawing("point");
   await conAt(-20,-8,true);await objects(1);
   await sketchTool("text");await conAt(-10,0,true);
   await page.locator("#sk-text-modal:modal").waitFor();
   await page.locator("#sk-op-expression").check();
   await page.locator("#sk-op-text").fill(sketchTextExpression);
   await page.locator("#sk-op-size").fill("12");
  }
  async function finishFontText(family,bold){
   await page.waitForFunction(family=>document.querySelector("#sk-op-font").value===family,family);
   assert.equal(await page.locator("#sk-op-bold").isChecked(),bold);
   assert.equal(await page.locator("#sk-op-text").inputValue(),sketchTextExpression);
   assert.equal(await page.locator("#sk-op-size").inputValue(),"12");
   await page.locator("#sk-op-apply").click();await objects(2);
   await page.locator("#sk-undo").click();await objects(1);
   await page.locator("#sk-redo").click();await objects(2);
   const entities=Object.values((await finishDrawing()).entities);
   assert.equal(entities[0].type,"point");
   assert.equal(entities[1].font,family);
   assert.equal(entities[1].bold,bold);
   assert.equal(entities[1].expr,sketchTextExpression);
   assert.equal(entities[1].text,"CA");
   await extrudeImportedText();
  }
  if(process.env.CAD_TEST_FONT){
   Object.assign(text,{font:"DejaVu Serif",bold:false,italic:false});
   await importAndCheckFace(process.env.CAD_TEST_FONT);
   console.log("PASS installing the missing font rebuilds the native text solid");
   if(process.env.CAD_TEST_FONT_COLLECTION){
    text.bold=true;
    await importAndCheckFace(process.env.CAD_TEST_FONT_COLLECTION);
    assert(Math.abs(installedTextFaces[1].volume-installedTextFaces[0].volume)>.5);
    console.log("PASS font collection adds a distinct bold face to the existing family");
   }
  }
  if(systemFace){
   Object.assign(text,{text:"CA",bold:false,italic:false});
   delete text.expr;
   assert.equal(model.features.pop().type,"extrude");
  }
  if(process.env.CAD_TEST_TYPE1_FONT){
   await beginFontText();
   const file=page.waitForEvent("filechooser");
   await page.locator("#sk-import-font").click();
   await (await file).setFiles(process.env.CAD_TEST_TYPE1_FONT);
   await finishFontText("Nimbus Roman",false);
   console.log("PASS Type 1 file imports from the active CAD text dialog");
  }
  if(systemFace){
   text.font=systemFace;
   await openWithMissingFont();
   await context.grantPermissions(["local-fonts"],{origin:new URL(page.url()).origin});
   const dialog=page.locator("#system-font-dialog"),face=page.locator("#system-font-face");
   await menuCommand("system-fonts");
   await face.selectOption({label:systemFace});
   await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});
   assert((await page.locator("#font-notice").textContent()).includes(systemFace));
   await menuCommand("system-fonts");
   await face.selectOption({label:systemFace});
   await page.screenshot({path:"webcad-system-fonts.png"});
   await page.locator("#system-font-add").click();await dialog.waitFor({state:"hidden"});
   await waitForInstalledFont();
   await extrudeImportedText();
   console.log("PASS system font catalog adds a chosen face for CAD contours");
   await beginFontText();
   await page.locator("#sk-system-fonts").click();
   await face.selectOption({label:systemFace+" Bold"});
   await page.locator("#system-font-add").click();await dialog.waitFor({state:"hidden"});
   await page.screenshot({path:"webcad-sketch-font.png"});
   await finishFontText(systemFace,true);
   console.log("PASS CAD text keeps the open sketch and selects the imported bold appearance");
  }
 }

 await menuCommand("offline");
 await page.waitForFunction(()=>document.body.dataset.offline==="ready"||document.querySelector("#errors").textContent.trim(),{},{timeout:240000});await noError();
 await context.setOffline(true);
 await menuCommand("demo");await volume(12000);
 await page.locator("#features button").filter({hasText:/extrude/i}).first().click();
 await page.locator("#depth").fill("14");await page.locator("#apply").click();await volume(16800);
 await page.locator('#draft-state[data-state="saved"]').waitFor();
 await page.reload();await ready();await page.locator("#launch-cad").click();await volume(0);
 await menuCommand("draft-menu");await page.locator("#draft-restore").click();await volume(16800);
 console.log(`PASS local draft restores the edited model after offline reload in ${engine}`);
 await open(created);await volume(expected,0.1);
 await open(textFile);await volume(2*glyphArea,.1);
 for(const {data,volume:expectedVolume} of installedTextFaces){
  await open(data);await volume(expectedVolume,.01);
  assert(await page.locator("#font-notice").isHidden());
 }
 if(installedTextFaces.length)console.log("PASS imported CAD fonts and native volumes survive an offline reload");
 console.log(`PASS native CAD text rebuilds in offline ${engine}`);
 console.log("WASM smoke PASS: actual CAD edit, creation, exports and offline");
} finally {await browser.close();}
