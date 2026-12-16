const labels={
 Title:"Наименование","Drawing number":"Обозначение","Drawn by":"Разработал",Date:"Дата",
 Scale:"Масштаб",Size:"Формат",Projection:"Проекция",Rev:"Изм.",Company:"Организация",
 Material:"Материал","General tolerances":"Общие допуски",Sheet:"Лист"
};
const colors={TITLE_LABEL:"#516074",DIM_LOST:"#d93025",BORDER_TEXT:"#516074"};

function svgNode(tag,attrs){
 const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
 for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
 return node;
}

function renderSheet({size:[width,height],items,styles,views,annotations,scale,format},english){
 const svg=svgNode("svg",{viewBox:`0 0 ${width} ${height}`,width:width+"mm",height:height+"mm"});
 svg.dataset.views=String(views.length);
 svg.dataset.annotations=String(annotations.length);
 svg.dataset.scale=scale;
 svg.dataset.format=format;
 // The kernel measures from the bottom left, in paper millimetres.
 const drawing=svgNode("g",{transform:`translate(0 ${height}) scale(1 -1)`,stroke:"#17202b",fill:"none"});
 svg.append(drawing);
 for(const [kind,layer,owner,a,b,c,d,align,vertical] of items){
  let node;
  if(kind==="text"){
   node=svgNode("text",{transform:`translate(${a}) rotate(${d}) scale(1 -1)`,
    "text-anchor":align==="center"?"middle":"start","font-size":c*1.25,stroke:"none",
    "dominant-baseline":vertical==="top"?"hanging":vertical==="middle"?"central":"alphabetic",
    fill:colors[layer]||"#17202b"});
   node.textContent=!english&&layer==="TITLE_LABEL"?labels[b]??b:b;
   if(owner)node.setAttribute("data-owner",owner);
   node.setAttribute("data-layer",layer);
   drawing.append(node);
   continue;
  }
  if(kind==="line")node=svgNode("line",{x1:a[0],y1:a[1],x2:b[0],y2:b[1]});
  else if(kind==="circle")node=svgNode("circle",{cx:a[0],cy:a[1],r:b});
  else if(kind==="poly")node=svgNode("polyline",{points:a.join(" ")});
  else if(kind==="arc"){
   const point=angle=>[a[0]+b*Math.cos(angle*Math.PI/180),a[1]+b*Math.sin(angle*Math.PI/180)];
   node=svgNode("path",{d:`M${point(c)} A${b} ${b} 0 ${d-c>180?1:0} 1 ${point(d)}`});
  }else if(kind==="tri")node=svgNode("polygon",{points:[a,b,c].join(" "),fill:layer==="DIM_LOST"?"#d93025":"#17202b"});
  else throw Error("Неизвестный элемент чертежа");
  const [pen,dash]=styles[layer]||[.25,null];
  node.setAttribute("stroke-width",pen);
  if(dash)node.setAttribute("stroke-dasharray",dash.join(" "));
  node.setAttribute("data-layer",layer);
  if(owner)node.setAttribute("data-owner",owner);
  drawing.append(node);
 }
 return svg;
}

