import {studioRenderer,partColor,outlineMaterial,fittedSpan} from "./cad-view.js";
import {setupAssembly} from "./assembly.js";
import {setupDrawing} from "./drawing.js";
import {setupPrintCheck} from "./print-check.js";
import {setupProjects} from "./projects-ui.js";
import {setupDrafts} from "./project-drafts.js";
import * as THREE from "three";
import {OrbitControls} from "./three/examples/jsm/controls/OrbitControls.js";
import {SketchEditor} from "./sketch-ui.js";
import {ViewCube,viewDirections} from "./view-cube.js";
const $=id=>document.getElementById(id);
if($("platform-home")?.dataset.app==="cad"){
 document.title="Полдень-САПР";
 document.querySelector(".menubar").append($("account-nav"));
}else{
 $("launcher").close();
 $("launcher").showModal();
 $("launcher").oncancel=event=>event.preventDefault();
}
const unitFactor=unit=>({mm:1,cm:10,m:1000,in:25.4,ft:304.8})[unit]||1;
const displayUnit=unit=>({mm:"мм",cm:"см",m:"м",in:"in",ft:"ft"})[unit]||"мм";
const worker=new Worker("./worker.js");
let seq=0,current=null,selected=null,busy=false,ready=false;
let accountModel=false,drafts;
let selectedRows=new Set(),selectionAnchor=null,selectedFolder=null;
const pending=new Map();
function status(text){$("status").textContent=text==="Готово"?"":text;document.body.dataset.status=text;}
function error(err){const message=err instanceof Error?err.message:String(err);$("errors").hidden=false;$("errors").textContent=message;status("Ошибка");console.error(err); }
function clearError(){
 $("errors").textContent="";$("errors").hidden=true;
 if(document.body.dataset.status==="Ошибка")status("Готово");
}
worker.onmessage=({data})=>{
 if(data.stage){status("Загрузка…");$("hint").textContent=data.stage+"…";$("launch-action").textContent=data.stage+"…";return;}
 const p=pending.get(data.requestId);if(!p)return;pending.delete(data.requestId);
 data.error?p.reject(Error(data.error)):p.resolve(data.result);
};
worker.onerror=e=>{for(const p of pending.values())p.reject(Error(e.message));pending.clear();error(e.message);};
function call(op,args={}){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});worker.postMessage({requestId:id,payload:{op,...args}});});}
const scene=new THREE.Scene();scene.background=new THREE.Color(0xffffff);
const camera=new THREE.OrthographicCamera(-65,65,65,-65,0.1,1e7);camera.position.set(120,-150,110);camera.up.set(0,0,1);
const viewCube=new ViewCube($("view-cube"),setViewDirection);
let renderer,controls,frame=0,span=130,renderCount=0;
const renderSize=new THREE.Vector2();
let sketchRotation=null;
const group=new THREE.Group(),highlight=new THREE.Group(),hoverGroup=new THREE.Group(),previewGroup=new THREE.Group(),regionGroup=new THREE.Group();scene.add(group,highlight,hoverGroup,previewGroup,regionGroup);
const treeHighlight=new THREE.Group();scene.add(treeHighlight);
const sketchPlanes=new THREE.Group();scene.add(sketchPlanes);
const featureFaces=new Map();
let treeHover=null,treeHighlightVersion=0;
const clipBounds=new THREE.Box3();
let clipBoundsDirty=true;
const raycaster=new THREE.Raycaster(),mouse=new THREE.Vector2();let pickables=[],edgeData=[],facePick=null,edgePicks=[],solidKind=null,partPick=null,sketchCurvePicks=[];
let solidContext=null,solidEdit=null,solidOriginal=null,solidProfiles=new Map(),solidAutoOp=true,solidAutoDirection=false,solidCreation="solid",solidVars=[],solidVarOffer=null,solidArrows=[],solidDrag=null;
const solidTargetSelections=new Map();
const solidDefaults=new Map();
let previewTimer=0,previewVersion=0,previewInFlight=false,previewQueued=false;
let previewGeometry=null;
const choosingSketchPlane=()=>!$("sketch-plane-dialog").hidden;
const variableDialog=$("variable-dialog");
let variableEdit=null,variableRevision=0,variableTimer=0;
const editingVariable=()=>!variableDialog.hidden;
const measureDialog=$("measure-dialog");
const measuring=()=>!measureDialog.hidden;
let measuredPicks=[],measureLine=null,measureRevision=0;
function updateScaleBar(scale,unit){
 const bar=$("scale-bar"),factor=unitFactor(unit),raw=120/(scale*factor);
 const magnitude=10**Math.floor(Math.log10(raw));
 const length=[1,2,5,10].map(n=>n*magnitude).filter(n=>n<=raw).at(-1)||magnitude;
 const label=unit==="mm"&&length>=1000?[length/1000,"м"]:
  unit==="mm"&&length<1?[length*1000,"мкм"]:[length,displayUnit(unit)];
 bar.dataset.pixelsPerMm=scale;
 bar.firstElementChild.style.width=length*factor*scale+"px";
 bar.lastElementChild.textContent=Number(label[0].toPrecision(2))+" "+label[1];bar.hidden=false;
}
function updateCameraClipping(){
 if(clipBoundsDirty){
  clipBounds.setFromObject(group).expandByObject(previewGroup).expandByObject(regionGroup).expandByObject(sketchPlanes);
  clipBoundsDirty=false;
 }
 let near=.1,far=1e7;
 if(!clipBounds.isEmpty()){
  const direction=camera.getWorldDirection(new THREE.Vector3());
  const size=clipBounds.getSize(new THREE.Vector3());
  const halfDepth=(Math.abs(direction.x)*size.x+Math.abs(direction.y)*size.y+Math.abs(direction.z)*size.z)/2;
  const padding=Math.max(.1,halfDepth*.05);
  const centerDepth=clipBounds.getCenter(new THREE.Vector3()).sub(camera.position).dot(direction);
  const closest=centerDepth-halfDepth;
  const retreat=Math.max(0,2*padding-closest);
  // Moving along the viewing direction preserves orthographic framing and the orbit target.
  if(retreat>0)camera.position.addScaledVector(direction,-retreat);
  near=closest+retreat-padding;
  far=centerDepth+halfDepth+retreat+padding;
 }
 if(near!==camera.near||far!==camera.far){camera.near=near;camera.far=far;camera.updateProjectionMatrix();}
}
function invalidate(){
 if(!renderer||frame)return;
 frame=requestAnimationFrame(()=>{
  frame=0;
  updateCameraClipping();
  studio.render();
  viewCube.draw(camera);
  drawModelOrigin();
  for(const label of $("sketch-plane-labels").children){
   const [x,y]=arrowProject(label.planePosition);
   label.style.transform=`translate(${x}px,${y}px)`;
  }
  drawSolidArrows();
  if(current&&!sketchEditor.active)updateScaleBar(renderer.domElement.clientHeight*camera.zoom/span,current.units);
  document.body.dataset.renders=String(++renderCount);
  const up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
  document.body.dataset.camera=JSON.stringify({position:camera.position.toArray(),target:controls.target.toArray(),up:up.toArray()});
 });
}
try{
 renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:"high-performance"});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));$("view").prepend(renderer.domElement);
 controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=false;controls.screenSpacePanning=true;
 controls.mouseButtons.LEFT=-1;controls.mouseButtons.MIDDLE=THREE.MOUSE.PAN;controls.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
 controls.addEventListener("change",invalidate);
}catch(e){error("WebGL: "+e.message);}
const studio=studioRenderer(renderer,scene,camera);
function resize(){
 if(!renderer)return;
 const w=Math.max(1,$("view").clientWidth),h=Math.max(1,$("view").clientHeight),a=w/h;
 camera.left=-span*a/2;camera.right=span*a/2;camera.top=span/2;camera.bottom=-span/2;
 camera.updateProjectionMatrix();
 if(renderer.getSize(renderSize).x!==w||renderSize.y!==h)renderer.setSize(w,h);
 invalidate();
}
new ResizeObserver(resize).observe($("view"));
function fit(){if(!controls)return;const box=new THREE.Box3().setFromObject(previewGroup.children.length?previewGroup:group);if(!previewGroup.children.length||profileMode())box.expandByObject(regionGroup);if(box.isEmpty())return;const c=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3()).length(),direction=camera.position.clone().sub(controls.target).normalize();span=fittedSpan(box,camera,$("view"));camera.zoom=1;controls.target.copy(c);camera.position.copy(c).addScaledVector(direction,Math.max(size*2,10));resize();controls.update();invalidate();}
function centerModelOrbit(){
 const bounds=new THREE.Box3().setFromObject(group);
 if(!controls||bounds.isEmpty())return;
 const offset=camera.position.clone().sub(controls.target);
 bounds.getCenter(controls.target);
 camera.position.copy(controls.target).add(offset);
 camera.up.set(0,0,1);
 controls.update();invalidate();
}
function setViewDirection(direction,up){
 if(!controls)return;
 const pole=Math.abs(direction.z)===1;
 const top=up||new THREE.Vector3(0,pole?direction.z:0,pole?0:1);
 if(sketchEditor.active){
  const right=new THREE.Vector3().crossVectors(top,direction).normalize();
  const vertical=new THREE.Vector3().crossVectors(direction,right);
  orientSketch(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right,vertical,direction)));
  return;
 }
 const distance=Math.max(camera.position.distanceTo(controls.target),10);
 camera.up.copy(top);
 camera.position.copy(controls.target).addScaledVector(direction,distance);
 controls.update();invalidate();
}
function view(name){setViewDirection(new THREE.Vector3(...viewDirections[name]).normalize());}
function restoreSketchCamera(sketch,rotation=null){
 const frame=sketch.frame,normal=new THREE.Vector3(...frame.n),right=new THREE.Vector3(...frame.x);
 const up=new THREE.Vector3().crossVectors(normal,right);
 const back=rotation?new THREE.Vector3(0,0,1).applyQuaternion(rotation):normal;
 const vertical=rotation?new THREE.Vector3(0,1,0).applyQuaternion(rotation):up;
 const distance=Math.max(camera.position.distanceTo(controls.target),10);
 controls.target.set(...frame.o).addScaledVector(right,sketch.center[0]).addScaledVector(up,sketch.center[1]);
 camera.position.copy(controls.target).addScaledVector(back,distance);camera.up.copy(vertical);
 camera.zoom=1;span=$("view").clientHeight/sketch.scale;
 resize();controls.update();
}
function currentSketchView(){
 return {frame:sketchEditor.state.frame,center:sketchEditor.center,scale:sketchEditor.scale};
}
function drawSketchOrigin(ctx){
 const {frame,center,scale}=currentSketchView();
 const right=new THREE.Vector3(...frame.x),up=new THREE.Vector3(...frame.n).cross(right);
 const inverse=camera.quaternion.clone().invert();
 const origin=new THREE.Vector3(...frame.o).addScaledVector(right,center[0])
  .addScaledVector(up,center[1]).negate().applyQuaternion(inverse);
 drawOriginAxes(ctx,sketchEditor.w/2+origin.x*scale,sketchEditor.h/2-origin.y*scale,inverse);
}
function drawModelOrigin(){
 const marker=$("model-origin");
 marker.hidden=sketchEditor.active||!current;
 if(marker.hidden)return;
 const origin=new THREE.Vector3().project(camera),view=$("view");
 const x=(origin.x+1)*view.clientWidth/2,y=(1-origin.y)*view.clientHeight/2;
 marker.style.transform=`translate(${x-30}px,${y-30}px)`;
 const d=Math.min(devicePixelRatio,2),size=Math.round(60*d);
 if(marker.width!==size||marker.height!==size){marker.width=size;marker.height=size;}
 const ctx=marker.getContext("2d");
 ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,60,60);
 drawOriginAxes(ctx,30,30,camera.quaternion.clone().invert());
}
function drawOriginAxes(ctx,x,y,inverse){
 ctx.lineWidth=2;
 for(const [index,color] of ["#d93333","#33a640","#3366e6"].entries()){
  const axis=new THREE.Vector3().setComponent(index,1).applyQuaternion(inverse);
  if(Math.hypot(axis.x,axis.y)*28<.5)continue;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+axis.x*28,y-axis.y*28);
  ctx.strokeStyle=color;ctx.stroke();
 }
 ctx.fillStyle="#40454d";ctx.fillRect(x-2.5,y-2.5,5,5);
}
function orientSketch(rotation){
 sketchRotation=rotation;
 if(rotation){
  const frame=sketchEditor.state.frame,normal=new THREE.Vector3(...frame.n),right=new THREE.Vector3(...frame.x);
  const vertical=new THREE.Vector3().crossVectors(normal,right),inverse=rotation.clone().invert();
  right.applyQuaternion(inverse);vertical.applyQuaternion(inverse);
  sketchEditor.projection=[right.x,vertical.x,-right.y,-vertical.y];
 }else sketchEditor.projection=null;
 restoreSketchCamera(currentSketchView(),rotation);
 sketchEditor.draw();
}
function orbitSketch(dx,dy){
 const rotation=sketchRotation||camera.quaternion;
 const right=new THREE.Vector3(1,0,0).applyQuaternion(rotation);
 const up=new THREE.Vector3(0,1,0).applyQuaternion(rotation);
 const step=new THREE.Quaternion().setFromAxisAngle(up,-dx*.008)
  .multiply(new THREE.Quaternion().setFromAxisAngle(right,-dy*.008));
 orientSketch(step.multiply(rotation).normalize());
}
function dispose(g){
 for(const item of [...g.children]){item.geometry.dispose();item.material.dispose();g.remove(item);}
 if(g===previewGroup)previewGeometry=null;
 if(g===group||g===previewGroup||g===regionGroup||g===sketchPlanes)clipBoundsDirty=true;
}
function lineGeometry(v){const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(v,3));return g;}
function segments(v,out){for(let i=3;i<v.length;i+=3)out.push(...v.slice(i-3,i),...v.slice(i,i+3));}
function clearSelection(){if(measuring()){clearMeasurements();return;}facePick=null;edgePicks=[];partPick=null;sketchCurvePicks=[];updateSelection();drawRegions();schedulePreview();}
function outline(vertices,layer=highlight,color=0xffbd54){
 if(vertices.length<6)return;
 const line=new THREE.Line(lineGeometry(vertices),new THREE.LineBasicMaterial({color,depthTest:false}));
 line.renderOrder=9;layer.add(line);
}
function highlightFace(p,layer=highlight,color=0xffbd54,xray=!!solidKind){
 highlightFaces(p.part,new Set([p.index]),layer,color,xray);
}
function highlightFaces(part,indices,layer,color,xray=false,opacity=.40){
 const mesh=pickables.find(x=>x.userData.part===part);
 if(!mesh)return;
 const pos=mesh.geometry.attributes.position.array,idx=mesh.geometry.index.array,tri=mesh.userData.tri_face,vertices=[];
 for(let i=0;i<tri.length;i++)if(indices.has(tri[i])){
  for(let j=0;j<3;j++){const a=idx[i*3+j]*3;vertices.push(pos[a],pos[a+1],pos[a+2]);}
 }
 if(!vertices.length)return;
 const surface=new THREE.Mesh(lineGeometry(vertices),new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false,depthTest:!xray,polygonOffset:true,polygonOffsetFactor:-2}));
 surface.renderOrder=8;layer.add(surface);
}
function updateSelection(){
 dispose(highlight);
 const chosenParts=measuring()?measuredPicks.filter(p=>p.kind==="part").map(p=>p.part):[partPick];
 for(const m of pickables)m.material.color.set(chosenParts.includes(m.userData.part)?0xeaa626:m.userData.color);
 for(const b of $("parts").children)b.classList.toggle("selected",chosenParts.includes(b.dataset.part));
 if(measuring())drawMeasurements();
 else if(solidKind)drawSolidSelection();
 else{
  for(const p of edgePicks)outline(edgeData.find(x=>x.part===p.part&&x.index===p.index)?.v||[]);
  if(facePick)highlightFace(facePick);
 }
 $("selection-info").textContent=measuring()?"":facePick?"Грань "+(facePick.index+1):edgePicks.length?"Рёбра: "+edgePicks.length:partPick?"Деталь: "+(current?.parts?.find(p=>p.id===partPick)?.name||partPick):"";
 invalidate();
}
const solidTitles={extrude:"Выдавливание",revolve:"Вращение",fillet:"Скругление",chamfer:"Фаска",thread:"Резьба",shell:"Оболочка",draft:"Уклон",sweep:"По траектории",loft:"По сечениям",split:"Разбиение",mirror:"Зеркальное отражение",linear_pattern:"Линейный массив",circular_pattern:"Круговой массив",move:"Преобразование",spur_gear:"Цилиндрическая шестерня",standard_part:"Стандартная деталь"};
const standardPartTitles={iso4017:"Болт ISO 4017",iso4762:"Винт ISO 4762",iso10642:"Потайной винт ISO 10642",
 iso4032:"Гайка ISO 4032",iso7089:"Шайба ISO 7089",iso8734:"Штифт ISO 8734",bearing:"Подшипник",insert:"Резьбовая вставка"};
