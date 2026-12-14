const labels={
 Title:"Наименование","Drawing number":"Обозначение","Drawn by":"Разработал",Date:"Дата",
 Scale:"Масштаб",Size:"Формат",Projection:"Проекция",Rev:"Изм.",Company:"Организация",
 Material:"Материал","General tolerances":"Общие допуски",Sheet:"Лист"
};

function svgNode(tag,attrs){
 const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
 for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
 return node;
}

function renderSheet({size:[width,height],items,styles},english){
 const svg=svgNode("svg",{viewBox:`0 0 ${width} ${height}`,width:width+"mm",height:height+"mm"});
 // The kernel measures from the bottom left, in paper millimetres.
 const drawing=svgNode("g",{transform:`translate(0 ${height}) scale(1 -1)`,stroke:"#17202b",fill:"none"});
 svg.append(drawing);
 for(const [kind,layer,,a,b,c,d,align,vertical] of items){
  let node;
  if(kind==="text"){
   node=svgNode("text",{transform:`translate(${a}) rotate(${d}) scale(1 -1)`,
    "text-anchor":align==="center"?"middle":"start","font-size":c*1.25,stroke:"none",
    "dominant-baseline":vertical==="top"?"hanging":vertical==="middle"?"central":"alphabetic",
    fill:layer==="TITLE_LABEL"?"#516074":"#17202b"});
   node.textContent=!english&&layer==="TITLE_LABEL"?labels[b]??b:b;
   drawing.append(node);
   continue;
  }
  if(kind==="line")node=svgNode("line",{x1:a[0],y1:a[1],x2:b[0],y2:b[1]});
  else if(kind==="circle")node=svgNode("circle",{cx:a[0],cy:a[1],r:b});
  else if(kind==="poly")node=svgNode("polyline",{points:a.join(" ")});
  else if(kind==="arc"){
   const point=angle=>[a[0]+b*Math.cos(angle*Math.PI/180),a[1]+b*Math.sin(angle*Math.PI/180)];
   node=svgNode("path",{d:`M${point(c)} A${b} ${b} 0 ${d-c>180?1:0} 1 ${point(d)}`});
  }else if(kind==="tri")node=svgNode("polygon",{points:[a,b,c].join(" "),fill:"#17202b"});
  else throw Error("Неизвестный элемент чертежа");
  const [pen,dash]=styles[layer];
  node.setAttribute("stroke-width",pen);
  if(dash)node.setAttribute("stroke-dasharray",dash.join(" "));
  drawing.append(node);
 }
 return svg;
}

export function setupDrawing(request){
 const button=document.getElementById("drawing"),dialog=document.getElementById("drawing-dialog");
 const paper=dialog.querySelector("figure"),english=document.documentElement.lang==="en";
 if(english)for(const item of [button,...dialog.querySelectorAll("[data-en]")])item.textContent=item.dataset.en;
 button.onclick=async()=>{
  let sheet;
  try{sheet=await request("drawing");}catch{return;}
  paper.replaceChildren(renderSheet(sheet,english));
  dialog.querySelector("output").textContent="A4 · "+sheet.scale;
  dialog.showModal();
 };
 dialog.querySelector("#drawing-print").onclick=()=>window.print();
 dialog.onclose=()=>paper.replaceChildren();
}