function downloadFile(result){
 const bytes=Uint8Array.from(atob(result.file),c=>c.charCodeAt(0));
 const url=URL.createObjectURL(new Blob([bytes],{type:result.mime||"application/octet-stream"}));
 const link=document.createElement("a");
 link.href=url;link.download=result.name||"drawing";document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export function setupDrawing(request,changed){
 const button=document.getElementById("drawing"),dialog=document.getElementById("drawing-dialog");
 const paper=dialog.querySelector("figure"),output=dialog.querySelector("output");
 const hint=document.getElementById("drawing-hint"),english=document.documentElement.lang==="en";
 const tr=(ru,en)=>english?en:ru;
 const control=id=>dialog.querySelector("#"+id);
 if(english)for(const item of [button,...dialog.querySelectorAll("[data-en]")])item.textContent=item.dataset.en;
 let sheet=null,mode=null,parent=null,working=false;

 function status(message){
  if(!sheet)return;
  const base=`${sheet.format} · ${sheet.scale} · ${tr("видов","views")} ${sheet.views.length} · ${tr("размеров","dimensions")} ${sheet.annotations.length}`;
  output.textContent=message?`${base} · ${message}`:base;
 }
 function setHint(message){hint.textContent=message;}
 function updateControls(){
  for(const [id,value] of [["drawing-projection","projected"],["drawing-dimension","dimension"]]){
   const item=control(id),active=mode===value;
   item.classList.toggle("active",active);item.setAttribute("aria-pressed",String(active));
  }
  if(mode)dialog.dataset.mode=mode;else delete dialog.dataset.mode;
  control("drawing-undo").disabled=working||!sheet?.undo;
  control("drawing-redo").disabled=working||!sheet?.redo;
  control("drawing-reset").disabled=working||!sheet;
  for(const id of ["drawing-dxf","drawing-pdf","drawing-print"])control(id).disabled=working||!sheet;
 }
 function updateHint(){
  if(working)setHint(tr("Выполняется…","Working…"));
  else if(mode==="dimension")setHint(tr("Щёлкните ребро или окружность на виде","Click an edge or circle on a view"));
  else if(mode==="projected"&&!parent)setHint(tr("Выберите вид-родитель","Pick the source view"));
  else if(mode==="projected")setHint(tr("Укажите место для проекции рядом с видом","Click beside the view to place the projection"));
  else setHint(tr("Чертёж сохраняется вместе с моделью в .fshape. Размеры обновляются при изменении модели.","The drawing is saved with the model in .fshape. Dimensions follow model edits."));
 }
 function clearMode(){mode=null;parent=null;}
 function render(next,message){
  if(next)sheet=next;
  if(!sheet)return;
  const svg=renderSheet(sheet,english);
  svg.addEventListener("click",event=>{if(!working)onPaperClick(event);});
  paper.replaceChildren(svg);
  status(message);updateControls();updateHint();
 }
 async function run(args,message){
  if(working||!sheet)return null;
  working=true;updateControls();updateHint();
  try{
   const result=await request("drawing",args);
   working=false;
   if(result?.file!==undefined){
    downloadFile(result);
    render(null,message);
    return result;
   }
   changed();
   render(result,message);
   return result;
  }catch(err){
   working=false;updateControls();
   setHint(err?.message||String(err));
   return null;
  }
 }
 function paperPoint(event,svg){
  const rect=svg.getBoundingClientRect(),[width,height]=sheet.size;
  return {x:(event.clientX-rect.left)/rect.width*width,
          y:height-(event.clientY-rect.top)/rect.height*height,
          mmPerPx:width/rect.width};
 }
 function viewAt(point,pad){
  return [...sheet.views].reverse().find(v=>point.x>=v.box[0]-pad&&point.x<=v.box[2]+pad&&
   point.y>=v.box[1]-pad&&point.y<=v.box[3]+pad);
 }
 async function onPaperClick(event){
  const svg=paper.querySelector("svg"),point=paperPoint(event,svg);
  if(mode==="dimension"){
   const tolerance=Math.max(1,5*point.mmPerPx);
   await run({action:"dimension",at:[point.x,point.y],tolerance,offset:8.0});
  }else if(mode==="projected"){
   if(!parent){
    const found=viewAt(point,5*point.mmPerPx);
    if(!found){setHint(tr("Щёлкните по виду-родителю","Click the source view"));return;}
    parent=found;updateHint();return;
   }
   const box=parent.box,pad=2*point.mmPerPx;
   if(point.x>=box[0]-pad&&point.x<=box[2]+pad&&point.y>=box[1]-pad&&point.y<=box[3]+pad){
    setHint(tr("Нажмите рядом с видом, не на нём","Click beside the view, not on it"));return;
   }
   const result=await run({action:"projected",parent:parent.id,at:[point.x,point.y]});
   if(result){clearMode();updateControls();updateHint();}
  }
 }
 control("drawing-projection").onclick=async()=>{
  if(working)return;
  if(mode==="projected")clearMode();else{mode="projected";parent=null;}
  render();
 };
 control("drawing-dimension").onclick=async()=>{
  if(working)return;
  if(mode==="dimension")clearMode();else{mode="dimension";parent=null;}
  render();
 };
 control("drawing-undo").onclick=()=>run({action:"undo"});
 control("drawing-redo").onclick=()=>run({action:"redo"});
 control("drawing-reset").onclick=async()=>{
  if((sheet.views.length!==4||sheet.annotations.length)&&!confirm(tr(
   "Вернуть четыре стандартных вида и убрать размеры? Действие можно отменить.",
   "Restore the four standard views and remove dimensions? You can undo this action.")))return;
  clearMode();await run({action:"reset"},tr("авторазмещение","auto layout"));
 };
 control("drawing-dxf").onclick=()=>run({action:"export",format:"dxf"},tr("DXF · мм","DXF · mm"));
 control("drawing-pdf").onclick=()=>run({action:"export",format:"pdf"},tr("PDF · 1:1 лист","PDF · 1:1 sheet"));
 control("drawing-print").onclick=()=>window.print();
 control("drawing-close").onclick=()=>dialog.close();

 button.onclick=async()=>{
  let data;
  try{data=await request("drawing");}catch{return;}
  working=false;clearMode();render(data);
  if(!dialog.open)dialog.showModal();
 };
 dialog.onclose=()=>{
  paper.replaceChildren();clearMode();sheet=null;working=false;
  output.textContent="";hint.textContent="";updateControls();
 };
}