const faceTitles={thread:"Цилиндрические грани отверстий или валов",shell:"Удаляемые грани",draft:"Грани для уклона"};
function faceMode(kind=solidKind){return Object.hasOwn(faceTitles,kind);}
function sweepLoftMode(kind=solidKind){return kind==="sweep"||kind==="loft";}
function patternMode(kind=solidKind){return kind==="linear_pattern"||kind==="circular_pattern";}
function replicationMode(kind=solidKind){return kind==="mirror"||patternMode(kind);}
function bodyToolMode(kind=solidKind){return kind==="split"||kind==="move"||replicationMode(kind);}
function generatorMode(kind=solidKind){return kind==="spur_gear"||kind==="standard_part";}
function needsValidPreview(kind=solidKind){return faceMode(kind)||sweepLoftMode(kind)||bodyToolMode(kind)||generatorMode(kind);}
function profileMode(){return solidKind==="extrude"||solidKind==="revolve";}
function regionSketch(){
 if(measuring()||faceMode()||sweepLoftMode()||bodyToolMode()||generatorMode())return null;
 return profileMode()?$("solid-sketch").value:selectedFeature()?.type==="sketch"?selected:!current?.meshes.length?current?.features.filter(f=>f.type==="sketch"&&!f.suppressed).at(-1)?.id:null;
}
function drawRegions(){
 dispose(regionGroup);const fid=regionSketch(),regions=current?.sketch_regions?.[fid]||[];
 const sketches=Object.keys(current?.sketch_regions||{});
 const hidden=current?.hidden_sketches||[];
 const visibleSketches=profileMode()?sketches.filter(sketch=>
  sketch===fid||solidProfiles.get(sketch)?.length||fid&&!hidden.includes(sketch)):
  sketchEditor.active?[]:sketches.filter(sketch=>!hidden.includes(sketch));
 for(const sketch of visibleSketches)for(const [i,r] of (current.sketch_regions[sketch]||[]).entries()){
  const g=lineGeometry(r.vertices.flat());g.setIndex(r.triangles.flat());
  const active=profileMode()&&(solidProfiles.get(sketch)||[]).includes(i);
  const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:active?0xe8b34c:0x8dbde8,opacity:active?.38:.22,transparent:true,side:THREE.DoubleSide,depthWrite:false,depthTest:!active,polygonOffset:true,polygonOffsetFactor:-2}));
  mesh.userData={region:i,sketch};mesh.renderOrder=4;regionGroup.add(mesh);
  const lines=[];for(const v of r.edges)segments(v,lines);
  if(lines.length){const edge=new THREE.LineSegments(lineGeometry(lines),new THREE.LineBasicMaterial({color:active?0xf8cf80:0x1f6bd9,depthTest:!active}));edge.renderOrder=5;regionGroup.add(edge);}
 }
 if(profileMode()&&solidContext){for(const [sketch,s] of Object.entries(solidContext.catalog.sketches)){if(!visibleSketches.includes(sketch)&&$("solid-pick").value!=="axis"&&!vals("solid-curves").some(r=>r.sketch===sketch)&&val("solid-axis")?.sketch!==sketch)continue;for(const c of s.curves){const lines=[];for(const path of c.paths)segments(path.flat(),lines);if(!lines.length)continue;const selectedCurve=vals("solid-curves").some(r=>r.sketch===sketch&&(r.only?r.only.includes(c.id):r.entity===c.id||s.curves.find(x=>x.id===r.entity)?.chain?.includes(c.id))),axis=val("solid-axis"),active=selectedCurve||(axis?.sketch===sketch&&axis.line===c.id);const l=new THREE.LineSegments(lineGeometry(lines),new THREE.LineBasicMaterial({color:active?0xf8cf80:c.construction?0x738094:0x1f6bd9,depthTest:!active&&fid!==sketch}));l.renderOrder=6;regionGroup.add(l);}}}
 if(!profileMode())for(const sketch of visibleSketches)for(const c of current.sketch_curves?.[sketch]||[]){
  const lines=[];for(const path of c.paths)segments(path.flat(),lines);if(!lines.length)continue;
  const active=sketchCurvePicks.some(r=>r.sketch===sketch&&r.entity===c.id);
  const l=new THREE.LineSegments(lineGeometry(lines),new THREE.LineBasicMaterial({color:active?0xf8cf80:c.construction?0x738094:0x1f6bd9,depthTest:!active&&fid!==sketch}));
  l.renderOrder=6;regionGroup.add(l);
 }
 document.body.dataset.visibleSketches=visibleSketches.join(" ");
 document.body.dataset.regions=String(regions.length);invalidate();
}
function pickRegion(){
 if(!profileMode()||$("solid-pick").value!=="profile")return false;
 const hit=raycaster.intersectObjects(regionGroup.children.filter(x=>x.isMesh),false)[0];if(!hit)return false;
 const face=raycaster.intersectObjects(pickables,false)[0];
 if(face&&face.distance<hit.distance-1e-6)return false;
 const {region:index,sketch}=hit.object.userData;
 saveRegionChecks();
 const chosen=new Set(solidProfiles.get(sketch)||[]);
 if(chosen.has(index))chosen.delete(index);else chosen.add(index);
 solidProfiles.set(sketch,[...chosen]);
 $("solid-sketch").value=sketch;fillRegions();schedulePreview();return true;
}
function modelRay(x,y){
 const r=renderer.domElement.getBoundingClientRect();
 mouse.set((x-r.left)/r.width*2-1,-(y-r.top)/r.height*2+1);
 camera.updateMatrixWorld();raycaster.setFromCamera(mouse,camera);return r;
}
function modelFace(hit){return {part:hit.object.userData.part,index:hit.object.userData.tri_face[hit.faceIndex]};}
let edgeProjection=null;
function screenEdges(r,source){
 const matrix=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 if(edgeProjection&&edgeProjection.matrix.equals(matrix)&&edgeProjection.source===source&&edgeProjection.width===r.width&&edgeProjection.height===r.height)return edgeProjection.edges;
 const vector=new THREE.Vector3();
 const edges=source.map(edge=>{
  const points=[],bounds=[Infinity,Infinity,-Infinity,-Infinity];
  for(let i=0;i<edge.v.length;i+=3){
   vector.fromArray(edge.v,i).applyMatrix4(matrix);
   const x=(vector.x+1)*r.width/2,y=(1-vector.y)*r.height/2;
   points.push([x,y,vector.z]);
   bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
   bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
  }
  return {edge,points,bounds};
 });
 edgeProjection={matrix,source,width:r.width,height:r.height,edges};
 return edges;
}
function visibleDepth(r,meshes=pickables){
 const closest=raycaster.intersectObjects(meshes,false)[0];
 const allowance=2*span*12/(camera.zoom*r.height*(camera.far-camera.near));
 return closest?closest.point.clone().project(camera).z+allowance:Infinity;
}
function sortByVisibility(a,b){
 return Number(b.visible)-Number(a.visible)||Math.round(a.d)-Math.round(b.d)||a.z-b.z||a.d-b.d;
}
function modelEdgeHits(x,y,r,{includeHidden=false,geometry=null,limit=8,compare=sortByVisibility}={}){
 const qx=x-r.left,qy=y-r.top,mode=solidKind?$("solid-pick").value:"edge";
 const faceDepth=visibleDepth(r,geometry?.meshes);
 const axes=mode==="axis"?new Set(solidContext.catalog.parts.flatMap(p=>p.edges.filter(e=>e.axis).map(e=>p.id+":"+e.index))):null;
 const hits=[];
 for(const {edge,points,bounds} of screenEdges(r,geometry?.edges||edgeData)){
  if(qx<bounds[0]-limit||qx>bounds[2]+limit||qy<bounds[1]-limit||qy>bounds[3]+limit)continue;
  if(axes&&!axes.has(edge.part+":"+edge.index))continue;
  let closestSegment=null;
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i],dx=b[0]-a[0],dy=b[1]-a[1];
   const t=Math.max(0,Math.min(1,((qx-a[0])*dx+(qy-a[1])*dy)/Math.max(dx*dx+dy*dy,1e-9)));
   const d=Math.hypot(qx-a[0]-t*dx,qy-a[1]-t*dy),z=a[2]+t*(b[2]-a[2]);
   const visible=z<=faceDepth;
   if(d<limit&&(visible||includeHidden)&&(!closestSegment||d<closestSegment.d))closestSegment={edge,d,z,visible};
  }
  if(closestSegment)hits.push(closestSegment);
 }
 return hits.sort(compare);
}
function modelPointHits(x,y,r,{includeHidden=false}={}){
 const faceDepth=visibleDepth(r),hits=[],vector=new THREE.Vector3();
 const offer=(point,ref)=>{
  vector.fromArray(point).project(camera);
  const d=Math.hypot(x-r.left-(vector.x+1)*r.width/2,y-r.top-(1-vector.y)*r.height/2);
  const visible=vector.z<=faceDepth;
  if(d<9&&(visible||includeHidden))hits.push({point,ref,d,z:vector.z,visible});
 };
 for(const m of current.meshes)for(const [index,p] of (m.points||[]).entries())offer(p,{kind:"vertex",part:m.id,index});
 for(const [sketch,s] of Object.entries(solidContext?.catalog.sketches||{})){
  if(current.hidden_sketches?.includes(sketch))continue;
  for(const [point,p] of Object.entries(s.points))offer(p,{kind:"sketch_point",sketch,point});
 }
 return hits.sort(sortByVisibility);
}
function edgesOfFace(face){
 const part=solidContext.catalog.parts.find(p=>p.id===face.part);
 return (part?.faces[face.index]?.edges||[]).map(index=>({part:face.part,index}));
}
function modelEdgeVertices(edge){
 return edge.path||edgeData.find(item=>item.part===edge.part&&item.index===edge.index)?.v||[];
}
function blendPreviewHit(x,y,bounds,baseHit){
 const geometry=previewGeometry;
 if(!geometry)return null;
 const hit=modelEdgeHits(x,y,bounds,{geometry})[0];
 const overlay=baseHit&&vals("solid-edges").some(p=>!p.ref&&p.part===baseHit.edge.part&&p.index===baseHit.edge.index);
 if(!hit||overlay||baseHit&&baseHit.d<=hit.d+.5)return null;
 return {...hit,previewToken:geometry.token};
}
function pickBlendPreviewEdge(x,y,bounds,baseHit){
 const hit=blendPreviewHit(x,y,bounds,baseHit);
 if(!hit)return false;
 const {part,index,v}=hit.edge;
 call("solid_preview_edge",{preview_token:hit.previewToken,part,index}).then(({ref})=>{
  if(!ref||previewGeometry?.token!==hit.previewToken||busy)return;
  const list=$("solid-edges"),pick={part,index,ref,path:v};
  const existing=[...list.options].find(option=>j(JSON.parse(option.value).ref)===j(ref));
  if(existing)existing.selected=!existing.selected;
  else list.append(new Option("Ребро",j(pick),true,true));
  syncSolidHighlights();schedulePreview();
 }).catch(error);
 return true;
}
function pick(e){
 if(!current||sketchEditor.active||busy||!renderer)return;
 const r=modelRay(e.clientX,e.clientY);
 const cycle=viewCycle,override=cycle?.items[cycle.index],nearCycle=override&&Math.hypot(e.clientX-cycle.x,e.clientY-cycle.y)<4;
 clearModelHover();
 const firstFace=()=>nearCycle&&cycle.kind==="face"?override:raycaster.intersectObjects(pickables,false)[0];
 if(choosingSketchPlane()){
  const face=firstFace(),plane=sketchPlaneHit(face);
  if(plane)startSketch(null,{plane:plane.userData.plane});
  else if(face)startSketch(null,{face:modelFace(face)});
  return;
 }
 if(measuring()){
  const kind=$("measure-mode").value;
  if(kind==="vertex"){
   const hit=nearCycle&&cycle.kind==="point"?override:modelPointHits(e.clientX,e.clientY,r)[0];
   if(hit)selectMeasurement(hit.ref);
  }else if(kind==="edge"){
   const hit=nearCycle&&cycle.kind==="edge"?override:modelEdgeHits(e.clientX,e.clientY,r)[0];
   if(hit)selectMeasurement({kind,part:hit.edge.part,index:hit.edge.index});
  }else{
   const hit=firstFace();
   if(hit)selectMeasurement(kind==="part"?{kind,part:hit.object.userData.part}:{kind,...modelFace(hit)});
  }
  return;
 }
 partPick=null;if(!nearCycle&&pickRegion())return;
 const mode=solidKind?$("solid-pick").value:"";
 if(!nearCycle&&!solidKind&&$("edge-mode").checked){
  const fid=regionSketch(),q=[e.clientX-r.left,e.clientY-r.top];let best=null;
  for(const c of current?.sketch_curves?.[fid]||[])if(!c.construction)for(const path of c.paths)for(let i=1;i<path.length;i++){
   const a=arrowProject(path[i-1]),b=arrowProject(path[i]),dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/Math.max(dx*dx+dy*dy,1e-9))),d=Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy);
   if(d<8&&(!best||d<best.d))best={d,entity:c.id};
  }
  if(best){facePick=null;edgePicks=[];if(!e.shiftKey)sketchCurvePicks=[];const i=sketchCurvePicks.findIndex(x=>x.sketch===fid&&x.entity===best.entity);if(i>=0)sketchCurvePicks.splice(i,1);else sketchCurvePicks.push({kind:"sketch_chain",sketch:fid,entity:best.entity,only:[best.entity]});updateSelection();drawRegions();return;}
 }
 if(["body-parts","body-faces","split-tools"].includes(mode)){
  const hit=firstFace();
  if(hit){
   const face=modelFace(hit);
   if(mode==="split-tools")addSplitTool({kind:"face",...face});
   else if(mode==="body-parts")setPicked("solid-body-parts",face.part);
   else setPicked("solid-body-faces",face);
   syncSolidHighlights();schedulePreview();
  }
  return;
 }
 if(mode==="scope"){const hit=firstFace();if(hit){setPicked("solid-scope",hit.object.userData.part,true);solidAutoOp=false;syncSolidHighlights();schedulePreview();}return;}
 if(solidKind&&["target","target2"].includes(mode)){
  const suffix=mode==="target2"?"2":"",id="solid-target"+suffix,end=$("solid-end"+suffix).value,selectedTarget=val(id);
  if(!nearCycle&&selectedTarget?.kind==="plane"&&nearOutline(planeOutline(selectedTarget),e.clientX-r.left,e.clientY-r.top)){
   setPicked(id,selectedTarget);syncSolidHighlights();schedulePreview();return;
  }
  let ref;
  if(end==="up_to_vertex")ref=(nearCycle&&cycle.kind==="point"?override:modelPointHits(e.clientX,e.clientY,r)[0])?.ref;
  else{
   const hit=firstFace();
   if(hit){const face=modelFace(hit);ref=end==="up_to_part"?{kind:"part",id:face.part}:{kind:"face",...face};}
  }
  if(ref){setPicked(id,ref);solidAutoDirection=true;syncSolidHighlights();schedulePreview();}
  return;
 }
 if(!nearCycle&&mode==="curve"){
  const q=[e.clientX-r.left,e.clientY-r.top];
  for(const ref of vals("solid-curves")){
   const raw=ref.kind==="region_edge"?current.sketch_regions[ref.sketch]?.[ref.index]?.edges[ref.edge]:
             ref.kind==="edge"?edgeData.find(e=>e.part===ref.part&&e.index===ref.index)?.v:null;
   if(raw&&nearOutline(raw,...q)){
    const option=[...$("solid-curves").selectedOptions].find(o=>o.value===j(ref));option.selected=false;
    syncSolidHighlights();schedulePreview();return;
   }
  }
 }
 if(!nearCycle&&solidKind&&["axis","curve"].includes(mode)){const q=[e.clientX-r.left,e.clientY-r.top];let best=null;for(const [sketch,s] of Object.entries(solidContext.catalog.sketches))for(const c of s.curves){if(mode==="axis"?c.type!=="line":c.construction)continue;for(const path of c.paths)for(let i=1;i<path.length;i++){const project=p=>{const v=new THREE.Vector3(...p).project(camera);return [(v.x+1)*r.width/2,(1-v.y)*r.height/2];},a=project(path[i-1]),b=project(path[i]),dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/Math.max(dx*dx+dy*dy,1e-9))),d=Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy);if(d<8&&(!best||d<best.d))best={d,pick:mode==="axis"?{kind:"sketch_line",sketch,line:c.id}:{kind:"sketch_chain",sketch,entity:e.shiftKey||c.chain?.length<=1?c.id:[...c.chain].sort()[0],...(e.shiftKey||c.chain?.length<=1?{only:[c.id]}:{})}};}}if(best){setPicked(mode==="axis"?"solid-axis":"solid-curves",best.pick,e.shiftKey);syncSolidHighlights();schedulePreview();return;}}
 if(solidKind?["edge","axis","curve"].includes(mode):$("edge-mode").checked){
  const edgeHit=nearCycle?(cycle.kind==="edge"?override:null):modelEdgeHits(e.clientX,e.clientY,r)[0];
  if(mode==="edge"&&!nearCycle&&pickBlendPreviewEdge(e.clientX,e.clientY,r,edgeHit))return;
  const best=edgeHit?.edge;
  if(solidKind&&best){const p={part:best.part,index:best.index};setPicked(mode==="axis"?"solid-axis":mode==="curve"?"solid-curves":"solid-edges",mode==="edge"?p:{kind:"edge",...p},e.shiftKey);syncSolidHighlights();schedulePreview();return;}
  if(mode==="edge"){
   const hit=firstFace();
   if(hit){
    for(const edge of edgesOfFace(modelFace(hit)))setPicked("solid-edges",edge);
    syncSolidHighlights();schedulePreview();
   }
   return;
  }
  if(solidKind&&mode==="curve"&&!best){
   const region=raycaster.intersectObjects(regionGroup.children.filter(x=>x.isMesh),false)[0];
   if(region){const {sketch,region:index}=region.object.userData;setPicked("solid-curves",{kind:"outline_region",sketch,index},true);syncSolidHighlights();schedulePreview();return;}
   const hit=firstFace();if(hit){setPicked("solid-curves",{kind:"outline_face",part:hit.object.userData.part,index:hit.object.userData.tri_face[hit.faceIndex]},true);syncSolidHighlights();schedulePreview();return;}
  }
  facePick=null;if(!e.shiftKey)edgePicks=[];if(best){const i=edgePicks.findIndex(p=>p.part===best.part&&p.index===best.index);if(i>=0)edgePicks.splice(i,1);else edgePicks.push({part:best.part,index:best.index});}
 }else{edgePicks=[];const hit=firstFace();facePick=hit?{part:hit.object.userData.part,index:hit.object.userData.tri_face[hit.faceIndex]}:null;if(facePick?.index===undefined)facePick=null;if(solidKind&&facePick){setPicked("solid-faces",facePick,e.shiftKey);syncSolidHighlights();schedulePreview();return;}}
 if(!solidKind&&!facePick&&!edgePicks.length&&selectedRows.size)selectTreeFeature(null);
 updateSelection();schedulePreview();
}
let down=null,hoverPoint=null,hoverFrame=0,hoverKey="",viewCycle=null;
function clearModelHover(){
 viewCycle=null;
 if(!hoverKey)return;
 hoverKey="";dispose(hoverGroup);invalidate();
}
function showHoverFace(hit,xray){
 const edges=solidKind&&!profileMode()&&!needsValidPreview();
 let face=hit&&modelFace(hit);
 if(face&&faceMode()&&![...$("solid-faces").options].some(o=>o.value===j(face)))face=null;
 const key=face?(edges?"b":xray?"x":"v")+face.part+":"+face.index:"";
 if(key===hoverKey)return;
 hoverKey=key;dispose(hoverGroup);
 if(face){
  if(edges)for(const edge of edgesOfFace(face))outline(modelEdgeVertices(edge),hoverGroup,0xffe2a5);
  else highlightFace(face,hoverGroup,0xffe2a5,xray);
 }
 invalidate();
}
function showHoverEdge(item){
 const edge=item?.edge,key=edge?"e"+(item.previewToken||0)+":"+edge.part+":"+edge.index:"";
 if(key===hoverKey)return;
 hoverKey=key;dispose(hoverGroup);
 if(edge)outline(edge.v,hoverGroup,0xffe2a5);
 invalidate();
}
function pickSketchModel(event,face=false){
 if(face){
  let hit;
  if(event&&renderer){
   modelRay(event.clientX,event.clientY);
   hit=raycaster.intersectObjects(pickables,false)[0];
  }
  showHoverFace(hit,false);
  return hit ? modelFace(hit) : undefined;
 }
 let hit;
 if(event&&renderer){
  const {clientX:x,clientY:y}=event;
  hit=modelEdgeHits(x,y,modelRay(x,y),{limit:7,compare:(a,b)=>a.d-b.d||a.z-b.z})[0];
 }
 showHoverEdge(hit);
 if(hit){const {part,index}=hit.edge;return {kind:"projected_model_edge",part,index};}
}
function markPoint(point,layer=highlight,color=0xffbd54){
 const marker=new THREE.Points(lineGeometry(point),new THREE.PointsMaterial({color,size:9,sizeAttenuation:false,depthTest:false}));
 marker.renderOrder=9;layer.add(marker);
}
function showHoverPoint(item){
 const key=item?"p"+j(item.ref):"";
 if(key===hoverKey)return;
 hoverKey=key;dispose(hoverGroup);
 if(item)markPoint(item.point,hoverGroup,0xffe2a5);
 invalidate();
}
function modelPointPicking(){
 if(measuring())return $("measure-mode").value==="vertex";
 if(!solidKind)return false;
 const mode=$("solid-pick").value;
 return ["target","target2"].includes(mode)&&$("solid-end"+(mode==="target2"?"2":"")).value==="up_to_vertex";
}
function modelEdgePicking(){
 if(measuring())return $("measure-mode").value==="edge";
 return solidKind?["edge","axis","curve"].includes($("solid-pick").value):$("edge-mode").checked;
}
function modelFacePicking(){
 if(measuring())return ["face","part"].includes($("measure-mode").value);
 if(!solidKind)return !$("edge-mode").checked;
 const mode=$("solid-pick").value;
 if(["profile","edge","scope","body-parts","body-faces","split-tools"].includes(mode))return true;
 return ["target","target2"].includes(mode)&&$("solid-end"+(mode==="target2"?"2":"")).value!=="up_to_vertex";
}
function updateModelHover(){
 hoverFrame=0;
 if(choosingSketchPlane()&&hoverPoint&&!down&&!busy){
  modelRay(...hoverPoint);
  const face=raycaster.intersectObjects(pickables,false)[0];
  const hovered=sketchPlaneHit(face);
  tintSketchPlane(hovered);
  showHoverFace(hovered?null:face,false);
  return;
 }
 if(!hoverPoint||down||busy||sketchEditor.active||!modelFacePicking()&&!modelEdgePicking()&&!modelPointPicking()){clearModelHover();return;}
 if(viewCycle&&Math.hypot(hoverPoint[0]-viewCycle.x,hoverPoint[1]-viewCycle.y)<4)return;
 viewCycle=null;
 const r=modelRay(...hoverPoint);
 if(modelEdgePicking()){
  const base=modelEdgeHits(...hoverPoint,r)[0],edge=blendPreviewHit(...hoverPoint,r,base)||base;
  if(edge||!modelFacePicking()){showHoverEdge(edge);return;}
 }
 if(modelPointPicking()){showHoverPoint(modelPointHits(...hoverPoint,r)[0]);return;}
 const hit=raycaster.intersectObjects(pickables,false)[0];
 const region=profileMode()&&$("solid-pick").value==="profile"?raycaster.intersectObjects(regionGroup.children.filter(o=>o.isMesh),false)[0]:null;
 if(!region||hit?.distance<region.distance-1e-6){showHoverFace(hit,false);return;}
 const {sketch,region:index}=region.object.userData,key="r"+sketch+":"+index;
 if(key===hoverKey)return;
 hoverKey=key;dispose(hoverGroup);
 for(const edge of current.sketch_regions[sketch]?.[index]?.edges||[])outline(edge,hoverGroup,0xffe2a5);
 invalidate();
}
if(renderer){
 const canvas=renderer.domElement;canvas.tabIndex=0;canvas.setAttribute("aria-label","Трёхмерная сцена. Tab — переключить геометрию под курсором");
 canvas.addEventListener("pointermove",e=>{hoverPoint=[e.clientX,e.clientY];if(!hoverFrame&&!down)hoverFrame=requestAnimationFrame(updateModelHover);});
 canvas.addEventListener("pointerleave",()=>{hoverPoint=null;clearModelHover();tintSketchPlane(null);});
 canvas.addEventListener("pointerdown",e=>{down=[e.clientX,e.clientY,e.button];canvas.focus({preventScroll:true});});
 canvas.addEventListener("pointerup",e=>{if(down&&down[2]===0&&Math.hypot(e.clientX-down[0],e.clientY-down[1])<4)pick(e);down=null;});
 canvas.addEventListener("pointercancel",()=>{down=null;clearModelHover();});
 canvas.addEventListener("keydown",e=>{
  if(e.key!=="Tab"||e.ctrlKey||e.altKey||e.metaKey||!hoverPoint||busy||!modelFacePicking()&&!modelEdgePicking()&&!modelPointPicking())return;
  const kind=modelEdgePicking()?"edge":modelPointPicking()?"point":"face";
  if(viewCycle?.kind!==kind){
   const [x,y]=hoverPoint,seen=new Set(),r=modelRay(x,y);
   let items;
   if(kind==="edge")items=modelEdgeHits(x,y,r,{includeHidden:true});
   else if(kind==="point")items=modelPointHits(x,y,r,{includeHidden:true});
   else items=raycaster.intersectObjects(pickables,false).filter(hit=>{
    const {part,index}=modelFace(hit),key=part+":"+index;
    if(seen.has(key))return false;seen.add(key);return true;
   });
   if(!items.length||items.length===1&&(kind==="face"||items[0].visible))return;
   viewCycle={x,y,kind,items,index:items[0].visible===false?-1:0};
  }
  e.preventDefault();
  const cycle=viewCycle,step=e.shiftKey?-1:1;
  cycle.index=(cycle.index<0?(step<0?cycle.items.length-1:0):(cycle.index+step+cycle.items.length)%cycle.items.length);
  const item=cycle.items[cycle.index];
  if(kind==="edge")showHoverEdge(item);
  else if(kind==="point")showHoverPoint(item);
  else showHoverFace(item,true);
 });
}
const measurementLabels={
 "Position":"Координаты", "Area":"Площадь", "Diameter":"Диаметр", "Radius":"Радиус", "Normal":"Нормаль",
 "Length":"Длина", "Centre":"Центр", "Volume":"Объём", "Surface area":"Площадь поверхности", "Size":"Габариты X × Y × Z",
 "Centre of mass":"Центр масс", "Minimum distance":"Минимальное расстояние", "ΔX · ΔY · ΔZ":"ΔX · ΔY · ΔZ",
 "Centre to centre":"Между центрами", "Axis to axis":"Между осями", "Angle":"Угол", "Plane to plane":"Между плоскостями",
};
function drawMeasurements(){
 for(const pick of measuredPicks){
  if(pick.kind==="face")highlightFace(pick);
  if(pick.kind==="edge")outline(modelEdgeVertices(pick));
  if(pick.kind==="vertex"){
   const point=current.meshes.find(m=>m.id===pick.part)?.points[pick.index];
   if(point)markPoint(point);
  }
 }
 if(measureLine){
  const color=0x2474d4;
  outline(measureLine.flat(),highlight,color);
  for(const point of measureLine)markPoint(point,highlight,color);
 }
}
function measurementName(pick){
 const name=current.parts.find(p=>p.id===pick.part)?.name||pick.part;
 if(pick.kind==="part")return name;
 const kind={face:"Грань",edge:"Ребро",vertex:"Вершина"}[pick.kind];
 return `${kind} ${pick.index+1} · ${name}`;
}
async function updateMeasurements(){
 const revision=++measureRevision,hasPicks=measuredPicks.length>0;
 const selection=$("measure-selection"),results=$("measure-results"),note=$("measure-status");
 measureLine=null;
 results.replaceChildren();results.hidden=true;
 selection.hidden=$("measure-clear").hidden=!hasPicks;
 selection.replaceChildren(...measuredPicks.map(pick=>{
  const row=document.createElement("li"),remove=document.createElement("button"),name=measurementName(pick);
  remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Убрать: "+name);
  remove.onclick=()=>selectMeasurement(pick);
  row.append(name,remove);
  return row;
 }));
 note.textContent=hasPicks?"Вычисление…":"Выберите один или два объекта.";
 updateSelection();
 if(!hasPicks)return;
 try{
  const result=await call("measure",{picks:measuredPicks});
  if(revision!==measureRevision||!measuring())return;
  for(const [label,value] of result.rows){
   if(!Object.hasOwn(measurementLabels,label))continue;
   const term=document.createElement("dt"),data=document.createElement("dd");
   term.textContent=measurementLabels[label];data.textContent=value;
   results.append(term,data);
  }
  results.hidden=!results.children.length;
  note.textContent=results.hidden?"Для этого выбора измерение недоступно.":"";
  measureLine=result.line;updateSelection();
 }catch(e){if(revision===measureRevision&&measuring())note.textContent=e.message;}
}
function selectMeasurement(pick){
 const index=measuredPicks.findIndex(p=>p.kind===pick.kind&&p.part===pick.part&&p.index===pick.index);
 measuredPicks=index===-1?[...measuredPicks.slice(-1),pick]:measuredPicks.filter((_,i)=>i!==index);
 updateMeasurements();
}
function clearMeasurements(){measuredPicks=[];clearModelHover();updateMeasurements();}
function closeMeasurements(){
 if(!measuring())return;
 measureDialog.hidden=true;$("measure").setAttribute("aria-pressed","false");
 clearMeasurements();drawRegions();
}
$("measure").onclick=()=>{
 if(measuring()){closeMeasurements();return;}
 if(busy||sketchEditor.active||choosingSketchPlane()||editingVariable())return;
 printCheck.close();closeSolid();measureDialog.hidden=false;$("measure").setAttribute("aria-pressed","true");
 $("measure-mode").value="face";clearMeasurements();drawRegions();$("measure-mode").focus();
};
$("measure-close").onclick=()=>{closeMeasurements();$("measure").focus();};
$("measure-clear").onclick=clearMeasurements;
$("measure-mode").onchange=clearModelHover;

