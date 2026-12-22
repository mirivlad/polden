import {assemblyView} from "./assembly-view.js";

const types={fastened:"Жёсткое",revolute:"Шарнир",slider:"Ползун",cylindrical:"Цилиндрическое",planar:"Плоское",ball:"Сферическое"};
const format=value=>String(+value.toFixed(3));

export function setupAssembly({call,parts,dispose,lineGeometry,segments,onOpen,onClose}){
 const dialog=document.createElement("dialog");
 dialog.id="asm-dialog";dialog.setAttribute("aria-labelledby","asm-title");
 dialog.innerHTML=`
 <header class="menubar">
  <div class="brand"><img src="polden.svg" alt=""><strong>Полдень-САПР</strong></div>
  <strong class="document-name" id="asm-title">Сборка</strong>
  <button id="asm-new">Новая сборка</button><button id="asm-open">Открыть…</button>
  <input id="asm-file" type="file" accept=".fasm" hidden>
  <button id="asm-save" title="Скачать отдельный файл сборки со встроенными копиями деталей">Скачать .fasm</button>
 </header>
 <nav class="toolbar" aria-label="Инструменты сборки">
  <div class="tool-group">
   <button id="asm-undo" class="tool" title="Отменить" aria-label="Отменить"><img src="icons/undo.png" alt=""></button>
   <button id="asm-redo" class="tool" title="Повторить" aria-label="Повторить"><img src="icons/redo.png" alt=""></button>
  </div>
  <div class="tool-group">
   <select id="asm-source" aria-label="Деталь из модели"></select>
   <button id="asm-insert" class="asm-tool" title="Вставить деталь из модели. Первая деталь закрепляется автоматически.">
    <svg viewBox="0 0 24 24"><path d="M3 7l8-4 8 4-8 4z" fill="#87c7ff"/><path d="M3 7v9l8 5m0-10v10m8-14v4M3 7l8 4 8-4"/><path d="M18 13v8m-4-4h8" stroke="#e66b12" stroke-width="2.2"/></svg>Вставить
   </button>
  </div>
  <div class="tool-group">
   <button id="asm-start" class="asm-tool" title="Сопрячь две детали по граням или рёбрам">
    <svg viewBox="0 0 24 24"><path d="M4 13 2 11l8-8 3 3-8 8zM11 18l8-8 3 3-8 8z" fill="#b9ddfc"/><path d="M3 21 21 3" stroke="#e66b12" stroke-dasharray="3 2"/></svg>Сопрячь
   </button>
   <button id="asm-check" class="asm-tool" title="Проверить пересечения видимых деталей">
    <svg viewBox="0 0 24 24"><path fill="#d0e9fb" d="M2 4h13v13H2zM9 8h13v13H9z"/><path fill="#ff9138" d="M9 8h6v9H9z"/></svg>Пересечения
   </button>
  </div>
 </nav>
 <div id="asm-side">
  <section id="asm-tree">
   <details open><summary>Компоненты <span id="asm-count"></span></summary><div id="asm-instances" class="asm-list"></div></details>
   <details open><summary>Сопряжения <span id="asm-mate-count"></span></summary><div id="asm-mates" class="asm-list"></div></details>
  </section>
  <section id="asm-inspector">
  <div id="asm-part" hidden>
   <h3 id="asm-name"></h3>
   <div class="asm-row"><button id="asm-fixed"></button><button id="asm-hidden"></button><button id="asm-remove">Удалить</button></div>
   <div id="asm-translate"><p>Сместить по X, Y, Z (мм)</p><div class="asm-row">
    <input id="asm-x" type="number" step="any" value="0" aria-label="ΔX">
    <input id="asm-y" type="number" step="any" value="0" aria-label="ΔY">
    <input id="asm-z" type="number" step="any" value="0" aria-label="ΔZ">
   </div><div class="asm-row"><button id="asm-move">Сместить</button></div></div><hr>
  </div>
  <div id="asm-joint" hidden>
   <h3 id="asm-joint-title"></h3>
   <p id="asm-position"></p>
   <div id="asm-drive" class="asm-row"><input id="asm-step" type="number" step="any" value="30" aria-label="Шаг"><span id="asm-unit"></span>
    <button id="asm-back" aria-label="Назад">−</button><button id="asm-forward" aria-label="Вперёд">+</button></div>
   <div class="asm-row"><button id="asm-unmate">Удалить сопряжение</button></div><hr>
  </div>
  <div id="asm-connector" hidden>
   <h3>Новое сопряжение</h3><select id="asm-type" aria-label="Тип сопряжения"></select>
   <p>Выберите на двух деталях грани или рёбра. Для шарнира укажите две окружности.</p>
   <div class="asm-row"><button id="asm-face">Грань</button><button id="asm-edge">Ребро</button><button id="asm-clear">Сбросить</button></div>
   <p id="asm-picks"></p>
   <label><input id="asm-flip" type="checkbox"> Развернуть ось</label>
   <label class="asm-row">Отступ, мм <input id="asm-offset" type="number" step="any" value="0"></label>
   <div class="asm-row"><button class="primary" id="asm-mate">Создать</button><button id="asm-cancel">Отмена</button></div><hr>
  </div>
  <div id="asm-report" class="asm-list"></div>
  <p id="asm-copy" hidden title="Для обновления откройте сначала исходную модель, затем файл сборки."></p>
  <p id="asm-conflict" class="asm-warning" hidden>Проверьте выделенные красным сопряжения. Не все ограничения выполнены.</p>
  </section>
 </div>
 <div id="asm-view">
  <canvas id="asm-canvas"></canvas>
  <div id="asm-views">
   <div id="asm-cube" class="view-cube" role="group" aria-label="Навигационный куб сборки"><canvas aria-hidden="true"></canvas></div>
   <button class="tool" id="asm-iso" title="Изометрия" aria-label="Изометрия"><img src="icons/iso.png" alt=""></button>
   <button class="tool" id="asm-fit" title="Вписать" aria-label="Вписать"><img src="icons/fit.png" alt=""></button>
  </div>
  <div id="asm-empty"><img src="icons/explode_part.png" alt=""><strong>Начните сборку</strong><p id="asm-help"></p></div>
 </div>
 <footer class="document-tabs">
  <button id="asm-close" title="Вернуться в Part Studio"><img src="icons/part.png" alt=""><span></span></button>
  <div class="document-tab"><img src="icons/explode_part.png" alt="">Сборка</div>
  <span id="asm-status" role="status"></span>
  <span id="asm-dof"></span>
 </footer>`;
 document.body.append(dialog);
 const $=id=>document.getElementById("asm-"+id);
 for(const [key,name] of Object.entries(types))$("type").add(new Option(name,key));
 let view,state,selected,mode=null,picks=[],busy=false,collisions=[];
 const instance=id=>state.instances.find(i=>i.id===id);
 const confirmReplace=()=>!state?.dirty||confirm("Несохранённые изменения сборки будут потеряны. Продолжить?");
 function message(text,warning=false){
  $("status").textContent=text;$("status").classList.toggle("asm-warning",warning);
 }
 function row(parent,text,note,click,warning=false){
  const button=document.createElement("button"),small=document.createElement("small");
  const label=document.createElement("span");label.textContent=text;
  small.textContent=note;button.append(label,small);
  button.onclick=click;button.classList.toggle("asm-warning",warning);
  parent.append(button);return button;
 }
 function select(id){
  selected=id;mode=null;picks=[];collisions=[];draw();
 }
 function draw(){
  const {instances,mates}=state;
  const item=instance(selected),joint=mates.find(m=>m.id===selected);
  $("title").textContent=(state.name==="Assembly 1"?"Сборка 1":state.name)+(state.dirty?" *":"");
  $("count").textContent="("+instances.length+")";$("mate-count").textContent="("+mates.length+")";
  $("help").textContent=parts().length?"Выберите деталь вверху и нажмите «Вставить». Первая деталь закрепится автоматически.":"Откройте файл .fasm или создайте детали во вкладке модели.";
  $("start").setAttribute("aria-pressed",!!mode);
  $("dof").textContent="Степеней свободы · "+state.dof;
  $("undo").disabled=!state.undo;$("redo").disabled=!state.redo;
  $("empty").hidden=!!instances.length;
  $("start").disabled=$("check").disabled=instances.filter(i=>!i.hidden).length<2||!!mode;
  $("fit").disabled=!instances.some(i=>!i.hidden);
  $("instances").replaceChildren();$("mates").replaceChildren();
  const copies=instances.filter(i=>i.copy).length;
  for(const i of instances){
   const note=[i.fixed?"Закреплена":"",i.hidden?"Скрыта":"",i.copy&&copies!==instances.length?"Копия":""].filter(Boolean).join(" · ");
   const button=row($("instances"),i.name,note,()=>select(i.id));
   const color=document.createElement("i");
   color.style.backgroundColor="rgb("+i.color.slice(0,3).map(c=>Math.round(c*255)).join(",")+")";
   button.prepend(color);button.title=[i.name,note].filter(Boolean).join(" · ");
   button.classList.toggle("asm-muted",i.hidden);
   button.onpointerenter=()=>view.focus(i.id);
   button.onpointerleave=()=>view.focus(null);
   button.dataset.instance=i.id;button.setAttribute("aria-pressed",i===item);
  }
  for(const m of mates){
   const label=instance(m.a).name+" ↔ "+instance(m.b).name;
   const button=row($("mates"),types[m.type],label,()=>select(m.id),m.error);
   const icon=document.createElement("img");
   icon.src="icons/"+({fastened:"fix",revolute:"revolve",slider:"move"}[m.type]||"mate_connector")+".png";
   icon.alt="";button.prepend(icon);button.title=label;
   button.dataset.mate=m.id;button.setAttribute("aria-pressed",m===joint);
  }
  $("copy").hidden=!copies;
  $("copy").textContent="Встроенные копии · "+copies+". Для обновления сначала откройте исходную модель.";
  $("conflict").hidden=!mates.some(m=>m.error);
  $("part").hidden=!item;$("joint").hidden=!joint;$("connector").hidden=!mode;
  if(item){
   $("name").textContent=item.name;
   $("fixed").textContent=item.fixed?"Открепить":"Закрепить";
   $("hidden").textContent=item.hidden?"Показать":"Скрыть";
   $("translate").hidden=item.fixed||item.hidden;
  }
  if(joint){
   $("joint-title").textContent=types[joint.type]+" · "+instance(joint.a).name+" ↔ "+instance(joint.b).name;
   const slide=joint.type==="slider";
   $("drive").hidden=!(slide||["revolute","cylindrical"].includes(joint.type));
   $("unit").textContent=slide?"мм":"°";
   $("position").textContent="Угол "+format(joint.angle)+"° · Сдвиг "+format(joint.slide)+" мм";
  }
  if(mode){
   for(const kind of ["face","edge"])$(kind).setAttribute("aria-pressed",kind===mode);
   $("picks").textContent=picks.map(p=>instance(p.id).name+(p.kind==="face"?" · грань ":" · ребро ")+(p.index+1)).join(" ↔ ")||"Выберите первую деталь";
   $("mate").disabled=picks.length!==2;
  }
  view.select(joint?[joint.a,joint.b]:[selected],picks,collisions);
 }
 function report({pairs,unchecked}){
  const box=$("report");
  box.replaceChildren();
  const label=document.createElement("h3");
  label.textContent="Пересечения видимых деталей · "+pairs.length;box.append(label);
  for(const {a,b,volume} of pairs){
   row(box,instance(a).name+" ↔ "+instance(b).name,format(volume)+" мм³",()=>{
    selected=null;collisions=[a,b];draw();
   },true);
  }
  for(const [a,b] of unchecked)row(box,instance(a).name+" ↔ "+instance(b).name,"Не удалось проверить",()=>select(a),true);
  selected=null;collisions=pairs.flatMap(p=>[p.a,p.b]);draw();
 }
 async function run(action,args={}){
  if(busy)return;
  busy=true;dialog.setAttribute("aria-busy","true");message("Вычисление…");
  try{
   const result=await call("assembly",{action,...args});
   message("");
   if(action==="check"){report(result);return;}
   if(action==="save"){
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([result.file],{type:"application/json"}));
    a.download=state.name+".fasm";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    state.dirty=false;draw();return;
   }
   $("report").replaceChildren();state=result;
   if(state.dirty)message("Скачайте .fasm, чтобы сохранить изменения");
   view.load(state,["refresh","insert","open","new","remove","hidden","mate","redo","undo"].includes(action));
   if(action==="mate")selected=state.mates.at(-1).id;
   if(action==="insert")selected=state.instances.at(-1).id;
   if(["open","new","remove","unmate","undo","redo"].includes(action))selected=null;
   select(selected);
  }catch(e){message(e.message||String(e),true);}
  finally{busy=false;dialog.setAttribute("aria-busy","false");}
 }
 function pick(p){
  if(busy||!state)return;
  if(!mode){select(p?.id);return;}
  if(!p)return;
  const old=picks.findIndex(q=>q.id===p.id);
  if(old>=0)picks[old]=p;
  else if(picks.length===2)picks[1]=p;
  else picks.push(p);
  draw();
 }
 function value(key){return $(key).valueAsNumber;}
 document.getElementById("assembly").onclick=()=>{
  onOpen();$("close").querySelector("span").textContent=document.getElementById("tab-name").textContent;dialog.showModal();
  view??=assemblyView({canvas:$("canvas"),dispose,lineGeometry,segments,mode:()=>mode,pick});
  const list=parts();
  $("source").replaceChildren(...list.map(p=>new Option(p.name,p.id)));
  if(!list.length)$("source").add(new Option("Нет деталей",""));
  $("source").disabled=$("insert").disabled=!list.length;
  run("refresh");
 };
 $("close").onclick=()=>{if(!busy)dialog.close();};
 dialog.onclose=onClose;
 dialog.addEventListener("keydown",event=>{
  if(event.target.matches("input,select"))return;
  if(event.ctrlKey||event.metaKey){
   const action={KeyZ:event.shiftKey?"redo":"undo",KeyY:"redo",KeyS:"save"}[event.code];
   if(action){event.preventDefault();run(action);}
  }else if(event.key==="Delete"&&selected){
   run(instance(selected)?"remove":"unmate",{id:selected});
  }else if(event.code==="KeyF"&&!event.altKey)view.fit();
 });
 dialog.oncancel=e=>{if(busy||mode){e.preventDefault();if(!busy)select(null);}};
 $("fit").onclick=()=>view.fit();
 $("iso").onclick=()=>view.iso();
 $("new").onclick=()=>{if(confirmReplace())run("new");};
 $("open").onclick=()=>$("file").click();
 $("file").onchange=async()=>{
  const file=$("file").files[0];$("file").value="";
  if(!file||!confirmReplace())return;
  if(file.size>100*1024*1024){message("Файл больше 100 МиБ",true);return;}
  try{await run("open",{content:await file.text()});}catch(e){message(e.message,true);}
 };
 for(const action of ["undo","redo","save","check"])$(action).onclick=()=>run(action);
 $("insert").onclick=()=>run("insert",{part:$("source").value});
 for(const action of ["fixed","hidden","remove","unmate"])$(action).onclick=()=>run(action,{id:selected});
 $("move").onclick=()=>run("move",{id:selected,delta:["x","y","z"].map(value)});
 $("start").onclick=()=>{selected=null;mode="face";picks=[];collisions=[];draw();};
 $("clear").onclick=()=>{picks=[];draw();};
 $("cancel").onclick=()=>select(null);
 for(const kind of ["face","edge"])$(kind).onclick=()=>{mode=kind;draw();};
 $("mate").onclick=()=>run("mate",{a:picks[0],b:picks[1],type:$("type").value,flip:$("flip").checked,offset:value("offset")});
 $("forward").onclick=()=>run("drive",{id:selected,amount:value("step")});
 $("back").onclick=()=>run("drive",{id:selected,amount:-value("step")});
 window.addEventListener("beforeunload",e=>{if(state?.dirty){e.preventDefault();e.returnValue=true;}});
 return {confirmReplace,reset(){state=null;selected=null;view?.load({instances:[]},false);}};
}
