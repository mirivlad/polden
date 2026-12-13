import {studioRenderer,partColor,outlineMaterial,fittedSpan} from "./cad-view.js";
import {ViewCube} from "./view-cube.js";
import * as THREE from "three";
import {OrbitControls} from "./three/examples/jsm/controls/OrbitControls.js";

export function assemblyView({canvas,dispose,lineGeometry,segments,mode,pick}){
 const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setPixelRatio(Math.min(2,devicePixelRatio));
 const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,10000);
 camera.up.set(0,0,1);
 camera.position.set(1,-1.6,1.15);
 const controls=new OrbitControls(camera,canvas);
 const parts=new THREE.Group(),highlight=new THREE.Group();
 scene.add(parts,highlight);
 const studio=studioRenderer(renderer,scene,camera);
 controls.mouseButtons.LEFT=-1;
 controls.mouseButtons.MIDDLE=THREE.MOUSE.PAN;
 controls.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
 function orient(direction,up){
  const distance=camera.position.distanceTo(controls.target);
  camera.up.copy(up||new THREE.Vector3(0,Math.abs(direction.z)===1?direction.z:0,Math.abs(direction.z)===1?0:1));
  camera.position.copy(controls.target).addScaledVector(direction,distance);
  controls.update();render();
 }
 const cube=new ViewCube(document.getElementById("asm-cube"),orient);
 let span=100,solids=[],lines=[],chosen=[],hover=null,down=null;
 function render(){if(canvas.clientWidth){studio.render();cube.draw(camera);}}
 controls.addEventListener("change",render);
 function resize(){
  const {clientWidth:w,clientHeight:h}=canvas;
  if(!w||!h)return;
  renderer.setSize(w,h,false);
  camera.right=span*w/h/2;camera.left=-camera.right;
  camera.top=span/2;camera.bottom=-camera.top;
  camera.updateProjectionMatrix();render();
 }
 new ResizeObserver(resize).observe(canvas);
 function fit(){
  const box=new THREE.Box3().setFromObject(parts);
  if(box.isEmpty())return;
  const radius=Math.max(.01,box.getSize(new THREE.Vector3()).length()/2);
  const direction=camera.position.clone().sub(controls.target).normalize();
  box.getCenter(controls.target);
  camera.position.copy(controls.target).addScaledVector(direction,radius*4);
  camera.zoom=1;camera.near=.001*radius;camera.far=radius*20;
  span=fittedSpan(box,camera,canvas);
  controls.update();resize();
 }
 function place(object,inst,data){
  object.matrixAutoUpdate=false;object.matrix.set(...inst.T.flat());
  object.userData={inst,data};parts.add(object);
 }
 function load(state,refit){
  dispose(parts);dispose(highlight);solids=[];lines=[];chosen=[];hover=null;
  for(const inst of state.instances){
   if(inst.hidden)continue;
   const data=state.meshes[inst.mesh],geometry=lineGeometry(data.vertices);
   geometry.setIndex(data.triangles);
   geometry.setAttribute("normal",new THREE.Float32BufferAttribute(data.normals,3));
   const mesh=studio.mesh(geometry,partColor(inst.color));
   place(mesh,inst,data);solids.push(mesh);
   const coords=[],indices=[];
   data.edges.forEach((v,index)=>{
    segments(v,coords);
    for(let i=3;i<v.length;i+=3)indices.push(index);
   });
   const edges=new THREE.LineSegments(lineGeometry(coords),outlineMaterial());
   place(edges,inst,data);edges.userData.indices=indices;lines.push(edges);
  }
  if(refit)fit();
 }
 function mark(){
  dispose(highlight);
  for(const p of [...chosen,hover]){
   if(!p)continue;
   const mesh=solids.find(o=>o.userData.inst.id===p.id);
   if(!mesh)continue;
   const {data}=mesh.userData,color=p===hover?0x00bca6:0xff9f17;
   let overlay;
   if(p.kind==="edge"){
    overlay=new THREE.Line(lineGeometry(data.edges[p.index]),new THREE.LineBasicMaterial({color,depthTest:false}));
   }else{
    const v=[];
    data.faces.forEach((face,i)=>{
     if(face!==p.index)return;
     for(let j=0;j<3;j++){
      const n=data.triangles[3*i+j]*3;
      v.push(...data.vertices.slice(n,n+3));
     }
    });
    overlay=new THREE.Mesh(lineGeometry(v),new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide,transparent:true,opacity:.65,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
   }
   overlay.matrixAutoUpdate=false;overlay.matrix.copy(mesh.matrix);overlay.renderOrder=2;
   highlight.add(overlay);
  }
  render();
 }
 function focus(id){
  for(const mesh of solids)mesh.material.emissive.setHex(mesh.userData.inst.id===id?0x193856:0);
  render();
 }
 function select(ids,picks,collisions){
  chosen=picks;hover=null;
  for(const mesh of solids){
   const {inst}=mesh.userData;
   mesh.material.emissive.setHex(0);
   mesh.material.color.copy(partColor(inst.color));
   if(collisions.includes(inst.id))mesh.material.color.setHex(0xf76943);
   else if(ids.includes(inst.id))mesh.material.color.lerp(new THREE.Color(0x3997ef),.26);
  }
  mark();
 }
 const ray=new THREE.Raycaster();
 function hit(e){
  const rect=canvas.getBoundingClientRect();
  ray.setFromCamera({x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height},camera);
  const face=ray.intersectObjects(solids,false)[0];
  const edge=mode()==="edge";
  const tolerance=6*span/camera.zoom/rect.height;
  ray.params.Line.threshold=tolerance;
  const h=edge?ray.intersectObjects(lines,false)[0]:face;
  if(!h||(edge&&face&&h.distance>face.distance+2*tolerance))return null;
  const {inst,data,indices}=h.object.userData;
  return {id:inst.id,point:h.point.toArray(),kind:edge?"edge":"face",index:edge?indices[h.index/2]:data.faces[h.faceIndex]};
 }
 canvas.addEventListener("pointerdown",e=>{down=e.button===0?[e.clientX,e.clientY]:null;});
 canvas.addEventListener("pointerup",e=>{
  if(down&&Math.hypot(e.clientX-down[0],e.clientY-down[1])<4)pick(hit(e));
  down=null;
 });
 canvas.addEventListener("pointermove",e=>{
  if(e.buttons||!mode())return;
  const p=hit(e);
  if(p?.id===hover?.id&&p?.index===hover?.index&&p?.kind===hover?.kind)return;
  hover=p;mark();
 });
 canvas.addEventListener("pointerleave",()=>{if(hover){hover=null;mark();}});
 return {fit,load,select,focus,iso:()=>orient(new THREE.Vector3(1,-1,1).normalize())};
}