const featureMenu=document.createElement("div");
featureMenu.id="feature-menu";
featureMenu.popover="manual";
document.body.append(featureMenu);
const rollbackBar=$("rollback-line");
const featureHistory=$("feature-history");
let rollbackDrag=null;
let historyDrag=null;
let historyDropRow=null;
let featureClipboard="";
let menuInvoker=null;
function positionRollbackBar(position){
 rollbackBar.style.order=3*position;
 rollbackBar.setAttribute("aria-valuenow",position);
}
function canMoveRollback(){
 return current?.features.length&&canEditHistory();
}
function canEditHistory(){
 return current&&!busy&&!solidKind&&!sketchEditor.active&&!choosingSketchPlane()&&!editingVariable();
}
function selectedFeatureIds(){
 return current.features.filter(f=>selectedRows.has(f.id)).map(f=>f.id);
}
function clearHistoryDrop(){
 historyDropRow?.classList.remove("history-drop-before","history-drop-after");
 historyDropRow=null;
}
featureHistory.ondragstart=event=>{
 const row=event.target.closest("[data-feature]");
 if(!row||rollbackDrag||!canEditHistory()){event.preventDefault();return;}
 if(selectedFolder||!selectedRows.has(row.dataset.feature))selectTreeFeature(row.dataset.feature);
 historyDrag={model:current,ids:selectedFeatureIds()};
 event.dataTransfer.effectAllowed="move";
 event.dataTransfer.setData("application/x-freeshape-history","reorder");
};
function historyDropTarget(event){
 if(!historyDrag||historyDrag.model!==current||!canEditHistory())return null;
 const row=event.target.closest("[data-history-index],#rollback-line");
 if(!row||historyDrag.ids.includes(row.dataset.feature))return null;
 const bounds=row.getBoundingClientRect();
 const after=event.clientY>=bounds.top+bounds.height*(row.dataset.folderId?1/3:1/2);
 const kind=row===rollbackBar?"rollback":row.dataset.folderId?"folder":"feature";
 return {row,target:{kind,index:kind==="rollback"?current.active_features:Number(row.dataset.historyIndex),after}};
}
function highlightHistoryDrop(event){
 const drop=historyDropTarget(event);
 clearHistoryDrop();
 if(!drop)return;
 event.preventDefault();
 event.dataTransfer.dropEffect="move";
 historyDropRow=drop.row;
 drop.row.classList.add(drop.target.after?"history-drop-after":"history-drop-before");
}
featureHistory.ondragenter=highlightHistoryDrop;
featureHistory.ondragover=highlightHistoryDrop;
featureHistory.ondragleave=event=>{
 if(!event.relatedTarget||!featureHistory.contains(event.relatedTarget))clearHistoryDrop();
};
featureHistory.ondrop=event=>{
 const drop=historyDropTarget(event);
 const ids=historyDrag?.ids;
 clearHistoryDrop();historyDrag=null;
 if(!drop)return;
 event.preventDefault();
 run("reorder_history",{ids,target:drop.target});
};
featureHistory.ondragend=()=>{clearHistoryDrop();historyDrag=null;};
async function copyFeatures(){
 if(!canEditHistory()||!selectedRows.size)return;
 try{
  const {text}=await call("copy_features",{ids:selectedFeatureIds()});
  featureClipboard=text;
  $("selection-info").textContent="Операции скопированы";
  await navigator.clipboard?.writeText?.(text).catch(()=>{});
 }catch(e){error(e);}
}
async function pasteFeatures(text,index){
 if(!canEditHistory())return;
 if(!text.includes('"freeshape-features"'))text=featureClipboard;
 if(text)await run("paste_features",{text,index});
}
async function pasteAfterFeature(index){
 const model=current;
 const text=await navigator.clipboard?.readText?.().catch(()=>"")||featureClipboard;
 if(model===current)await pasteFeatures(text,index);
}
window.addEventListener("paste",event=>{
 if($("asm-dialog")?.open)return;
 if(event.target.closest?.("input,textarea,select,[contenteditable]")||!canEditHistory())return;
 const text=event.clipboardData?.getData("text/plain")||"";
 if(!featureClipboard&&!text.includes('"freeshape-features"'))return;
 event.preventDefault();pasteFeatures(text);
});
async function moveRollback(position){
 if(canMoveRollback()&&position!==current.active_features&&await run("rollback",{position}))return;
 if(current)positionRollbackBar(current.active_features);
}
rollbackBar.onpointerdown=event=>{
 if(event.button!==0||!canMoveRollback())return;
 const rows=[...$("features").children].flatMap(row=>{
  if(row.hidden)return [];
  const bounds=row.getBoundingClientRect();
  return [{index:Number(row.dataset.historyIndex),middle:bounds.top+bounds.height/2}];
 });
 rollbackDrag={pointer:event.pointerId,position:current.active_features,rows};
 rollbackBar.setPointerCapture(event.pointerId);
 rollbackBar.classList.add("dragging");
};
rollbackBar.onpointermove=event=>{
 if(rollbackDrag?.pointer!==event.pointerId)return;
 rollbackDrag.position=rollbackDrag.rows.find(row=>event.clientY<row.middle)?.index??current.features.length;
 positionRollbackBar(rollbackDrag.position);
};
rollbackBar.onpointerup=event=>{
 if(rollbackDrag?.pointer!==event.pointerId)return;
 const {position}=rollbackDrag;
 rollbackDrag=null;rollbackBar.classList.remove("dragging");
 moveRollback(position);
};
rollbackBar.onlostpointercapture=()=>{
 if(!rollbackDrag)return;
 rollbackDrag=null;rollbackBar.classList.remove("dragging");
 positionRollbackBar(current.active_features);
};
rollbackBar.onkeydown=event=>{
 if(!canMoveRollback()||!["ArrowUp","ArrowDown","Home","End"].includes(event.key))return;
 event.preventDefault();
 const old=current.active_features,max=current.features.length;
 const position=event.key==="Home"?0:event.key==="End"?max:
  Math.min(max,Math.max(0,old+(event.key==="ArrowUp"?-1:1)));
 moveRollback(position);
};
function styleFeatureRow(row){
 const active=!selectedFolder&&selectedRows.has(row.dataset.feature);
 row.classList.toggle("selected",active);row.setAttribute("aria-pressed",String(active));
}
function selectTreeFeature(id){
 selectedRows=new Set(id?[id]:[]);selectionAnchor=id;selected=id;selectedFolder=null;
 updateTreeSelection();
}
function updateTreeSelection(){
 if(selected||selectedFolder)selectStandardPlane(null);
 for(const row of $("features").children){
  if(row.dataset.feature)styleFeatureRow(row);
  else{
   const active=row.dataset.folderId===selectedFolder;
   row.querySelector(".folder-select").setAttribute("aria-pressed",String(active));
   row.classList.toggle("selected",active);
  }
 }
 selectFeature();
}
function toggleTreeFeature(id,shift){
 if(selectedFolder){selectTreeFeature(id);return;}
 if(shift&&selectionAnchor){
  const visible=[...$("features").querySelectorAll("[data-feature]:not([hidden])")].map(row=>row.dataset.feature);
  const [start,end]=[visible.indexOf(selectionAnchor),visible.indexOf(id)].sort((a,b)=>a-b);
  if(start>=0){selectedRows=new Set(visible.slice(start,end+1));selected=id;updateTreeSelection();return;}
 }
 if(selectedRows.has(id))selectedRows.delete(id);
 else selectedRows.add(id);
 selected=selectedRows.has(id)?id:[...selectedRows].at(-1)||null;
 selectionAnchor=id;updateTreeSelection();
}
function canHighlightFeature(id){
 const f=current?.features.find(feature=>feature.id===id);
 return f&&!f.suppressed&&current.meshes.length&&!["sketch","plane","variable","measure_value"].includes(f.type);
}
async function updateFeatureHighlight(){
 if(!renderer)return;
 const version=++treeHighlightVersion;
 dispose(treeHighlight);delete renderer.domElement.dataset.featureFaces;invalidate();
 if(solidKind||sketchEditor.active)return;
 const ids=[...selectedRows,selectedRows.has(treeHover)?null:treeHover];
 const half=span*.19;
 for(const id of ids){
  const plane=current?.datum_planes[id];
  if(!plane)continue;
  const x=new THREE.Vector3(...plane.x),origin=new THREE.Vector3(...plane.o);
  const y=new THREE.Vector3(...plane.n).cross(x);
  const corners=[[-half,-half],[half,-half],[half,half],[-half,half]].flatMap(([u,v])=>
   origin.clone().addScaledVector(x,u).addScaledVector(y,v).toArray());
  const color=selectedRows.has(id)?0xf7ad28:0x7195c7;
  treeHighlight.add(new THREE.LineLoop(lineGeometry(corners),new THREE.LineBasicMaterial({color})));
 }
 for(const id of ids){
  if(canHighlightFeature(id)&&!featureFaces.has(id)){
   featureFaces.set(id,call("feature_faces",{id}).catch(err=>{
    console.warn("Не удалось подсветить операцию",err);
    return {};
   }));
  }
 }
 const highlights=await Promise.all(ids.map(id=>featureFaces.get(id)));
 const hover=highlights.pop();
 if(version!==treeHighlightVersion)return;
 const selection=new Map();
 for(const faces of highlights)for(const [part,indices] of Object.entries(faces||{})){
  if(!selection.has(part))selection.set(part,new Set());
  for(const index of indices)selection.get(part).add(index);
 }
 for(const [part,indices] of selection)highlightFaces(part,indices,treeHighlight,0xf7ad28,false,.78);
 for(const [part,indices] of Object.entries(hover||{})){
  highlightFaces(part,new Set(indices.filter(i=>!selection.get(part)?.has(i))),treeHighlight,0xffb453,false,.45);
 }
 if(selection.size)renderer.domElement.dataset.featureFaces=JSON.stringify(
  Object.fromEntries([...selection].map(([part,indices])=>[part,[...indices].sort((a,b)=>a-b)])));
 invalidate();
}
function openFeatureMenu(event,row,feature,message){
 if(busy||solidKind||sketchEditor.active||choosingSketchPlane()||editingVariable())return;
 event.preventDefault();
 if(!selectedFolder&&selectedRows.has(feature.id)){selected=feature.id;updateTreeSelection();}
 else selectTreeFeature(feature.id);
 const edit=feature.type==="sketch"?"edit-sketch":feature.type==="plane"?"edit-plane":feature.type==="hole"?"edit-hole":"edit-solid";
 const commands=[[edit,"Редактировать…",editableVariable(feature)?()=>openVariable(feature):null],["rename","Переименовать…"]];
 if(feature.type==="sketch"){
  const hidden=current.hidden_sketches.includes(feature.id);
  commands.push(["sketch-visibility",hidden?"Показать эскиз":"Скрыть эскиз",
   ()=>run("sketch_visibility",{id:feature.id,hidden:!hidden})]);
 }
 const position=current.features.findIndex(f=>f.id===feature.id)+1;
 commands.push(["copy-features",selectedRows.size>1?"Копировать операции ("+selectedRows.size+")":"Копировать",copyFeatures]);
 if(featureClipboard)commands.push(["paste-features","Вставить после этой операции",()=>pasteAfterFeature(position)]);
 commands.push(["suppress",$("suppress").textContent]);
 if(position!==current.active_features)commands.push(["rollback-here","Откатить до этой операции",()=>moveRollback(position)]);
 if(current.active_features<current.features.length)commands.push(["rollback-end","Перейти в конец истории",()=>moveRollback(current.features.length)]);
 commands.push(["new-folder","Добавить в новую папку…",createFolder]);
 if(current.features.some(f=>f.folder&&selectedRows.has(f.id)))commands.push(
  ["remove-from-folder","Убрать из папки",()=>run("remove_from_folder",{ids:selectedFeatureIds()})]);
 commands.push(["delete",selectedRows.size>1?"Удалить выбранные операции":"Удалить"]);
 showTreeMenu(event,row,commands,message);
}
function showTreeMenu(event,row,commands,message){
 event.preventDefault();
 menuInvoker=row;
 featureMenu.replaceChildren();
 for(const [id,label,action] of commands){
  if(!action&&$(id).hidden)continue;
  const button=document.createElement("button");
  button.type="button";button.textContent=label;button.dataset.featureCommand=id;
  button.onclick=()=>{featureMenu.hidePopover();if(action)action();else $(id).click();};
  featureMenu.append(button);
 }
 if(message){
  const note=document.createElement("div");note.className="feature-menu-error";note.textContent=message;
  featureMenu.append(note);
 }
 featureMenu.showPopover();
 const bounds=row.getBoundingClientRect(),key=!event.clientX&&!event.clientY;
 featureMenu.style.left=Math.max(0,Math.min(key?bounds.left:event.clientX,innerWidth-featureMenu.offsetWidth))+"px";
 featureMenu.style.top=Math.max(0,Math.min(key?bounds.bottom:event.clientY,innerHeight-featureMenu.offsetHeight))+"px";
 featureMenu.querySelector("button").focus({preventScroll:true});
}
featureMenu.addEventListener("keydown",event=>{
 if(event.key==="Escape"){
  event.preventDefault();
  featureMenu.hidePopover();
  menuInvoker?.focus({preventScroll:true});
  return;
 }
 if(!["ArrowDown","ArrowUp","Home","End"].includes(event.key))return;
 event.preventDefault();
 const buttons=[...featureMenu.querySelectorAll("button")],index=buttons.indexOf(document.activeElement);
 const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:
  (index+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;
 buttons[next].focus();
});
function folderName(title,name){
 const dialog=$("folder-name-dialog"),field=$("folder-name");
 $("folder-name-title").textContent=title;
 field.value=name;dialog.returnValue="";
 dialog.showModal();field.focus();field.select();
 return new Promise(resolve=>dialog.addEventListener("close",()=>resolve(
  dialog.returnValue==="accept"?field.value.trim():null),{once:true}));
}
async function createFolder(){
 if(!canEditHistory())return;
 if(!selectedRows.size){
  $("selection-info").textContent="Выберите операции для папки";
  return;
 }
 const ids=selectedFeatureIds();
 const indexes=current.features.flatMap((f,i)=>selectedRows.has(f.id)?[i]:[]);
 if(indexes.at(-1)-indexes[0]+1!==indexes.length){
  error("Выберите соседние операции для папки");return;
 }
 const names=new Set(Object.values(current.folders).map(folder=>folder.name));
 let number=1;
 while(names.has("Folder "+number))number++;
 const name=await folderName("Имя папки","Folder "+number);
 await run("new_folder",{ids,name:name||""});
}
function selectFolder(id){
 selectedFolder=id;selectionAnchor=selected=null;
 selectedRows=new Set(current.features.filter(f=>f.folder===id).map(f=>f.id));
 updateTreeSelection();
}
function makeFolderRow(id,index){
 const folder=current.folders[id],row=document.createElement("div"),toggle=document.createElement("button");
 const select=treeButton("folder",folder.name),members=current.features.filter(f=>f.folder===id);
 const count=document.createElement("span"),suppressed=members.every(f=>f.suppressed);
 count.className="folder-count";count.textContent="("+members.length+")";
 select.append(count);
 row.className="tree-folder";row.dataset.folderId=id;row.dataset.historyIndex=index;row.style.order=3*index+1;
 select.className="folder-select";toggle.className="folder-toggle";toggle.type="button";
 const value=folder.open===false;
 toggle.onclick=()=>{if(canEditHistory())run("folder",{id,action:"open",value});};
 select.onclick=()=>{if(canEditHistory())selectFolder(id);};
 select.ondblclick=toggle.onclick;
 row.oncontextmenu=event=>{
  if(!canEditHistory())return;
  selectFolder(id);
  const commands=[
   ["folder-open",value?"Развернуть":"Свернуть",toggle.onclick],
   ["folder-rename","Переименовать…",async()=>{
    const name=await folderName("Переименовать папку",folder.name);
    if(name)await run("folder",{id,action:"rename",name});
   }],
   ["folder-suppress",suppressed?"Восстановить все":"Подавить все",()=>run("folder",{id,action:"suppress",value:!suppressed})],
   ["folder-ungroup","Разгруппировать",()=>run("folder",{id,action:"ungroup"})],
   ["folder-delete","Удалить папку и операции ("+members.length+")",()=>$("delete").click()],
  ];
  showTreeMenu(event,select,commands);
 };
 const errors=members.flatMap(f=>current.errors[f.id]?[current.errors[f.id]]:[]);
 if(errors.length){
  row.classList.add("feature-error");select.firstElementChild.src="icons/error.png";
  select.title=errors.slice(0,5).join("\n");
 }else if(suppressed)row.classList.add("folder-suppressed");
 row.append(toggle,select);
 return row;
}
$("new-folder").onclick=createFolder;
document.addEventListener("pointerdown",event=>{
 if(featureMenu.matches(":popover-open")&&!featureMenu.contains(event.target))featureMenu.hidePopover();
});
function renderModel(result,refit=false){
 printCheck.close();
 if(featureMenu.matches(":popover-open"))featureMenu.hidePopover();
 clearPreview();clearModelHover();current=result;featureFaces.clear();treeHover=null;dispose(group);dispose(highlight);pickables=[];edgeData=[];edgeProjection=null;facePick=null;edgePicks=[];partPick=null;sketchCurvePicks=[];
 for(const m of result.meshes){
  const g=lineGeometry(m.vertices);g.setIndex(m.triangles);
  if(m.normals.length===m.vertices.length)g.setAttribute("normal",new THREE.Float32BufferAttribute(m.normals,3));else g.computeVertexNormals();
  const mesh=studio.mesh(g,partColor(m.color));mesh.userData={part:m.id,tri_face:m.tri_face,color:partColor(m.color)};group.add(mesh);pickables.push(mesh);
  const all=[];m.edges.forEach((v,index)=>{if(v.length<6)return;edgeData.push({part:m.id,index,v});segments(v,all);});
  if(all.length)group.add(new THREE.LineSegments(lineGeometry(all),outlineMaterial()));
 }
 $("name").textContent=result.name;$("tab-name").textContent=result.name;$("units").value=result.units;$("feature-count").textContent="("+result.features.length+")";$("part-count").textContent="("+result.parts.length+")";$("parts").replaceChildren(...result.parts.map(p=>{const b=treeButton("part",p.name);b.dataset.part=p.id;b.onclick=()=>{if(measuring()){selectMeasurement({kind:"part",part:p.id});return;}if(solidKind){const mode=$("solid-pick").value;if(mode==="body-parts"){setPicked("solid-body-parts",p.id);syncSolidHighlights();schedulePreview();return;}if(mode==="scope"){setPicked("solid-scope",p.id,true);solidAutoOp=false;syncSolidHighlights();schedulePreview();return;}if(["target","target2"].includes(mode)){const suffix=mode==="target2"?"2":"";if($("solid-end"+suffix).value==="up_to_part"){setPicked("solid-target"+suffix,{kind:"part",id:p.id});solidAutoDirection=true;syncSolidHighlights();schedulePreview();return;}}}facePick=null;edgePicks=[];partPick=partPick===p.id?null:p.id;updateSelection();};return b;}));$("features").replaceChildren();
 const available=new Set(result.features.map(f=>f.id));
 selectedRows=new Set([...selectedRows].filter(id=>available.has(id)));
 if(!Object.hasOwn(result.folders,selectedFolder))selectedFolder=null;
 if(!selectedFolder&&!selectedRows.has(selected))selected=[...selectedRows].at(-1)||null;
 if(!available.has(selectionAnchor))selectionAnchor=null;
 let previousFolder=null;
 for(const [index,f] of result.features.entries()){
  if(f.folder&&f.folder!==previousFolder&&Object.hasOwn(result.folders,f.folder))$("features").append(makeFolderRow(f.folder,index));
  previousFolder=f.folder;
  const b=treeButton(editableVariable(f)?"variable":f.type,(f.label||f.name)+(f.suppressed?" (подавлено)":"")),message=result.errors?.[f.id];
  b.dataset.feature=f.id;b.dataset.historyIndex=index;b.draggable=true;
  if(f.type==="sketch"&&result.hidden_sketches.includes(f.id)){
   const icon=document.createElement("span");
   icon.className="sketch-hidden-icon";icon.setAttribute("role","img");
   icon.setAttribute("aria-label","Эскиз скрыт");icon.title="Эскиз скрыт";
   b.append(icon);
  }
  if(f.folder&&Object.hasOwn(result.folders,f.folder))b.dataset.folder=f.folder;
  b.style.order=3*index+2;
  b.classList.toggle("feature-inactive",index>=result.active_features);
  if(message){b.classList.add("feature-error");b.title=message;}
  b.onclick=event=>{
   if(profileMode()&&f.type==="sketch"&&$("solid-creation").value==="solid"&&$("solid-pick").value==="profile"){
    const sketch=solidContext.catalog.sketches[f.id];
    if(sketch?.regions){
     saveRegionChecks();
     solidProfiles.set(f.id,Array.from({length:sketch.regions},(_,i)=>i));
     $("solid-sketch").value=f.id;fillRegions();syncSolidHighlights();schedulePreview();
    }
    return;
   }
   if(solidKind&&f.type==="plane"&&["target","target2"].includes($("solid-pick").value)){
    const suffix=$("solid-pick").value==="target2"?"2":"";
    if($("solid-end"+suffix).value==="up_to_face"){setPicked("solid-target"+suffix,{kind:"plane",id:f.id});solidAutoDirection=true;syncSolidHighlights();schedulePreview();return;}
   }
   if(choosingSketchPlane()&&current.datum_planes[f.id]){startSketch(null,{datum:f.id});return;}
   toggleTreeFeature(f.id,event.shiftKey);
  };
  b.oncontextmenu=event=>openFeatureMenu(event,b,f,message);
  b.onpointerenter=()=>{treeHover=f.id;updateFeatureHighlight();};
  b.onpointerleave=()=>{if(treeHover===f.id){treeHover=null;updateFeatureHighlight();}};
  b.ondblclick=()=>{if(f.type==="sketch")startSketch(f.id);else if(editableVariable(f))openVariable(f);else if(f.plane_type==="offset")openDatumPlane(f.id);else if(f.editable_hole)openHole(f.id);else if(Object.hasOwn(solidTitles,f.type))openSolid(f.type,f.id);};
  $("features").append(b);
 }
 rollbackBar.setAttribute("aria-valuemax",result.features.length);
 positionRollbackBar(result.active_features);
 $("metrics").textContent="Объём: "+(result.volume/unitFactor(result.units)**3).toFixed(3)+" "+displayUnit(result.units)+"³ · деталей: "+result.meshes.length+" · "+result.ms+" мс";
 $("errors").textContent=Object.entries(result.errors||{}).map(([id,msg])=>id+": "+msg).join("\n");
 const notice=$("font-notice"),missing=result.missing_fonts||[];
 notice.hidden=!missing.length;
 notice.textContent=missing.length?"Подстановка шрифтов: "+missing.join(", ")+". Исходный шрифт можно добавить через меню «Документ».":"";
 $("hint").textContent="";$("errors").hidden=!$("errors").textContent;filterTree();
 updateTreeSelection();updateSelection();if(refit)fit();invalidate();
 document.body.dataset.volume=String(result.volume);document.body.dataset.meshes=String(result.meshes.length);
}
function treeButton(kind,label){const b=document.createElement("button"),img=document.createElement("img"),span=document.createElement("span");img.src="icons/"+(ICON_NAMES.has(kind)?kind:"part")+".png";img.alt="";img.draggable=false;span.textContent=label;b.append(img,span);return b;}
const ICON_NAMES=new Set(["part","origin","plane","sketch","extrude","revolve","fillet","chamfer","undo","redo","line","rect","circle","arc3","point","construction","dimension","horizontal","vertical","parallel","perpendicular","equal","fix","coincident","midpoint","concentric","delete","fit","iso","finish_sketch","error","select","history","folder","variable","hole","thread","shell","sweep","loft","mirror","boolean","split","move","linear_pattern","circular_pattern","derived","configs","spur_gear","standard_part","offset_surface","thicken","rib","draft","delete_face","move_face","bounding_box","compound","explode_part","helix","measure_value","mate_connector","sm_base","sm_flange","ellipse","spline","polygon","polygon_out","center_rect","arc_center","sk_fillet","sk_chamfer","trim","use","offset","slot","sk_mirror","sk_lpattern","sk_cpattern"]);
function filterTree(){
 const query=$("feature-filter").value.toLowerCase(),rows=$("features").children;
 const active=current?.active_features||0,features=current?.features||[];
 const before=features[active-1]?.folder,after=features[active]?.folder;
 const forced=before===after?after:null;
 const match=row=>row.textContent.toLowerCase().includes(query);
 for(const row of rows){
  if(row.dataset.feature){
   const id=row.dataset.folder,folder=id&&current.folders[id];
   row.hidden=folder?!((folder.open!==false||forced===id||query)&&(match(row)||folder.name.toLowerCase().includes(query))):!match(row);
  }else{
   const id=row.dataset.folderId,folder=current.folders[id],toggle=row.firstElementChild;
   const open=folder.open!==false||forced===id||Boolean(query);
   row.hidden=Boolean(query)&&!folder.name.toLowerCase().includes(query)&&![...rows].some(b=>b.dataset.folder===id&&match(b));
   toggle.textContent=open?"▾":"▸";toggle.setAttribute("aria-expanded",String(open));
   toggle.setAttribute("aria-label",open?"Свернуть папку":"Развернуть папку");
   toggle.disabled=forced===id||Boolean(query);
  }
 }
}
function selectedFeature(){return current?.features.find(x=>x.id===selected);}
function selectFeature(){const f=selectedFeature();$("feature-actions").hidden=!f;$("edit-sketch").hidden=f?.type!=="sketch";$("edit-plane").hidden=f?.plane_type!=="offset";$("edit-hole").hidden=!f?.editable_hole;$("edit-solid").hidden=!Object.hasOwn(solidTitles,f?.type);$("suppress").textContent=f?.suppressed?"Восстановить":"Подавить";$("edit").hidden=sketchEditor.active||!(f?.type==="extrude"&&typeof f.depth==="number"&&(f.params?.end||"blind")==="blind")||!!solidKind||editingVariable();if(!$("edit").hidden){const factor=unitFactor(current.units);$("depth").value=Number((f.depth/factor).toFixed(8));$("depth").min=.001/factor;$("quick-depth-label").textContent="Глубина, "+displayUnit(current.units);}drawRegions();updateFeatureHighlight();buttons();}
function buttons(){const active=sketchEditor?.active;
 $("assembly").disabled=!canEditModel();
 $("drawing").disabled=$("print-check").disabled=!canEditModel()||!current?.parts.length;
 for(const id of ["new","demo","open","import-step","import-stl","projects-menu","import-font","save","step","stl","export-3mf","rebuild","variable","datum-plane","hole","measure","fit","apply","sketch","extrude","revolve","fillet","chamfer","thread","shell","draft","sweep","loft","split","mirror","linear_pattern","circular_pattern","move","spur_gear","standard_part","undo","redo"]){
  const needsDoc=!["new","demo","open"].includes(id);
  $(id).disabled=!ready||busy||!!active||((choosingSketchPlane()||editingVariable())&&["variable","datum-plane","hole","measure","sketch","extrude","revolve","fillet","chamfer","thread","shell","draft","sweep","loft","split","mirror","linear_pattern","circular_pattern","move","spur_gear","standard_part"].includes(id))||(needsDoc&&!current)||(id==="measure"&&!current?.parts.length)||(id==="undo"&&!current?.undo)||(id==="redo"&&!current?.redo)||(["fillet","chamfer","thread","shell","draft","split","mirror","linear_pattern","circular_pattern","move","step","stl","export-3mf"].includes(id)&&!current?.meshes.length)||(["extrude","revolve","sweep","loft"].includes(id)&&!current?.features.some(f=>f.type==="sketch")&&!current?.meshes.length);
 }
 $("system-fonts").disabled=$("import-font").disabled||openingSystemFonts;
 $("projects-menu").disabled||=!!solidKind||choosingSketchPlane()||editingVariable();
 $("draft-menu").disabled=$("projects-menu").disabled;
 $("main-tools").hidden=!!active;
 $("units").disabled=!ready||busy||!!active||!!solidKind||!current;
 $("new-folder").disabled=!canEditHistory();
 $("variable-menu").disabled=$("variable").disabled;
 rollbackBar.disabled=!canMoveRollback();
 $("sketch-plane-cancel").disabled=busy;
}
async function request(op,args={}){if(busy)throw Error("Вычисление уже выполняется");if(op!=="units")closeMeasurements();if(solidKind&&op!=="solid")closeSolid();if(editingVariable()&&op!=="variable")closeVariable();if(sketchEditor.active&&!op.startsWith("sketch_"))throw Error("Сначала завершите эскиз");busy=true;buttons();clearError();status("Вычисление…");try{const r=await call(op,args);status("Готово");return r;}catch(e){if(op==="sketch_install_font")status("Готово");else error(e);throw e;}finally{busy=false;buttons();}}
async function run(op,args={},refit=false,draft={}){
 const replacing=["open","demo","new"].includes(op);
 if(replacing&&!assemblyUI.confirmReplace())return null;
 try{const r=await request(op,args);if(r.file!==undefined){const bytes=op==="export"?Uint8Array.from(atob(r.file),c=>c.charCodeAt(0)):r.file;const url=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));const a=document.createElement("a");a.href=url;a.download=r.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}else{if(replacing){assemblyUI.reset();drafts?.replace(draft.binding,draft.record);accountModel=false;selected=null;selectedRows.clear();selectionAnchor=selectedFolder=null;selectStandardPlane(null);closeSketchPlanePrompt();
  if(op==="new"&&controls){
   camera.position.sub(controls.target);
   controls.target.set(0,0,0);
   controls.update();
  }
 }if(op==="solid"){solidOriginal=null;solidEdit=null;solidKind=null;solidContext=null;$("solid-dialog").hidden=true;}renderModel(r,refit);if(op==="solid"&&args.kind==="extrude")centerModelOrbit();if(op!=="new"&&!draft.record)drafts?.changed(r.name,!!draft.binding);if(op==="units"&&measuring())updateMeasurements();}return r;}catch(e){return null;}}
