// Local cursor, preview and hit testing. Only committed edits go to the native Python solver.
import {distance,sub,dot,cross,add,virtualSnaps} from "./snap-guides.js";
const $=id=>document.getElementById(id);
const tau=2*Math.PI;
const splines=new Set(["spline","spline_cp"]);
const polygons=new Set(["polygon","polygon_out"]);
const dragDrawTools=new Set(["line","rect","center_rect","circle","hexagon"]);
const constructionCounts={line_mid:2,rect3:3,hexagon:2,arc_center:3,arc_tan:2,ellipse_arc:5,conic:3};
const constructionHints={line_mid:"Середина → конец отрезка",rect3:"Два угла первой стороны → ширина",
 hexagon:"Центр → угол шестигранника",arc_center:"Центр → начало → проведите дугу к концу",
 arc_tan:"Конец существующей кривой → конец дуги",conic:"Начало → конец → вершина касательных → ρ",
 ellipse_arc:"Центр → конец оси → ширина → начало и конец дуги",text:"Выберите положение текста"};
const constraintHints={coincident:"Совпадение: две точки, точка и кривая или две окружности/дуги",point_on:"Точка на кривой: точка и кривая",horizontal:"Горизонтальность: отрезок или две точки",vertical:"Вертикальность: отрезок или две точки",parallel:"Параллельность: два отрезка",perpendicular:"Перпендикулярность: два отрезка или отрезок и кривая",normal:"Нормаль: отрезок и окружность, дуга или эллипс",tangent:"Касательность: отрезок и круговая кривая или две круговые кривые",equal:"Равенство: два отрезка или две круговые кривые",midpoint:"Середина: точка и отрезок или дуга",concentric:"Концентричность: две круговые кривые или кривая и точка",fix:"Фиксация: точка или объект",symmetric:"Симметрия: две точки, два отрезка или две круговые кривые, затем ось"};
const constraintGlyphs={coincident:"●",point_on:"●",horizontal:"H",vertical:"V",parallel:"∥",perpendicular:"⊥",tangent:"◡",normal:"⊾",symmetric:"⋈",equal:"=",midpoint:"M",concentric:"◎",fix:"⚓"};
const editTools=new Set(["sk_fillet","sk_chamfer","offset","slot","sk_mirror","sk_lpattern","sk_cpattern","sk_transform","sk_copy"]);
const pickFirstTools=new Set(["sk_mirror","sk_lpattern","sk_cpattern","sk_transform","sk_copy"]);
const editHints={sk_fillet:"Выберите угол из двух отрезков, затем радиус",sk_chamfer:"Выберите угол из двух отрезков, затем расстояние",offset:"Выберите отрезок, дугу или окружность; отрицательное смещение — в другую сторону",slot:"Две точки центров → ширина паза",sk_mirror:"Выберите геометрию, затем ось отражения",sk_lpattern:"Выберите геометрию, затем линию направления массива",sk_cpattern:"Выберите геометрию, затем центр массива",sk_transform:"Выберите геометрию, затем центр поворота",sk_copy:"Выберите геометрию, затем центр копирования",conic:"Параметр конической кривой",text:"Текст эскиза"};
const wrap=a=>(a%tau+tau)%tau;
function intersect(a,b){
 if(a.kind==="line"&&b.kind==="line"){
  const d=sub(a.b,a.a),e=sub(b.b,b.a),den=cross(d,e);if(Math.abs(den)<1e-10)return [];
  return [add(a.a,d,cross(sub(b.a,a.a),e)/den)];
 }
 if(a.kind==="circle"&&b.kind==="line")return intersect(b,a);
 if(a.kind==="line"&&b.kind==="circle"){
  const d=sub(a.b,a.a),v=sub(a.a,b.c),A=dot(d,d),B=2*dot(d,v),C=dot(v,v)-b.r*b.r,D=B*B-4*A*C;
  if(A<1e-12||D<-1e-9)return [];
  return [...new Set([(-B+Math.sqrt(Math.max(0,D)))/(2*A),(-B-Math.sqrt(Math.max(0,D)))/(2*A)])].map(t=>add(a.a,d,t));
 }
 const d=sub(b.c,a.c),L=Math.hypot(...d);if(L<1e-10||L>a.r+b.r+1e-8||L<Math.abs(a.r-b.r)-1e-8)return [];
 const u=d.map(x=>x/L),x=(a.r*a.r-b.r*b.r+L*L)/(2*L),h=Math.sqrt(Math.max(0,a.r*a.r-x*x)),p=add(a.c,u,x);
 return [add(p,[-u[1],u[0]],h),add(p,[-u[1],u[0]],-h)];
}
function contains(c,q){
 if(c.kind==="line"){const d=sub(c.b,c.a),t=dot(sub(q,c.a),d)/Math.max(dot(d,d),1e-20);return t>=-1e-7&&t<=1+1e-7;}
 if(c.arc){const t=wrap(Math.atan2(q[1]-c.c[1],q[0]-c.c[0])-c.arc[0]);return t<=c.arc[1]+1e-7||t>=tau-1e-7;}
 return true;
}
function project(c,q){
 if(c.kind==="line"){const d=sub(c.b,c.a);return add(c.a,d,Math.max(0,Math.min(1,dot(sub(q,c.a),d)/Math.max(dot(d,d),1e-20))));}
 const v=sub(q,c.c),L=Math.hypot(...v);return L>1e-12?add(c.c,v,c.r/L):add(c.c,[1,0],c.r);
}
function segmentInBox(a,b,r){
 const d=sub(b,a);let lo=0,hi=1;
 for(const [p,q] of [[-d[0],a[0]-r[0]],[d[0],r[2]-a[0]],[-d[1],a[1]-r[1]],[d[1],r[3]-a[1]]]){
  if(Math.abs(p)<1e-12){if(q<0)return false;continue;}
  const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi)return false;
 }return true;
}
export class SketchEditor {
 constructor(send,finish,status,preview,updateScaleBar,orbit,viewChanged,drawOrigin,pickModel,clearError){
  this.send=send;this.preview=preview;this.offers=[];this.drawingVersion=0;this.drawingTimer=0;this.drawingFlight=false;this.drawingPaths=null;this.finish=finish;this.status=status;this.canvas=$("sketch-canvas");this.ctx=this.canvas.getContext("2d");
  this.updateScaleBar=updateScaleBar;this.orbit=orbit;this.viewChanged=viewChanged;this.drawOrigin=drawOrigin;this.pickModel=pickModel;this.clearError=clearError;
  this.polygonCount=6;this.pendingPolygon=null;
  this.opSession=null;this.opView=null;this.opTimer=0;this.opFlight=false;this.opQueued=false;this.active=false;this.busy=false;this.tool="select";this.constraintTool=null;this.snapSources=[];this.wakeEntities=[];this.anchors=[];this.selection=new Set();this.scale=8;this.center=[0,0];this.mouse=null;this.pan=null;this.drag=null;this.boxDrag=null;this.dragView=null;this.dragFlight=false;this.dragQueued=false;this.dimensionMode=false;this.state=null;this.dimEditing=null;
  this.canvas.addEventListener("contextmenu",e=>e.preventDefault());
  this.canvas.addEventListener("pointerdown",e=>this.down(e));
  this.canvas.addEventListener("pointermove",e=>this.move(e));
  this.canvas.addEventListener("pointerleave",()=>{if(this.mouse?.choices){this.mouse=null;this.draw();}if(this.dimensionMode||this.usesModelGeometry())this.pickModel(null);});
  this.canvas.addEventListener("pointerup",e=>this.up(e));
  this.canvas.addEventListener("dblclick",e=>{
   if(!this.active||this.busy||this.tool!=="select")return;
   const q=this.uv(this.eventPos(e));
   if(!q)return;
   const id=this.pick(q,ent=>ent.type==="text"||typeof ent.rho==="number");
   if(!id)return;
   const ent=this.state.draft.entities[id];
   if(ent.type==="text")this.startText(null,id);
   else this.startConic({id},q,ent.rho);
  });
  this.canvas.addEventListener("pointercancel",()=>{this.pendingPointer=null;this.pan=null;this.orbitDrag=null;this.drag=null;this.boxDrag=null;this.dragView=null;
   if(this.dimensionMode||this.usesModelGeometry())this.pickModel(null);
   if(this.drawPress){this.drawPress=null;this.anchors=[];this.clearDrawingPreview();}
   this.draw();});
  this.canvas.addEventListener("wheel",e=>this.wheel(e),{passive:false});
  new ResizeObserver(()=>{if(this.active)this.resize();}).observe(this.canvas);
  const snapOptions=[...$("sk-snap-settings").querySelectorAll('input[type="checkbox"], select')];
  const snapStorageKey="freeshape.sketch.snap";
  try{
   const saved=JSON.parse(localStorage.getItem(snapStorageKey))||{};
   for(const option of snapOptions){
    const value=saved[option.id];
    if(option.type==="checkbox"){
     if(typeof value==="boolean")option.checked=value;
    }else if([...option.options].some(item=>item.value===value))option.value=value;
   }
  }catch{}
  $("sk-snap-settings").addEventListener("change",()=>{
   const values=Object.fromEntries(snapOptions.map(option=>[option.id,option.type==="checkbox"?option.checked:option.value]));
   try{localStorage.setItem(snapStorageKey,JSON.stringify(values));}catch{}
  });
  for(const b of document.querySelectorAll("[data-tool],[data-tool-current]"))b.onclick=()=>{
   this.setTool(b.dataset.toolCurrent||b.dataset.tool);this.canvas.focus({preventScroll:true});
  };
  for(const b of document.querySelectorAll("[data-constraint]"))b.onclick=()=>this.constraint(b.dataset.constraint);
  const strip=$("sketch-tools"),menus=[...strip.querySelectorAll(".sk-split details")];
  for(const menu of menus){
   const summary=menu.querySelector("summary"),panel=menu.querySelector(".menu-items");
   const choices=[...panel.querySelectorAll("button")];
   const positionMenu=()=>{
    if(!menu.open)return;
    const bounds=summary.getBoundingClientRect();
    const clip=strip.getBoundingClientRect();
    if(bounds.right<=clip.left||bounds.left>=clip.right){menu.open=false;return;}
    panel.style.left=Math.max(4,Math.min(bounds.left,innerWidth-panel.offsetWidth-4))+"px";
    panel.style.top=bounds.bottom+"px";
   };
   menu.addEventListener("toggle",positionMenu);
   strip.addEventListener("scroll",positionMenu);
   menu.onkeydown=e=>{
    if(e.key==="Escape"&&menu.open){
     e.preventDefault();e.stopPropagation();menu.open=false;summary.focus();return;
    }
    if(!["ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();e.stopPropagation();menu.open=true;
    const index=choices.indexOf(document.activeElement);
    const next=index<0?(e.key==="ArrowDown"?0:choices.length-1):
     (index+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length;
    choices[next].focus();
   };
  }
  strip.addEventListener("wheel",e=>{
   if(strip.scrollWidth<=strip.clientWidth||!e.deltaY||e.target.closest(".menu-items"))return;
   e.preventDefault();strip.scrollLeft+=e.deltaY;
  },{passive:false});
  $("sk-show-regions").onchange=()=>this.draw();
  $("sk-show-constraints").onchange=()=>{$("sk-constraints").hidden=!$("sk-show-constraints").checked;this.dimEditing=null;this.draw();};
  $("sk-spline-done").onclick=()=>this.finishSpline();$("sk-spline-closed").onchange=()=>this.draw();
  const sides=$("sk-sides");
  sides.oninput=()=>{
   if(!this.pendingPolygon)return;
   const n=Number(sides.value);
   const valid=/^\d+$/.test(sides.value.trim())&&n>=3&&n<=64;
   sides.setAttribute("aria-invalid",String(!valid));
   if(valid){this.pendingPolygon.sides=n;this.draw();}
  };
  sides.onkeydown=e=>{
   if(e.key!=="Enter"&&e.key!=="Escape")return;
   e.preventDefault();e.stopPropagation();
   if(e.key==="Escape"||sides.getAttribute("aria-invalid")!=="true")this.acceptPolygon();
  };
  sides.onblur=()=>{if(this.pendingPolygon)this.acceptPolygon();};
  this.attachVariableCompletion($("sk-value"));this.attachVariableCompletion($("sk-offer-value"));
  $("sk-offer-value").addEventListener("blur",()=>{if(!this.busy)this.clearOffers();});
  $("sk-offer-value").addEventListener("keydown",e=>{if(e.key==="Enter"||e.key==="Escape"){e.preventDefault();e.stopPropagation();if(e.key==="Enter")this.applyOffer();else {this.clearOffers();this.canvas.focus();}}});
  $("sk-op-prompt").onsubmit=e=>{e.preventDefault();this.confirmOperation();};
  $("sk-op-cancel").onclick=()=>this.cancelOperation();
  $("sk-text-modal").oncancel=e=>{e.preventDefault();if(!this.busy)this.cancelOperation();};
  for(const format of ["dxf","svg"]){
   const input=$(`sk-${format}-file`);
   $(`sk-import-${format}`).onclick=()=>{if(this.active&&!this.busy)input.click();};
   input.onchange=async()=>{
    const file=input.files[0];
    input.value="";
    if(file&&await this.change(`sketch_import_${format}`,{file,construction:$("construction").checked})){
     this.setTool("select");
     this.fit();
    }
   };
  }
  $("sk-delete").onclick=()=>this.remove();
  $("sk-undo").onclick=()=>this.change("sketch_undo");
  $("sk-redo").onclick=()=>this.change("sketch_redo");
  $("sk-fit").onclick=()=>this.fit();
  $("sk-finish").onclick=()=>this.end("sketch_finish");
  $("sk-finish-toolbar").onclick=$("sk-finish").onclick;
  $("sk-cancel").onclick=()=>this.end("sketch_cancel");
  window.addEventListener("keydown",e=>this.keyDown(e));
 }
 keyDown(e){
  if(!this.active||this.busy||$("sk-text-modal").open||e.defaultPrevented||e.isComposing||e.target.matches("input,textarea,select,[contenteditable]"))return;
  if(["Enter"," "].includes(e.key)&&e.target.matches("button,summary"))return;
  const key=/^[a-z]$/i.test(e.key)?e.key.toUpperCase():e.code.startsWith("Key")?e.code.slice(3):e.key;
  const draw={L:"line",R:"rect",C:"circle",A:"arc",D:"dimension",P:"point",O:"offset",M:"trim",X:"extend",S:"spline"};
  const constraints={I:"coincident",H:"horizontal",V:"vertical",E:"equal",T:"tangent",B:"parallel"};
  const shifted={A:"arc_tan",L:"perpendicular",O:"concentric",J:"fix",M:"midpoint",Q:"symmetric",F:"sk_fillet",S:"point",X:"polygon"};
  if(key==="Tab"&&this.mouse?.choices&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&
     (e.target===this.canvas||e.target===document.body)){
   const {choices,index,cursor}=this.mouse,next=(index+(e.shiftKey?-1:1)+choices.length)%choices.length;
   this.mouse={...choices[next],choices,index:next,cursor};
   this.draw();
  }else if(key==="Escape"){
   if(this.opSession)this.dismissOperation();
   else if(splines.has(this.tool)&&this.anchors.length>=2)this.finishSpline(false);
   else if(this.anchors.length||this.dimensionMode&&this.dimensionPicks.length){this.selection.clear();this.setTool(this.tool);this.updateInfo();}
   else{this.selection.clear();this.setTool("select");this.updateInfo();}
  }else if(e.altKey||e.metaKey)return;
  else if(e.ctrlKey){
   if(key==="Z"||key==="Y")this.change(key==="Y"||e.shiftKey?"sketch_redo":"sketch_undo");
   else if(key==="A"&&!e.shiftKey){this.selection=new Set(Object.keys(this.state.draft.entities));this.updateInfo();this.draw();}
   else return;
  }else if(key==="Enter"&&splines.has(this.tool))this.finishSpline();
  else if(key==="Delete"||key==="Backspace")this.remove();
  else if(key==="N"&&!e.shiftKey)$("sk-normal").click();
  else if(key===" "&&!e.shiftKey){this.selection.clear();this.dimensionPicks=[];this.clearDimensionPreview();this.updateInfo();this.draw();}
  else if(key==="Q"&&!e.shiftKey){
   const ids=[...this.selection].filter(id=>this.state.draft.entities[id]);
   if(ids.length)this.change("sketch_construction",{ids});
   else $("construction").click();
  }else{
   const tool=e.shiftKey?shifted[key]:draw[key]||constraints[key];
   if(!tool)return;
   if(Object.hasOwn(constraintHints,tool))this.constraint(tool);else this.setTool(tool);
  }
  e.preventDefault();
 }
 show(s){this.active=true;this.state=s;this.anchors=[];this.selection.clear();this.mouse=null;this.center=[0,0];this.scale=8;this.projection=null;
  this.textSize=10;
  $("sk-spline-closed").checked=false;
  $("dimension-overlay").hidden=false;$("sketch-canvas").hidden=false;$("sketch-tools").hidden=false;$("sketch-panel").hidden=false;$("model-panel").hidden=true;$("view-controls").classList.add("sketch-view");
  $("sk-title").textContent=s.id?"Эскиз "+s.id:"Новый эскиз";$("sk-plane").textContent=s.plane.kind==="std"?s.plane.name:s.plane.kind==="face"?"Грань":"Плоскость";$("sk-show-regions").checked=true;$("sk-show-constraints").checked=true;$("construction").checked=false;$("sk-constraints").hidden=false;$("sk-constraint-list").open=false;this.setTool(s.id?"select":"line");this.resize();this.fit();this.updateInfo();}
 hide(){if(this.dimensionMode||this.usesModelGeometry())this.pickModel(null);this.pendingPointer=null;this.drawPress=null;this.pan=null;this.orbitDrag=null;this.clearPolygon();this.cancelOperation(false);this.closeVariableCompletion();this.active=false;this.drag=null;this.boxDrag=null;this.dragView=null;this.clearOffers();this.clearDrawingPreview();this.clearDimensionPreview();this.dimEditing=null;$("dimension-overlay").replaceChildren();$("dimension-overlay").hidden=true;$("constraint-overlay").replaceChildren();$("constraint-overlay").hidden=true;this.badgeHover=null;this.state=null;this.anchors=[];this.selection.clear();$("sketch-canvas").hidden=true;$("sketch-tools").hidden=true;$("sketch-panel").hidden=true;$("model-panel").hidden=false;$("view-controls").classList.remove("sketch-view");}
 resize(){const r=this.canvas.getBoundingClientRect();this.w=Math.max(1,r.width);this.h=Math.max(1,r.height);const d=Math.min(devicePixelRatio,2);this.canvas.width=Math.round(this.w*d);this.canvas.height=Math.round(this.h*d);this.ctx.setTransform(d,0,0,d,0,0);this.viewChanged();this.draw();}
 screen(q){
  const [a,b,c,d]=this.projection||[1,0,0,-1];
  const x=(q[0]-this.center[0])*this.scale,y=(q[1]-this.center[1])*this.scale;
  return [this.w/2+a*x+b*y,this.h/2+c*x+d*y];
 }
 uv(p){
  const [a,b,c,d]=this.projection||[1,0,0,-1],det=a*d-b*c;
  if(Math.abs(det)<.001)return null;
  const x=(p[0]-this.w/2)/this.scale,y=(p[1]-this.h/2)/this.scale;
  return [this.center[0]+(d*x-b*y)/det,this.center[1]+(a*y-c*x)/det];
 }
 eventPos(e){const r=this.canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
 fit(){const pts=[...Object.values(this.state?.draft.points||{}),...Object.values(this.state?.curves||{}).flat(2),...(this.state?.model_edges||[]).flatMap(m=>m.path)];if(pts.length>1){const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),a=Math.min(...xs),b=Math.max(...xs),c=Math.min(...ys),d=Math.max(...ys);this.center=[(a+b)/2,(c+d)/2];this.scale=Math.min(this.w/Math.max(b-a,10),this.h/Math.max(d-c,10))*.72;}else {this.center=[0,0];this.scale=Math.min(this.w,this.h)/100;}this.viewChanged();this.draw();}
 usesModelGeometry(){return this.tool==="use"||this.tool==="use_intersect";}
 setTool(t){if(this.busy)return;if(this.dimensionMode||this.usesModelGeometry())this.pickModel(null);this.clearPolygon();this.cancelOperation(false);this.closeVariableCompletion();this.dimensionMode=t==="dimension";this.dimensionPicks=[];this.drag=null;this.boxDrag=null;this.dragView=null;this.snapSources=[];this.wakeEntities=[];this.setConstraintTool(null);this.clearOffers();this.clearDrawingPreview();this.clearDimensionPreview();this.tool=t;this.drawPress=null;this.anchors=[];this.arcAngle=null;this.arcSweep=0;if(t==="dimension"||this.usesModelGeometry()||editTools.has(t)&&!pickFirstTools.has(t))this.selection.clear();this.mouse=null;this.toolOptions();this.markTool(t);this.draw();}
 markTool(tool){
  const variant=$("sketch-tools").querySelector(`.sk-split [data-tool="${tool}"]`);
  if(variant){
   const primary=variant.closest(".sk-split").querySelector("[data-tool-current]");
   primary.dataset.toolCurrent=tool;
   primary.title=variant.title;
   primary.setAttribute("aria-label",variant.title);
   primary.firstElementChild.src=variant.firstElementChild.src;
  }
  for(const b of document.querySelectorAll("[data-tool],[data-tool-current]")){
   const on=(b.dataset.toolCurrent||b.dataset.tool)===tool;
   b.classList.toggle("active",on);
   b.setAttribute("aria-pressed",String(on));
  }
 }
 toolOptions(){
  const polygon=polygons.has(this.tool),spline=splines.has(this.tool),ellipse=this.tool==="ellipse";
  $("sk-hexagon").hidden=!polygon;
  const modify=this.modifying();
  $("sk-tool-options").hidden=!(polygon||spline||ellipse||modify||editTools.has(this.tool)||this.tool in constructionHints||["line","arc","rect","center_rect","circle","dimension"].includes(this.tool)||this.usesModelGeometry());$("sk-spline-options").hidden=!spline;
  $("sk-tool-help").textContent=ellipse?"Центр → конец оси → вторая полуось":spline?"Enter или двойной щелчок — завершить. Щелчок рядом с первой точкой — замкнуть. Esc — завершить открытым.":polygon?(this.tool==="polygon"?"Центр → вершина":"Центр → середина стороны"):({use:"Выберите ребро модели / Select a model edge",use_intersect:"Выберите грань модели / Select a model face",dimension:"Выберите один или два объекта, затем щёлкните место размера",line:"Цепочка отрезков; Esc — закончить",arc:"Начало → конец → точка на дуге",rect:"Два противоположных угла",center_rect:"Центр → угол",circle:"Центр → радиус",trim:"Щёлкните участок отрезка между пересечениями или кривую целиком",split:"Щёлкните точку разделения отрезка или дуги",extend:"Щёлкните ближе к концу, который нужно удлинить до следующей кривой"}[this.tool]||constructionHints[this.tool]||editHints[this.tool]||"");
 }
 nice(px=30){const raw=px/this.scale,mag=10**Math.floor(Math.log10(Math.max(raw,1e-9)));return ([1,2,5,10].find(n=>n*mag>=raw)||10)*mag;}
 dimensionNumber(v,kind){const factor=kind==="angle"?1:({mm:1,cm:10,m:1000,in:25.4,ft:304.8})[this.state.units]||1;return Number((v/factor).toFixed(8));}
 dimensionText(c,includeUnit=true){const prefix=c.type==="radius"?"R":c.type==="diameter"?"⌀":"",unit=c.type==="angle"?"°":includeUnit?" "+this.state.units:"";return prefix+this.dimensionNumber(c.value,c.type)+unit;}
 opClick(q,e){
  const tool=this.tool,{entities,points}=this.state.draft;
  const length=(key,label,v)=>({key,label:label+" ("+(this.state.units||"mm")+")",value:this.dimensionNumber(v),kind:"length"});
  if(tool==="offset"){
   const eid=this.curveTarget(q);
   if(eid)this.startOperation({tool,id:eid},q,[length("value","Смещение (±)",this.nice())]);
   return;
  }
  const pid=this.pickPoint(q),eid=this.pick(q,x=>!x.helper),ids=[...this.selection].filter(id=>entities[id]);
  const field=(key,label,value,kind="number")=>({key,label,value,kind});
  if(tool==="sk_fillet"||tool==="sk_chamfer"){
   if(!pid)return;
   const ls=Object.values(entities).filter(x=>x.type==="line"&&(x.p1===pid||x.p2===pid));
   const short=Math.min(...ls.map(x=>distance(points[x.p1],points[x.p2])),ls.length?Infinity:10);
   this.startOperation({tool,id:pid},points[pid],[length("value",tool==="sk_fillet"?"Радиус скругления":"Расстояние фаски",Math.min(this.nice(),short*.3))]);return;
  }
  if(tool==="slot"){
   const h=this.snap(q,e.shiftKey),p={uv:h.uv,ref:h.ref,alignments:h.alignments,relation:h.relation,free:e.shiftKey||!$("sk-snap-enabled").checked};
   this.mouse=null;
   if(!this.anchors.length){this.anchors=[p];this.draw();return;}
   const a=this.anchors[0];if(distance(a.uv,p.uv)<1e-8)return;
   this.anchors=[];this.startOperation({tool,points:[a,p],construction:$("construction").checked},add(a.uv,sub(p.uv,a.uv),.5),[length("value","Ширина паза",Math.max(distance(a.uv,p.uv)/3,.001))]);return;
  }
  if((tool==="sk_mirror"||tool==="sk_lpattern")&&ids.length&&eid&&!ids.includes(eid)&&entities[eid].type==="line"&&!pid){
   if(tool==="sk_mirror"){this.change("sketch_operation",{tool,ids,axis:eid}).then(ok=>{if(ok)this.setTool("select");});return;}
   const a=points[entities[eid].p1],b=points[entities[eid].p2],d=sub(b,a),L=Math.hypot(...d),u=d.map(x=>x/Math.max(L,1e-12)),ps=ids.flatMap(id=>(this.state.curves[id]||[]).flat()).map(p=>dot(p,u)),extent=ps.length?Math.max(...ps)-Math.min(...ps):0;
   this.startOperation({tool,ids,axis:eid,at:q},b,[field("count","Число экземпляров",3),length("spacing","Шаг (±)",Math.max(extent*1.25,this.nice(40)))]);return;
  }
  if(ids.length&&((tool==="sk_cpattern"&&(pid||!eid||!ids.includes(eid)))||(["sk_transform","sk_copy"].includes(tool)&&(pid||!eid)))){
   const centre=pid?points[pid]:q;
   const fs=tool==="sk_cpattern"?[field("count","Число экземпляров",6),field("angle","Полный угол, °",360,"angle")]:[length("dx","Смещение X",0),length("dy","Смещение Y",0),field("angle","Угол поворота, °",0,"angle")];
   this.startOperation({tool,ids,centre},centre,fs);return;
  }
  if(eid){if(this.selection.has(eid))this.selection.delete(eid);else this.selection.add(eid);this.updateInfo();this.draw();}
 }
 startConic(args,anchor,value=0.5){
  this.startOperation({tool:"conic",...args},anchor,[{key:"value",label:"Параметр ρ (0–1)",value,kind:"number"}]);
 }
 operationText(entities,previousEntities,id){
  const textId=id||Object.keys(entities).find(key=>!Object.hasOwn(previousEntities,key));
  return entities[textId];
 }
 startText(point,id=null){
  const e=id?this.state.draft.entities[id]:{},fonts=this.state.text_fonts;
  const font=e.font||(fonts.includes("Arial")?"Arial":fonts[0]),opts=fonts.includes(font)?fonts:[font,...fonts];
  const fields=[
   {key:"text",label:"Текст",value:e.expr||e.text||"",kind:"text"},
   {key:"expression",label:"Из переменных",value:!!e.expr,kind:"boolean"},
   {key:"font",label:"Шрифт",value:font,kind:"choice",options:opts},
   {key:"size",label:"Размер, мм",value:e.size??this.textSize,kind:"number"},
   {key:"bold",label:"Полужирный",value:!!e.bold,kind:"boolean"},
   {key:"italic",label:"Курсив",value:!!e.italic,kind:"boolean"},
   {key:"angle",label:"Угол, °",value:e.angle||0,kind:"angle"}
  ];
  this.startOperation({tool:"text",point,id},id?this.state.draft.points[e.p]:point.uv,fields);
 }
 startOperation(args,anchor,fields){
  this.cancelOperation(false);
  const inline=args.tool!=="text";
  this.opSession={args,anchor,fields,version:0,valid:false,index:0,inline,confirmation:null};this.opView=null;this.mouse=null;
  const form=$("sk-op-prompt"),container=$("sk-op-fields");container.replaceChildren();
  $("sk-font-tools").hidden=inline;
  $("sk-font-error").hidden=true;
  form.classList.toggle("inline-operation",inline);
  form.classList.toggle("text-operation",!inline);
  $("sk-op-title").textContent=editHints[args.tool];$("sk-op-error").textContent="";
  for(const f of fields){
   const label=document.createElement("label"),input=document.createElement(f.kind==="choice"?"select":"input");
   label.dataset.field=f.key;
   if(f.key==="bold"){
    const caption=document.createElement("span");caption.textContent="Стиль";container.append(caption);
   }
   input.dataset.opField=f.key;input.id="sk-op-"+f.key;
   if(f.kind==="boolean"){
    input.type="checkbox";input.checked=f.value;label.className="sk-op-check";label.append(input,f.label);
   }else{
    if(f.kind==="choice")for(const value of f.options)input.add(new Option(value,value));
    else{input.type="text";if(f.kind!=="text")input.inputMode="decimal";this.attachVariableCompletion(input);}
    input.value=String(inline&&args.tool!=="conic"?Number(f.value.toFixed(4)):f.value);label.append(f.label,input);
   }
   if(inline){label.hidden=f!==fields[0];input.title=f.label;}
   container.append(label);
   if(f.key==="expression"){
    const result=document.createElement("output");
    result.id="sk-text-result";
    this.opSession.textResult=result;
    container.append(result);
   }
   input.addEventListener("input",()=>this.queueOperation());
   input.addEventListener("keydown",e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();this.dismissOperation();}
    else if(e.key==="Enter"&&input.type==="text"){
     e.preventDefault();e.stopPropagation();
     this.confirmOperation();
    }
   });
  }
  form.hidden=false;$("dimension-overlay").classList.add("operation-preview");
  if(!inline){
   const modal=$("sk-text-modal");
   modal.append(form);modal.showModal();
  }
  this.positionOperation();
  const first=container.querySelector("input");first.focus();if(first.type==="text")first.select();
  if(args.tool==="text"&&!args.id)$("sk-op-apply").disabled=true;else this.queueOperation();
 }
 positionOperation(){
  if(!this.opSession)return;
  if(!this.opSession.inline){
   const modal=$("sk-text-modal"),rect=this.canvas.getBoundingClientRect();
   modal.style.maxWidth=Math.max(1,rect.width-12)+"px";
   modal.style.left=rect.left+Math.max(6,(rect.width-modal.offsetWidth)/2)+"px";
   modal.style.top=rect.top+Math.max(6,(rect.height-modal.offsetHeight)/2)+"px";
   return;
  }
  const form=$("sk-op-prompt"),w=this.w-form.offsetWidth,h=this.h-form.offsetHeight;
  const [x,y]=this.screen(this.opSession.anchor);
  form.style.left=Math.max(6,Math.min(w-6,x+15))+"px";
  form.style.top=Math.max(6,Math.min(h-6,y-38))+"px";
 }
 operationArgs(){
  const session=this.opSession,args={...session.args};
  for(const field of session.fields){
   const input=$("sk-op-"+field.key);
   if(field.kind==="boolean")args[field.key]=input.checked;
   else args[field.key]=field.kind==="text"?input.value:input.value.trim();
  }
  return args;
 }
 queueOperation(){
  if(!this.opSession)return;this.opSession.version++;this.opSession.valid=false;this.opSession.confirmation=null;this.opQueued=true;
  if(this.opSession.textResult)this.opSession.textResult.textContent="";
  $("sk-op-apply").disabled=true;clearTimeout(this.opTimer);this.opTimer=setTimeout(()=>this.previewOperation(),100);
 }
 async previewOperation(){
  if(this.opFlight||this.busy||!this.opSession||!this.opQueued)return;const s=this.opSession,version=s.version,args=this.operationArgs();this.opQueued=false;this.opFlight=true;
  try{
   const r=await this.preview("sketch_operation_preview",args);
   if(this.opSession===s&&version===s.version){
    const {entities}=r.draft;
    this.opView=r;s.valid=true;$("sk-op-error").textContent="";$("sk-op-apply").disabled=false;
    if(s.textResult&&args.expression){
     const text=this.operationText(entities,this.state.draft.entities,args.id);
     s.textResult.textContent="Результат: "+text.text;
    }
    this.canvas.dataset.opPreview=String(Number(this.canvas.dataset.opPreview||0)+1);
    this.canvas.dataset.opEntities=String(Object.keys(entities).length);
    this.draw();if(s.confirmation)this.confirmOperation(...s.confirmation);
   }
  }catch(e){if(this.opSession===s&&version===s.version){
   if(s.confirmation&&(s.inline||!s.confirmation[0])){this.cancelOperation();s.confirmation[1]?.(true);}
   else{this.opView=null;s.valid=false;$("sk-op-error").textContent=String(e);$("sk-op-apply").disabled=true;this.draw();}
  }}
  finally{this.opFlight=false;if(this.opSession&&this.opQueued)this.previewOperation();}
 }
 async importTextFont(session,load){
  if(this.opSession!==session||session?.args.tool!=="text"||this.busy)return null;
  const apply=$("sk-op-apply"),cancel=$("sk-op-cancel"),file=$("sk-import-font"),system=$("sk-system-fonts");
  this.busy=true;
  apply.disabled=cancel.disabled=file.disabled=system.disabled=true;
  $("sk-font-error").hidden=true;
  session.version++;
  session.valid=false;
  session.confirmation=null;
  clearTimeout(this.opTimer);
  this.opQueued=false;
  this.opView=null;
  this.draw();
  try{
   const result=await load();
   this.state=result;
   const font=$("sk-op-font"),bold=$("sk-op-bold"),italic=$("sk-op-italic");
   const style=Number(bold.checked)+2*Number(italic.checked),choices=result.installed_faces;
   const face=choices.find(f=>f.family===font.value&&f.style===style)||choices.find(f=>f.style===style)||choices[0];
   font.replaceChildren(...result.text_fonts.map(family=>new Option(family,family)));
   font.value=face.family;
   bold.checked=Boolean(face.style&1);
   italic.checked=Boolean(face.style&2);
   return result;
  }finally{
   this.busy=false;
   cancel.disabled=file.disabled=system.disabled=false;
   this.updateInfo();
   this.draw();
   if($("sk-op-text").value.trim()||session.args.id)this.queueOperation();
  }
 }
 dismissOperation(){
  if(this.busy)return;
  if(this.opSession?.inline)this.confirmOperation(false);else this.cancelOperation();
 }
 confirmOperation(advance=true,after=null){
  const s=this.opSession;if(!s||this.busy)return;
  if(!s.valid){
   if(this.opFlight||this.opQueued)s.confirmation=[advance,after];
   else if(s.inline||!advance){this.cancelOperation();after?.(true);}
   return;
  }
  s.confirmation=null;
  if(advance&&s.inline&&s.index+1<s.fields.length){
   const previous=$("sk-op-"+s.fields[s.index++].key),next=$("sk-op-"+s.fields[s.index].key);
   previous.parentElement.hidden=true;next.parentElement.hidden=false;next.focus();next.select();
   return;
  }
  this.applyOperation().then(ok=>after?.(ok));
 }
 async applyOperation(){
  const s=this.opSession;if(!s?.valid||this.busy)return;
  const args=this.operationArgs(),previousEntities=this.state.draft.entities;
  this.cancelOperation(false);
  const ok=await this.change("sketch_operation",args);
  if(ok&&args.tool==="text"){
   const {entities}=this.state.draft;
   this.textSize=this.operationText(entities,previousEntities,args.id).size;
  }
  if(ok&&pickFirstTools.has(args.tool))this.setTool("select");
  this.canvas.focus();return ok;
 }
 cancelOperation(redraw=true){
  clearTimeout(this.opTimer);this.opSession=null;this.opView=null;this.opQueued=false;this.closeVariableCompletion();
  const form=$("sk-op-prompt"),modal=$("sk-text-modal");
  form.hidden=true;
  if(modal.open){modal.close();modal.after(form);}
  $("dimension-overlay").classList.remove("operation-preview");delete this.canvas.dataset.opEntities;
  if(redraw){this.canvas.focus();this.draw();}
 }
 modifying(){return ["trim","split","extend"].includes(this.tool);}
 curveTarget(q){return this.pick(q,e=>!e.helper&&e.type!=="point");}
 modTarget(q){
  if(this.tool==="trim")return this.pick(q,e=>!e.helper&&["line","arc","circle","ellipse","ellipse_arc","spline","text"].includes(e.type));
  // Resolve the closest curve before checking whether the operation supports it.
  return this.curveTarget(q);
 }
 startPolygon(args){
  this.pendingPolygon={...args,sides:this.polygonCount};
  const panel=$("sk-polygon-options"),input=$("sk-sides");
  input.value=String(this.polygonCount);input.removeAttribute("aria-invalid");
  panel.hidden=false;this.draw();input.focus();input.select();
 }
 clearPolygon(){this.pendingPolygon=null;$("sk-polygon-options").hidden=true;}
 acceptPolygon(){
  const polygon=this.pendingPolygon;if(!polygon)return;
  this.polygonCount=polygon.sides;this.clearPolygon();
  this.canvas.focus();return this.change("sketch_draw",polygon);
 }
 finishSpline(closed=$("sk-spline-closed").checked){if(this.busy||!splines.has(this.tool))return;if(this.anchors.length<(closed?3:2)){this.status("Недостаточно точек сплайна");return;}const points=this.anchors;this.anchors=[];this.clearDrawingPreview();this.change("sketch_draw",{tool:this.tool,points,closed,construction:$("construction").checked});}
 clearOffers(){this.offers=[];$("sk-draw-dims").hidden=true;}
 offerAnchor(offer){
  const {points,entities}=this.state.draft;
  if(offer.rectangle){
   const {edges,oriented}=offer.rectangle;
   const [first,second]=edges.map(id=>entities[id]);
   const a=points[first.p1],b=points[second.p2],gap=14/this.scale;
   const firstSide=offer.refs[0]===edges[0];
   if(oriented){
    const corner=points[first.p2],side=sub(corner,a),width=sub(b,corner);
    return firstSide?add(add(a,side,.5),width,-gap/Math.hypot(...width)):
     add(add(corner,width,.5),side,2*gap/Math.hypot(...side));
   }
   return firstSide?
    [(a[0]+b[0])/2,Math.max(a[1],b[1])+gap]:[Math.max(a[0],b[0])+2*gap,(a[1]+b[1])/2];
  }
  if(offer.tool==="hexagon"){
   // The across-flats offer references the first corner and the side starting opposite it.
   const corner=points[offer.refs[0]],opposite=points[entities[offer.refs[1]].p1];
   const center=add(corner,sub(opposite,corner),.5),radial=sub(corner,center);
   const angle=Math.atan2(radial[1],radial[0])+Math.PI/6;
   return add(center,[Math.cos(angle),Math.sin(angle)],Math.hypot(...radial)+14/this.scale);
  }
  const entity=entities[offer.refs[0]];
  if(offer.kind==="distance"&&entity?.type==="line"){
   const a=points[entity.p1],b=points[entity.p2],d=sub(b,a);
   return add(add(a,d,.5),[-d[1],d[0]],14/Math.max(Math.hypot(...d)*this.scale,1e-9));
  }
  if(offer.kind==="diameter"&&entity?.type==="circle")return add(points[entity.c],[.9,.9],entity.r);
  if(offer.kind==="radius"&&entity?.type==="arc"){
   const center=points[entity.c],a=sub(points[entity.p1],center),b=sub(points[entity.p2],center);
   const start=Math.atan2(a[1],a[0]),end=Math.atan2(b[1],b[0]),mid=start+wrap(end-start)/2;
   return add(center,[Math.cos(mid),Math.sin(mid)],1.3*Math.hypot(...a));
  }
  if(offer.kind==="radius"&&["ellipse","ellipse_arc"].includes(entity?.type)){
   const center=points[entity.c],axis=sub(points[entity.a],center),len=Math.hypot(...axis);
   if(len>1e-8)return add(center,[-axis[1]/len,axis[0]/len],1.15*entity.r);
  }
  const geometry=this.dimensionGeometry({type:offer.kind,refs:offer.refs});
  return (geometry&&this.uv(geometry.label))||this.center;
 }
 positionOffer(){
  const offer=this.offers[0];if(!offer)return;
  const input=$("sk-offer-value"),[x,y]=this.screen(this.offerAnchor(offer));
  input.style.left=Math.max(55,Math.min(this.w-55,x))+"px";
  input.style.top=Math.max(13,Math.min(this.h-13,y))+"px";
 }
 showOffer(){const o=this.offers[0];$("sk-draw-dims").hidden=!o;if(!o)return;$("sk-offer-label").textContent=o.label+", "+this.state.units;const input=$("sk-offer-value");input.value=Number(this.dimensionNumber(o.value,o.kind).toFixed(4));this.positionOffer();input.focus();input.select();}
 async applyOffer(){if(this.busy||!this.offers.length)return;const o=this.offers[0],value=$("sk-offer-value").value.trim();if(!value)return;if(await this.change("sketch_offer_dimension",{kind:o.kind,refs:o.refs,value,pos:this.offerAnchor(o)})){this.offers.shift();this.showOffer();if(!this.offers.length)this.canvas.focus();}}
 clearDrawingPreview(){
  clearTimeout(this.drawingTimer);this.drawingVersion++;this.drawingRequest=null;this.drawingPaths=null;
 }
 drawingPoint(hit,free){
  return {uv:hit.uv,ref:hit.ref,alignments:hit.alignments,relation:hit.relation,inferred_axis:hit.inferredAxis,free};
 }
 trackArcDirection(q){
  if(this.tool!=="arc_center"||this.anchors.length!==2)return;
  const center=this.anchors[0].uv,angle=Math.atan2(q[1]-center[1],q[0]-center[0]);
  this.arcSweep+=wrap(angle-this.arcAngle+Math.PI)-Math.PI;
  this.arcAngle=angle;
 }
 scheduleDrawingPreview(){
  this.clearDrawingPreview();
  if(!this.active||!this.mouse||!this.anchors.length||this.busy)return;
  let op,args;
  if(splines.has(this.tool)){
   const points=this.anchors.map(a=>a.uv);
   if(distance(points.at(-1),this.mouse.uv)>1e-8)points.push(this.mouse.uv);
   op="sketch_spline_preview";args={points,closed:$("sk-spline-closed").checked&&points.length>=3,poles:this.tool==="spline_cp"};
  }else if(!["line_mid","hexagon","arc_center","arc_tan","conic"].includes(this.tool)&&this.anchors.length===constructionCounts[this.tool]-1){
   op="sketch_construction_preview";args={tool:this.tool,points:[...this.anchors,this.drawingPoint(this.mouse,this.drawingFree)],clockwise:this.arcSweep<0};
  }else return;
  this.drawingRequest={version:this.drawingVersion,op,args};
  this.drawingTimer=setTimeout(()=>this.previewDrawing(),45);
 }
 async previewDrawing(){
  const req=this.drawingRequest;
  if(this.drawingFlight||!req||this.busy)return;
  this.drawingFlight=true;this.drawingRequest=null;
  try{
   const result=await this.preview(req.op,req.args);
   if(req.version===this.drawingVersion){this.drawingPaths=result.paths||(result.points?[result.points]:null);this.draw();}
  }catch{}finally{
   this.drawingFlight=false;
   if(this.drawingRequest)this.previewDrawing();
  }
 }
 clearDimensionPreview(){
  clearTimeout(this.dimensionTimer);this.dimensionProbe=null;this.dimensionPreview=null;
 }
 scheduleDimensionPreview(pos){
  clearTimeout(this.dimensionTimer);
  const probe={state:this.state,refs:[...this.dimensionPicks],pos};this.dimensionProbe=probe;
  this.dimensionTimer=setTimeout(()=>this.previewDimension(),55);
 }
 async previewDimension(){
  const probe=this.dimensionProbe;
  if(this.dimensionFlight||!probe||!this.active||!this.dimensionMode||this.busy)return;
  this.dimensionFlight=true;
  try{
   const result=await this.preview("sketch_dimension_probe",{kind:"auto",refs:probe.refs,pos:probe.pos});
   if(probe===this.dimensionProbe&&probe.state===this.state)this.dimensionPreview=result;
  }catch{
   if(probe===this.dimensionProbe)this.dimensionPreview=null;
  }finally{
   this.dimensionFlight=false;
   if(probe===this.dimensionProbe)this.draw();
   else if(this.dimensionProbe)this.previewDimension();
  }
 }
 curves(){const {points,entities}=this.state.draft,out=[];for(const [id,e] of Object.entries(entities)){
  if(e.type==="line"){out.push({id,kind:"line",a:points[e.p1],b:points[e.p2]});}
  else if(e.type==="circle"||e.type==="arc"){
   const c=points[e.c],r=e.type==="circle"?e.r:distance(c,points[e.p1]);
   const curve={id,kind:"circle",c,r};
   if(e.type==="arc"){
    const start=sub(points[e.p1],c),end=sub(points[e.p2],c);
    const a=Math.atan2(start[1],start[0]);
    let b=Math.atan2(end[1],end[0]);
    while(b<=a+1e-9)b+=tau;
    curve.arc=[a,b-a];
   }
   out.push(curve);
  }
 }return out;}
 rememberSnap(hit,curves){
  if(!hit?.ref)return;
  const r=hit.ref;
  if(["point","mid","quadrant","intersection","rect_center"].includes(r.kind)){
   const k=JSON.stringify(r);this.snapSources=this.snapSources.filter(x=>JSON.stringify(x.ref)!==k);this.snapSources.push({uv:hit.uv,ref:r});this.snapSources=this.snapSources.slice(-8);
  }
  const {entities}=this.state.draft;
  const ids=r.kind==="point"?Object.keys(entities).filter(id=>[entities[id].p1,entities[id].p2,entities[id].c].includes(r.id)):r.ids||[r.id];
  for(const id of ids){if(curves.some(c=>c.id===id)){this.wakeEntities=this.wakeEntities.filter(x=>x!==id);this.wakeEntities.push(id);this.wakeEntities=this.wakeEntities.slice(-6);}}
 }
 sourcePosition(src,curves){
  const r=src.ref,{points}=this.state.draft;
  if(r.kind==="point")return points[r.id];
  if(r.kind==="rect_center"){const [a,b]=r.diagonal.map(id=>points[id]);return a&&b?add(a,sub(b,a),.5):null;}
  if(r.kind==="intersection"){const cs=r.ids.map(id=>curves.find(c=>c.id===id));if(cs.some(c=>!c))return null;return intersect(...cs).filter(p=>cs.every(c=>contains(c,p))).sort((a,b)=>distance(a,src.uv)-distance(b,src.uv))[0];}
  const c=curves.find(c=>c.id===r.id);if(!c)return null;
  if(r.kind==="mid")return c.kind==="line"?add(c.a,sub(c.b,c.a),.5):c.arc?add(c.c,[Math.cos(c.arc[0]+c.arc[1]/2),Math.sin(c.arc[0]+c.arc[1]/2)],c.r):null;
  if(r.kind==="quadrant"){const d=r.direction||[1,0];return add(c.c,d,c.r);}
  return null;
 }
 rectangleSizes(a,q,guides,tolerance){
  const {points,entities}=this.state.draft,matches=[];
  const factor=this.tool==="center_rect"?2:1;
  for(const rect of this.state.rectangle_centres||[]){
   const [start,end]=rect.diagonal.map(id=>points[id]);
   const side=entities[rect.ids[0]],v=sub(points[side.p1],points[side.p2]);
   if(Math.min(Math.abs(v[0]),Math.abs(v[1]))>1e-6)continue;
   const center=this.screen(rect.uv);
   if(center[0]<0||center[0]>this.w||center[1]<0||center[1]>this.h)continue;
   const range=distance(this.screen(a),center);
   for(const k of [0,1]){
    if(guides[k?"horizontal":"vertical"]||q[k]===a[k])continue;
    const size=Math.abs(start[k]-end[k]),target=[...q];
    target[k]=a[k]+Math.sign(q[k]-a[k])*size/factor;
    const d=distance(this.screen(q),this.screen(target)),best=matches[k];
    if(d<=tolerance&&(!best||d<best.d||d===best.d&&range<best.range))
     matches[k]={k,size,value:target[k],d,range};
   }
  }
  return matches.filter(Boolean);
 }
 snap(q,shift=false,hover=false){
  if(shift||!$("sk-snap-enabled").checked)return {uv:q};
  const tol=Number($("sk-snap-sensitivity").value),gt=7;
  const cursor=this.screen(q),prev=this.mouse;
  if(prev?.choices&&prev.index&&distance(cursor,prev.cursor)<2)return prev;
  const curves=this.curves(),cands=[];
  const primary=this.primarySnap(q,hover,curves,cands,tol,gt);
  if(!["line","point","circle","rect","center_rect","slot"].includes(this.tool))return primary;
  const a=this.anchors.at(-1)?.uv;
  const extra=virtualSnaps({q,a,base:primary.uv,tool:this.tool,state:this.state,curves,screen:p=>this.screen(p),
   tolerance:gt*tol/9,points:$("sk-snap-points").checked,guides:$("sk-snap-guides").checked,relations:$("sk-snap-relations").checked});
  // Direct picks and acquired relationships win over inferred locations.
  const choices=[];
  const include=hit=>{
   if(hit?.label&&!choices.some(c=>distance(c.uv,hit.uv)<1e-7))choices.push(hit);
  };
  if(primary.ref?.kind==="on")include(extra.find(hit=>hit.icon==="intersection"));
  if(primary.ref||primary.relation||primary.alignments?.length||primary.sizes?.length)include(primary);
  for(const hit of extra){
   // A spacing hint can share the other coordinate with an active axis guide.
   if(primary.guideLines)hit.guideLines=primary.guideLines.filter(p=>
    p[0]===hit.uv[0]&&p[0]===primary.uv[0]||p[1]===hit.uv[1]&&p[1]===primary.uv[1]);
   include(hit);
  }
  include(primary);
  for(const hit of cands.sort((l,r)=>l.d-r.d))include(hit);
  if(choices.length<2)return choices[0]||primary;
  return {...choices[0],choices,index:0,cursor};
 }
 primarySnap(q,hover,curves,cands,tol,gt){
  const {points,entities}=this.state.draft,curveTolerance=7;
  const near=[],models=this.state.model_edges||[];
  const cursor=this.screen(q),screenDistance=p=>distance(cursor,this.screen(p));
  const usePoints=$("sk-snap-points").checked,useGuides=$("sk-snap-guides").checked,useRelations=$("sk-snap-relations").checked;
  const offer=(p,ref,label,rank=1)=>{const d=screenDistance(p);if(d<=tol)cands.push({uv:p,ref,label,rank,d});};
  const acquire=h=>{if(hover)this.rememberSnap(h,curves);return h;};
  let closestPoint;
  for(const [pid,p] of Object.entries(points)){
   const d=screenDistance(p);
   if(d>=8)continue;
   const hit={uv:p,ref:{kind:"point",id:pid},label:pid==="origin"?"Начало координат":"Точка",rank:0,d};
   cands.push(hit);
   if(!closestPoint||d<closestPoint.d)closestPoint=hit;
  }
  for(const c of curves){
   const p=project(c,q);
   if(contains(c,p)){
    const paths=this.state.curves[c.id]||[];
    const d=this.projection?paths.reduce((best,path)=>this.pathHit(cursor,path,best)?.d??best,Math.max(tol,curveTolerance)):screenDistance(p);
    if(d<tol)near.push(c);
    if(d<curveTolerance)cands.push({uv:p,ref:{kind:"on",id:c.id},label:"Точка на кривой",rank:6,d});
   }
   if(!usePoints)continue;
   if(c.kind==="line"){if(!entities[c.id].helper)offer(add(c.a,sub(c.b,c.a),.5),{kind:"mid",id:c.id},"Середина",2);}
   else {
    if(c.arc){const a=c.arc[0]+c.arc[1]/2;offer(add(c.c,[Math.cos(a),Math.sin(a)],c.r),{kind:"mid",id:c.id},"Середина дуги",2);}
    for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]){const p=add(c.c,[x,y],c.r);if(contains(c,p))offer(p,{kind:"quadrant",id:c.id,axis:y?"vertical":"horizontal",direction:[x,y]},"Квадрант",3);}
   }
  }
  for(const [id,paths] of Object.entries(this.state.curves)){
   if(!["ellipse","ellipse_arc"].includes(entities[id].type))continue;
   for(const path of paths){
    const hit=this.pathHit(cursor,path,9);
    if(hit){const a=path[hit.index-1],b=path[hit.index];cands.push({uv:add(a,sub(b,a),hit.t),ref:{kind:"on",id},label:"Точка на эллипсе",rank:6,d:hit.d});}
   }
  }
  if(usePoints){
   for(let i=0;i<near.length;i++)for(let j=i+1;j<near.length;j++)for(const p of intersect(near[i],near[j]))if(contains(near[i],p)&&contains(near[j],p))offer(p,{kind:"intersection",ids:[near[i].id,near[j].id]},"Пересечение",1);
   for(const r of this.state.rectangle_centres||[])offer(r.uv,{kind:"rect_center",diagonal:r.diagonal,ids:r.ids},"Центр прямоугольника",2);
  }
  const exact=closestPoint||cands.filter(c=>c.rank<6).sort((a,b)=>Math.round(a.d/2)-Math.round(b.d/2)||a.rank-b.rank||a.d-b.d)[0];
  const anchor=this.anchors.at(-1),a=anchor?.uv;
  let tang=null;
  if(useRelations&&a&&this.tool==="line"){
   const v=sub(q,a);
   for(const c of curves.filter(c=>c.kind==="circle")){
    const d=distance(a,c.c);if(d<1e-9)continue;
    if(c.arc&&anchor.ref?.kind==="point"&&[entities[c.id].p1,entities[c.id].p2].includes(anchor.ref.id)&&screenDistance(a)>12){
     const rv=sub(a,c.c),u=[-rv[1]/d,rv[0]/d],p=add(a,u,dot(v,u)),dist=screenDistance(p);
     if(dist<=gt&&Math.abs(cross(v,u))/Math.max(Math.hypot(...v),1e-12)<.05&&(!tang||dist<tang.d))tang={uv:p,relation:{kind:"tangent",id:c.id},label:"Касательная",d:dist,guide:a};
    }
    if(d<=c.r*1.001)continue;
    const base=Math.atan2(a[1]-c.c[1],a[0]-c.c[0]),ang=Math.acos(c.r/d);
    for(const sign of [-1,1]){const t=base+sign*ang,p=add(c.c,[Math.cos(t),Math.sin(t)],c.r),dist=screenDistance(p);
     if(contains(c,p)&&dist<=18&&(!tang||dist<tang.d))tang={uv:p,ref:{kind:"on",id:c.id},relation:{kind:"tangent",id:c.id},label:"Касание",d:dist,guide:a};}
   }
  }
  if(tang)cands.push(tang);
  if(exact&&!(exact.ref.kind==="quadrant"&&tang&&tang.d<exact.d))return acquire(exact);
  const modelPoint=this.modelPointHit(cursor);
  if(modelPoint)return modelPoint;
  if(tang)return tang;
  if(useGuides)for(const {guide} of this.state.rectangle_centres||[]){
   if(!guide)continue;
   const line={kind:"line",a:points[guide[0]],b:points[guide[1]],ref:{kind:"rect_diagonal",diagonal:guide}};
   const p=project(line,q),d=screenDistance(p);
   if(d<tol)near.push(line);
   if(d<curveTolerance)cands.push({uv:p,ref:line.ref,label:"Диагональ",rank:6,d});
  }
  const on=cands.filter(c=>c.rank===6).sort((a,b)=>a.d-b.d)[0];
  if(hover&&on)this.rememberSnap(on,curves);
  let edge;
  for(const m of models){
   const hit=this.pathHit(cursor,m.path,edge?.d??gt);
   if(hit){const a=m.path[hit.index-1],b=m.path[hit.index];edge={uv:add(a,sub(b,a),hit.t),ref:{kind:"model_edge",id:m.id},label:"Ребро модели",d:hit.d};}
  }
  const guides={},rectangle=a&&(this.tool==="rect"||this.tool==="center_rect");
  let suggestion;
  if(useGuides){
   const origin=this.screen([0,0]);
   const h=sub(this.screen([1,0]),origin),v=sub(this.screen([0,1]),origin);
   const hLen=Math.hypot(...h),vLen=Math.hypot(...v);
   const sources=this.snapSources.map(src=>({src,uv:this.sourcePosition(src,curves)})).filter(s=>s.uv);
   if(a&&(["line","slot"].includes(this.tool)||this.anchors.length===1&&["line_mid","rect3"].includes(this.tool)))sources.unshift({src:null,uv:a});
   for(const {src,uv} of sources){
    const delta=sub(cursor,this.screen(uv));
    if(Math.hypot(...delta)<=12)continue;
    const dh=Math.abs(cross(h,delta))/hLen,dv=Math.abs(cross(v,delta))/vLen;
    const axis=dh<=dv?"horizontal":"vertical",k=axis==="horizontal"?1:0,d=Math.min(dh,dv);
    if(d<=gt*tol/9&&(!guides[axis]||guides[axis].src&&d<guides[axis].d))guides[axis]={src,uv,k,d};
   }
   // A second guide can complete an axis-aligned line without first visiting its source.
   if(usePoints&&!on&&!edge&&(this.tool==="point"||this.tool==="line"&&a||rectangle)){
    const locked=Object.values(guides).find(g=>g.uv===a);
    // Only explicitly acquired sources add a persistent alignment to the sketch.
    const auto={};
    const consider=(uv,onlyAxis)=>{
     const pos=this.screen(uv),delta=sub(cursor,pos),range=Math.hypot(...delta);
     if(range<=12||pos[0]<0||pos[1]<0||pos[0]>this.w||pos[1]>this.h)return;
     for(const k of [0,1]){
      if(k===locked?.k||onlyAxis!==undefined&&onlyAxis!==k)continue;
      const axis=k?"horizontal":"vertical";
      if(guides[axis])continue;
      const d=Math.abs(k?cross(h,delta)/hLen:cross(v,delta)/vLen);
      if(!Number.isFinite(d)||d>tol*(locked?2.5:1))continue;
      const best=auto[axis];
      if(!best||d<best.d||d===best.d&&range<best.range)
       auto[axis]={uv,k,d,range};
     }
    };
    for(const [id,uv] of Object.entries(points))if(id!=="origin"&&id!==anchor?.ref?.id)consider(uv);
    for(const c of curves)if(c.kind==="circle"){
     if(entities[c.id].c==="origin")consider(c.c);
     for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const p=add(c.c,[dx,dy],c.r);
      if(contains(c,p))consider(p,dy?1:0);
     }
    }
    for(const [axis,g] of Object.entries(auto)){
     if(g.d<=gt*tol/9)guides[axis]=g;
     else if(locked){
      const target=[...q];target[locked.k]=locked.uv[locked.k];target[g.k]=g.uv[g.k];
      suggestion={target,source:g.uv};
     }
    }
   }
  }
  const gs=Object.entries(guides),guided=[...q],alignments=[],guideLines=[];
  for(const [axis,g] of gs){guided[g.k]=g.uv[g.k];guideLines.push(g.uv);if(g.src&&(!a||distance(g.uv,a)>1e-9))alignments.push({axis,source:{...g.src,uv:g.uv}});}
  const inferredAxis=gs.find(([,g])=>g.uv===a)?.[0];
  // A guide intersecting an actual finite edge must snap to both, not approximate the crossing.
  if(gs.length===1){
   const [axis,g]=gs[0],line={kind:"line",a:guided,b:add(guided,axis==="horizontal"?[1,0]:[0,1])},hits=[];
   for(const c of [...near,...models.filter(m=>m.kind)]){
    for(const p of intersect(line,c)){
     const d=screenDistance(p);
     if(contains(c,p)&&d<=12)hits.push({uv:p,ref:c.ref||{kind:models.includes(c)?"model_edge":"on",id:c.id},label:"Пересечение с направляющей",d,alignments,guideLines,inferredAxis});
    }
   }
   if(hits.length){cands.push(...hits);return hits.sort((a,b)=>a.d-b.d)[0];}
  }
  const sizes=rectangle&&useRelations&&!on&&!edge?this.rectangleSizes(a,q,guides,gt*tol/9):[];
  if(gs.length||sizes.length){
   const labels=gs.map(([k])=>k==="horizontal"?"Горизонталь":"Вертикаль");
   for(const {k,value} of sizes){guided[k]=value;labels.push(k?"Равная высота":"Равная ширина");}
   return {uv:guided,label:labels.join(" + "),alignments,guideLines,inferredAxis,suggestion,sizes};
  }
  if(on)return acquire(on);
  if(useRelations&&a){
   const v=sub(q,a),L=Math.hypot(...v),opts=[];
   if(L>1e-9)for(const id of this.wakeEntities){
    const c=curves.find(x=>x.id===id);if(!c)continue;
    if(this.tool==="line"&&c.kind==="line"){
     const d=sub(c.b,c.a),len=Math.hypot(...d);if(len<1e-9)continue;
     const u=d.map(x=>x/len);
     for(const [kind,w,label] of [["parallel",u,"Параллельно"],["perpendicular",[-u[1],u[0]],"Перпендикулярно"]]){
      const p=add(a,w,dot(v,w)),dist=screenDistance(p);if(dist<=gt&&distance(p,a)>1e-9)opts.push({uv:p,relation:{kind,id},label,d:dist,guide:a});}
     const p=add(a,v,len/L),dist=screenDistance(p);if(dist<=gt)opts.push({uv:p,relation:{kind:"equal",id},label:"Равная длина",d:dist,guide:a});
    }
    if(this.tool==="circle"&&c.kind==="circle"){const p=add(a,v,c.r/L),dist=screenDistance(p);if(dist<=gt)opts.push({uv:p,relation:{kind:"equal",id},label:"Равный радиус",d:dist,guide:a});}
   }
   if(opts.length){cands.push(...opts);return opts.sort((a,b)=>a.d-b.d)[0];}
  }
  return edge||{uv:q};
 }

 // Keep point and curve hit tolerances in screen pixels when the sketch is tilted.
 pickPoint(q){
  const cursor=this.screen(q);
  let best,nearest=8;
  for(const [id,point] of Object.entries(this.state.draft.points)){
   const dist=distance(cursor,this.screen(point));
   if(dist<nearest){best=id;nearest=dist;}
  }
  return best;
 }
 modelPointHit(cursor){
  let best,nearest=10;
  for(const item of this.state.model_edges||[]){
   for(const [index,p] of item.points.entries()){
    const d=distance(cursor,this.screen(p.uv));
    if(d<nearest){best={uv:p.uv,ref:{kind:"model_point",id:item.id,index},label:p.label};nearest=d;}
   }
  }
  return best;
 }
 pathHit(cursor,path,limit){
  if(path.length<2)return;
  let a=this.screen(path[0]),hit;
  for(let i=1;i<path.length;i++){
   const b=this.screen(path[i]),segment=sub(b,a);
   const t=Math.max(0,Math.min(1,dot(sub(cursor,a),segment)/Math.max(dot(segment,segment),1e-12)));
   const d=distance(cursor,add(a,segment,t));
   if(d<limit){hit={index:i,t,d};limit=d;}
   a=b;
  }
  return hit;
 }
 pick(q,filter=()=>true){
  const cursor=this.screen(q),{entities,points}=this.state.draft;
  let best,nearest=7;
  for(const [id,paths] of Object.entries(this.state.curves)){
   if(!filter(entities[id]))continue;
   const box=this.state.text_boxes?.[id];
   if(box&&box.slice(0,-1).every((p,i)=>cross(sub(box[i+1],p),sub(q,p))>=-1e-8)){
    // The desktop treats a hit inside a text box as two pixels away.
    if(nearest>2){best=id;nearest=2;}
    continue;
   }
   for(const path of paths){
    const hit=this.pathHit(cursor,path,nearest);
    if(hit){best=id;nearest=hit.d;}
   }
  }
  for(const [id,entity] of Object.entries(entities)){
   if(entity.type!=="point"||!filter(entity))continue;
   const dist=distance(cursor,this.screen(points[entity.p]));
   if(dist<nearest){best=id;nearest=dist;}
  }
  return best;
 }
 dimensionHit(q,event){
  if(this.dimensionPicks.length>=2){this.pickModel(null);return;}
  const id=this.pickPoint(q)||this.pick(q,e=>!e.model_snap);
  if(id){this.pickModel(null);return id;}
  const point=this.modelPointHit(this.screen(q));
  if(point){this.pickModel(null);return point.ref;}
  const edge=this.pickModel(event);
  if(edge)return {...edge,uv:q,pixels:(this.projection||[1,0,0,-1]).map(v=>v*this.scale)};
 }
 down(e,released=false){
  if(!this.active||this.pendingPointer)return;
  const p=this.eventPos(e);
  if((this.dimensionMode||this.usesModelGeometry())&&(e.button===1||e.button===2))this.pickModel(null);
  if(e.button===2&&!e.ctrlKey){
   this.orbitDrag=p;this.canvas.setPointerCapture(e.pointerId);e.preventDefault();return;
  }
  if(e.button===1||e.button===2){this.pan={p,center:[...this.center]};this.canvas.setPointerCapture(e.pointerId);e.preventDefault();return;}
  if(e.button!==0||this.busy)return;
  if(this.opSession){
   if(this.opSession.inline){
    e.preventDefault();
    // Process the next gesture against the sketch returned by the worker.
    const pending={down:e,move:null,up:null};
    this.pendingPointer=pending;
    this.canvas.setPointerCapture(e.pointerId);
    this.confirmOperation(false,ok=>{
     if(this.pendingPointer!==pending)return;
     this.pendingPointer=null;
     if(!ok)return;
     this.down(pending.down,!!pending.up);
     if(pending.move)this.move(pending.move);
     if(pending.up)this.up(pending.up);
    });
   }
   return;
  }
  if(this.pendingPolygon){this.acceptPolygon();return;}
  if(this.usesModelGeometry()){
   const cut=this.tool==="use_intersect";
   const ref=this.pickModel(e,cut);
   if(ref)this.change(cut?"sketch_use_intersect":"sketch_use_edge",{ref,construction:$("construction").checked});
   return;
  }
  this.clearOffers();const q=this.uv(p);
  if(!q)return;
  if(this.constraintTool){const id=this.pickPoint(q)||this.pick(q);if(id){if(this.selection.has(id))this.selection.delete(id);else this.selection.add(id);this.updateInfo();this.draw();if(this.constraintReady(this.constraintTool,[...this.selection]))this.applyConstraint(this.constraintTool);}return;}
  if(this.dimensionMode){
   const hit=this.dimensionHit(q,e),picks=this.dimensionPicks;
   if(hit&&!picks.includes(hit)&&picks.length<2){
    this.clearDimensionPreview();
    if(typeof hit==="string"){
     picks.push(hit);this.selection.add(hit);this.updateInfo();this.draw();
    }else this.change("sketch_dimension_ref",{ref:hit}).then(ok=>{
     if(!ok||this.dimensionPicks!==picks)return;
     const id=this.state.dimension_ref;
     if(!picks.includes(id))picks.push(id);
     this.selection=new Set(picks);this.updateInfo();this.draw();
     if(picks.length===2){this.pickModel(null);this.scheduleDimensionPreview(q);}
    });
    return;
   }
   if(picks.length){
    this.dimensionPicks=[];this.selection.clear();this.clearDimensionPreview();
    this.change("sketch_constraint",{kind:"auto",refs:picks,pos:q}).then(ok=>{if(ok)this.editDimension(this.state.draft.constraints.at(-1).id);});
   }
   return;
  }
  if(this.tool==="select"){
   const pid=this.pickPoint(q),id=pid||this.pick(q),additive=e.shiftKey||e.ctrlKey;
   if(!id){if(!additive)this.selection.clear();this.boxDrag={start:p,end:p,moved:false};}
   else{
    const toggle=this.selection.has(id);
    this.selection.add(id);
    this.drag={id,start:p,startUV:q,uv:q,moved:false,toggle};
   }
   if(!released)this.canvas.setPointerCapture(e.pointerId);
   this.updateInfo();this.draw();return;
  }
  if(editTools.has(this.tool)){this.opClick(q,e);if(this.opSession)e.preventDefault();return;}
  if(this.modifying()){const id=this.modTarget(q);if(id)this.change("sketch_modify",{tool:this.tool,id,uv:q});return;}
  if(dragDrawTools.has(this.tool)&&!this.anchors.length){
   this.drawPress={id:e.pointerId,start:p,tool:this.tool};
   if(!released)this.canvas.setPointerCapture(e.pointerId);
  }
  this.drawAt(q,e);
 }
 drawAt(q,e){
  const hit=this.snap(q,e.shiftKey),tool=this.tool;
  this.snapSources=[];this.mouse=null;
  if(tool==="text"){
   e.preventDefault();
   this.startText(this.drawingPoint(hit,e.shiftKey||!$("sk-snap-enabled").checked));
   return;
  }
  if(tool==="arc_tan"&&!this.anchors.length){
   const id=hit.ref?.kind==="point"?hit.ref.id:null;
   if(id===null||!Object.hasOwn(this.state.tangent_directions,id)){this.status("Выберите конец существующей кривой");return;}
  }
  if(!this.anchors.length&&["arc_tan","ellipse_arc"].includes(tool))this.clearError();
  if(this.anchors.length===1&&["line_mid","arc_tan","rect3","ellipse_arc","hexagon"].includes(tool)&&distance(hit.uv,this.anchors[0].uv)<1e-8)return;
  if(tool==="rect3"&&this.anchors.length===2){
   const [start,end]=this.anchors;
   const side=sub(end.uv,start.uv);
   if(Math.abs(cross(side,sub(hit.uv,end.uv)))<1e-8*Math.hypot(...side))return;
  }
  if(splines.has(tool)&&this.anchors.length){
   const cursor=this.eventPos(e);
   if(this.anchors.length>=3&&distance(cursor,this.screen(this.anchors[0].uv))<9){this.finishSpline(true);return;}
   if(this.anchors.length>=2&&distance(cursor,this.screen(this.anchors.at(-1).uv))<4){this.finishSpline();return;}
   if(distance(this.anchors.at(-1).uv,hit.uv)<1e-8){this.status("Соседние точки сплайна совпадают");return;}
  }
  const free=e.shiftKey||!$("sk-snap-enabled").checked;
  this.trackArcDirection(hit.uv);
  this.anchors.push(this.drawingPoint(hit,free));
  if(tool==="arc_center"&&this.anchors.length===2){
   const d=sub(this.anchors[1].uv,this.anchors[0].uv);this.arcAngle=Math.atan2(d[1],d[0]);this.arcSweep=0;
  }
  if(splines.has(tool)){this.scheduleDrawingPreview();this.draw();return;}
  const count=constructionCounts[tool]||(tool==="point"?1:["arc","ellipse"].includes(tool)?3:2);
  if(this.anchors.length===count){
   const points=this.anchors,construction=$("construction").checked;
   this.anchors=[];this.clearDrawingPreview();
   if(tool==="conic"){
    if(distance(points[0].uv,points[1].uv)<1e-7){
     this.mouse=null;this.status("Концы конической кривой совпадают");this.draw();return;
    }
    e.preventDefault();this.startConic({points,construction},hit.uv);
   }
   else if(polygons.has(tool)){e.preventDefault();this.startPolygon({tool,points,construction});}
   else this.change("sketch_draw",{tool,points,construction,clockwise:this.arcSweep<0});
  }else this.draw();
 }
 dragArgs(d){return {id:d.id,start:d.startUV,uv:d.uv};}
 async previewDrag(){
  if(this.dragFlight||!this.dragQueued||!this.drag?.moved||this.busy)return;
  const d=this.drag,args=this.dragArgs(d);this.dragQueued=false;this.dragFlight=true;
  try{
   const r=await this.preview("sketch_drag_preview",args);
   if(this.drag===d&&d.uv===args.uv&&this.active){this.dragView=r;this.canvas.dataset.dragPreview=String(Number(this.canvas.dataset.dragPreview||0)+1);this.draw();}
  }catch{}finally{this.dragFlight=false;if(this.dragQueued)this.previewDrag();}
 }
 boxPick(d){
  const r=[Math.min(d.start[0],d.end[0]),Math.min(d.start[1],d.end[1]),Math.max(d.start[0],d.end[0]),Math.max(d.start[1],d.end[1])],crossing=d.end[0]<d.start[0];
  const inside=p=>p[0]>=r[0]&&p[0]<=r[2]&&p[1]>=r[1]&&p[1]<=r[3],used=new Set();
  for(const [id,e] of Object.entries(this.state.draft.entities)){
   if(e.type==="point")continue;
   for(const p of [e.p1,e.p2,e.c,e.a,...(e.pts||[])])if(p)used.add(p);
   const paths=(this.state.curves[id]||[]).map(path=>path.map(p=>this.screen(p)));
   if(!paths.some(p=>p.length>=2))continue;
   const yes=crossing?paths.some(path=>path.some((p,i)=>inside(p)||(i>0&&segmentInBox(path[i-1],p,r)))):paths.every(path=>path.every(inside));
   if(yes)this.selection.add(id);
  }
  for(const [id,p] of Object.entries(this.state.draft.points))if(!used.has(id)&&inside(this.screen(p)))this.selection.add(id);
 }
 move(e){
  if(this.pendingPointer?.down.pointerId===e.pointerId){if(!this.pendingPointer.up)this.pendingPointer.move=e;return;}
  if(!this.active)return;const p=this.eventPos(e);
  if(this.orbitDrag){
   const last=this.orbitDrag;this.orbitDrag=p;this.orbit(p[0]-last[0],p[1]-last[1]);return;
  }
  if(this.pan){
   const delta=this.uv([this.w/2+this.pan.p[0]-p[0],this.h/2+this.pan.p[1]-p[1]]);
   if(delta){this.center=add(this.pan.center,sub(delta,this.center));this.viewChanged();this.draw();}
   return;
  }
  if(this.boxDrag){
   const d=this.boxDrag;
   if(d.moved||Math.abs(p[0]-d.start[0])+Math.abs(p[1]-d.start[1])>3){
    d.moved=true;d.end=p;this.draw();
   }
   return;
  }
  if(this.drag){
   const q=this.uv(p);if(!q)return;
   const d=this.drag;d.moved ||= distance(p,d.start)>4;d.uv=q;
   if(d.moved&&d.id!=="origin"){this.dragQueued=true;this.previewDrag();}
   this.draw();return;
  }
  if(this.usesModelGeometry()){
   this.pickModel(e,this.tool==="use_intersect");
   return;
  }
  const q=this.uv(p);
  if(!q||this.opSession){if(this.dimensionMode)this.pickModel(null);return;}
  if(this.dimensionMode){
   if(this.dimensionPicks.length)this.scheduleDimensionPreview(q);
   const hit=this.dimensionHit(q,e);this.mouse={uv:q,ref:typeof hit==="string"?{id:hit}:hit};
  }else if(this.tool==="select"){
   this.mouse={uv:q,ref:{id:this.pickPoint(q)||this.pick(q)}};
  }else if(this.tool==="offset"){
   this.mouse={uv:q,ref:{id:this.curveTarget(q)}};
  }else if(editTools.has(this.tool)&&this.tool!=="slot"){
   this.mouse={uv:q,ref:{id:["sk_fillet","sk_chamfer"].includes(this.tool)?this.pickPoint(q):this.pick(q,x=>!x.helper)||this.pickPoint(q)}};
  }else if(this.modifying()){
   this.mouse={uv:q,ref:{id:this.modTarget(q)}};
  }else{
   this.mouse=this.snap(q,e.shiftKey,true);
   this.drawingFree=e.shiftKey||!$("sk-snap-enabled").checked;
   this.trackArcDirection(this.mouse.uv);
   if(splines.has(this.tool)||this.tool in constructionCounts)this.scheduleDrawingPreview();
  }
  this.draw();
 }
 up(e){
  if(this.pendingPointer?.down.pointerId===e.pointerId){this.pendingPointer.up??=e;return;}
  if(this.orbitDrag){this.orbitDrag=null;return;}
  this.pan=null;
  if(this.drawPress?.id===e.pointerId&&e.button===0){
   const {start,tool}=this.drawPress;this.drawPress=null;
   const p=this.eventPos(e);
   if(!this.busy&&tool===this.tool&&this.anchors.length===1&&Math.abs(p[0]-start[0])+Math.abs(p[1]-start[1])>3){
    const q=this.uv(p);
    if(q)this.drawAt(q,e);
   }
   return;
  }
  if(this.boxDrag){
   const d=this.boxDrag;this.boxDrag=null;
   if(d.moved){
    if(!e.shiftKey&&!e.ctrlKey)this.selection.clear();
    this.boxPick(d);
   }
   this.updateInfo();this.draw();return;
  }
  if(!this.drag)return;
  const d=this.drag;this.drag=null;this.dragQueued=false;this.dragView=null;
  if(d.moved&&d.id!=="origin"){
   const q=this.uv(this.eventPos(e));
   if(q){d.uv=q;this.change("sketch_drag",this.dragArgs(d));return;}
  }
  if(!d.moved&&d.toggle)this.selection.delete(d.id);
  this.updateInfo();this.draw();
 }

 wheel(e){e.preventDefault();const p=this.eventPos(e),before=this.uv(p);this.scale=Math.max(.02,Math.min(10000,this.scale*Math.exp(-e.deltaY*.0015)));const after=this.uv(p);if(before&&after)this.center=add(this.center,sub(before,after));this.viewChanged();this.draw();}
 closeVariableCompletion(){this.varPopup?.remove();this.varPopup=null;this.varInput=null;this.varIndex=-1;}
 variableToken(input){
  const at=input.selectionStart??input.value.length,before=input.value.slice(0,at);
  const explicit=before.match(/#([A-Za-z0-9_]*)$/);
  if(explicit)return {start:at-explicit[0].length,end:at,name:explicit[1]};
  const bare=before.match(/(?<![A-Za-z0-9_#.])([A-Za-z_][A-Za-z0-9_]*)$/);
  if(bare&&!/[0-9.)]\s*$/.test(before.slice(0,at-bare[0].length)))return {start:at-bare[0].length,end:at,name:bare[1]};
  return null;
 }
 insertVariable(input,name){
  const token=this.variableToken(input);if(!token)return;
  input.setRangeText("#"+name,token.start,token.end,"end");this.closeVariableCompletion();input.focus();if(input.dataset.opField)this.queueOperation();
 }
 updateVariableCompletion(input){
  this.closeVariableCompletion();if(!this.active||this.busy)return;
  const token=this.variableToken(input);if(!token)return;
  const vars=this.state.variables||{},kinds=this.state.variable_kinds||{};
  const names=Object.keys(vars).filter(n=>n.toLowerCase().startsWith(token.name.toLowerCase())).sort((a,b)=>a.localeCompare(b));
  if(!names.length)return;
  const pop=document.createElement("div");pop.className="variable-completion";pop.setAttribute("role","listbox");pop.id="variable-completion";
  for(const name of names){
   const b=document.createElement("button");b.type="button";b.setAttribute("role","option");b.dataset.variableName=name;
   const kind=kinds[name],unit=kind==="length"?" "+this.state.units:kind==="angle"?"°":"";
   const val=kind==="length"?this.dimensionNumber(vars[name]):typeof vars[name]==="number"?Number(vars[name].toFixed(6)):JSON.stringify(vars[name]);
   b.textContent="#"+name+" = "+val+unit;b.addEventListener("pointerdown",e=>e.preventDefault());b.onclick=()=>this.insertVariable(input,name);pop.append(b);
  }
  (input.closest("dialog:modal")||document.body).append(pop);
  const r=input.getBoundingClientRect(),w=Math.max(220,r.width);
  pop.style.width=Math.min(w,window.innerWidth-12)+"px";pop.style.left=Math.max(6,Math.min(r.left,window.innerWidth-w-6))+"px";
  const below=window.innerHeight-r.bottom;
  if(below>=Math.min(pop.scrollHeight,180)||r.top<below)pop.style.top=r.bottom+"px";else pop.style.bottom=(window.innerHeight-r.top)+"px";
  this.varPopup=pop;this.varInput=input;this.varIndex=-1;
 }
 attachVariableCompletion(input){
  input.addEventListener("input",()=>this.updateVariableCompletion(input));
  input.addEventListener("blur",()=>{if(this.varInput===input)this.closeVariableCompletion();});
  input.addEventListener("keydown",e=>{
   if(this.varInput!==input||!this.varPopup)return;
   const choices=[...this.varPopup.children];
   if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    e.preventDefault();e.stopImmediatePropagation();this.varIndex=this.varIndex<0?(e.key==="ArrowDown"?0:choices.length-1):(this.varIndex+(e.key==="ArrowDown"?1:choices.length-1))%choices.length;
    choices.forEach((b,i)=>{b.classList.toggle("active",i===this.varIndex);b.setAttribute("aria-selected",String(i===this.varIndex));});choices[this.varIndex].scrollIntoView({block:"nearest"});
   }else if((e.key==="Enter"||e.key==="Tab")&&this.varIndex>=0){
    e.preventDefault();e.stopImmediatePropagation();this.insertVariable(input,choices[this.varIndex].dataset.variableName);
   }else if(e.key==="Escape"){
    e.preventDefault();e.stopImmediatePropagation();this.closeVariableCompletion();
   }
  },true);
 }
 async prepareVariable(op,args){
  if(!["sketch_constraint","sketch_dimension","sketch_offer_dimension"].includes(op)||typeof args.value!=="string")return true;
  const names=[...new Set([...args.value.matchAll(/#([A-Za-z_][A-Za-z0-9_]*)/g)].map(m=>m[1]))],missing=names.filter(n=>!Object.hasOwn(this.state.variables||{},n));
  if(!missing.length)return true;
  if(missing.length!==1){this.status("Создавайте по одной неизвестной переменной за раз: "+missing.map(n=>"#"+n).join(", "));return false;}
  const name=missing[0];
  let current,kind=args.kind;
  if(op==="sketch_dimension"){const c=this.state.draft.constraints.find(c=>c.id===args.id);current=c?.value;kind=c?.type;}
  else if(op==="sketch_offer_dimension"){current=this.offers[0]?.value;}
  if(current===undefined){
   this.busy=true;
   try{const probe=await this.preview("sketch_dimension_probe",{kind:args.kind,refs:args.refs,pos:args.pos});current=probe.value;kind=probe.kind;}
   catch(e){this.status(String(e));return false;}finally{this.busy=false;}
  }
  this.closeVariableCompletion();
  const value=window.prompt("Создать #"+name+" перед эскизом? Значение ("+(kind==="angle"?"градусы":this.state.units)+"):",String(this.dimensionNumber(current,kind)));
  if(value===null||!value.trim())return false;
  args.new_variable={name,expr:value.trim()};
  return true;
 }
 async change(op,args={}){if(!this.active||this.busy)return false;if(this.opSession)this.cancelOperation(false);if(!await this.prepareVariable(op,args))return false;if(!this.active||this.busy)return false;this.closeVariableCompletion();if(op!=="sketch_offer_dimension")this.clearOffers();if(op==="sketch_undo"||op==="sketch_redo"){this.dimensionPicks=[];this.snapSources=[];this.wakeEntities=[];this.anchors=[];this.clearDrawingPreview();}this.busy=true;this.clearDimensionPreview();this.updateInfo();let ok=false;try{this.state=await this.send(op,args);$("sk-info").dataset.revision=String(Number($("sk-info").dataset.revision||0)+1);this.dimEditing=null;if(op!=="sketch_drag")this.selection.clear();this.mouse=null;
  if(op==="sketch_draw"&&args.tool==="line"&&this.state.chain_end){const id=this.state.chain_end;this.anchors=[{uv:this.state.draft.points[id],ref:{kind:"point",id}}];}
  if(op==="sketch_offer_dimension"&&this.anchors[0]?.ref?.kind==="point"){const p=this.state.draft.points[this.anchors[0].ref.id];if(p)this.anchors[0].uv=p;}
  if(op==="sketch_draw"&&this.state.offers?.length){
   const rectangle=["rect","center_rect","rect3"].includes(args.tool)?
    {edges:this.state.offers.map(o=>o.refs[0]),oriented:args.tool==="rect3"}:null;
   this.offers=this.state.offers.map(o=>({...o,rectangle,tool:args.tool}));this.showOffer();
  }
  ok=true;}catch(e){this.status(String(e));}finally{this.busy=false;this.updateInfo();this.draw();}return ok;}
 setConstraintTool(kind){this.constraintTool=kind;$("sk-constraint-help").hidden=!kind;$("sk-constraint-help").textContent=kind?constraintHints[kind]+" · Esc — выход":"";for(const b of document.querySelectorAll("[data-constraint]"))b.classList.toggle("active",b.dataset.constraint===kind);}
 constraintReady(kind,refs){const typ=id=>id in this.state.draft.points?"point":this.state.draft.entities[id]?.type,t=refs.map(typ),c=x=>["circle","arc"].includes(x),n=x=>["circle","arc","ellipse","ellipse_arc"].includes(x);
  if(kind==="fix")return refs.length>0;
  if(["horizontal","vertical"].includes(kind))return (t.length>0&&t.every(x=>x==="line"))||(t.length===2&&t.every(x=>x==="point"));
  if(kind==="symmetric")return t.length===3&&t.includes("line")&&(t.filter(x=>x==="point").length===2||t.filter(c).length===2||t.every(x=>x==="line"));
  if(t.length!==2)return false;const [a,b]=t,p=t.includes("point"),l=t.includes("line");
  return ({coincident:(p&&(t.every(x=>x==="point")||l||t.some(n)))||t.every(c),point_on:p&&(l||t.some(n)),midpoint:p&&(l||t.includes("arc")),parallel:t.every(x=>x==="line"),perpendicular:t.every(x=>x==="line")||(l&&t.some(n)),normal:l&&t.some(n),tangent:(l&&t.some(c))||t.every(c),equal:t.every(x=>x==="line")||t.every(c),concentric:t.every(x=>x==="point"||c(x))})[kind]||false;}
 async applyConstraint(kind){const refs=[...this.selection];await this.change("sketch_constraint",{kind,refs});}
 constraint(kind){if(this.busy)return;const refs=[...this.selection];if(kind in constraintHints){
  const {points,entities}=this.state.draft;
  this.setTool("select");this.selection=new Set(refs.filter(id=>id in points||id in entities));
  if(this.constraintReady(kind,[...this.selection])){this.applyConstraint(kind);return;}
  this.setConstraintTool(kind);this.canvas.focus();this.updateInfo();this.draw();return;}
  if(!refs.length){this.status("Выберите геометрию (Shift — несколько объектов)");return;}
  const args={kind,refs};if(["distance","hdistance","vdistance","radius","diameter","angle"].includes(kind)){const v=$("sk-value").value.trim();if(!v){this.status("Укажите размер или выражение");return;}args.value=v;}this.change("sketch_constraint",args);
 }

 remove(){if(this.selection.size)this.change("sketch_delete",{ids:[...this.selection]});}
 async end(op,onFinish){if(this.busy)return;if(this.opSession){if(op==="sketch_finish"){if(this.opSession.inline)this.confirmOperation(false,ok=>{if(ok)this.end(op,onFinish);});else this.status("Подтвердите или отмените текущую операцию");return;}this.cancelOperation(false);}if(op==="sketch_finish"&&splines.has(this.tool)&&this.anchors.length){this.status("Завершите сплайн или отмените построение (Esc)");return;}this.busy=true;try{const result=await this.send(op),sketchView={frame:this.state.frame,center:this.center,scale:this.scale};this.hide();this.finish(result,sketchView);onFinish?.(result);}catch(e){this.status(String(e));}finally{this.busy=false;this.updateInfo();}}
 updateInfo(){if(!this.active)return;const s=this.state;$("sk-value-label").textContent="Размер, "+s.units;const pending=$("sk-pending-variables");pending.hidden=!(s.pending_variables||[]).length;pending.replaceChildren(...(s.pending_variables||[]).map(v=>{const line=document.createElement("div");line.textContent="#"+v.name+" = "+this.dimensionNumber(s.variables[v.name],v.mtype==="fixed_angle"?"angle":"distance")+(v.mtype==="fixed_angle"?"°":" "+s.units);return line;}));$("sk-info").textContent=Object.keys(s.draft.entities).length+" объектов · степеней свободы: "+(s.dof??"—")+" · выбрано: "+this.selection.size;
  $("sk-constraints").replaceChildren(...s.draft.constraints.map(c=>{const div=document.createElement("div");div.className="constraint-row"+(s.bad.includes(c.id)?" bad":"");const label=document.createElement("span");label.textContent=(constraintGlyphs[c.type]?constraintGlyphs[c.type]+" ":"")+c.type+" · "+c.refs.join(", ");label.title=constraintHints[c.type]||c.type;div.dataset.constraintType=c.type;div.dataset.constraintId=c.id;div.onmouseenter=()=>{this.constraintHover=c.refs;this.draw();};div.onmouseleave=()=>{this.constraintHover=null;this.draw();};div.append(label);if(typeof c.value==="number"&&["distance","hdistance","vdistance","radius","diameter","angle"].includes(c.type)){const input=document.createElement("input");input.type="text";input.value=c.expr||String(this.dimensionNumber(c.value,c.type));input.title="Изменить размер";input.disabled=this.busy;this.attachVariableCompletion(input);input.onchange=()=>{if(input.checkValidity())this.change("sketch_dimension",{id:c.id,value:input.value});};input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();input.blur();}});div.append(input);}const del=document.createElement("button");del.textContent="×";del.title="Удалить ограничение";del.disabled=this.busy;del.onclick=()=>this.change("sketch_delete",{ids:[c.id]});div.append(del);return div;}));$("sk-undo").disabled=this.busy||!s.undo;$("sk-redo").disabled=this.busy||!s.redo;$("sk-finish").disabled=this.busy;$("sk-cancel").disabled=this.busy;
  $("sk-finish-toolbar").disabled=this.busy;
  for(const b of document.querySelectorAll("[data-sketch-feature]"))b.disabled=this.busy;
 }
 dimensionGeometry(c){
  const points=c.geometry?{...this.state.draft.points,...c.geometry.points}:this.state.draft.points;
  const entities=c.geometry?{...this.state.draft.entities,...c.geometry.entities}:this.state.draft.entities;
  const refs=c.refs||[],e=entities[refs[0]],kind=c.type;
  if(["distance","hdistance","vdistance"].includes(kind)){
   let p,q;if(refs.length===2){p=points[refs[0]];q=points[refs[1]];if(p&&!q&&entities[refs[1]]?.type==="line"){const l=entities[refs[1]],a=points[l.p1],d=sub(points[l.p2],a);q=add(a,d,dot(sub(p,a),d)/Math.max(dot(d,d),1e-20));}}else if(e?.type==="line"){p=points[e.p1];q=points[e.p2];}
   if(!p||!q)return null;
   const a=this.screen(p),b=this.screen(q),d=sub(b,a),len=Math.hypot(...d);if(len<1)return null;
   let x,y;const pos=c.pos?this.screen(c.pos):null;
   if(kind==="hdistance"){const v=pos?pos[1]:Math.min(a[1],b[1])-23;x=[a[0],v];y=[b[0],v];}
   else if(kind==="vdistance"){const v=pos?pos[0]:Math.max(a[0],b[0])+23;x=[v,a[1]];y=[v,b[1]];}
   else {const n=[-d[1]/len,d[0]/len],offset=pos?dot(sub(pos,a),n):23;x=add(a,n,offset);y=add(b,n,offset);}
   return {lines:[[a,x],[b,y],[x,y]],arrows:[[x,y],[y,x]],label:pos||add(x,sub(y,x),.5)};
  }
  if(["radius","diameter"].includes(kind)&&e&&["circle","arc","ellipse","ellipse_arc"].includes(e.type)){
   const center=points[e.c];if(!center)return null;
   const r=e.type==="arc"?distance(center,points[e.p1]):e.r;if(!(r>0))return null;
   const pos=c.pos||add(center,[.9,.9],r),dir=sub(pos,center),length=Math.hypot(...dir);
   const unit=length>1e-12?dir.map(x=>x/length):[1,0];
   const origin=this.screen(center),edge=this.screen(add(center,unit,r)),label=this.screen(pos);
   const start=kind==="diameter"?this.screen(add(center,unit,-r)):origin;
   const lines=[[start,edge]],arrows=[[edge,origin]];
   if(length>r)lines.push([edge,label]);
   if(kind==="diameter")arrows.push([start,origin]);
   return {lines,arrows,label};
  }
  if(kind==="angle"&&refs.length===2){
   const f=entities[refs[1]];if(e?.type!=="line"||f?.type!=="line")return null;
   const midpoint=line=>add(points[line.p1],sub(points[line.p2],points[line.p1]),.5);
   const a=midpoint(e),b=midpoint(f),label=this.screen(c.pos||add(a,sub(b,a),.5));
   return {lines:[[this.screen(a),label],[this.screen(b),label]],label,dashed:true};
  }
  return null;
 }
 drawDimensions(){
  const overlay=$("dimension-overlay"),ctx=this.ctx;
  if(!this.active||!$("sk-show-constraints").checked){overlay.replaceChildren();return;}
  const wanted=new Set();
  const dimensions=this.dimensionPreview?[...this.state.draft.constraints,{...this.dimensionPreview,id:"dimension-preview"}]:this.state.draft.constraints;
  for(const constraint of dimensions){
   const c=this.labelPreview?.id===constraint.id?{...constraint,pos:this.labelPreview.pos}:constraint;
   if(typeof c.value!=="number")continue;
   const g=this.dimensionGeometry(c);if(!g)continue;
   let el=[...overlay.children].find(n=>n.dataset.constraintId===c.id);
   const hovered=this.tool==="select"&&!this.constraintTool&&el?.matches("button:hover");
   const active=this.selection.has(c.id)||hovered;
   const color=this.state.bad.includes(c.id)?"#d93025":active?"#d98a1e":"#1f2937";
   ctx.strokeStyle=color;ctx.lineWidth=1;ctx.setLineDash(g.dashed?[4,3]:[]);
   for(const [p,q] of g.lines){ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(...q);ctx.stroke();}
   ctx.setLineDash([]);
   for(const [tip,from] of g.arrows||[]){
    const v=sub(from,tip),len=Math.hypot(...v);
    if(len<=1)continue;
    const u=v.map(x=>x/len),n=[-u[1],u[0]],base=add(tip,u,7);
    ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(...add(base,n,2.4));ctx.lineTo(...tip);ctx.lineTo(...add(base,n,-2.4));ctx.fill();
   }
   wanted.add(c.id);
   if(c.id==="dimension-preview"){
    let label=$("sk-dimension-preview");
    if(!label){label=document.createElement("span");label.id="sk-dimension-preview";label.dataset.constraintId=c.id;label.className="dimension-label";label.setAttribute("aria-hidden","true");overlay.append(label);}
    label.style.left=g.label[0]+"px";label.style.top=g.label[1]+"px";label.textContent=this.dimensionText(c);continue;
   }
   if(!el){el=document.createElement("button");el.type="button";el.className="dimension-label";el.dataset.constraintId=c.id;el.addEventListener("pointerdown",ev=>{if(ev.button!==0||this.busy)return;ev.stopPropagation();this.labelDrag={id:c.id,start:this.eventPos(ev),moved:false};el.setPointerCapture(ev.pointerId);});
    el.addEventListener("pointerenter",()=>this.draw());
    el.addEventListener("pointerleave",()=>this.draw());
    el.addEventListener("pointermove",ev=>{const d=this.labelDrag;if(!d||d.id!==c.id)return;const p=this.eventPos(ev);d.moved ||= distance(p,d.start)>4;const uv=this.uv(p);if(d.moved&&uv){this.labelPreview={id:c.id,pos:uv};this.draw();}});
    el.addEventListener("pointerup",ev=>{const d=this.labelDrag;this.labelDrag=null;this.labelPreview=null;if(d?.moved){this.skipLabelClick=true;const uv=this.uv(this.eventPos(ev));if(uv)this.change("sketch_dimension_pos",{id:c.id,uv});else this.draw();}});
    el.addEventListener("pointercancel",()=>{this.labelDrag=null;this.labelPreview=null;this.draw();});
    el.addEventListener("click",()=>{
     if(this.skipLabelClick){this.skipLabelClick=false;return;}
     if(this.selection.has(c.id))this.selection.delete(c.id);else this.selection.add(c.id);
     this.updateInfo();this.draw();
    });
    el.addEventListener("dblclick",()=>this.editDimension(c.id));
    el.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();this.editDimension(c.id);}});
    overlay.append(el);}
   el.style.left=g.label[0]+"px";el.style.top=g.label[1]+"px";el.style.color=color;
   if(el.tagName==="BUTTON"){const text=this.dimensionText(c,false);el.textContent=c.expr?`${c.expr} (${text})`:text;el.title="Двойной щелчок — изменить, перетаскивание — переместить";el.disabled=this.busy;el.setAttribute("aria-pressed",String(this.selection.has(c.id)));el.style.pointerEvents=(this.tool==="select"&&!this.constraintTool)||this.dimensionMode?"auto":"none";}
  }
  for(const el of [...overlay.children])if(!wanted.has(el.dataset.constraintId))el.remove();
 }
 drawConstraintBadges(){
  const overlay=$("constraint-overlay"),visible=$("sk-show-constraints").checked;
  overlay.hidden=!visible;if(!visible)return;
  const {entities,points,constraints}=this.state.draft,slots=new Map();
  const stale=new Map([...overlay.children].map(badge=>[badge.dataset.key,badge]));
  const selectable=this.tool==="select"&&!this.constraintTool;
  for(const constraint of constraints){
   const {id,type,refs}=constraint,glyph=constraintGlyphs[type];
   if(!glyph||type==="coincident"||type==="point_on")continue;
   for(const ref of new Set(refs.slice(0,2))){
    const entity=entities[ref];
    let anchor=points[ref]||points[entity?.c]||points[entity?.p];
    if(entity?.type==="line")anchor=add(points[entity.p1],sub(points[entity.p2],points[entity.p1]),.5);
    if(!anchor)continue;
    const key=id+":"+ref;
    let badge=stale.get(key);stale.delete(key);
    if(!badge){
     badge=document.createElement("button");badge.type="button";badge.className="constraint-badge";
     badge.dataset.key=key;badge.dataset.constraintId=id;badge.textContent=glyph;
     badge.title=constraintHints[type];
     badge.onpointerenter=()=>{this.badgeHover=id;this.draw();};
     badge.onpointerleave=()=>{this.badgeHover=null;this.draw();};
     badge.onclick=()=>{
      if(this.busy)return;
      if(this.selection.has(id))this.selection.delete(id);else this.selection.add(id);
      this.canvas.focus();this.updateInfo();this.draw();
     };
     overlay.append(badge);
    }
    const [x,y]=this.screen(anchor),slot=slots.get(ref)||0;slots.set(ref,slot+1);
    badge.style.left=(x+8+17*slot)+"px";badge.style.top=(y+6)+"px";
    badge.style.pointerEvents=selectable?"auto":"none";badge.tabIndex=selectable?0:-1;
    badge.classList.toggle("active",this.selection.has(id));badge.classList.toggle("bad",this.state.bad.includes(id));
    badge.setAttribute("aria-pressed",String(this.selection.has(id)));
   }
  }
  for(const badge of stale.values())badge.remove();
 }
 editDimension(id){
  if(this.busy||this.dimEditing)return;
  const c=this.state.draft.constraints.find(x=>x.id===id),overlay=$("dimension-overlay");
  const el=[...overlay.children].find(n=>n.dataset.constraintId===id);if(!c||!el)return;
  const input=document.createElement("input");input.type="text";input.value=c.expr||String(this.dimensionNumber(c.value,c.type));input.className="dimension-input";input.dataset.constraintId=id;input.style.left=el.style.left;input.style.top=el.style.top;input.setAttribute("aria-label","Размер");
  this.dimEditing=id;el.replaceWith(input);this.attachVariableCompletion(input);input.focus();input.select();
  let done=false;
  const close=commit=>{if(done)return;done=true;const value=input.value.trim();input.remove();this.dimEditing=null;this.draw();if(commit&&value&&value!==(c.expr||String(this.dimensionNumber(c.value,c.type))))this.change("sketch_dimension",{id,value});};
  input.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key==="Escape"){e.preventDefault();e.stopPropagation();close(e.key==="Enter");}});
  input.addEventListener("blur",()=>close(false));
 }
 line(a,b,color,width=1,dash=[]){const c=this.ctx,p=this.screen(a),q=this.screen(b);c.beginPath();c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=width;c.moveTo(...p);c.lineTo(...q);c.stroke();c.setLineDash([]);}
 drawProjectedArc(center,major,minor,start,end,color,dash){
  const c=this.ctx,origin=this.screen(center);
  const x=sub(this.screen(add(center,major)),origin),y=sub(this.screen(add(center,minor)),origin);
  c.beginPath();c.save();
  c.transform(...x,...y,...origin);c.arc(0,0,1,start,end);
  c.restore();c.strokeStyle=color;c.lineWidth=1.5;
  c.setLineDash(dash);c.stroke();c.setLineDash([]);
 }
 draw(){if(!this.active||!this.state||!this.w)return;const original=this.state;if(this.dragView&&this.drag)this.state=this.dragView;else if(this.opView&&this.opSession)this.state=this.opView;try{this.drawFrame(this.opSession?.inline?original.regions:this.state.regions);}finally{this.state=original;}if(this.opSession)this.positionOperation();this.positionOffer();}
 drawFrame(regions){this.canvas.dataset.snap=this.mouse?.label||"";this.canvas.dataset.transform=JSON.stringify({center:this.center,scale:this.scale,width:this.w,height:this.h});const c=this.ctx;
  c.clearRect(0,0,this.w,this.h);
  this.updateScaleBar(this.scale,this.state.units);
  const unit=10**Math.floor(Math.log10(24/this.scale));
  const step=unit*[1,2,5,10].find(n=>n*unit*this.scale>=24);
  const span=Math.hypot(this.w,this.h)/this.scale;
  const start=this.center.map(q=>Math.floor((q-span/2)/step)*step);
  const end=start.map(q=>q+span+step);
  for(let i=0;i<Math.floor(span/step)+2;i++){
   const x=start[0]+i*step,y=start[1]+i*step;
   this.line([x,start[1]],[x,end[1]],"rgba(88,119,150,.075)");
   this.line([start[0],y],[end[0],y],"rgba(88,119,150,.075)");
  }
  this.drawOrigin(c);
  if($("sk-show-regions").checked){c.fillStyle="rgba(78,154,215,.30)";for(const region of regions||[]){c.beginPath();for(const tri of region.triangles){c.moveTo(...this.screen(region.vertices[tri[0]]));c.lineTo(...this.screen(region.vertices[tri[1]]));c.lineTo(...this.screen(region.vertices[tri[2]]));c.closePath();}c.fill();}}
  for(const m of this.state.model_edges||[]){const color=this.mouse?.ref?.id===m.id||this.dimensionMode&&this.dimensionPicks.some(r=>r.id===m.id)?"#dca527":"#b0b6bd";for(let i=1;i<m.path.length;i++)this.line(m.path[i-1],m.path[i],color,1.4);}
  const {entities,points}=this.state.draft;
  for(const {guide} of this.state.rectangle_centres||[]){
   if(guide)this.line(points[guide[0]],points[guide[1]],"#738094",2,[6,4]);
  }
  const badgeRefs=this.state.draft.constraints.filter(c=>constraintGlyphs[c.type]&&(this.selection.has(c.id)||this.badgeHover===c.id)).flatMap(c=>c.refs);
  const highlighted=new Set([...(this.mouse?.ref?.ids||[this.mouse?.ref?.id]),...(this.constraintHover||[]),...badgeRefs,this.mouse?.relation?.id]);
  const free=new Set(this.state.free),bad=new Set(this.state.bad);
  for(const constraint of this.state.draft.constraints)if(bad.has(constraint.id))for(const ref of constraint.refs)bad.add(ref);
  const geometryColor=(id,construction=false)=>this.selection.has(id)?"#ffc740":
   highlighted.has(id)?(this.tool==="trim"?"#e76c61":"#ff9e33"):bad.has(id)?"#d9261f":construction?"#738094":free.has(id)?"#1f6bd9":"#14141a";
  c.strokeStyle="#738094";c.lineWidth=1;c.setLineDash([4,4]);
  for(const entity of Object.values(entities)){
   if(entity.type!=="spline"||!entity.poles||!entity.pts.length)continue;
   c.beginPath();c.moveTo(...this.screen(points[entity.pts[0]]));
   for(const id of entity.pts.slice(1))c.lineTo(...this.screen(points[id]));
   if(entity.closed)c.closePath();
   c.stroke();
  }
  c.setLineDash([]);
  for(const [id,paths] of Object.entries(this.state.curves)){const e=entities[id];c.strokeStyle=geometryColor(id,e.construction);c.lineWidth=this.selection.has(id)||highlighted.has(id)?3:2;c.setLineDash(e.construction?[6,4]:[]);
   for(const path of paths){if(!path.length)continue;c.beginPath();c.moveTo(...this.screen(path[0]));for(const p of path.slice(1))c.lineTo(...this.screen(p));c.stroke();}c.setLineDash([]);
  }
  for(const [id,box] of Object.entries(this.state.text_boxes||{}))if(this.selection.has(id)){
   for(let i=1;i<box.length;i++)this.line(box[i-1],box[i],"#ffbd54",1,[3,3]);
  }
  const pointEntities=new Set(Object.values(entities).filter(e=>e.type==="point").map(e=>e.p));
  for(const [id,p] of Object.entries(points)){const [x,y]=this.screen(p),size=this.selection.has(id)||highlighted.has(id)?9:pointEntities.has(id)?7:5;c.fillStyle=geometryColor(id);c.fillRect(x-size/2,y-size/2,size,size);}
  if(this.modifying()&&this.mouse?.ref?.id){
   const e=entities[this.mouse.ref.id],q=this.mouse.uv;
   if(e.type==="line"||e.type==="arc"){
    if(this.tool==="split"){const curve=this.curves().find(v=>v.id===this.mouse.ref.id);if(curve){const p=this.screen(project(curve,q));c.strokeStyle="#e89116";c.lineWidth=2;c.beginPath();c.arc(...p,5,0,tau);c.stroke();}}
    if(this.tool==="extend"){const p=points[e.p1],r=points[e.p2],end=distance(p,q)<distance(r,q)?p:r;c.strokeStyle="#e89116";c.lineWidth=2;c.beginPath();c.arc(...this.screen(end),6,0,tau);c.stroke();}
   }
  }
  this.drawDimensions();
  this.drawConstraintBadges();
  this.positionOffer();
  if(this.boxDrag?.moved){
   const {start:a,end:b}=this.boxDrag,crossing=b[0]<a[0],color=crossing?"#2ea043":"#1f6fd1";
   c.fillStyle=color+"26";c.strokeStyle=color;c.lineWidth=1.3;c.setLineDash(crossing?[5.2,2.6]:[]);
   c.fillRect(a[0],a[1],b[0]-a[0],b[1]-a[1]);c.strokeRect(a[0],a[1],b[0]-a[0],b[1]-a[1]);c.setLineDash([]);
  }

  const a=this.pendingPolygon?.points[0].uv||this.anchors[0]?.uv,b=this.pendingPolygon?.points[1].uv||this.mouse?.uv;
  if(this.pendingPolygon){const input=$("sk-sides"),[x,y]=this.screen(b);input.style.left=Math.min(this.w-55,Math.max(55,x+70))+"px";input.style.top=Math.min(this.h-13,Math.max(13,y-26))+"px";}
  if(a&&b){const color="#1f6bd9",dash=$("construction").checked?[6,4]:[];
   if(this.tool==="line_mid")this.line(add(a,sub(a,b)),b,color,1.5,dash);
   else if(this.drawingPaths?.length){
    for(const path of this.drawingPaths)for(let i=1;i<path.length;i++)this.line(path[i-1],path[i],color,1.5,dash);
    if(this.tool==="spline_cp"){
     const controls=[...this.anchors.map(p=>p.uv),b];
     for(let i=1;i<controls.length;i++)this.line(controls[i-1],controls[i],"#a4acb8",1,[2,4]);
    }
   }else if(this.tool==="arc_center"&&this.anchors.length===2){
    const first=sub(this.anchors[1].uv,a),last=sub(b,a),radius=Math.hypot(...first);
    if(radius>1e-8&&Math.hypot(...last)>1e-8){
     const from=Math.atan2(first[1],first[0]),to=Math.atan2(last[1],last[0]);
     const [start,end]=this.arcSweep<0?[to,from]:[from,to];
     const sweep=wrap(end-start);
     this.drawProjectedArc(a,[radius,0],[0,radius],start,start+(sweep>1e-9?sweep:tau),color,dash);
    }
   }else if(this.tool==="arc_tan"){
    const tangent=this.state.tangent_directions[this.anchors[0].ref.id];
    const normal=[-tangent[1],tangent[0]],v=sub(b,a),offset=dot(v,normal),along=dot(v,tangent);
    // A subpixel forward arc is a line on screen. Avoid a huge Canvas transform for its radius.
    const nearlyStraight=along>0&&Math.abs(offset)<along*.01&&distance(this.screen(b),this.screen(add(a,tangent,along)))<1;
    if(Math.abs(offset)<1e-9||nearlyStraight){
     this.line(a,b,color,1.5,dash);
    }else{
     const signedRadius=dot(v,v)/(2*offset),radius=Math.abs(signedRadius),center=add(a,normal,signedRadius);
     const first=sub(a,center),last=sub(b,center);
     const from=Math.atan2(first[1],first[0]),to=Math.atan2(last[1],last[0]);
     const [start,end]=offset>0?[from,to]:[to,from];
     this.drawProjectedArc(center,[radius,0],[0,radius],start,start+wrap(end-start),color,dash);
    }
   }else if(this.tool==="conic"&&this.anchors.length===2){
    // At the initial rho of 0.5 the three rational weights are equal.
    const end=this.anchors[1].uv;
    c.beginPath();c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=1.5;
    c.moveTo(...this.screen(a));c.quadraticCurveTo(...this.screen(b),...this.screen(end));
    c.stroke();c.setLineDash([]);
    this.line(a,b,"#a4acb8",1,[2,4]);this.line(b,end,"#a4acb8",1,[2,4]);
   }else if(this.tool==="ellipse_arc"&&(this.anchors.length===2||this.anchors.length===3)){
    const axis=sub(this.anchors[1].uv,a),major=Math.hypot(...axis);
    if(major>1e-8){
     const normal=[-axis[1]/major,axis[0]/major],widthPoint=this.anchors[2]?.uv??b;
     const minor=Math.abs(dot(sub(widthPoint,a),normal));
     if(minor>1e-8){
      this.drawProjectedArc(a,axis,normal.map(n=>n*minor),0,tau,color,this.anchors.length===3?[2,3]:dash);
     }else this.line(add(a,axis,-1),this.anchors[1].uv,color,1.5,dash);
    }
   }else if(this.tool==="ellipse"&&this.anchors.length===2){
    const d=sub(this.anchors[1].uv,a),A=Math.hypot(...d);if(A>1e-8){const n=[-d[1]/A,d[0]/A],B=Math.abs(dot(sub(b,a),n));c.strokeStyle=color;c.lineWidth=1.5;c.setLineDash(dash);c.beginPath();c.ellipse(...this.screen(a),A*this.scale,B*this.scale,-Math.atan2(d[1],d[0]),0,tau);c.stroke();c.setLineDash([]);this.line(a,this.anchors[1].uv,color,1,dash);}
   }else if(polygons.has(this.tool)||this.tool==="hexagon"){
    const n=this.tool==="hexagon"?6:this.pendingPolygon?.sides||this.polygonCount;
    const r=distance(a,b),inscribed=this.tool!=="polygon_out";
    if(r>1e-8){
     const step=tau/n,radius=inscribed?r:r/Math.cos(Math.PI/n);
     let angle=Math.atan2(b[1]-a[1],b[0]-a[0])-(inscribed?0:step/2);
     for(const target of [Math.PI/2-step/2,Math.PI/2]){
      const offset=((angle-target)%step+step)%step;
      if(Math.min(offset,step-offset)<4*Math.PI/180){
       angle+=offset<step/2?-offset:step-offset;
       break;
      }
     }
     const points=Array.from({length:n},(_,i)=>add(a,[Math.cos(angle+i*step),Math.sin(angle+i*step)],radius));
     for(let i=0;i<n;i++)this.line(points[i],points[(i+1)%n],color,1.5,dash);
    }
   }else if(splines.has(this.tool)){
    const pts=[...this.anchors.map(p=>p.uv),b];for(let i=1;i<pts.length;i++)this.line(pts[i-1],pts[i],color,1.5,dash);if($("sk-spline-closed").checked&&pts.length>2)this.line(pts.at(-1),pts[0],color,1,dash);
   }else if(this.tool==="arc"&&this.anchors.length===2){
    const end=this.anchors[1].uv,d=sub(end,a),v=sub(b,a),den=2*cross(d,v);
    if(Math.abs(den)>1e-9){const D=dot(d,d),V=dot(v,v),ctr=add(a,[(D*v[1]-V*d[1])/den,(V*d[0]-D*v[0])/den]),r=distance(ctr,a);
      const start=Math.atan2(a[1]-ctr[1],a[0]-ctr[0]),finish=Math.atan2(end[1]-ctr[1],end[0]-ctr[0]),mid=Math.atan2(b[1]-ctr[1],b[0]-ctr[0]);const ccw=wrap(mid-start)<=wrap(finish-start);c.strokeStyle=color;c.lineWidth=1.5;c.setLineDash(dash);c.beginPath();c.arc(...this.screen(ctr),r*this.scale,-start,-finish,ccw);c.stroke();c.setLineDash([]);}else this.line(a,end,color,1.5,dash);
   }else if(this.tool==="rect"||this.tool==="center_rect"){const first=this.tool==="center_rect"?add(a,sub(a,b)):a,p=[b[0],first[1]],q=[first[0],b[1]];for(const [x,y] of [[first,p],[p,b],[b,q],[q,first]])this.line(x,y,color,1.5,dash);if(this.tool==="center_rect"){this.line(first,b,color,1,dash);this.line(p,q,color,1,dash);}}else if(this.tool==="circle"){c.strokeStyle=color;c.setLineDash(dash);c.beginPath();c.arc(...this.screen(a),distance(a,b)*this.scale,0,tau);c.stroke();c.setLineDash([]);}else {this.line(this.anchors.at(-1).uv,b,color,1.5,dash);if(this.anchors.length===2)this.line(a,this.anchors[1].uv,color,1.5,dash);}}
  if(b&&["rect","center_rect"].includes(this.tool)){
   const [x,y]=this.screen(b);c.fillStyle=this.mouse.label?"#008456":"#1f6bd9";c.fillRect(x-4,y-4,8,8);
   if(a&&!this.mouse.label){
    const factor=this.tool==="center_rect"?2:1;
    const text=sub(b,a).map(n=>this.dimensionNumber(Math.abs(n)*factor).toLocaleString("ru",{maximumFractionDigits:4})).join(" × ");
    c.font="11px system-ui";c.fillStyle="#3c424c";
    c.fillText(text,Math.min(x+13,this.w-c.measureText(text).width-5),Math.max(12,y-8));
   }
  }
  if(a&&b&&this.anchors.length===1){
   let length=null,suffix="";
   if(this.tool==="line_mid")length=2*distance(a,b);
   else if(this.tool==="rect3")length=distance(a,b);
   else if(this.tool==="hexagon"){
    length=Math.sqrt(3)*distance(a,b);suffix=" A/F";
   }
   if(length!==null){
    const [x,y]=this.screen(b);
    const text=this.dimensionNumber(length).toLocaleString("ru",{maximumFractionDigits:4,useGrouping:false})+suffix;
    c.font="11px system-ui";c.fillStyle="#3c424c";
    c.fillText(text,Math.min(x+14,this.w-c.measureText(text).width-5),Math.max(12,y-10));
   }
  }
  if(this.mouse?.label&&this.tool!=="select")this.drawSnap(this.mouse);
 }
 snapLength(size){
  const unit=this.state.units,value=this.dimensionNumber(size).toLocaleString("ru",{maximumFractionDigits:4});
  return value+" "+({mm:"мм",cm:"см",m:"м"}[unit]||unit);
 }
 snapBadge(text,x,y){
  const c=this.ctx;
  c.save();c.font="bold 12px system-ui";c.textAlign="center";c.textBaseline="middle";
  const w=c.measureText(text).width+14;
  const cx=Math.max(w/2+2,Math.min(this.w-w/2-2,x)),cy=Math.max(12,Math.min(this.h-12,y));
  c.fillStyle="#006b48";c.beginPath();c.roundRect(cx-w/2,cy-10,w,20,5);c.fill();
  c.fillStyle="white";c.fillText(text,cx,cy);c.restore();
 }
 drawSnap(hit){
  const c=this.ctx,green="#008456",p=hit.uv;
  const marker=(uv,path,width=2)=>{
   c.save();c.translate(...this.screen(uv));
   c.lineJoin="round";c.lineCap="round";
   const glyph=new Path2D(path);
   c.strokeStyle="#fff";c.lineWidth=width+2.5;c.stroke(glyph);
   c.strokeStyle=green;c.lineWidth=width;c.stroke(glyph);c.restore();
  };
  for(const [from,to] of hit.segments||[]){
   this.line(from,to,green,1.5,[5,4]);
   marker(from,"M-2 -2H2V2H-2Z",1.3);
   if(distance(p,to)>1e-7)marker(to,"M-2 -2H2V2H-2Z",1.3);
  }
  if(hit.suggestion){
   const {target,source}=hit.suggestion;
   this.line(source,target,green,1,[3,5]);
   marker(target,"M0 -5L5 0L0 5L-5 0Z",1.5);
  }
  for(const src of hit.guideLines||(hit.guide?[hit.guide]:[])){
   this.line(src,p,green,1.5,[6,4]);
   marker(src,"M-3 -3H3V3H-3Z",1.5);
  }
  const glyphs={
   mirror:"M0 -7V7M-3 -4L-7 4H-3ZM3 -4L7 4H3Z",angle:"M6 4H-6L4 -5",
   step:"M-7 -4V4M0 -4V4M7 -4V4M-7 0H7",gap:"M-7 -5V5M7 -5V5M-4 0H4M-2 -2L-4 0L-2 2M2 -2L4 0L2 2",
   point:"M-5 -5H5V5H-5Z",mid:"M0 -6L6 5H-6Z",quadrant:"M0 -6L6 0L0 6L-6 0Z",
   rect_center:"M-6 -6H6V6H-6ZM-3 0H3M0 -3V3",intersection:"M-5 -5L5 5M-5 5L5 -5",
   tangent:"M-7 -5H7M0 -5A5 5 0 1 1 0 5A5 5 0 1 1 0 -5",
   parallel:"M-6 5L0 -5M0 5L6 -5",perpendicular:"M-6 5H6M0 5V-6",equal:"M-5 -3H5M-5 3H5",
   horizontal:"M-7 0H7M0 -3V3",vertical:"M0 -7V7M-3 0H3"
  };
  for(const {k,size} of hit.sizes||[]){
   const a=this.anchors[0]?.uv;
   if(!a)break;
   const mid=[...p];
   mid[k]=this.tool==="center_rect"?a[k]:(a[k]+p[k])/2;
   const [x,y]=this.screen(mid);
   this.snapBadge("= "+this.snapLength(size),x+(k?Math.sign(p[0]-a[0])*42:0),y-(k?0:Math.sign(p[1]-a[1])*19));
  }
  const kind=hit.icon||hit.relation?.kind||hit.ref?.kind||(hit.sizes?.length?"equal":null);
  const axis=hit.guideLines?.length===1&&(hit.guideLines[0][0]===p[0]?"vertical":"horizontal");
  marker(p,glyphs[kind]||(hit.guideLines?glyphs[axis]||glyphs.intersection:"M-5 0A5 5 0 1 1 5 0A5 5 0 1 1 -5 0Z"));
  const text=[];
  if(hit.value)text.push((hit.caption||"")+this.snapLength(hit.value));
  else if(hit.caption)text.push(hit.caption);
  if(hit.choices)text.push("Tab "+(hit.index+1)+"/"+hit.choices.length);
  if(text.length){
   const [x,y]=this.screen(p);
   this.snapBadge(text.join("  ·  "),x,y-22);
  }
 }
}
