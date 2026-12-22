import * as THREE from "three";

export function setupPrintCheck({scene,dispose,invalidate,geometry,meshes,check,units}){
 const $=key=>document.getElementById("print-check"+(key?"-"+key:""));
 const dialog=$("dialog"),status=$("status"),parts=$("parts"),contacts=$("overlaps");
 const english=document.documentElement.lang==="en",tr=(ru,en)=>english?en:ru;
 if(english){
  for(const item of [$(),...dialog.querySelectorAll("[data-en]")])item.textContent=item.dataset.en;
  $("close").setAttribute("aria-label","Close print check");
 }
 const messages={
  invalid:tr("Некорректная геометрия. Проверьте операции построения.","Invalid geometry. Check the modeling operations."),
  dimensions:tr("Не удалось вычислить габариты.","Could not determine dimensions."),
  open:tr("Открытая поверхность или кривая. Замкните контур или создайте тело.","Open surface or curve. Close the profile or make a solid."),
  mesh:tr("Сетка 3MF не замкнута. Проверьте стыки граней.","Could not produce a closed 3MF mesh. Check face seams.")
 };
 const overlay=new THREE.Group();
 scene.add(overlay);
 function close(){
  if(dialog.hidden)return;
  dialog.hidden=true;parts.replaceChildren();contacts.replaceChildren();
  dispose(overlay);invalidate();
 }
 $("close").onclick=close;

 function highlight(item,problem){
  dispose(overlay);
  const color=problem?0xd73819:0x146adc;
  const surface=g=>{
   const mesh=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color,transparent:true,opacity:.48,
    side:THREE.DoubleSide,depthTest:false,depthWrite:false}));
   mesh.renderOrder=10;overlay.add(mesh);
  };
  if(item.triangles){
   const g=geometry(item.vertices);g.setIndex(item.triangles);surface(g);
   const wire=new THREE.LineSegments(new THREE.EdgesGeometry(g),new THREE.LineBasicMaterial({color:0x9b2613,depthTest:false}));
   wire.renderOrder=11;overlay.add(wire);
  }else if(item.edges?.length){
   const edges=new THREE.LineSegments(geometry(item.edges),new THREE.LineBasicMaterial({color,depthTest:false}));
   edges.renderOrder=11;overlay.add(edges);
  }else{
   const ids=item.ids||[item.id];
   for(const mesh of meshes())if(ids.includes(mesh.userData.part))surface(mesh.geometry.clone());
  }
  invalidate();
 }

 function row(target,item,title,detail,warning){
  const button=document.createElement("button");
  button.type="button";button.className="print-row";button.setAttribute("aria-pressed","false");
  for(const [tag,text] of [["strong",title],["span",detail],["small",warning]]){
   if(!text)continue;
   const node=document.createElement(tag);node.textContent=text;button.append(node);
  }
  button.onclick=()=>{
   const selected=button.getAttribute("aria-pressed")==="true";
   for(const other of dialog.querySelectorAll("[aria-pressed=true]"))other.setAttribute("aria-pressed","false");
   if(selected){dispose(overlay);invalidate();return;}
   button.setAttribute("aria-pressed","true");highlight(item,!!warning);
  };
  target.append(button);
  return button;
 }

 function display(report){
  const {unit,factor}=units();
  const format=value=>value.toLocaleString(english?"en-US":"ru-RU",{maximumSignificantDigits:7});
  const problem=report.parts.some(p=>p.defects.length)||report.overlaps.length||report.unchecked.length;
  status.dataset.state=problem?"warning":"ok";
  status.textContent=problem?tr("Проверьте отмеченные участки","Review the highlighted geometry"):
   tr("Тела замкнуты, пересечений нет","Closed solids, no overlaps");
  const heading=(parent,title)=>{const h=document.createElement("h3");h.textContent=title;parent.append(h);};
  if(report.overlaps.length||report.unchecked.length)heading(contacts,tr("Пересечения","Overlaps"));
  let first;
  for(const pair of report.overlaps){
   const volume=format(pair.volume/factor**3)+" "+unit+"³";
   const button=row(contacts,pair,pair.parts.join(" · "),volume,
    tr("Разнесите детали или объедините тела.","Move the parts apart or merge the solids."));
   first??=button;
  }
  for(const pair of report.unchecked){
   const message=document.createElement("p");
   message.textContent=tr("Не удалось проверить пару ","Could not check ")+pair.join(" · ");contacts.append(message);
  }
  heading(parts,tr("Габариты X × Y × Z","Dimensions X × Y × Z"));
  for(const part of report.parts){
   const name=part.name+(part.hidden?tr(" (скрыта)"," (hidden)"):"");
   const dims=part.dimensions?part.dimensions.map(value=>format(value/factor)).join(" × ")+" "+unit:"";
   const details=part.defects.map(key=>messages[key]);
   if(part.edge_count){
    details.push(tr("Проблемных рёбер — ","Defective edges — ")+part.edge_count+
     (part.edges.length/6<part.edge_count?tr(" (показана часть)"," (partial preview)"):""));
   }
   const button=row(parts,part,name,dims,details.join(" "));
   if(details.length&&!first)first=button;
  }
  first?.click();
 }

 $().onclick=async()=>{
  close();dialog.hidden=false;
  delete status.dataset.state;
  status.textContent=tr("Проверка геометрии…","Checking geometry…");
  try{
   const report=await check();
   if(!dialog.hidden)display(report);
  }catch(err){status.dataset.state="warning";status.textContent=err.message;}
 };
 return {close};
}