const diagnosticsPanel=$("errors").parentElement;
const sketchEditor=new SketchEditor(request,(result,sketchView)=>{
 diagnosticsPanel.append($("errors"));renderModel(result);drafts?.changed(result.name);restoreSketchCamera(sketchView,sketchRotation);sketchRotation=null;buttons();
},error,call,updateScaleBar,orbitSketch,()=>restoreSketchCamera(currentSketchView(),sketchRotation),drawSketchOrigin,pickSketchModel,clearError);
$("sk-normal").onclick=()=>{
 if(sketchEditor.active)orientSketch(null);
};
function featureFromSketch(kind){
 const editing=sketchEditor.state.id,existing=new Set(current.features.map(f=>f.id));
 sketchEditor.end("sketch_finish",result=>{
  const id=editing||result.features.find(f=>f.type==="sketch"&&!existing.has(f.id))?.id;
  if(!id)return;
  selectTreeFeature(id);
  openSolid(kind);
 });
}
for(const b of document.querySelectorAll("[data-sketch-feature]"))b.onclick=()=>featureFromSketch(b.dataset.sketchFeature);
const planeRows=document.querySelectorAll("[data-plane]");
function selectStandardPlane(button){
 $("plane").value=button?.dataset.plane||"";
 for(const row of planeRows)row.classList.toggle("selected",row===button);
}
let sketchPlaneHover=null;
function sketchPlaneHit(face){
 const target=raycaster.intersectObjects(sketchPlanes.children.filter(item=>item.isMesh&&
  Math.abs(raycaster.ray.direction.dot(item.userData.normal))>1e-5),false)[0];
 return target&&(!face||target.distance<face.distance-1e-6)?target.object:null;
}
function tintSketchPlane(mesh){
 if(mesh===sketchPlaneHover)return;
 if(sketchPlaneHover)sketchPlaneHover.material.opacity=.14;
 sketchPlaneHover=mesh;
 if(mesh)mesh.material.opacity=.30;
 for(const row of planeRows)row.classList.toggle("plane-hover",row.dataset.plane===mesh?.userData.plane);
 invalidate();
}
for(const row of planeRows){
 row.onpointerenter=()=>{
  if(choosingSketchPlane())tintSketchPlane(sketchPlanes.children.find(item=>item.userData.plane===row.dataset.plane));
 };
 row.onpointerleave=()=>tintSketchPlane(null);
}
function showSketchPlanePrompt(){
 closeSolid();selectTreeFeature(null);clearSelection();
 const half=span*.19,labels=$("sketch-plane-labels");
 for(const [plane,rotation] of [["Top",[0,0,0]],["Front",[Math.PI/2,0,0]],["Right",[0,Math.PI/2,0]]]){
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2*half,2*half),new THREE.MeshBasicMaterial({
   color:0x82a9df,side:THREE.DoubleSide,opacity:.14,transparent:true,depthWrite:false,
  }));
  const border=new THREE.LineLoop(lineGeometry([-half,-half,0,half,-half,0,half,half,0,-half,half,0]),
   new THREE.LineBasicMaterial({color:0x7195c7}));
  mesh.rotation.set(...rotation);border.rotation.set(...rotation);
  mesh.userData.plane=plane;mesh.userData.normal=new THREE.Vector3(0,0,1).applyEuler(mesh.rotation);
  sketchPlanes.add(mesh,border);
  const label=document.createElement("span");label.textContent=plane;
  label.planePosition=new THREE.Vector3(-half*.94,half*.94,0).applyEuler(mesh.rotation).toArray();
  labels.append(label);
 }
 for(const [axis,color] of [[0,0xca493e],[1,0x2d904d],[2,0x356cce]]){
  // The coordinate axes are the three pairwise plane intersections.
  const cross=[0,0,0,0,0,0];
  cross[axis]=-half;cross[axis+3]=half;
  const guide=new THREE.Line(lineGeometry(cross),new THREE.LineDashedMaterial({
   color,transparent:true,opacity:.85,dashSize:half*.042,gapSize:half*.027,depthWrite:false,
  }));
  guide.computeLineDistances();
  sketchPlanes.add(guide);
  const vertices=[0,0,0,0,0,0];vertices[3+axis]=half*.20;
  sketchPlanes.add(new THREE.Line(lineGeometry(vertices),new THREE.LineBasicMaterial({color})));
 }
 clipBoundsDirty=true;
 $("sketch-plane-dialog").hidden=false;$("sketch-plane-cancel").focus();
 buttons();invalidate();
}
function closeSketchPlanePrompt(){
 if(!choosingSketchPlane())return;
 $("sketch-plane-dialog").hidden=true;$("sketch-plane-error").textContent="";
 $("sketch-plane-labels").replaceChildren();
 tintSketchPlane(null);dispose(sketchPlanes);clearModelHover();buttons();invalidate();
}
async function startSketch(id=null,reference=null){
 if(busy||sketchEditor.active||editingVariable())return;
 printCheck.close();closeMeasurements();
 const plane=$("plane").value;
 const datum=current.datum_planes[selected]?selected:null;
 const args=id?{id}:reference||(datum?{datum}:facePick?{face:facePick}:plane?{plane}:null);
 if(!args){
  if(!choosingSketchPlane())showSketchPlanePrompt();
  return;
 }
 try{
  const result=await request("begin_sketch",args);
  closeSketchPlanePrompt();selectStandardPlane(null);
  $("edit").hidden=true;$("solid-dialog").hidden=true;solidKind=null;
  $("view").append($("errors"));sketchEditor.show(result);
  if(result.model)renderModel({...current,...result.model});else clearSelection();
  orientSketch(null);$("hint").textContent="";
  updateFeatureHighlight();buttons();invalidate();
 }catch(e){
  if(choosingSketchPlane())$("sketch-plane-error").textContent=e.message==="Sketch needs a planar face"?"Выберите плоскую грань":e.message;
 }
}
async function openDatumPlane(id=null){
 if(busy||sketchEditor.active||choosingSketchPlane()||editingVariable())return;
 const base=current.datum_planes[selected]?selected:$("plane").value;
 let context;
 try{context=await request("datum_plane_context",{id,base,face:base?null:facePick});}
 catch{return;}
 const dialog=$("datum-plane-dialog"),choices=$("datum-plane-base"),offset=$("datum-plane-offset");
 const apply=$("datum-plane-apply"),cancel=$("datum-plane-cancel"),notice=$("datum-plane-error");
 const factor=unitFactor(context.units);
 const chooseReference=new Option("Выберите опору / Select a reference","");
 chooseReference.disabled=true;
 choices.replaceChildren(chooseReference,...context.bases.map(item=>new Option(item.label,item.key)));
 choices.value=context.bases.some(item=>item.key===context.base)?context.base:"";
 offset.value=context.offset/factor;
 $("datum-plane-unit").textContent=displayUnit(context.units);
 notice.hidden=true;
 cancel.onclick=()=>dialog.close();
 dialog.oncancel=event=>{if(apply.disabled)event.preventDefault();};
 $("datum-plane-form").onsubmit=async event=>{
  event.preventDefault();
  apply.disabled=cancel.disabled=true;
  try{
   const reference=context.bases.find(item=>item.key===choices.value);
   const result=await run("datum_plane",{id,base:reference.ref,offset:offset.valueAsNumber*factor});
   if(result){dialog.close();return;}
   notice.textContent=$("errors").textContent;
   notice.hidden=false;
  }finally{apply.disabled=cancel.disabled=false;}
 };
 dialog.showModal();offset.focus();offset.select();
}
$("datum-plane").onclick=()=>openDatumPlane();
$("edit-plane").onclick=()=>openDatumPlane(selected);
const endOptions=[["up_to_next","До следующего"],["up_to_face","До грани / плоскости"],["up_to_part","До детали"],["up_to_vertex","До вершины"]];
const extrudeEnds=[["blind","На глубину"],["symmetric","Симметрично"],["through","Насквозь"],...endOptions];
const revolveEnds=[["full","Полный оборот"],["one","В одном направлении"],["symmetric","Симметрично"],["two","В двух направлениях"],...endOptions];
const j=JSON.stringify;
const solidOptions=[...$("solid-dialog").querySelectorAll("[data-solid-options]")].map(group=>{
 const select=group.querySelector("select");
 group.setAttribute("role","radiogroup");group.setAttribute("aria-label",group.dataset.solidOptions);
 const choices=[...select.options].map(option=>{
  const label=document.createElement("label"),input=document.createElement("input");
  input.type="radio";input.name=select.id;input.value=option.value;input.className="sr-only";
  label.dataset.solidSegment=select.id+":"+option.value;label.append(input,option.text);
  input.addEventListener("click",()=>{
   select.value=input.value;select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  group.append(label);
  return input;
 });
 return {select,choices};
});
function options(id,items,selected=[]){const el=$(id),set=new Set(selected.map(v=>typeof v==="string"?v:j(v)));el.replaceChildren(...items.map(([v,label])=>{const o=new Option(label,typeof v==="string"?v:j(v));o.selected=set.has(o.value);return o;}));}
function vals(id){return [...$(id).selectedOptions].map(o=>JSON.parse(o.value));}
function val(id){try{return JSON.parse($(id).value);}catch{return null;}}
function setPicked(id,pick,add=false){
 const el=$(id),key=j(pick);
 const opt=id==="solid-curves"?[...el.selectedOptions].find(o=>{
  const {from,...ref}=JSON.parse(o.value);return from&&j(ref)===key;
 })||[...el.options].find(o=>o.value===key):[...el.options].find(o=>o.value===key);
 if(!opt)return false;if(el.multiple){opt.selected=!opt.selected;}else el.value=el.value===key?"":key;
 if(id==="solid-axis")$("solid-axis-std").value="";
 return true;
}
function saveRegionChecks(){const fid=$("solid-regions").dataset.sketch;if(fid)solidProfiles.set(fid,[...$("solid-regions").querySelectorAll("input:checked")].map(x=>Number(x.value)));}
function fillRegions(){const fid=$("solid-sketch").value,regions=current?.sketch_regions?.[fid]||[];
 $("solid-regions").dataset.sketch=fid;$("solid-regions").replaceChildren();const chosen=solidProfiles.get(fid)||[];
 for(let i=0;i<regions.length;i++){const l=document.createElement("label"),c=document.createElement("input");c.type="checkbox";c.value=i;c.checked=chosen.includes(i);c.dataset.area=regions[i].area;l.append(c,"Область "+(i+1)+" · "+(Number(c.dataset.area)/unitFactor(current.units)**2).toFixed(2)+" "+displayUnit(current.units)+"²");$("solid-regions").append(l);}drawRegions();
}
function catalogItems(){
 const c=solidContext.catalog,faces=[],edges=[],axis=[],curves=[],regions=[],neutral=[],targets={up_to_face:[],up_to_part:[],up_to_vertex:[]};
 const thread=solidKind==="thread",factor=unitFactor(solidContext.units),unit=displayUnit(solidContext.units);
 for(const [fid,s] of Object.entries(c.sketches)){
  const name=current.features.find(f=>f.id===fid)?.name||fid;
  for(const e of s.curves){
   if(e.type==="line")axis.push([{kind:"sketch_line",sketch:fid,line:e.id},name+" · "+e.id+" (линия)"]);
   if(!e.construction){curves.push([{kind:"sketch_chain",sketch:fid,entity:e.id,only:[e.id]},name+" · "+e.id+" ("+e.type+")"]);if(e.chain?.length>1&&e.id===[...e.chain].sort()[0])curves.push([{kind:"sketch_chain",sketch:fid,entity:e.id},name+" · цепочка ("+e.chain.length+")"]);}
  }
  for(let i=0;i<s.regions;i++){regions.push([{kind:"region",sketch:fid,index:i},name+" · область "+(i+1)]);curves.push([{kind:"outline_region",sketch:fid,index:i},name+" · контур "+(i+1)]);for(let e=0;e<(s.region_edges?.[i]||0);e++)curves.push([{kind:"region_edge",sketch:fid,index:i,edge:e},name+" · область "+(i+1)+", ребро "+(e+1)]);}
  for(const pid of Object.keys(s.points))targets.up_to_vertex.push([{kind:"sketch_point",sketch:fid,point:pid},name+" · "+pid]);
 }
 for(const p of c.parts){
  const name=p.name;
  for(const f of p.faces){
   const pick={part:p.id,index:f.index},label=name+" · грань "+(f.index+1),target={kind:"face",...pick};
   if(faceMode()?!thread&&p.solid:f.planar)faces.push([pick,label]);
   if(f.planar)neutral.push([target,label]);
   targets.up_to_face.push([target,label]);curves.push([{kind:"outline_face",...pick},label+" (контур)"]);
  }
  if(thread)for(const f of p.thread_faces){
   const diameter=Number((f.diameter/factor).toPrecision(5));
   faces.push([{part:p.id,index:f.index},name+" · грань "+(f.index+1)+" · ⌀"+diameter+" "+unit]);
  }
  for(const e of p.edges){const pick={part:p.id,index:e.index},label=name+" · ребро "+(e.index+1);edges.push([pick,label]);curves.push([{kind:"edge",...pick},label]);if(e.axis)axis.push([{kind:"edge",...pick},label]);}
  for(let i=0;i<p.vertices;i++)targets.up_to_vertex.push([{kind:"vertex",part:p.id,index:i},name+" · вершина "+(i+1)]);
  targets.up_to_part.push([{kind:"part",id:p.id},name]);
 }
 const standards=["Top","Front","Right"],planes=standards.map(name=>[{kind:"plane",name},"Плоскость "+name]);
 for(const id of Object.keys(c.planes).filter(id=>!standards.includes(id)))planes.push([{kind:"plane",id},current.features.find(f=>f.id===id)?.name||id]);
 targets.up_to_face.push(...planes);
 return {faces,edges,axis,curves,regions,targets,neutral:[...planes,...neutral]};
}
const sweepLoftReferences={};
function showSweepLoftReferences(name){
 const {items,labels}=sweepLoftReferences[name],list=$("solid-"+name+"-list");
 const focus=(index,action)=>list.children[index]?.querySelector(`[data-action="${action}"]`)?.focus();
 function action(text,label,key,disabled,apply){
  const button=document.createElement("button");button.type="button";button.textContent=text;button.dataset.action=key;
  button.setAttribute("aria-label",label);button.disabled=disabled;button.onclick=apply;
  return button;
 }
 list.replaceChildren(...items.map((ref,index)=>{
  const row=document.createElement("li"),nameLabel=document.createElement("span");
  const label=labels.get(j(ref))||"Сохранённая ссылка";
  nameLabel.textContent=label;
  const move=delta=>{
   const next=index+delta;
   [items[index],items[next]]=[items[next],items[index]];
   refreshSweepLoftReferences(name);focus(next,delta<0?"up":"down");
  };
  row.append(nameLabel,action("↑","Поднять: "+label,"up",index===0,()=>move(-1)),
   action("↓","Опустить: "+label,"down",index===items.length-1,()=>move(1)),
   action("×","Удалить: "+label,"remove",false,()=>{
    items.splice(index,1);refreshSweepLoftReferences(name);
    if(items.length)focus(Math.min(index,items.length-1),"remove");else $("solid-"+name+"-add").focus();
   }));
  return row;
 }));
}
function refreshSweepLoftReferences(name){
 showSweepLoftReferences(name);updateSelection();schedulePreview();
}
function fillSweepLoftControls(kind,p,saved,cat){
 const sections=kind==="loft"?saved.sections||[]:[...(saved.profiles||[]).map(r=>({kind:"region",...r})),
  ...(saved.faces||[]).map(r=>({kind:"face",...r})),...(saved.curves||[])];
 const sectionFaces=cat.faces.map(([r,label])=>[{kind:"face",...r},label]);
 for(const [name,items,choices] of [["section",sections,[...cat.regions,...sectionFaces,...cat.curves]],
  ["path",saved.path||[],cat.curves],["guide",saved.guide||[],cat.curves]]){
  const id="solid-"+name+"-add";
  options(id,[["","— Добавить —"],...choices],[""]);
  sweepLoftReferences[name]={items:[...items],labels:new Map(choices.map(([ref,label])=>[j(ref),label]))};
  showSweepLoftReferences(name);
  $(id).onchange=()=>{
   const ref=val(id),{items}=sweepLoftReferences[name];$(id).value="";
   if(ref&&!items.some(item=>j(item)===j(ref))){items.push(ref);refreshSweepLoftReferences(name);}
  };
 }
 $("solid-section-title").textContent=kind==="loft"?"Сечения по порядку":"Профили";
 $("solid-path-title").textContent=kind==="loft"?"Траектория (необязательно)":"Траектория";
 $("solid-ruled").checked=!!p.ruled;$("solid-control").value=p.control||"none";
 const axes=[...["X","Y","Z"].map(name=>[{kind:"std",name},"Ось "+name]),...cat.axis];
 options("solid-lock-dir",[["","— Выбрать —"],...axes],
  [saved.lock_dir??(p.lock_dir?"":{kind:"std",name:p.lock_std||"Z"})]);
 options("solid-support",cat.targets.up_to_face.filter(([r])=>r.kind==="face").map(([{kind,...r},label])=>[r,label]),saved.support||[]);
}
let splitTools=[],splitToolLabels=new Map();
function showSplitTools(){
 const list=$("solid-split-tool-list");
 list.replaceChildren(...splitTools.map((tool,index)=>{
  const row=document.createElement("li"),label=document.createElement("span");
  label.textContent=splitToolLabels.get(j(tool.pick))||"Сохранённый инструмент";
  const side=document.createElement("select");side.setAttribute("aria-label",label.textContent+" — сохраняемая сторона");
  for(const [key,text] of [["both","Обе стороны"],["front","По нормали"],["back","Против нормали"]])side.add(new Option(text,key));
  side.value=tool.both?"both":tool.flip?"back":"front";
  side.onchange=()=>{tool.both=side.value==="both";tool.flip=side.value==="back";schedulePreview();};
  const remove=document.createElement("button");remove.type="button";remove.textContent="×";
  remove.setAttribute("aria-label","Удалить: "+label.textContent);
  remove.onclick=()=>{
   splitTools.splice(index,1);showSplitTools();updateSelection();schedulePreview();
   $("solid-split-tool-add").focus();
  };
  row.append(label,remove,side);return row;
 }));
}
function addSplitTool(pick){
 const key=j(pick);
 if(!splitToolLabels.has(key)||splitTools.some(tool=>j(tool.pick)===key))return;
 splitTools.push({pick,both:true,flip:false});showSplitTools();
}
function fillBodyToolControls(kind,p,saved,cat){
 const parts=solidContext.catalog.parts.filter(part=>kind==="move"||part.solid).map(part=>[j(part.id),part.name]);
 options("solid-body-parts",parts,(saved.parts||(!solidEdit&&partPick?[partPick]:[])).map(j));
 const faces=cat.targets.up_to_face.filter(([ref])=>ref.kind==="face");
 if(kind==="split"){
  const choices=[...cat.neutral.filter(([ref])=>ref.kind==="plane"),...faces,
   ...cat.curves.filter(([ref])=>ref.kind==="sketch_chain")];
  splitToolLabels=new Map(choices.map(([ref,label])=>[j(ref),label]));splitTools=saved.tools||[];
  options("solid-split-tool-add",[["","— Добавить —"],...choices],[""]);
  showSplitTools();
 }else if(replicationMode(kind)){
  $("solid-replication-title").textContent=kind==="mirror"?"Отразить":"Повторить";
  $("solid-mirror-type").value=p.type||"parts";
  const label=id=>current.features.find(f=>f.id===id)?.name||id;
  const selected=saved.features||[],features=[...new Set([...selected,...(solidContext.mirror_features||solidContext.pattern_features||[])])];
  options("solid-body-features",features.map(id=>[j(id),label(id)]),selected.map(j));
  options("solid-body-faces",faces.map(([{kind,...ref},name])=>[ref,name]),saved.faces||[]);
  const plane=saved.plane??(saved.missing?.includes("plane")?"":{kind:"plane",name:"Right"});
  options("solid-mirror-plane",[["","— Выбрать —"],...cat.neutral],[plane]);
 }
}
function fillPlacementControls(kind,p,saved,cat,put,check){
 const priorAxis=kind==="linear_pattern"?saved.direction:saved.axis;
 const hasAxis=kind==="linear_pattern"?p.direction:p.axis;
 const fallback=kind==="linear_pattern"||kind==="move"&&p.type==="distance"?"X":"Z";
 const axes=[...["X","Y","Z"].map(name=>[{kind:"std",name},"Ось "+name]),...cat.axis];
 const axis=priorAxis??(solidEdit&&hasAxis||kind==="move"&&p.type==="line"?"":{kind:"std",name:fallback});
 const axis2=saved.direction2??(solidEdit&&p.second&&p.direction2?"":{kind:"std",name:p.dir2_std||"Y"});
 options("solid-placement-axis",[["","— Выбрать —"],...axes],[axis]);
 options("solid-placement-axis2",[["","— Выбрать —"],...axes],[axis2]);
 put("solid-move-type",p.type||"xyz");
 for(const [field,value] of Object.entries({dx:p.dx??0,dy:p.dy??0,dz:p.dz??0,rotation:p.rotate??0,
  "move-distance":p.distance??10,scale:p.scale??1,count:p.count??3,count2:p.count2??2,
  spacing:p.spacing??30,spacing2:p.spacing2??30,"pattern-angle":p.angle??360}))put("solid-"+field,value);
 for(const [field,value] of Object.entries({grid:p.second,"placement-flip":p.flip,"placement-flip2":p.flip2,copy:p.copy}))check("solid-"+field,value);
 for(const [key,field] of [["from_point","from-point"],["to_point","to-point"],["about","about"]]){
  const blank=key==="about"&&!p.about?"Начало координат":"— Выбрать —";
  options("solid-"+field,[["",blank],...cat.targets.up_to_vertex],[saved[key]||""]);
 }
 const connectors=[["","— Выбрать —"],...(solidContext.connectors||[]).map(id=>[id,current.features.find(f=>f.id===id)?.name||id])];
 options("solid-from-mc",connectors,[saved.from_mc||""]);options("solid-to-mc",connectors,[saved.to_mc||""]);
}
$("solid-split-tool-add").onchange=()=>{
 const pick=val("solid-split-tool-add");$("solid-split-tool-add").value="";
 if(pick)addSplitTool(pick);
 updateSelection();schedulePreview();
};
function fillTargets(suffix="",initial){
 const end=$("solid-end"+suffix).value,id="solid-target"+suffix,field=$(id);
 const previous=field.dataset.end;
 if(initial===undefined&&previous)solidTargetSelections.set(suffix+":"+previous,field.value);
 const selected=initial===undefined?solidTargetSelections.get(suffix+":"+end):initial;
 field.dataset.end=end;
 options(id,[["","— Выбрать —"],...(catalogItems().targets[end]||[])],[selected??""]);
}
function fillStandardSizes(selected){
 const sizes=solidContext.standard_parts[$("solid-standard-family").value].sizes;
 options("solid-standard-size",sizes.map(size=>[size,size]),[sizes.includes(selected)?selected:sizes[0]]);
}
function solidVisibility(){
 for(const {select,choices} of solidOptions)for(const choice of choices)choice.checked=choice.value===select.value;
 const profile=profileMode(),extr=solidKind==="extrude",rev=solidKind==="revolve",fil=solidKind==="fillet",ch=solidKind==="chamfer",creation=$("solid-creation").value,thin=creation==="thin",surface=creation==="surface",end=$("solid-end").value,end2=$("solid-end2").value,up=end.startsWith("up_to"),up2=end2.startsWith("up_to"),second=extr&&!["symmetric","through"].includes(end)&&$("solid-second").checked,ct=$("solid-chamfer-type").value;
 const vis=(id,on)=>$(id).hidden=!on;
 const swept=sweepLoftMode(),sweep=solidKind==="sweep",bodies=bodyToolMode(),mirror=solidKind==="mirror",replicate=replicationMode();
 const mirrorType=$("solid-mirror-type").value,replicateParts=replicate&&mirrorType==="parts",control=$("solid-control").value;
 const linear=solidKind==="linear_pattern",circular=solidKind==="circular_pattern",move=solidKind==="move",moveType=$("solid-move-type").value;
 const standard=solidKind==="standard_part";
 vis("solid-gear",solidKind==="spur_gear");vis("solid-standard",standard);
 if(standard){
  const family=solidContext.standard_parts[$("solid-standard-family").value];
  const pitch=family.pitches[$("solid-standard-size").value];
  vis("solid-standard-length-label",family.length);vis("solid-standard-threaded-label",!!pitch);
  vis("solid-standard-thread-options",!!pitch&&$("solid-standard-threaded").checked);
  $("solid-standard-pitch").textContent=pitch?`Шаг резьбы ${pitch.toLocaleString("ru-RU")} мм`:"";
 }
 const xyz=move&&moveType==="xyz",rotatable=move&&["xyz","rotate"].includes(moveType);
 const thread=solidKind==="thread",customThread=thread&&$("solid-thread-size").value==="custom";
 vis("solid-body-tools",bodies);vis("solid-mirror-type-label",replicate);vis("solid-mirror-plane-label",mirror);
 vis("solid-body-parts-label",solidKind==="split"||move||replicateParts);vis("solid-body-faces-label",replicate&&mirrorType==="faces");
 vis("solid-body-features-label",replicate&&mirrorType==="features");vis("solid-split-tools-label",solidKind==="split");
 vis("solid-move-type-label",move);vis("solid-move-xyz",xyz);vis("solid-rotation-label",rotatable);
 vis("solid-placement-axis-label",linear||circular||move&&["xyz","line","distance","rotate"].includes(moveType));
 vis("solid-count-label",linear||circular);vis("solid-spacing-label",linear);vis("solid-pattern-angle-label",circular);
 vis("solid-grid-label",linear);vis("solid-grid-fields",linear&&$("solid-grid").checked);
 vis("solid-move-distance-label",move&&moveType==="distance");vis("solid-scale-label",move&&moveType==="scale");
 vis("solid-about-label",move&&moveType==="scale");
 for(const field of ["from-point","to-point"])vis("solid-"+field+"-label",move&&moveType==="points");
 for(const field of ["from-mc","to-mc"])vis("solid-"+field+"-label",move&&moveType==="mates");
 vis("solid-placement-flip-label",linear||move&&["line","distance","rotate","mates"].includes(moveType));
 vis("solid-copy-label",move&&moveType!=="copy");
 vis("solid-creation-label",profile||swept);
 for(const id of ["sketch","end"])vis("solid-"+id+"-label",profile);
 vis("solid-sweep-loft",swept);vis("solid-ruled-label",solidKind==="loft");vis("solid-control-label",sweep);
 vis("solid-lock-dir-label",sweep&&control==="lock_direction");vis("solid-support-label",sweep&&control==="lock_faces");
 vis("solid-guide-label",sweep&&control==="guide");
 vis("solid-regions",profile&&creation==="solid");
 vis("solid-faces-label",faceMode()||profile&&creation==="solid"&&$("solid-faces").options.length>0);
 vis("solid-neutral-label",solidKind==="draft");vis("solid-outward-label",solidKind==="shell");
 for(const field of ["size","length-mode","left-hand","clearance"])vis("solid-thread-"+field+"-label",thread);
 for(const field of ["major","pitch"])vis("solid-thread-"+field+"-label",customThread);
 vis("solid-thread-length-label",thread&&$("solid-thread-length-mode").value==="length");
 vis("solid-curves-label",profile&&creation!=="solid");
 vis("solid-op-label",replicateParts||(profile||swept)&&!surface);vis("solid-surface-op-label",(profile||swept)&&surface);vis("solid-scope-label",(replicateParts||(profile||swept)&&!surface)&&$("solid-op").value!=="new");
 vis("solid-separate-label",profile&&creation==="solid"&&$("solid-op").value==="new");vis("solid-separate-colors-label",!$("solid-separate-label").hidden&&$("solid-separate").checked);vis("solid-thin",(profile||swept)&&thin);vis("solid-thickness2-label",thin&&$("solid-thin-side").value==="two");
 vis("solid-axis-label",rev);vis("solid-axis-std-label",rev);vis("solid-value-row",!bodies&&!swept&&!thread&&!generatorMode()&&(!profile||(!up&&!["through","full"].includes(end))));
 vis("solid-target-label",profile&&up&&end!=="up_to_next");vis("solid-offset-label",profile&&(end==="up_to_face"||(extr&&end==="up_to_vertex")));
 vis("solid-flip-label",solidKind==="draft"||(profile&&end!=="symmetric"&&end!=="full")||(ch&&ct!=="equal"));
 vis("solid-both-label",extr&&end==="through");vis("solid-mirror-end-label",rev&&up);
 vis("solid-second-label",extr&&!["symmetric","through"].includes(end));vis("solid-second-options",second);vis("solid-depth2-label",second&&end2==="blind");vis("solid-target2-label",second&&up2&&end2!=="up_to_next");vis("solid-offset2-label",second&&["up_to_face","up_to_vertex"].includes(end2));
 vis("solid-angle2-label",rev&&end==="two");vis("solid-draft-label",extr&&!surface&&!up);vis("solid-draft-angle-label",extr&&!surface&&!up&&$("solid-draft").checked);vis("solid-draft2-label",second&&!surface&&$("solid-draft").checked&&!up2&&end2!=="symmetric");vis("solid-draft-angle2-label",!$("solid-draft2-label").hidden&&$("solid-draft2").checked);
 vis("solid-edges-label",fil||ch);vis("solid-variable-label",fil);vis("solid-radius2-label",fil&&$("solid-variable").checked);
 vis("solid-chamfer-type-label",ch);vis("solid-distance2-label",ch&&ct==="two");vis("solid-chamfer-angle-label",ch&&ct==="angle");vis("solid-tangent-label",ch);
 const bodyModes=solidKind==="split"?[["body-parts","Тела"],["split-tools","Режущие грани"]]:
  (move||replicateParts)?[["body-parts","Тела"],...(replicateParts&&$("solid-op").value!=="new"?[["scope","Область объединения"]]:[])]:
  mirrorType==="faces"?[["body-faces","Грани"]]:[];
 const modes=bodies?bodyModes:swept||generatorMode()?[]:faceMode()?[["profile",faceTitles[solidKind]]]:profile?[...(creation==="solid"?[["profile","Профиль / область / грань"]]:[["curve","Кривая или ребро"]]),...(rev?[["axis","Ось"]]:[]),...(!surface&&$("solid-op").value!=="new"?[["scope","Область объединения"]]:[]),...(up&&end!=="up_to_next"?[["target","Цель первого направления"]]:[]),...(second&&up2&&end2!=="up_to_next"?[["target2","Цель второго направления"]]:[])]:[["edge","Рёбра или грани"]];
 vis("solid-pick-label",modes.length>1);
 const mode=$("solid-pick").value;options("solid-pick",modes,[mode]);if(!$("solid-pick").value)$("solid-pick").selectedIndex=0;
}
async function openSolid(kind,id=null){
 if(busy||sketchEditor.active||choosingSketchPlane()||editingVariable())return;printCheck.close();closeMeasurements();closeSolid();$("edit").hidden=true;busy=true;buttons();
 let ctx;try{ctx=await call("solid_context",{kind,id});}catch(e){error(e);return;}finally{busy=false;buttons();}
 solidContext=ctx;solidEdit=id;solidAutoOp=!id;solidAutoDirection=false;solidVars=[];solidVarOffer=null;solidDefaults.clear();$("solid-new-variable").hidden=true;
 if(id){solidOriginal=current;renderModel({...current,meshes:ctx.meshes,sketch_regions:ctx.sketch_regions,sketch_curves:ctx.sketch_curves,parts:ctx.catalog.parts});}
 solidKind=kind;$("solid-pick").replaceChildren();$("edit").hidden=true;solidProfiles=new Map();solidTargetSelections.clear();$("solid-regions").dataset.sketch="";
 updateFeatureHighlight();
 const title=solidTitles[kind];
 $("solid-dialog").dataset.kind=kind;
 const chamfer=kind==="chamfer";
 $(chamfer?"solid-chamfer-angle-label":"solid-offset-label").after($("solid-flip-label"));
 $("solid-flip-text").textContent=chamfer?"Поменять стороны":"Обратное направление";
 $("solid-edges-title").textContent=kind==="fillet"?"Рёбра или грани для скругления":"Рёбра или грани для фаски";
 $("solid-icon").src="icons/"+kind+".png";$("solid-title").textContent=(id?"Изменить: ":"")+title;
 $("solid-name").placeholder=title;
 const profile=profileMode(),p=ctx.params||ctx.defaults||{},saved=ctx.picks||{},cat=catalogItems(),c=ctx.catalog;
 const factor=unitFactor(ctx.units);const put=(id,value)=>$(id).value=String(typeof value==="number"&&$(id).matches("input[inputmode=decimal]")&&!id.includes("angle")&&!$(id).matches("[data-solid-number],[data-solid-angle]")&&!(id==="solid-value"&&angleValue(kind))?Number((value/factor).toFixed(8)):value),check=(id,value)=>$(id).checked=!!value;
 $("solid-faces-title").textContent=faceTitles[kind]||"Грани профиля";
 if(sweepLoftMode(kind))fillSweepLoftControls(kind,p,saved,cat);
 if(bodyToolMode(kind))fillBodyToolControls(kind,p,saved,cat);
 if(kind==="move"||patternMode(kind))fillPlacementControls(kind,p,saved,cat,put,check);
 if(generatorMode(kind)){
  const field=kind==="spur_gear"?"solid-gear-plane":"solid-standard-plane";
  options(field,[["","— Выбрать —"],...cat.neutral],[saved.plane??(id?"":{kind:"plane",name:"Top"})]);
 }
 if(kind==="standard_part"){
  options("solid-standard-family",Object.keys(ctx.standard_parts).map(family=>[family,standardPartTitles[family]]),[p.family]);
  fillStandardSizes(p.size);
  put("solid-standard-length",p.length??10);put("solid-standard-offset",p.offset??0);put("solid-standard-clearance",p.clearance??0);
  check("solid-standard-threaded",p.threaded);check("solid-standard-left",p.left_hand);
 }
 if(kind==="spur_gear"){
  for(const [key,value] of Object.entries({module:p.module,teeth:p.teeth,angle:p.pressure_angle,thickness:p.thickness,bore:p.bore}))put("solid-gear-"+key,value);
 }
 if(kind==="draft")options("solid-neutral",[["","— Выбрать —"],...cat.neutral],[saved.neutral??(saved.missing?.includes("neutral")?"":{kind:"plane",name:"Top"})]);
 check("solid-outward",p.outward);
 if(kind==="thread"){
  options("solid-thread-size",[["auto","По диаметру грани"],...ctx.thread_sizes.map(size=>[size,size]),["custom","Заданный диаметр и шаг"]],[p.size??"auto"]);
  for(const [field,value] of Object.entries({major:p.major??6,pitch:p.pitch??1,length:p.length??10,"length-mode":p.length_mode??"full",clearance:p.clearance??0}))put("solid-thread-"+field,value);
  check("solid-thread-left-hand",p.left_hand);
 }
 const sketches=Object.keys(c.sketches);
 options("solid-sketch",[["","— Нет —"],...sketches.map(fid=>[fid,current.features.find(f=>f.id===fid)?.name||fid])]);
 const fid=saved.profiles?.[0]?.sketch||saved.curves?.find(r=>r.sketch)?.sketch||(sketches.includes(selected)?selected:sketches.at(-1))||"";
 $("solid-sketch").value=fid;
 if(id){for(const r of saved.profiles||[]){const list=solidProfiles.get(r.sketch)||[];list.push(r.index);solidProfiles.set(r.sketch,list);}}
 else if(profile&&fid&&fid===selected&&!facePick&&!edgePicks.length&&!sketchCurvePicks.length)solidProfiles.set(fid,Array.from({length:c.sketches[fid].regions},(_,i)=>i));
 options("solid-faces",cat.faces,saved.faces||(!id&&facePick?[facePick]:[]));options("solid-curves",cat.curves,saved.curves||(!id&&profile&&!facePick?[...edgePicks.map(p=>({kind:"edge",...p})),...sketchCurvePicks]:[]));
 // Preserve loaded chain / region-edge selections not directly represented by the one-curve catalogue.
 for(const r of saved.curves||[])if(![...$("solid-curves").options].some(o=>o.value===j(r))){const o=new Option("Сохранённая кривая · "+(r.entity||r.sketch||r.part),j(r),true,true);$("solid-curves").append(o);}
 options("solid-axis",[["","— Выбрать ось —"],...cat.axis],[saved.axis?.kind!=="std"&&saved.axis||""]);
 $("solid-axis-std").value=saved.axis?.kind==="std"?saved.axis.name:"";
 options("solid-scope",c.parts.filter(p=>!replicationMode(kind)||p.solid).map(p=>[j(p.id),p.name]),(saved.scope||[]).map(j));
 const selectedEdges=saved.edges||(!profile&&facePick?[...edgePicks,...edgesOfFace(facePick)]:edgePicks);
 options("solid-edges",[...cat.edges,...selectedEdges.filter(p=>p.ref).map(p=>[p,"Ребро"])],selectedEdges);
 put("solid-name",id?(current.features.find(f=>f.id===id)?.name||""):"");put("solid-creation",!id&&profile&&!facePick&&(edgePicks.length||sketchCurvePicks.length)?"surface":p.creation||"solid");solidCreation=$("solid-creation").value;put("solid-op",!id&&(sweepLoftMode(kind)||replicationMode(kind))?"new":p.op||(current.meshes.length?"add":"new"));put("solid-surface-op",p.surface_op||"new");
 options("solid-end",kind==="revolve"?revolveEnds:extrudeEnds,[p.end==="blind"&&kind==="revolve"?"one":p.end||(kind==="revolve"?"full":"blind")]);
 options("solid-end2",extrudeEnds,[p.end2||"blind"]);fillTargets("",saved.target??null);fillTargets("2",saved.target2??null);
 const valueField={revolve:"angle",draft:"angle",fillet:"radius",chamfer:"distance",shell:"thickness",extrude:"depth"}[kind];
 const valueLabel={fillet:"Радиус",chamfer:"Расстояние",shell:"Толщина",extrude:"Глубина"}[kind];
 $("solid-value-label").textContent=angleValue(kind)?"Угол, °":valueLabel+", "+displayUnit(ctx.units);
 for(const label of $("solid-dialog").querySelectorAll("[data-length-unit]"))label.textContent=displayUnit(ctx.units);
 put("solid-value",p[valueField]??(kind==="revolve"?360:profile?10:1));
 for(const [key,def] of Object.entries({thickness:2,thickness2:1,thin_side:"mid",depth2:10,angle2:90,offset:0,offset2:0,draft_angle:3,draft_angle2:3,radius2:1,distance2:2}))put("solid-"+key.replaceAll("_","-"),p[key]??def);
 for(const key of ["flip","second","both","mirror_end","draft","draft2","variable","separate","separate_colors"])check("solid-"+key.replaceAll("_","-"),p[key]);
 check("solid-tangent",p.tangent!==false);put("solid-chamfer-type",p.type||"equal");put("solid-chamfer-angle",kind==="chamfer"?p.angle??45:45);
 for(const input of $("solid-dialog").querySelectorAll("input[inputmode=decimal]"))solidDefaults.set(input.id,input.value);$("solid-dialog").hidden=false;fillRegions();solidVisibility();
 $("solid-profile-notice").textContent="";
 $("solid-missing").hidden=!saved.missing?.length;
 $("solid-replace-missing").checked=false;
 $("solid-apply").disabled=needsValidPreview(kind)||!!saved.missing?.length;
 const labels={region:"область",face:"грань",curve:"кривая",edge:"ребро","merge scope":"область объединения",axis:"ось",target:"первая цель",target2:"вторая цель",neutral:"нейтральная плоскость",section:"сечение",path:"траектория",guide:"направляющая",part:"тело",plane:"плоскость",feature:"операция",point:"точка",connector:"соединитель","split tool":"режущий инструмент","profile origin":"исходный профиль"};
 $("solid-missing-list").textContent=saved.missing?.length?"Утрачены ссылки: "+saved.missing.map(k=>labels[k]||k).join(", ")+". Выберите нужную геометрию заново.":"";
 syncSolidHighlights();buttons();schedulePreview();
}
function solidCurveRefs(){
 const refs=vals("solid-curves"),groups=new Map(),out=[];
 for(const r of refs){
  if(r.kind!=="sketch_chain"||!r.only){out.push(r);continue;}
  if(refs.some(x=>x.kind==="sketch_chain"&&!x.only&&x.sketch===r.sketch&&solidContext.catalog.sketches[r.sketch].curves.find(c=>c.id===x.entity)?.chain?.includes(r.entity)))continue;
  const list=groups.get(r.sketch)||new Set();for(const id of r.only)list.add(id);groups.set(r.sketch,list);
 }
 for(const [sketch,ids] of groups){
  const curves=solidContext.catalog.sketches[sketch].curves;
  // Separate connected runs of exactly selected curves. Native chains stay unexpanded.
  while(ids.size){
   const first=ids.values().next().value,group=[first];ids.delete(first);
   for(let i=0;i<group.length;i++){const c=curves.find(x=>x.id===group[i]);for(const id of c?.chain||[])if(ids.has(id)&&curves.find(x=>x.id===id)?.ends?.some(p=>c.ends?.includes(p))){group.push(id);ids.delete(id);}}
   out.push({kind:"sketch_chain",sketch,entity:first,only:group});
  }
 }
 return out;
}
function selectProfileEdge(ref,source){
 const el=$("solid-curves"),options=[...el.options],key=j(ref),value=j({...ref,from:source});
 const existing=options.find(o=>o.value===value);
 if(existing){existing.selected=true;return;}
 const base=options.find(o=>o.value===key);
 if(base)el.add(new Option(base.text+" · "+(source.of==="face"?"грань "+(source.ref.index+1):"область "+(source.ref.index+1)),value,false,true));
}
function moveSolidProfiles(next){
 if((next==="solid")===(solidCreation==="solid")){solidCreation=next;return;}
 saveRegionChecks();
 const el=$("solid-curves");
 if(next!=="solid"){
  for(const [sketch,indices] of solidProfiles)for(const index of indices){
   const n=solidContext.catalog.sketches[sketch].region_edges[index],ref={sketch,index};
   for(let edge=0;edge<n;edge++)selectProfileEdge({kind:"region_edge",...ref,edge},{of:"region",ref,n});
  }
  for(const ref of vals("solid-faces")){
   const edges=solidContext.catalog.parts.find(p=>p.id===ref.part)?.faces.find(f=>f.index===ref.index)?.edges||[];
   for(const index of edges)selectProfileEdge({kind:"edge",part:ref.part,index},{of:"face",ref,n:edges.length});
  }
  solidProfiles.clear();for(const o of $("solid-faces").options)o.selected=false;
 }else{
  const restored=[],groups=new Map(),curves=vals("solid-curves");
  for(const r of curves){
   if(r.kind==="outline_region")restored.push({of:"region",ref:{sketch:r.sketch,index:r.index}});
   else if(r.kind==="outline_face")restored.push({of:"face",ref:{part:r.part,index:r.index}});
   else{
    // Older region-edge picks already identify their region. A loose model edge has no such provenance.
    const src=r.from||(r.kind==="region_edge"?{of:"region",ref:{sketch:r.sketch,index:r.index},n:solidContext.catalog.sketches[r.sketch].region_edges[r.index]}:null);
    if(!src)continue;
    const key=j(src),edges=groups.get(key)||new Set();edges.add(r.edge??r.index);groups.set(key,edges);
   }
  }
  let partial=0;
  for(const [key,edges] of groups){
   const src=JSON.parse(key);
   if(edges.size===src.n)restored.push(src);else partial++;
  }
  for(const {of,ref} of restored){
   if(of==="face"){
    const o=[...$("solid-faces").options].find(x=>x.value===j(ref));if(o)o.selected=true;
   }else{
    const indices=solidProfiles.get(ref.sketch)||[];
    solidProfiles.set(ref.sketch,[...new Set([...indices,ref.index])]);
   }
  }
  for(const o of [...el.options]){
   const r=JSON.parse(o.value);
   if(r.from)o.remove();
   else if(["region_edge","outline_region","outline_face"].includes(r.kind))o.selected=false;
  }
  $("solid-profile-notice").textContent=partial?"Неполные контуры: "+partial+". Выберите области или грани заново.":"";
 }
 fillRegions();
 solidCreation=next;
}
function angleValue(kind=solidKind){return kind==="revolve"||kind==="draft";}
function solidArgs(){
 saveRegionChecks();const num=id=>{const input=$("solid-"+id);return input.closest("[hidden]")?(solidDefaults.get(input.id)||input.value.trim()):input.value.trim();},checked=id=>$("solid-"+id).checked,choice=id=>$("solid-"+id).value,axis=choice("axis-std"),creation=choice("creation");
 if(solidKind==="standard_part")return {id:solidEdit,kind:solidKind,name:$("solid-name").value,plane:val("solid-standard-plane"),
  family:choice("standard-family"),size:choice("standard-size"),length:num("standard-length"),offset:num("standard-offset"),
  threaded:!$("solid-standard-threaded-label").hidden&&checked("standard-threaded"),left_hand:checked("standard-left"),
  clearance:num("standard-clearance"),new_variables:solidVars,replace_missing:checked("replace-missing")};
 if(solidKind==="spur_gear")return {id:solidEdit,kind:solidKind,name:$("solid-name").value,plane:val("solid-gear-plane"),
  module:num("gear-module"),teeth:num("gear-teeth"),pressure_angle:num("gear-angle"),thickness:num("gear-thickness"),bore:num("gear-bore"),
  new_variables:solidVars,replace_missing:checked("replace-missing")};
 if(bodyToolMode()){
  const args={id:solidEdit,kind:solidKind,name:$("solid-name").value,parts:vals("solid-body-parts"),replace_missing:checked("replace-missing")};
  if(solidKind==="split")return {...args,tools:splitTools};
  const axis=val("solid-placement-axis"),flip=checked("placement-flip"),new_variables=solidVars;
  if(solidKind==="move")return {...args,move_type:choice("move-type"),axis,flip,new_variables,copy:checked("copy"),
   dx:num("dx"),dy:num("dy"),dz:num("dz"),rotation:num("rotation"),move_distance:num("move-distance"),scale:num("scale"),
   from_point:val("solid-from-point"),to_point:val("solid-to-point"),about:val("solid-about"),
   from_mc:choice("from-mc"),to_mc:choice("to-mc")};
  const replication={...args,mirror_type:choice("mirror-type"),faces:vals("solid-body-faces"),
   features:vals("solid-body-features"),operation:choice("op"),scope:vals("solid-scope")};
  if(solidKind==="mirror")return {...replication,plane:val("solid-mirror-plane")};
  return {...replication,axis,flip,new_variables,axis2:val("solid-placement-axis2"),second:checked("grid"),
   flip2:checked("placement-flip2"),count:num("count"),count2:num("count2"),spacing:num("spacing"),
   spacing2:num("spacing2"),pattern_angle:num("pattern-angle")};
 }
 if(sweepLoftMode()){
  const refs=name=>sweepLoftReferences[name].items;
  return {id:solidEdit,kind:solidKind,name:$("solid-name").value,creation,sections:refs("section"),path:refs("path"),
   guide:refs("guide"),ruled:checked("ruled"),control:choice("control"),lock_dir:val("solid-lock-dir"),support:vals("solid-support"),
   operation:choice("op"),surface_op:choice("surface-op"),scope:vals("solid-scope"),thin_side:choice("thin-side"),
   thickness:num("thickness"),thickness2:num("thickness2"),new_variables:solidVars,replace_missing:checked("replace-missing")};
 }
 if(faceMode()){
  const feature={id:solidEdit,kind:solidKind,name:$("solid-name").value,faces:vals("solid-faces"),
   new_variables:solidVars,replace_missing:checked("replace-missing")};
  if(solidKind==="shell")return {...feature,value:num("value"),outward:checked("outward")};
  if(solidKind==="draft")return {...feature,value:num("value"),neutral:val("solid-neutral"),flip:checked("flip")};
  return {...feature,size:choice("thread-size"),major:num("thread-major"),pitch:num("thread-pitch"),
   length_mode:choice("thread-length-mode"),length:num("thread-length"),clearance:num("thread-clearance"),left_hand:checked("thread-left-hand")};
 }
 return {id:solidEdit,kind:solidKind,name:$("solid-name").value,auto_op:solidAutoOp,auto_direction:solidAutoDirection&&!solidDrag,new_variables:solidVars,diagnostic:true,replace_missing:$("solid-replace-missing").checked,value:num("value"),sketch:choice("sketch"),profiles:[...solidProfiles].flatMap(([sketch,ids])=>ids.map(index=>({sketch,index}))),
 faces:vals("solid-faces"),curves:creation==="solid"?[]:solidCurveRefs(),operation:choice("op"),creation,surface_op:choice("surface-op"),scope:vals("solid-scope"),separate:checked("separate"),separate_colors:checked("separate-colors"),axis:["X","Y","Z"].includes(axis)?axis:val("solid-axis"),flip:checked("flip"),end:choice("end"),end2:choice("end2"),second:checked("second"),both:checked("both"),mirror_end:checked("mirror-end"),target:val("solid-target"),target2:val("solid-target2"),offset:num("offset"),offset2:num("offset2"),depth2:num("depth2"),angle2:num("angle2"),thickness:num("thickness"),thickness2:num("thickness2"),thin_side:choice("thin-side"),draft:checked("draft")&&!$("solid-draft-label").hidden,draft2:checked("draft2")&&!$("solid-draft2-label").hidden,draft_angle:num("draft-angle"),draft_angle2:num("draft-angle2"),edges:vals("solid-edges").map(({path,...pick})=>pick),variable:checked("variable"),radius2:num("radius2"),chamfer_type:choice("chamfer-type"),distance2:num("distance2"),chamfer_angle:num("chamfer-angle"),tangent:checked("tangent")};
}
function planeOutline(target){
 const plane=solidContext.catalog.planes[target.id||target.name];
 if(!plane)return [];
 const [origin,x,y]=plane,half=span*.24;
 return [[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]].flatMap(([a,b])=>origin.map((c,i)=>c+half*(a*x[i]+b*y[i])));
}
function nearOutline(vertices,x,y){
 for(let i=3;i<vertices.length;i+=3){
  const a=arrowProject(vertices.slice(i-3,i)),b=arrowProject(vertices.slice(i,i+3)),dx=b[0]-a[0],dy=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/Math.max(dx*dx+dy*dy,1e-9)));
  if(Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)<8)return true;
 }
 return false;
}
function drawSweepLoftSelection(){
 const active=[...sweepLoftReferences.section.items,...sweepLoftReferences.path.items];
 if(solidKind==="sweep"){
  const control=$("solid-control").value;
  if(control==="guide")active.push(...sweepLoftReferences.guide.items);
  if(control==="lock_faces")active.push(...vals("solid-support").map(p=>({kind:"face",...p})));
  if(control==="lock_direction"){
   const direction=val("solid-lock-dir");
   if(direction)active.push(direction);
  }
 }
 drawSolidReferences(active);
}
function drawSolidReferences(refs){
 for(const ref of refs){
  if(ref.kind==="plane")outline(planeOutline(ref));
  if(ref.kind==="vertex"||ref.kind==="sketch_point"){
   const point=ref.kind==="vertex"?current.meshes.find(m=>m.id===ref.part)?.points[ref.index]:
    solidContext.catalog.sketches[ref.sketch]?.points[ref.point];
   if(point)markPoint(point);
  }
  if(ref.kind==="face")highlightFace(ref);
  if(ref.kind==="edge")outline(modelEdgeVertices(ref));
  if(ref.kind==="outline_face")for(const edge of edgesOfFace(ref))outline(modelEdgeVertices(edge));
  const region=current.sketch_regions[ref.sketch]?.[ref.index];
  if(ref.kind==="region"||ref.kind==="outline_region")for(const edge of region?.edges||[])outline(edge);
  if(ref.kind==="region_edge")outline(region?.edges[ref.edge]||[]);
  if(ref.kind==="sketch_chain"||ref.kind==="sketch_line"){
   const curves=solidContext.catalog.sketches[ref.sketch]?.curves||[];
   const selected=ref.kind==="sketch_line"?[ref.line]:ref.only||curves.find(c=>c.id===ref.entity)?.chain||[ref.entity];
   for(const curve of curves)if(selected.includes(curve.id))for(const path of curve.paths)outline(path.flat());
  }
  if(ref.kind==="std"){
   const axis=[0,0,0];axis[["X","Y","Z"].indexOf(ref.name)]=span*.24;
   outline([...axis.map(x=>-x),...axis]);
  }
 }
}
function drawSolidSelection(){
 if(sweepLoftMode()){drawSweepLoftSelection();return;}
 if(bodyToolMode()){
  const replicate=replicationMode(),type=$("solid-mirror-type").value;
  const parts=new Set(!replicate||type==="parts"?vals("solid-body-parts"):[]);
  if(replicate&&type==="parts"&&$("solid-op").value!=="new")for(const part of vals("solid-scope"))parts.add(part);
  for(const edge of edgeData)if(parts.has(edge.part))outline(edge.v);
  const refs=solidKind==="split"?splitTools.map(tool=>tool.pick):[];
  if(replicate&&type==="faces")refs.push(...vals("solid-body-faces").map(p=>({kind:"face",...p})));
  for(const id of ["mirror-plane","placement-axis","placement-axis2","from-point","to-point","about"]){
   const field=$("solid-"+id),ref=field.closest("[hidden]")?null:val(field.id);
   if(ref)refs.push(ref);
  }
  drawSolidReferences(refs);return;
 }
 const visible=id=>!$(id).closest("[hidden]");
 const mode=$("solid-pick").value;
 const faces=visible("solid-faces")?vals("solid-faces"):[];
 const curves=profileMode()&&visible("solid-curves")?vals("solid-curves"):[];
 const edges=profileMode()?curves.filter(r=>r.kind==="edge"):visible("solid-edges")?vals("solid-edges"):[];
 const parts=new Set(mode==="scope"&&visible("solid-scope")?vals("solid-scope"):[]);
 const half=span*.24;
 for(const ref of curves){
  if(ref.kind==="region_edge")outline(current.sketch_regions[ref.sketch]?.[ref.index]?.edges[ref.edge]||[]);
  if(ref.kind==="outline_region")for(const edge of current.sketch_regions[ref.sketch]?.[ref.index]?.edges||[])outline(edge);
  if(ref.kind==="outline_face")faces.push(ref);
 }
 const axis=visible("solid-axis")?val("solid-axis"):null;
 if(axis?.kind==="edge")edges.push(axis);
 else if(visible("solid-axis")){
  const axisIndex=["X","Y","Z"].indexOf($("solid-axis-std").value);
  if(axisIndex>=0){const v=[0,0,0];v[axisIndex]=half;outline([...v.map(x=>-x),...v]);}
 }
 for(const id of ["solid-target","solid-target2","solid-neutral"]){
  if(!visible(id))continue;
  const target=val(id);
  if(!target)continue;
  if(target.kind==="face")faces.push(target);
  if(target.kind==="part"&&mode===(id==="solid-target"?"target":"target2"))parts.add(target.id);
  if(target.kind==="plane")outline(planeOutline(target));
  if(target.kind==="vertex"||target.kind==="sketch_point"){
   const point=target.kind==="vertex"?current.meshes.find(m=>m.id===target.part)?.points[target.index]:
     solidContext.catalog.sketches[target.sketch]?.points[target.point];
   if(point)markPoint(point);
  }
 }
 for(const p of faces)highlightFace(p);
 for(const p of edges)outline(modelEdgeVertices(p));
 for(const edge of edgeData)if(parts.has(edge.part))outline(edge.v);
}
function syncSolidHighlights(){
 if(!solidKind)return;
 if(!profileMode()&&!needsValidPreview()){
  edgePicks=vals("solid-edges");facePick=null;
  const selected=[...$("solid-edges").selectedOptions];
  const rows=selected.map(option=>{
   const row=document.createElement("div"),name=document.createElement("span"),remove=document.createElement("button");
   row.className="solid-edge-choice";row.setAttribute("role","listitem");name.textContent="Ребро";name.title=option.textContent;
   remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Убрать "+option.textContent);
   const deselect=()=>{
    option.selected=false;syncSolidHighlights();schedulePreview();
   };
   remove.onclick=deselect;row.ondblclick=event=>{if(event.target!==remove)deselect();};
   remove.onkeydown=event=>{if(event.key==="Delete"){event.preventDefault();deselect();}};
   row.append(name,remove);
   return row;
  });
  if(!rows.length){
   const empty=document.createElement("div");
   empty.className="solid-edge-empty";empty.textContent="Щёлкните для выбора";rows.push(empty);
  }
  $("solid-edge-picks").replaceChildren(...rows);
 }
 else {facePick=sweepLoftMode()||bodyToolMode()?null:vals("solid-faces")[0]||null;edgePicks=profileMode()?vals("solid-curves").filter(r=>r.kind==="edge"):[];}
 updateSelection();drawRegions();
}
const svgNS="http://www.w3.org/2000/svg";
function arrowProject(p){const v=new THREE.Vector3(...p).project(camera),r=$("view").getBoundingClientRect();return [(v.x+1)*r.width/2,(1-v.y)*r.height/2];}
function arrowGeom(m){
 const a=arrowProject(m.origin),b=arrowProject(m.origin.map((x,i)=>x+m.dir[i])),dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),dir=len>1e-9?[dx/len,dy/len]:[0,-1],sign=m.value<0?-1:1;
 const dist=m.screen?70*sign:m.value*len,t=[a[0]+dir[0]*dist,a[1]+dir[1]*dist];return {a,t,dir:dir.map(x=>x*sign),unit:len};
}
function drawSolidArrows(){
 const svg=$("solid-manipulators");if(!svg)return;const hide=!solidKind||!solidArrows.length;svg.toggleAttribute("hidden",hide);svg.replaceChildren();if(hide)return;
 const add=(tag,attrs,text)=>{const el=document.createElementNS(svgNS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(text)el.textContent=text;svg.append(el);return el;};
 for(const [i,m] of solidArrows.entries()){
  const {a,t,dir,unit}=arrowGeom(m);if(m.drag&&Math.abs(new THREE.Vector3(...m.dir).dot(camera.getWorldDirection(new THREE.Vector3())))>0.9999)continue;const u=[-dir[1],dir[0]],head=[t[0]+dir[0]*20,t[1]+dir[1]*20],col="#087db7";
  add("line",{x1:a[0],y1:a[1],x2:t[0],y2:t[1],stroke:col,"stroke-width":2.5,"stroke-dasharray":"5 4"});
  add("polygon",{points:[head,[t[0]+u[0]*9,t[1]+u[1]*9],[t[0]-u[0]*9,t[1]-u[1]*9]].map(p=>p.join(",")).join(" "),fill:col,stroke:"#145173"});
  const x=head[0]+dir[0]*14,y=head[1]+dir[1]*14,label=m.label?.startsWith("up_to")?endOptions.find(r=>r[0]===m.label)?.[1]||m.label:m.label;
  add("rect",{x:x-42,y:y-10,width:84,height:20,rx:3,fill:"#fff",stroke:col});
  add("text",{x,y:y+4,fill:"#16405b","text-anchor":"middle","font-size":11},label);
  add("circle",{cx:t[0]+dir[0]*10,cy:t[1]+dir[1]*10,r:17,fill:"transparent",class:"manip-hit","data-arrow-index":i,"data-arrow-key":m.key});
 }
}
function pointerArrowParam(m,e){
 const r=$("view").getBoundingClientRect(),x=(e.clientX-r.left)/r.width*2-1,y=1-(e.clientY-r.top)/r.height*2;
 raycaster.setFromCamera(new THREE.Vector2(x,y),camera);
 const D=new THREE.Vector3(...m.dir),d=raycaster.ray.direction,P=new THREE.Vector3(...m.origin),w=P.sub(raycaster.ray.origin),b=D.dot(d),den=1-b*b;
 return Math.abs(den)<1e-9?null:(b*d.dot(w)-D.dot(w))/den;
}
const manipSvg=$("solid-manipulators");
manipSvg.addEventListener("pointerdown",e=>{
 const hit=e.target.closest(".manip-hit");if(!hit||e.button!==0)return;e.preventDefault();e.stopPropagation();
 const index=Number(hit.dataset.arrowIndex),m=solidArrows[index],v=pointerArrowParam(m,e);solidDrag={index,m:{...m},start:[e.clientX,e.clientY],offset:v===null?0:v-m.value,moved:false};manipSvg.setPointerCapture(e.pointerId);
});
manipSvg.addEventListener("pointermove",e=>{
 if(!solidDrag)return;const d=solidDrag,m=d.m;if(!m.drag)return;
 d.moved ||= Math.hypot(e.clientX-d.start[0],e.clientY-d.start[1])>3;if(!d.moved)return;
 let v=pointerArrowParam(m,e);if(v===null)return;v-=d.offset;
 const unit=arrowGeom(m).unit,raw=6/Math.max(unit,1e-8),mag=10**Math.floor(Math.log10(raw)),step=([1,2,5,10].find(x=>x*mag>=raw)||10)*mag*(m.key==="value"&&solidKind==="fillet"?1/m.factor:1);
 if(!e.altKey)v=Math.round(v/step)*step;if(m.positive)v=Math.max(v,.001/m.factor);else if(Math.abs(v)<.001)v=v<0?-.001:.001;
 const value=Number((Math.abs(v)*m.factor/unitFactor(solidContext.units)).toFixed(8));$("solid-"+m.key).value=String(value);
 if(m.flip){$("solid-flip").checked=v<0;solidAutoDirection=false;}
 solidArrows[d.index]={...m,value:v,label:value+" "+displayUnit(solidContext.units)};if(m.flip)for(const a of solidArrows)if(a.key==="depth2")a.dir=m.dir.map(x=>x*(v<0?1:-1));
 drawSolidArrows();schedulePreview();
});
function endSolidArrow(e,cancel=false){
 if(!solidDrag)return;const d=solidDrag;solidDrag=null;
 if(!cancel&&!d.moved&&d.m.split_index!==undefined&&splitTools[d.m.split_index]){
  const tool=splitTools[d.m.split_index];tool.flip=!tool.flip;showSplitTools();
 }
 if(!cancel&&!d.moved&&d.m.flip){$("solid-flip").checked=!$("solid-flip").checked;solidAutoDirection=false;}
 schedulePreview();invalidate();
}
manipSvg.addEventListener("pointerup",e=>endSolidArrow(e));manipSvg.addEventListener("pointercancel",e=>endSolidArrow(e,true));
function solidVariableCheck(input){
 const known=solidContext?.variables||{},names=[...new Set([...input.value.matchAll(/#([A-Za-z_][A-Za-z0-9_]*)/g)].map(m=>m[1]))].filter(n=>!Object.hasOwn(known,n));
 const btn=$("solid-new-variable");solidVarOffer=null;btn.hidden=true;if(names.length!==1)return;
 const kind=input.hasAttribute("data-solid-number")?"number":input.hasAttribute("data-solid-angle")||input.id.includes("angle")||input.id==="solid-value"&&angleValue()?"angle":"length",value=solidDefaults.get(input.id)|| (kind==="angle"?"90":"10");
 solidVarOffer={name:names[0],expr:value,kind,input};btn.textContent="+ Создать #"+names[0]+" = "+value+" (Enter)";btn.hidden=false;
}
$("solid-new-variable").onclick=async()=>{
 const offer=solidVarOffer;if(!offer)return;const {name,expr,kind,input}=offer,extra=[...solidVars,{name,expr,kind}];
 try{const r=await call("solid_variables",{kind:solidKind,id:solidEdit,new_variables:extra});solidVars=extra;Object.assign(solidContext,r);solidVarOffer=null;$("solid-new-variable").hidden=true;input.focus();schedulePreview();}catch(e){$("preview-error").textContent=e.message;$("preview-error").hidden=false;}
};
let solidCompletion=null,solidCompleteInput=null,solidCompleteIndex=-1;
function closeSolidCompletion(){solidCompletion?.remove();solidCompletion=null;solidCompleteInput=null;solidCompleteIndex=-1;}
function solidComplete(input){
 closeSolidCompletion();const at=input.selectionStart??input.value.length,before=input.value.slice(0,at),m=before.match(/#([A-Za-z0-9_]*)$/)||before.match(/(?<![\w#.])([A-Za-z_]\w*)$/);
 if(!m||!m[0].startsWith("#")&&/[\d.)]\s*$/.test(before.slice(0,at-m[0].length)))return;
 const names=Object.keys(solidContext?.variables||{}).filter(n=>n.toLowerCase().startsWith(m[1].toLowerCase())).sort();if(!names.length)return;
 const pop=document.createElement("div");pop.className="variable-completion";pop.id="solid-variable-completion";
 for(const name of names){const b=document.createElement("button");b.type="button";b.textContent="#"+name+" = "+solidContext.variables[name];b.onpointerdown=e=>e.preventDefault();b.onclick=()=>{input.setRangeText("#"+name,at-m[0].length,at,"end");closeSolidCompletion();solidVariableCheck(input);schedulePreview();input.focus();};pop.append(b);}
 document.body.append(pop);const r=input.getBoundingClientRect();pop.style.left=Math.max(6,Math.min(r.left,innerWidth-226))+"px";pop.style.width="220px";if(innerHeight-r.bottom>Math.min(pop.scrollHeight,180))pop.style.top=r.bottom+"px";else pop.style.bottom=(innerHeight-r.top)+"px";
 solidCompletion=pop;solidCompleteInput=input;
}
for(const input of $("solid-dialog").querySelectorAll("input[inputmode=decimal]")){
 input.addEventListener("input",()=>{solidVariableCheck(input);solidComplete(input);});
 input.addEventListener("blur",()=>{if(solidCompleteInput===input)closeSolidCompletion();});
 input.addEventListener("keydown",e=>{
  if(solidCompleteInput===input&&solidCompletion){const opts=[...solidCompletion.children];if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();solidCompleteIndex=(solidCompleteIndex<0?(e.key==="ArrowDown"?0:opts.length-1):(solidCompleteIndex+(e.key==="ArrowDown"?1:opts.length-1))%opts.length);opts.forEach((b,i)=>b.classList.toggle("active",i===solidCompleteIndex));return;}if(["Enter","Tab"].includes(e.key)&&solidCompleteIndex>=0){e.preventDefault();e.stopPropagation();opts[solidCompleteIndex].click();return;}if(e.key==="Escape"){e.preventDefault();closeSolidCompletion();return;}}
  if(e.key==="Enter"&&solidVarOffer?.input===input){e.preventDefault();$("solid-new-variable").click();}
 });
}
function clearPreview(){solidArrows=[];solidDrag=null;drawSolidArrows();clearTimeout(previewTimer);previewVersion++;previewQueued=false;dispose(previewGroup);group.visible=highlight.visible=hoverGroup.visible=true;delete document.body.dataset.previewVolume;delete document.body.dataset.previewArea;$("preview-error").hidden=true;invalidate();}
function closeSolid(){
 closeSolidCompletion();clearPreview();clearModelHover();
 const original=solidOriginal,wasOpen=!!solidKind;
 solidOriginal=null;solidContext=null;solidEdit=null;solidKind=null;$("solid-dialog").hidden=true;
 if(wasOpen){facePick=null;edgePicks=[];partPick=null;sketchCurvePicks=[];selectStandardPlane(null);}
 if(original)renderModel(original);else{updateSelection();drawRegions();updateFeatureHighlight();}
 buttons();
}
function schedulePreview(){
 if(!solidKind||$("solid-dialog").hidden||busy)return;
 if(needsValidPreview()){$("solid-apply").disabled=true;clearPreview();}
 clearTimeout(previewTimer);previewVersion++;previewQueued=true;previewTimer=setTimeout(renderPreview,120);
}
function showSolidPreview(result){
 for(const m of result.meshes){
  const g=lineGeometry(m.vertices);g.setIndex(m.triangles);
  if(m.normals.length===m.vertices.length)g.setAttribute("normal",new THREE.Float32BufferAttribute(m.normals,3));else g.computeVertexNormals();
  const color=partColor(m.color);
  const mesh=studio.mesh(g,color);
  previewGroup.add(mesh);
  previewGeometry?.meshes.push(mesh);
  const edges=[];m.edges.forEach((v,index)=>{
   segments(v,edges);
   if(v.length>=6)previewGeometry?.edges.push({part:m.id,index,v});
  });
  if(edges.length)previewGroup.add(new THREE.LineSegments(lineGeometry(edges),outlineMaterial()));
 }
 group.visible=false;$("preview-error").hidden=true;document.body.dataset.previewVolume=String(result.volume);document.body.dataset.previewArea=String(result.area);
 invalidate();
}
async function renderPreview(){
 if(previewInFlight||!previewQueued||!solidKind||busy)return;
 previewQueued=false;const version=previewVersion,args=solidArgs();
 if(!$("solid-missing").hidden&&!args.replace_missing){clearPreview();return;}
 const faceFeature=faceMode(args.kind),swept=sweepLoftMode(args.kind),bodies=bodyToolMode(args.kind),blend=["fillet","chamfer"].includes(args.kind);
 const generator=generatorMode(args.kind);
 const missingSelection=generator?!args.plane:bodies?args.kind==="split"?!args.parts.length||!args.tools.length:
  args.kind==="move"?!args.parts.length:!args[args.mirror_type]?.length||args.kind==="mirror"&&!args.plane:
  swept?args.sections.length<(args.kind==="loft"?2:1)||args.kind==="sweep"&&!args.path.length:
  faceFeature?!args.faces.length||args.kind==="draft"&&!args.neutral:
  blend?!args.edges.length:!args.profiles.length&&!args.faces.length&&!args.curves.length;
 if(missingSelection||!generator&&!bodies&&!swept&&args.kind!=="thread"&&!args.value){clearPreview();return;}
 previewInFlight=true;
 try{
  const result=await call("solid_preview",{...args,preview_token:version});
  if(version!==previewVersion||!solidKind||busy)return;
  if(!solidDrag){
   if(result.inferred){const inferred=result.inferred;
    for(const input of $("solid-dialog").querySelectorAll("input[inputmode=decimal]"))if(!input.value.includes("#"))solidDefaults.set(input.id,input.value);
    if(solidAutoOp&&inferred.operation){$("solid-op").value=inferred.operation;const scope=new Set(inferred.scope||[]);for(const o of $("solid-scope").options)o.selected=scope.has(JSON.parse(o.value));}
    if(solidAutoDirection){$("solid-flip").checked=inferred.flip;solidAutoDirection=false;}
    solidVisibility();
   }
   solidArrows=result.manipulators||[];
  }
  dispose(previewGroup);
  if(result.error){
   if(args.kind==="extrude")$("solid-apply").disabled=true;
   group.visible=true;for(const o of result.outlines||[]){const line=new THREE.Line(lineGeometry(o.points),new THREE.LineBasicMaterial({color:o.color==="red"?0xe33434:0xaa53da,depthTest:false}));line.renderOrder=8;previewGroup.add(line);}
   delete document.body.dataset.previewVolume;delete document.body.dataset.previewArea;$("preview-error").textContent=result.error;$("preview-error").hidden=false;invalidate();return;
  }
  if(args.kind==="fillet"||args.kind==="chamfer")previewGeometry={token:version,edges:[],meshes:[]};
  showSolidPreview(result);
  if(args.kind==="thread")highlight.visible=hoverGroup.visible=false;
  if(needsValidPreview(args.kind)||args.kind==="extrude")$("solid-apply").disabled=false;
 }catch(e){if(version===previewVersion&&solidKind&&!busy){dispose(previewGroup);group.visible=true;delete document.body.dataset.previewVolume;$("preview-error").textContent=e.message;$("preview-error").hidden=false;invalidate();}}
 finally{previewInFlight=false;if(previewQueued&&solidKind&&!busy)renderPreview();}
}
const holeDialog=$("hole-dialog"),holeForm=$("hole-form"),holeError=$("hole-error"),holeApply=$("hole-apply");
const holeLengthFields={diameter:"diameter",depth:"depth",counterbore_dia:"counterbore-dia",counterbore_depth:"counterbore-depth",countersink_dia:"countersink-dia"};
let holeSession=null;
function holeValues(){
 const value=key=>$("hole-"+key).value;
 const args={id:holeSession.id,kind:"hole",sketch:value("sketch"),scope:JSON.parse(value("scope")),
  standard:value("standard"),size:value("size"),fit:value("fit"),style:value("style"),end:value("end"),tip:$("hole-tip").checked};
 for(const [key,field] of Object.entries(holeLengthFields))args[key]=value(field);
 return args;
}
function updateHoleFields(){
 const custom=["custom","sketch"].includes($("hole-standard").value),style=$("hole-style").value;
 const blind=$("hole-end").value==="blind";
 $("hole-diameter-label").hidden=$("hole-standard").value!=="custom";
 $("hole-size-label").hidden=custom;
 $("hole-fit-label").hidden=$("hole-standard").value!=="clearance";
 $("hole-counterbore-dia-label").hidden=!(custom&&style==="counterbore");
 $("hole-counterbore-depth-label").hidden=$("hole-counterbore-dia-label").hidden;
 $("hole-countersink-dia-label").hidden=!(custom&&style==="countersink");
 $("hole-depth-label").hidden=!blind;
 $("hole-tip-label").hidden=!blind;
}
function scheduleHolePreview(){
 const session=holeSession;
 if(!session||session.applying)return;
 updateHoleFields();holeApply.disabled=true;holeError.hidden=true;clearPreview();
 clearTimeout(session.timer);
 const revision=++session.revision;
 if(!holeForm.checkValidity())return;
 session.timer=setTimeout(async()=>{
  try{
   const result=await call("solid_preview",holeValues());
   if(holeSession!==session||session.revision!==revision||!holeDialog.open)return;
   showSolidPreview(result);holeApply.disabled=false;
  }catch(e){
   if(holeSession!==session||session.revision!==revision||!holeDialog.open)return;
   holeError.textContent=e.message;holeError.hidden=false;
  }
 },140);
}
async function openHole(id=null){
 if(busy||sketchEditor.active||choosingSketchPlane()||editingVariable())return;
 let context;
 try{context=await request("hole_context",{id});}catch{return;}
 if(!context.sketches.length||!context.parts.length){
  error("Добавьте точки или окружности в эскиз на детали / Add points or circles to a sketch on the part");return;
 }
 const p=context.params,sketch=$("hole-sketch"),scope=$("hole-scope");
 holeSession={id,revision:0,timer:null,applying:false};
 const placeholder=(text)=>{const option=new Option(text,"");option.disabled=true;return option;};
 sketch.replaceChildren(placeholder("Выберите эскиз / Select a sketch"),...context.sketches.map(s=>new Option(`${s.name} (${s.centres})`,s.id)));
 scope.replaceChildren(placeholder("Выберите тело / Select a body"),...context.parts.map(part=>new Option(part.name,j([part.id]))),new Option("Все тела / All bodies","[]"));
 const defaultSketch=id?p.sketch:context.sketches.find(s=>s.id===selected)?.id||context.sketches.at(-1).id;
 const automaticScope=()=>{
  const host=context.sketches.find(s=>s.id===sketch.value)?.host;
  const part=context.parts.find(part=>part.id===host)||(context.parts.length===1?context.parts[0]:null);
  return part?j([part.id]):"";
 };
 sketch.value=context.sketches.some(s=>s.id===defaultSketch)?defaultSketch:"";
 const defaultScope=id?j(p.scope||[]):automaticScope();
 scope.value=[...scope.options].some(o=>o.value===defaultScope)?defaultScope:"";
 let followSketch=!id;
 holeForm.oninput=event=>{
  if(event.target===scope)followSketch=false;
  if(event.target===sketch&&followSketch)scope.value=automaticScope();
  scheduleHolePreview();
 };
 $("hole-size").replaceChildren(...context.sizes.map(size=>new Option(size,size)));
 $("hole-standard").value=id?p.standard:"custom";
 for(const field of ["size","fit","style","end"])$("hole-"+field).value=p[field];
 const factor=unitFactor(context.units);
 for(const [key,field] of Object.entries(holeLengthFields))$("hole-"+field).value=typeof p[key]==="number"?p[key]/factor:p[key];
 for(const label of holeDialog.querySelectorAll("[data-hole-unit]"))label.textContent=displayUnit(context.units);
 $("hole-tip").checked=Boolean(p.tip);
 holeDialog.showModal();scheduleHolePreview();
}
holeForm.onsubmit=async event=>{
 event.preventDefault();
 if(holeApply.disabled||!holeSession)return;
 const session=holeSession,args=holeValues();
 session.applying=true;holeApply.disabled=$("hole-cancel").disabled=true;
 try{
  const result=await run("solid",args);
  if(result){holeDialog.close();return;}
  holeError.textContent=$("errors").textContent;holeError.hidden=false;
 }finally{session.applying=false;$("hole-cancel").disabled=false;}
};
holeDialog.oncancel=event=>{if(holeSession?.applying)event.preventDefault();};
holeDialog.onclose=()=>{clearTimeout(holeSession?.timer);holeSession=null;clearPreview();};
$("hole-cancel").onclick=()=>holeDialog.close();
$("hole").onclick=()=>openHole();
$("edit-hole").onclick=()=>openHole(selected);
$("solid-sketch").onchange=()=>{saveRegionChecks();fillRegions();syncSolidHighlights();schedulePreview();};
$("solid-end").onchange=()=>{fillTargets();solidAutoDirection=true;solidVisibility();if(["up_to_face","up_to_part","up_to_vertex"].includes($("solid-end").value))$("solid-pick").value="target";};
$("solid-end2").onchange=()=>{fillTargets("2");solidAutoDirection=true;solidVisibility();if(["up_to_face","up_to_part","up_to_vertex"].includes($("solid-end2").value))$("solid-pick").value="target2";};
$("solid-target").onchange=$("solid-target2").onchange=()=>{solidAutoDirection=true;};
$("solid-flip").onchange=()=>{solidAutoDirection=false;};
$("solid-op").onchange=$("solid-scope").onchange=()=>{solidAutoOp=false;};
$("solid-separate").onchange=()=>{if($("solid-separate").checked){solidAutoOp=false;$("solid-op").value="new";for(const o of $("solid-scope").options)o.selected=false;}};
$("solid-creation").onchange=()=>{moveSolidProfiles($("solid-creation").value);};
$("solid-axis").onchange=()=>{$("solid-axis-std").value="";};
$("solid-axis-std").onchange=()=>{$("solid-axis").value="";};

for(const [id,mode] of Object.entries({"solid-faces":"profile","solid-curves":"curve","solid-axis":"axis","solid-target":"target","solid-target2":"target2","solid-scope":"scope","solid-edges":"edge"}))$(id).addEventListener("focus",()=>{
 if($("solid-pick").value!==mode&&[...$("solid-pick").options].some(o=>o.value===mode)){
  $("solid-pick").value=mode;syncSolidHighlights();
 }
});
$("solid-standard-family").onchange=()=>fillStandardSizes($("solid-standard-size").value);
$("solid-dialog").addEventListener("input",schedulePreview);
$("solid-dialog").addEventListener("change",event=>{
 saveRegionChecks();solidVisibility();syncSolidHighlights();
 const textInput=event.target instanceof HTMLInputElement&&event.target.type==="text";
 if(!needsValidPreview()||!textInput)schedulePreview();
});
$("solid-cancel").onclick=closeSolid;
$("solid-axis-clear").onclick=()=>{
 const axis=$("solid-axis");
 if(!axis.value)return;
 axis.value="";
 axis.focus();
 syncSolidHighlights();schedulePreview();
};
$("solid-edges-clear").onclick=()=>{
 for(const option of [...$("solid-edges").selectedOptions])option.selected=false;
 syncSolidHighlights();schedulePreview();
};
$("solid-replace-missing").onchange=()=>{
 const replacing=$("solid-replace-missing").checked;
 const missing=solidContext?.picks?.missing;
 const mode=missing?.length===1?missing[0]:null;
 if(replacing&&["target","target2"].includes(mode)&&[...$("solid-pick").options].some(o=>o.value===mode)){
  $("solid-pick").value=mode;
  $(mode==="target"?"solid-target":"solid-target2").focus();
  syncSolidHighlights();
 }
 $("solid-apply").disabled=needsValidPreview()||!replacing;schedulePreview();
};
let repeatSolid=false;
$("solid-dialog").addEventListener("keydown",e=>{
 if(e.key==="Escape"&&!solidCompletion){e.preventDefault();e.stopPropagation();closeSolid();return;}
 if(e.key==="Enter"&&e.shiftKey&&!solidVarOffer&&!solidCompletion&&!solidEdit){e.preventDefault();repeatSolid=true;$("solid-dialog").requestSubmit();}
});
$("solid-dialog").onsubmit=async e=>{e.preventDefault();if($("solid-apply").disabled)return;const args=solidArgs(),kind=solidKind,repeat=repeatSolid;repeatSolid=false;clearPreview();const r=await run("solid",args);if(r){closeSolid();if(repeat)openSolid(kind);}else schedulePreview();};
function editableVariable(feature){
 return feature?.type==="variable"||feature?.type==="measure_value"&&
  ["fixed_length","fixed_angle","fixed_number","expression"].includes(feature.params.mtype);
}
function variableValues(){
 const mtype=$("variable-type-label").hidden?undefined:$("variable-type").value;
 return {id:variableEdit,name:$("variable-name").value,expr:$("variable-expression").value,
  title:$("variable-title-input").value,mtype,unit:$("variable-unit").value,aunit:$("variable-angle-unit").value};
}
function showVariableResult(message,failed){
 $("variable-result").textContent=message;
 $("variable-result").classList.toggle("invalid",failed);
 $("variable-apply").disabled=failed;
}
function scheduleVariablePreview(){
 const args=variableValues(),revision=++variableRevision;
 $("variable-unit-label").hidden=args.mtype!=="fixed_length";
 $("variable-angle-unit-label").hidden=args.mtype!=="fixed_angle";
 const name=args.name.trim().replace(/^#+/,"")||"имя";
 const help={
  fixed_length:`Используйте #${name} в полях длины. Число без единицы берётся в выбранных единицах.`,
  fixed_angle:`Используйте #${name} в полях угла. Число без единицы берётся в выбранных единицах.`,
  fixed_number:`Используйте #${name} в числовых полях.`,
  expression:'Число, величина с единицами (2 * 3 mm) или текст в кавычках ("Rev B", "PN-" + #n).',
 };
 $("variable-help").hidden=!args.mtype;
 $("variable-help").textContent=help[args.mtype]||"";
 $("variable-apply").disabled=true;clearTimeout(variableTimer);
 variableTimer=setTimeout(async()=>{
  try{
   const result=await call("variable_preview",args);
   if(revision===variableRevision&&editingVariable()){
    $("variable-result").dataset.value=JSON.stringify({value:result.value,kind:result.kind});
    showVariableResult(result.label,false);
   }
  }catch(e){
   if(revision===variableRevision&&editingVariable())showVariableResult(e.message,true);
  }
 },100);
}
function closeVariable(){
 clearTimeout(variableTimer);variableRevision++;variableDialog.hidden=true;variableEdit=null;buttons();
}
function openVariable(feature=null){
 if(busy||sketchEditor.active||choosingSketchPlane()||editingVariable())return;
 printCheck.close();closeMeasurements();closeSolid();$("edit").hidden=true;
 const params=feature?.params;
 variableEdit=feature?.id||null;
 $("variable-title-input").value=feature?.name||current.next_variable_title;
 let name="v",suffix=2;
 while(!feature&&current.variable_names.includes(name))name="v"+suffix++;
 $("variable-name").value=params?.name||name;
 $("variable-type-label").hidden=feature?.type==="variable";
 $("variable-type").value=params?.mtype||(feature?"expression":"fixed_length");
 $("variable-expression").value=params?.expr??"10";
 $("variable-unit").value=params?.unit||current.units;
 $("variable-angle-unit").value=params?.aunit||"deg";
 $("variable-result").textContent="";
 variableDialog.hidden=false;buttons();scheduleVariablePreview();
 $("variable-name").focus();$("variable-name").select();
}
$("variable").onclick=()=>openVariable();
$("variable-cancel").onclick=()=>{if(!busy)closeVariable();};
variableDialog.addEventListener("input",scheduleVariablePreview);
variableDialog.addEventListener("keydown",e=>{
 if(e.key==="Escape"&&!busy){e.preventDefault();e.stopPropagation();closeVariable();}
});
variableDialog.onsubmit=async e=>{
 e.preventDefault();if(busy||$("variable-apply").disabled)return;
 const result=await run("variable",variableValues());
 if(result)closeVariable();
 else showVariableResult($("errors").textContent,true);
};
$("variable-menu").onclick=()=>$("variable").click();
$("units").onchange=()=>run("units",{unit:$("units").value});
$("new").onclick=()=>run("new",{},true);$("demo").onclick=()=>run("demo",{},true);$("open").onclick=()=>$("file").click();
$("file").onchange=async()=>{const f=$("file").files[0];if(f){if(f.size>100*1024*1024)error("Файл больше 100 МиБ");else await run("open",{content:await f.text()},true);}$("file").value="";};
for(const format of ["step","stl"]){
 const input=$(`${format}-file`);
 $(`import-${format}`).onclick=()=>input.click();
 input.onchange=async()=>{
  const file=input.files[0];input.value="";
  if(file)await run(`import_${format}`,{file},true);
 };
}
async function importFont(file,session=null){
 if(file.size>100*1024*1024)throw Error("Шрифт больше 100 МиБ");
 if(session)return sketchEditor.importTextFont(session,async()=>request("sketch_install_font",{font:await file.arrayBuffer()}));
 const result=await run("install_font",{font:await file.arrayBuffer()});
 if(result){
  const names=result.installed_fonts.map(name=>"«"+name+"»");
  $("status").textContent=(names.length===1?"Добавлен шрифт ":"Добавлены шрифты ")+names.join(", ");
 }
 return result;
}
$("import-font").onclick=()=>$("font-file").click();
$("font-file").onchange=async()=>{
 const input=$("font-file"),file=input.files[0];input.value="";
 if(!file)return;
 try{await importFont(file);}catch(e){error(e);}
};

function textFontError(session,message){
 if(sketchEditor.opSession!==session)return;
 const alert=$("sk-font-error");
 alert.textContent=message;
 alert.hidden=false;
 sketchEditor.positionOperation();
}
let textFontFileSession=null;
$("sk-import-font").onclick=()=>{
 textFontFileSession=sketchEditor.opSession;
 $("sk-font-file").click();
};
$("sk-font-file").onchange=async()=>{
 const input=$("sk-font-file"),file=input.files[0],session=textFontFileSession;
 input.value="";textFontFileSession=null;
 if(!file||!session)return;
 try{await importFont(file,session);}catch(e){textFontError(session,e.message);}
};

const systemFontDialog=$("system-font-dialog"),systemFontFace=$("system-font-face"),systemFontError=$("system-font-error");
let openingSystemFonts=false,systemFontFaces=[],systemFontSession=null;
for(const id of ["system-fonts","sk-system-fonts"])$(id).hidden=typeof window.queryLocalFonts!=="function";
$("system-fonts").onclick=()=>openSystemFonts();
$("sk-system-fonts").onclick=()=>openSystemFonts(sketchEditor.opSession);
async function openSystemFonts(session=null){
 if(openingSystemFonts)return;
 openingSystemFonts=true;buttons();
 try{
  const faces=await window.queryLocalFonts();
  if(!faces.length)throw Error("Системные шрифты недоступны.");
  if(busy||(session?sketchEditor.opSession!==session:sketchEditor.active))return;
  systemFontSession=session;
  systemFontFaces=faces.sort((a,b)=>a.fullName.localeCompare(b.fullName));
  const placeholder=new Option("Выберите начертание","",true,true);placeholder.disabled=true;
  systemFontFace.replaceChildren(placeholder,...systemFontFaces.map((face,index)=>new Option(face.fullName,String(index))));
  systemFontError.hidden=true;
  systemFontDialog.showModal();
 }catch(e){
  const reason=e.name==="NotAllowedError"?"Доступ к системным шрифтам отклонён.":e.message;
  if(session)textFontError(session,reason+" Выберите файл через «Добавить шрифт…».");
  else error(reason+" Выберите файл шрифта через меню «Документ».");
 }finally{openingSystemFonts=false;buttons();}
}
$("system-font-form").onsubmit=async e=>{
 e.preventDefault();
 const selected=systemFontFace.value;
 if(!selected||systemFontFace.disabled)return;
 const add=$("system-font-add"),cancel=$("system-font-cancel");
 systemFontFace.disabled=add.disabled=cancel.disabled=true;
 systemFontError.hidden=true;
 try{
  const face=systemFontFaces[Number(selected)],session=systemFontSession;
  if(await importFont(await face.blob(),session))systemFontDialog.close();
  else throw Error($("errors").textContent);
 }catch(e){systemFontError.textContent=e.message;systemFontError.hidden=false;}
 finally{systemFontFace.disabled=add.disabled=cancel.disabled=false;}
};
$("system-font-cancel").onclick=()=>systemFontDialog.close();
systemFontDialog.addEventListener("cancel",e=>{if(systemFontFace.disabled)e.preventDefault();});
systemFontDialog.addEventListener("close",()=>{systemFontSession=null;systemFontFaces=[];systemFontFace.replaceChildren();});
$("save").onclick=()=>run("save");$("step").onclick=()=>run("export",{format:"step"});$("stl").onclick=()=>run("export",{format:"stl"});$("export-3mf").onclick=()=>run("export",{format:"3mf"});$("rebuild").onclick=()=>run("rebuild");$("fit").onclick=fit;
$("edit").onsubmit=e=>{e.preventDefault();run("depth",{id:selected,value:Number($("depth").value)*unitFactor(current.units)});};
$("sketch").onclick=()=>startSketch();$("sketch-plane-cancel").onclick=closeSketchPlanePrompt;$("edit-sketch").onclick=()=>startSketch(selected);$("edit-solid").onclick=()=>{const f=selectedFeature();if(f)openSolid(f.type,f.id);};
for(const kind of Object.keys(solidTitles))$(kind).onclick=()=>openSolid(kind);
$("close-edit").onclick=()=>{$("edit").hidden=true;};$("feature-filter").oninput=filterTree;for(const b of planeRows)b.onclick=()=>{
 if(busy||sketchEditor.active)return;
 const plane=b.dataset.plane;
 if(choosingSketchPlane()){startSketch(null,{plane});return;}
 if(solidKind&&["target","target2"].includes($("solid-pick").value)){
  const suffix=$("solid-pick").value==="target2"?"2":"";
  if($("solid-end"+suffix).value==="up_to_face"){setPicked("solid-target"+suffix,{kind:"plane",name:plane});solidAutoDirection=true;syncSolidHighlights();schedulePreview();return;}
 }
 clearSelection();selectTreeFeature(null);selectStandardPlane(b);
};
$("fit-menu").onclick=fit;for(const n of Object.keys(viewDirections))$("view-"+n).onclick=()=>view(n);document.addEventListener("click",e=>{for(const d of document.querySelectorAll(".menu[open],.tool-menu[open]"))if(!d.contains(e.target)||e.target.closest("button"))d.open=false;});$("clear-selection").onclick=()=>{if(!solidKind&&!measuring())selectTreeFeature(null);clearSelection();};$("edge-mode").onchange=clearSelection;for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>view(b.dataset.view);
$("undo").onclick=()=>run("undo");$("redo").onclick=()=>run("redo");
$("delete").onclick=()=>{
 const ids=selectedFeatureIds();
 if(!ids.length)return;
 const question=ids.length===1?"Удалить выбранную операцию?":"Удалить выбранные операции ("+ids.length+")?";
 if(confirm(question+" Зависимые операции могут перестать работать."))run("delete",{ids});
};
$("rename").onclick=()=>{const f=selectedFeature();if(f){const name=prompt("Название",f.name);if(name?.trim())run("rename",{id:f.id,name:name.trim()});}};
$("suppress").onclick=()=>{const f=selectedFeature();if(f)run("suppress",{id:f.id,value:!f.suppressed});};
window.addEventListener("keydown",e=>{
 if($("launcher").open||$("drawing-dialog").open||$("asm-dialog")?.open||$("sk-text-modal").open||systemFontDialog.open||$("projects-dialog").open||$("draft-dialog").open)return;
 if(e.key==="Escape"&&!$("print-check-dialog").hidden){e.preventDefault();printCheck.close();return;}
 if(e.key==="Escape"&&measuring()){e.preventDefault();closeMeasurements();$("measure").focus();return;}
 if(e.key==="Escape"&&choosingSketchPlane()&&!busy){closeSketchPlanePrompt();return;}
 if(e.defaultPrevented||e.isComposing||e.target.matches("input,textarea,select,[contenteditable]"))return;
 if(e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
  const action={KeyS:"sketch",KeyE:"extrude",KeyW:"revolve",KeyF:"fillet"}[e.code];
  if(action){
   if(sketchEditor.active){
    if(action==="extrude"||action==="revolve")featureFromSketch(action);
   }else $(action).click();
   return;
  }
 }
 if(sketchEditor.active)return;
 if(e.key==="Delete"&&!busy&&!solidKind&&!choosingSketchPlane()&&selectedRows.size){e.preventDefault();$("delete").click();return;}
 if(e.ctrlKey&&e.code==="KeyC"&&canEditHistory()&&selectedRows.size){e.preventDefault();copyFeatures();return;}
 if(e.ctrlKey&&e.code==="KeyZ"){e.preventDefault();run(e.shiftKey?"redo":"undo");}
 else if(e.ctrlKey&&e.code==="KeyY"){e.preventDefault();run("redo");}
 else if(e.ctrlKey&&e.code==="KeyS"){e.preventDefault();run("save");}
});
$("offline").onclick=async()=>{if(!("serviceWorker" in navigator)){error("Офлайн-кэш требует HTTPS или localhost");return;}try{status("Подготовка офлайн-кэша…");const registration=await navigator.serviceWorker.register("./sw.js");await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller){await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("Офлайн-кэш не активировался")),240000);navigator.serviceWorker.addEventListener("controllerchange",()=>{clearTimeout(timer);resolve();},{once:true});});}status("Офлайн-кэш готов");document.body.dataset.offline="ready";}catch(e){error(e);}};
function canEditModel(){return ready&&current&&!$("asm-dialog")?.open&&!busy&&!sketchEditor.active&&!solidKind&&!choosingSketchPlane()&&!editingVariable();}
setupDrawing(request,()=>drafts?.changed(current.name));
const printCheck=setupPrintCheck({
 scene,dispose,invalidate,geometry:lineGeometry,meshes:()=>pickables,
 check:()=>request("print_check"),units:()=>({unit:displayUnit(current.units),factor:unitFactor(current.units)})
});
const assemblyUI=setupAssembly({
 call,parts:()=>current.parts,dispose,lineGeometry,segments,
 onOpen(){printCheck.close();closeMeasurements();},onClose:buttons
});
// Embedded models belong to the device archive, never to the local drafts or account projects.
const deviceHome=parent!==window&&location.hash==="#device"&&$("platform-home")?.href;
if(!deviceHome)drafts=setupDrafts({
 capture:async()=> (await call("save")).file,
 openModel:async record=>{
  const opened=await run("open",{content:record.content},true,{record});
  if(opened)accountModel=record.scope.includes(":account:");
  return opened;
 },
 clearModel:()=>run("new",{},true),
 canEdit:canEditModel,
});
try{const info=await call("init");await drafts?.ready;$("runtime").textContent="Python "+info.python+" · OCP "+info.ocp+" · "+info.platform;document.body.dataset.runtime="ready";if(!renderer)throw Error("WebGL недоступен");ready=true;buttons();const result=await run("new",{},true);if(!result)throw Error($("errors").textContent);document.body.dataset.ready="true";}catch(e){error(e);$("hint").textContent="Ядро не запустилось. См. диагностику.";document.body.dataset.ready="false";}

