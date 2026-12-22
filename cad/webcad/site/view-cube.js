import {Quaternion, Vector3} from "three";

const faces = [
 ["top", "Top", "Сверху", [0,0,1], [1,0,0], [0,1,0]],
 ["bottom", "Bottom", "Снизу", [0,0,-1], [1,0,0], [0,-1,0]],
 ["front", "Front", "Спереди", [0,-1,0], [1,0,0], [0,0,1]],
 ["back", "Back", "Сзади", [0,1,0], [-1,0,0], [0,0,1]],
 ["right", "Right", "Справа", [1,0,0], [0,1,0], [0,0,1]],
 ["left", "Left", "Слева", [-1,0,0], [0,-1,0], [0,0,1]],
];
export const viewDirections = Object.fromEntries([["iso", [1,-1,1]], ...faces.map(f=>[f[0],f[3]])]);

const signs = [-1,1];
const halfFace = .72;
const size = 168;
const centerX = size/2,centerY = centerX-4;
const scale = 27;
const triangle = '<path d="M3 17 12 8 21 17Z" fill="currentColor"/>';
const rollArrow = '<path d="M27 5Q14 9 7 18" fill="none" stroke="currentColor" stroke-width="5.5"/><path d="m2 25 1-12 11 8Z" fill="currentColor"/>';
const turns = [
 ["up","Повернуть вид вверх на 90°",centerX,8,0],
 ["down","Повернуть вид вниз на 90°",centerX,152,180],
 ["left","Повернуть вид влево на 90°",12,centerY,-90],
 ["right","Повернуть вид вправо на 90°",156,centerY,90],
 ["roll_ccw","Повернуть экран против часовой стрелки на 90°",40,31],
 ["roll_cw","Повернуть экран по часовой стрелке на 90°",128,31],
];

function facets(){
 const vector = values=>new Vector3(...values);
 const items = faces.map(([key,label,title,n,r,u])=>{
  const normal=vector(n),right=vector(r),up=vector(u);
  const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>
   normal.clone().addScaledVector(right,i*halfFace).addScaledVector(up,j*halfFace));
  return {kind:"face",key,label,title,normal,right,up,points};
 });
 for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)for(const a of signs)for(const b of signs){
  const free=3-i-j,normal=new Vector3().setComponent(i,a).setComponent(j,b).normalize();
  const points=[[-1,true],[1,true],[1,false],[-1,false]].map(([s,first])=>
   new Vector3().setComponent(i,a*(first?1:halfFace)).setComponent(j,b*(first?halfFace:1)).setComponent(free,s*halfFace));
  items.push({kind:"edge",title:"Вид по ребру",normal,points});
 }
 for(const x of signs)for(const y of signs)for(const z of signs){
  const normal=new Vector3(x,y,z).normalize();
  const points=[x,y,z].map((_,axis)=>vector([x,y,z].map((sign,i)=>sign*(i===axis?1:halfFace))));
  items.push({kind:"corner",title:"Вид по углу",normal,points});
 }
 return items;
}

export class ViewCube {
 constructor(element,select){
  this.axisCanvas=element.querySelector("canvas");
  this.axisContext=this.axisCanvas.getContext("2d");
  this.rotation=new Quaternion();
  this.inverse=new Quaternion();
  this.validOrientation=false;
  for(const [key,title,x,y,angle] of turns){
   const button=document.createElement("button"),rolling=angle===undefined;
   button.type="button";button.className="cube-turn";button.dataset.cubeTurn=key;
   button.title=title;button.setAttribute("aria-label",title);
   button.style.left=x+"px";button.style.top=y+"px";
   if(rolling)button.classList.add("cube-roll");
   const art=rolling?rollArrow:triangle,transform=rolling?(key==="roll_cw"?"scaleX(-1)":"none"):`rotate(${angle}deg)`;
   button.innerHTML=`<svg aria-hidden="true" viewBox="0 0 ${rolling?30:24} ${rolling?30:24}" style="transform:${transform}">${art}</svg>`;
   button.onclick=()=>{
    const [right,up,back]=[0,1,2].map(i=>new Vector3().setComponent(i,1).applyQuaternion(this.camera.quaternion));
    const [direction,top]={
     up:[up,back.clone().negate()],down:[up.clone().negate(),back],
     left:[right.clone().negate(),up],right:[right,up],
     roll_ccw:[back,right],roll_cw:[back,right.clone().negate()],
    }[key];
    select(direction,top);
   };
   element.append(button);
  }
  this.items=facets();
  for(const item of this.items){
   const b=document.createElement("button");
   b.type="button";b.className=`cube-${item.kind}`;b.title=item.title;
   if(item.key)b.dataset.cubeFace=item.key;
   b.setAttribute("aria-label",item.title);
   if(item.label){item.text=document.createElement("span");item.text.textContent=item.label;b.append(item.text);}
   b.onclick=()=>select(item.normal);
   b.hidden=true;item.button=b;element.append(b);
  }
 }
 draw(camera){
  this.camera=camera;
  const orientation=camera.quaternion;
  if(this.validOrientation&&Math.abs(this.rotation.dot(orientation))>1-1e-9)return;
  this.validOrientation=true;
  this.rotation.copy(orientation);this.inverse.copy(orientation).invert();
  this.drawAxes();
  const project=v=>v.clone().applyQuaternion(this.inverse);
  for(const item of this.items){
   const {button:b}=item,n=project(item.normal);
   b.hidden=n.z<.025;
   if(b.hidden)continue;
   const polygon=item.points.map(p=>project(p)).map(p=>[centerX+scale*p.x,centerY-scale*p.y]);
   const xs=polygon.map(p=>p[0]),ys=polygon.map(p=>p[1]);
   const left=Math.min(...xs),top=Math.min(...ys);
   const width=Math.max(...xs)-left,height=Math.max(...ys)-top;
   b.style.left=left+"px";b.style.top=top+"px";b.style.width=width+"px";b.style.height=height+"px";
   b.style.clipPath="polygon("+polygon.map(([x,y])=>`${x-left}px ${y-top}px`).join(", ")+")";
   const rgb=(item.kind==="edge"?[208,219,233]:[229,235,245]).map(v=>Math.round(v+16*n.z));
   b.style.setProperty("--face-color",`rgb(${rgb.join(", ")})`);
   if(item.text){
    const r=project(item.right),u=project(item.up);
    item.text.style.transform=`translate(-50%, -50%) matrix(${r.x},${-r.y},${-u.x},${u.y},0,0)`;
   }
  }
 }
 drawAxes(){
  const ctx=this.axisContext,dpr=Math.min(window.devicePixelRatio||1,2);
  const pixels=Math.round(size*dpr);
  if(this.axisCanvas.width!==pixels||this.axisCanvas.height!==pixels){this.axisCanvas.width=pixels;this.axisCanvas.height=pixels;}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,size,size);
  ctx.font="bold 11px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";ctx.lineWidth=1.5;
  for(const [axis,label,color] of [[0,"X","#d93025"],[1,"Y","#2e9e44"],[2,"Z","#3457c6"]]){
   const v=new Vector3().setComponent(axis,1).applyQuaternion(this.inverse);
   if(Math.hypot(v.x,v.y)<.12)continue;
   ctx.beginPath();ctx.moveTo(centerX,centerY);ctx.lineTo(centerX+v.x*55,centerY-v.y*55);
   ctx.strokeStyle=color;ctx.stroke();ctx.fillStyle=color;
   ctx.fillText(label,centerX+v.x*61,centerY-v.y*61);
  }
 }
}