if(deviceHome){
 for(const id of ["new","demo","open","projects-menu","draft-menu","launch-cad","launch-sim"])$(id).hidden=true;
 const origin=new URL(deviceHome).origin;
 async function receive(event){
  if(event.source!==parent||event.origin!==origin||event.data?.type!=="polden.device.open"||!event.ports[0])return;
  removeEventListener("message",receive);
  const channel=event.ports[0];
  try{
   const bytes=event.data.bytes;
   if(!ready||!(bytes instanceof Uint8Array)||bytes.length>100*1024*1024)throw Error("Не удалось открыть модель устройства");
   const content=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
   if(!await run("open",{content},true))throw Error($("errors").textContent);
   $("launcher").close();
   channel.onmessage=async({data})=>{
    if(data!=="save")return;
    try{
     if(!canEditModel()||$("drawing-dialog").open)throw Error("Завершите текущую операцию в САПР");
     channel.postMessage({text:(await request("save")).file});
    }catch(e){channel.postMessage({error:e.message});}
   };
   channel.postMessage({ready:true});
  }catch(e){channel.postMessage({error:e.message});}
 }
 addEventListener("message",receive);
 parent.postMessage("polden.device.ready",origin);
}else setupProjects({
 saveModel:async()=> (await request("save")).file,
 openModel:async(content,privateProject,binding)=>{
  const opened=await run("open",{content},true,{binding});
  if(opened)accountModel=privateProject;
  return opened;
 },
 clearAccountModel:async()=>{
  if(accountModel&&!await run("new",{},true))throw Error("Закройте модель перед сменой аккаунта.");
 },
 modelName:()=>current?.name||"",
 accountChanged:drafts.accountChanged,
 associateDraft:drafts.associate,
 canOpen:canEditModel,
});
