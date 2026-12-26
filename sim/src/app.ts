import {terminals,split,connect,remove,duplicate,translate} from './editor'
import {checkpoint,detach,drafts} from './drafts'
let group=new Set<string>()
import {catalog,display,number,params,logic} from './catalog'
import {blank,build,check,open,serialize,next,pinPositions,Problem,maxBytes,type Project,type Point} from './project'
import {example,compile,mixedExample} from './circuit'
const el=(id:string)=>document.getElementById(id)!
const field=(id:string)=>el(id) as HTMLInputElement
const sheet=document.querySelector<SVGSVGElement>('#sheet')!
let project=example(),tool='select',selected='',start='',revision=0,dirty=false
let past:Project[]=[],future:Project[]=[]
let worker:Worker|undefined
let result:{x:Float64Array,lines:{id:string,unit:string,values:Float64Array}[]}|undefined
const colors:Record<string,string>={A:'#008981',B:'#c4670b'}
const snap=(n:number)=>Math.round(n/20)*20
function status(message:string,error=false){
 el('status').textContent=message
 el('status').classList.toggle('error',error)
}
function fail(err:unknown){
 if(err instanceof Problem&&err.target){selected=err.target;render()}
 status(err instanceof Error?err.message:String(err),true)
}
let timer=0
function stop(){
 clearTimeout(timer)
 worker?.terminate();worker=undefined
 el('run').textContent='▶ Пуск'
}
function change(p:Project,record=true){
 stop();result=undefined;revision++;dirty=true;project=p;start=''
 if(record)try{checkpoint(project);status('Черновик сохранён · «Пуск» для пересчёта')}catch{status('Черновик не сохранён. Скачайте проект на диск.',true)}
 render()
}
function edit(action:(p:Project)=>void){
 try{
 const copy=structuredClone(project)
 action(copy)
 const p=check(copy)
 if(JSON.stringify(p)===JSON.stringify(project))return
 past.push(project);if(past.length>64)past.shift()
 future=[]
 change(p)
 }catch(err){fail(err)}
}
function replace(p:Project){
 if(dirty&&!confirm('Заменить текущий проект? Сначала скачайте файл, если хотите сохранить изменения.'))return
 detach();group.clear();past=[];future=[];selected='';tool='select';change(p,false);dirty=false
 status('Проект открыт')
}
function download(text:string,name:string){
 const url=URL.createObjectURL(new Blob([text]))
 const a=document.createElement('a');a.href=url;a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function save(){
 try{download(serialize(project),project.title+'.psim');status('Запрошено скачивание проекта');dirty=false}catch(e){fail(e)}
}
function run(){
 if(worker){stop();status('Расчёт остановлен');return}
 try{
 const spec=compile(project)
 if(JSON.stringify(project.models)!==JSON.stringify(build)&&!confirm('Версии движка или моделей отличаются. Повторить расчёт с текущей сборкой?'))return
 const job=worker=new Worker('worker.js')
 el('run').textContent='■ Стоп'
 status('Выполняется расчёт…')
 timer=window.setTimeout(()=>{if(worker===job){stop();fail(new Error('Превышено время расчёта'))}},20000)
 job.onerror=e=>{if(worker===job){clearTimeout(timer);stop();fail(new Error(e.message||'Ошибка загрузки движка'))}}
 job.onmessage=({data})=>{
 if(job!==worker||data.runId!==revision)return
 clearTimeout(timer);stop()
 if(data.error)return fail(new Error(data.error))
 const {x,lines}=data
 result={x,lines}
 status('Готово · '+x.length+' отсч.')
 draw()
 }
 job.postMessage({...spec,runId:revision})
 }catch(err){fail(err)}
}
function draw(){
 const canvas=document.querySelector('canvas')!,ctx=canvas.getContext('2d')!
 const w=canvas.clientWidth,h=canvas.clientHeight,scale=devicePixelRatio
 canvas.width=w*scale;canvas.height=h*scale;ctx.scale(scale,scale)
 ctx.font='12px system-ui';ctx.fillStyle='#bad0df'
 const values=el('values');values.replaceChildren()
 if(!result){ctx.fillText('Нажмите «Пуск», чтобы получить измерения',25,38)
 values.textContent=project.probes.map(q=>q.id+' · '+q.at).join('     ')||'Щупы не установлены';return}
 const {x,lines}=result
 const mode=project.experiments[0].mode
 const position=(v:number)=>mode==='ac'?Math.log10(v):v
 const left=position(x[0]),span=position(x.at(-1)!)-left||1
 let lo=0,hi=0.001
 for(const l of lines)for(const y of l.values){lo=Math.min(lo,y);hi=Math.max(hi,y)}
 const px=(i:number)=>55+i*(w-90),py=(y:number)=>18+(hi-y)/(hi-lo)*(h-48)
 ctx.strokeStyle='#2d485b'
 for(let i=0;i<=10;i++){
 const a=i/10
 ctx.beginPath();ctx.moveTo(px(a),18);ctx.lineTo(px(a),h-30);ctx.stroke()
 if(i%2===0&&x.length>1)ctx.fillText(display(+((mode==='ac'?10**(left+a*span):left+a*span).toPrecision(3)),mode==='ac'?'Гц':mode==='tran'?'с':'В'),px(a)-12,h-9)
 if(i%2===0){
 const y=lo+a*(hi-lo)
 ctx.beginPath();ctx.moveTo(55,py(y));ctx.lineTo(w-35,py(y));ctx.stroke()
 ctx.fillText(display(+y.toPrecision(3),'В'),5,py(y)+4)
 }
 }
 for(const l of lines){
 const div=document.createElement('div');div.className=l.id
 div.textContent=l.id+' · '+project.probes.find(p=>p.id===l.id)?.at
 const strong=document.createElement('strong');strong.textContent=display(l.values.at(-1)!,l.unit);div.append(strong);values.append(div)
 ctx.strokeStyle=l.id==='A'?'#43e4c4':'#ffb35a';ctx.lineWidth=2;ctx.setLineDash(l.id==='A'?[]:[7,4])
 ctx.beginPath();ctx.moveTo(px(0),py(l.values[0]))
 x.forEach((v,i)=>ctx.lineTo(px((position(v)-left)/span),py(l.values[i])))
 ctx.lineTo(px(1),py(l.values.at(-1)!));ctx.stroke()
 }
}
function point(e:MouseEvent){
 const r=sheet.getBoundingClientRect(),v=project.view
 return {x:snap((e.clientX-r.left-r.width/2)/v.zoom+v.x),y:snap((e.clientY-r.top-r.height/2)/v.zoom+v.y)}
}
function paint(source=project){
 const {components,wires,probes,view}=source
 const width=sheet.clientWidth/view.zoom,height=sheet.clientHeight/view.zoom
 sheet.setAttribute('viewBox',[view.x-width/2,view.y-height/2,width,height].join(' '))
 const pins=terminals(source)
 const at=(key:string)=>pins.find(p=>p.key===key)!
 const parts=components.map(c=>{
 const part=catalog[c.model],vertical=c.turn%2,tx=vertical?32:0,gate=logic.includes(c.model)
 return `<g data-id="${c.id}" class="component ${ids().has(c.id)?'selected':''}" transform="translate(${c.x} ${c.y})">
 <g transform="rotate(${90*c.turn})"><rect x="-40" y="-22" width="80" height="44" rx="5" fill="${ids().has(c.id)?'#d3eeea':'transparent'}"/>
 <path d="${part.symbol}" stroke="currentColor" fill="none" stroke-width="2.6"/></g>
 ${gate?`<text text-anchor="middle" y="5">${c.model==='IN'?c.params.level:c.model}</text><text text-anchor="middle" y="-35">${c.id}</text>`:c.model==='G'?'':`<g text-anchor="${vertical?'start':'middle'}"><text class="name" x="${tx}" y="${vertical?-5:-23}">${c.id}</text><text x="${tx}" y="${vertical?16:31}">${c.params.value!=null?display(c.params.value,part.unit):c.model==="S"?(c.params.closed?"Вкл":"Выкл"):""}</text></g>`}</g>`
 }).join('')
 sheet.innerHTML=`<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c1d3df"/></pattern></defs><rect x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)"/>`+
 wires.map(w=>{
 const points=[at(w.a),...w.bends,at(w.b)].map(p=>p.x+','+p.y).join(' ')
 return `<g data-id="${w.id}"><polyline class="wire ${ids().has(w.id)?"selected":""}" points="${points}"/><polyline class="hit" points="${points}" fill="none" stroke="transparent" stroke-width="14"/></g>`
 }).join('')+parts+
 pins.map(p=>`<circle class="pin" ${p.key.includes(".")?"":"data-joint"} data-pin="${p.key}" cx="${p.x}" cy="${p.y}" r="${p.key===start?8:4}"><title>${p.key}</title></circle>`).join('')+
 probes.map(q=>`<g pointer-events="none" transform="translate(${at(q.at).x} ${at(q.at).y})"><path d="M0 0l16 -20" stroke="${colors[q.id]??'#268'}" stroke-width="2"/><circle cx="18" cy="-22" r="11" fill="${colors[q.id]??'#268'}"/><text x="18" y="-17" text-anchor="middle" style="fill:white">${q.id}</text></g>`).join('')
 el('fit').textContent=Math.round(100*view.zoom)+'%'
}
function prop(title:string,value:number,unit:string,set:(p:Project,n:number)=>void,parent='properties'){
 const label=document.createElement('label'),input=document.createElement('input')
 label.textContent=title;input.value=display(value,unit)
 input.onchange=()=>{
 const v=number(input.value,unit)
 if(!Number.isFinite(v)){input.value=display(value,unit);status('Проверьте число и единицу измерения',true);return}
 edit(p=>set(p,v))
 }
 input.onkeydown=e=>{if(e.key==='Enter')input.blur()}
 label.append(input);el(parent).append(label)
}
function render(){
 field('title').value=project.title;field('mode').value=project.experiments[0].mode
 el('rev').textContent='Ред. '+revision
 for(const key of ['select','wire','A','B'])el(key).classList.toggle('active',tool===key)
 el('parts').querySelectorAll('button').forEach(button=>button.classList.toggle('active',tool==='add:'+button.dataset.model))
 field('undo').disabled=!past.length;field('redo').disabled=!future.length
 const c=project.components.find(x=>x.id===selected)
 field('rotate').disabled=!c;field('delete').disabled=!selected;field('copy').disabled=!c
 el('properties').textContent=c?c.id+' · '+catalog[c.model].name:'Выберите элемент на схеме, чтобы изменить его параметры.'
 if(c)for(const key of Object.keys(c.params)){
 const [name,unit]=params[key]??['Номинал',catalog[c.model].unit]
 prop(name,c.params[key],key==='offset'?catalog[c.model].unit:unit,(p,n)=>p.components.find(x=>x.id===c.id)!.params[key]=n)
 }
 el('settings').replaceChildren()
 const exp=project.experiments[0]
 if(exp.mode!=='op'){
 const ac=exp.mode==='ac',tran=exp.mode==='tran'
 const sources=project.components.filter(c=>/^[VI]/.test(c.model))
 const unit=tran?'с':ac?'Гц':catalog[sources.find(c=>c.id===exp.source)?.model??sources[0]?.model]?.unit??'В'
 if(!tran){
 const label=document.createElement('label'),list=document.createElement('select')
 label.textContent='Источник'
 for(const src of sources)list.add(new Option(src.id,src.id,false,exp.source===src.id))
 list.onchange=()=>edit(p=>p.experiments[0].source=list.value)
 label.append(list);el('settings').append(label)
 prop('Начало',exp.start,unit,(p,n)=>p.experiments[0].start=n,'settings')
 }
 prop(tran?'Длительность':'Конец',exp.stop,unit,(p,n)=>p.experiments[0].stop=n,'settings')
 prop(ac?'Точек на декаду':'Шаг',exp.step,ac?'':unit,(p,n)=>p.experiments[0].step=n,'settings')
 }
 el('hint').textContent=start?'Выберите второй вывод · Esc — отмена':tool.startsWith('add:')?'Щёлкните на листе для установки':tool==='select'?'Нажмите на вывод, чтобы начать провод':'Выберите вывод на схеме'
 paint();draw()
}
function choose(nextTool:string){bends=[];start='';tool=nextTool;render()}
function terminal(pin:string){
 if(tool==='A'||tool==='B'){
 edit(p=>{p.probes=p.probes.filter(q=>q.id!==tool);p.probes.push({id:tool,at:pin,reference:null,quantity:'V'})})
 choose('select')
 }else if(!start){start=pin;render()}
 else{
 const a=start
 if(a!==pin)edit(p=>connect(p,a,pin,bends));bends=[]
 start='';render()
 }
}
let bends:Point[]=[]
function place(at:Point){
 const model=tool.slice(4)
 group.clear()
 edit(p=>{selected=next(p.components,model);p.components.push({id:selected,model,turn:0,...at,params:{...catalog[model].defaults}})})
 choose('select')
}
function ids(){return group.size?group:new Set([selected])}
let gesture:{kind:'move'|'pan'|'frame',at:Point,x:number,y:number,view:Project['view']}|undefined
let space=false
sheet.onpointerdown=e=>{
 if(e.button===2)return
 const hit=(e.target as Element).closest<SVGElement>('[data-id],[data-pin]')?.dataset
 const pan=e.button===1||space
 const at=point(e)
 if(!pan){
 if(hit?.pin&&!(e.altKey&&!hit.pin.includes('.')))return terminal(hit.pin)
 if(tool.startsWith('add:'))return place(at)
 if(start||tool==='wire'){
 if(hit?.id&&project.wires.some(w=>w.id===hit.id)){
 const from=start;let key=''
 edit(p=>{key=split(p,hit.id!,at);if(from)connect(p,from,key,bends)})
 if(!from&&project.junctions.some(j=>j.id===key))start=key
 bends=[];render();return
 }
 if(start)bends.push(at)
 return
 }
 const id=hit?.id??hit?.pin??''
 if(e.shiftKey&&id){
 if(selected)group.add(selected)
 if(group.has(id))group.delete(id);else group.add(id)
 selected=[...group][0]??'';render();return
 }
 if(!group.has(id))group.clear()
 selected=id
 }
 gesture={kind:pan?'pan':selected?'move':'frame',at,x:e.clientX,y:e.clientY,view:{...project.view}}
 sheet.setPointerCapture(e.pointerId)
 render()
}
sheet.onpointermove=e=>{
 const at=point(e)
 if(!gesture){
 if(start){
 const a=terminals(project).find(q=>q.key===start)!
 sheet.querySelector('.preview')?.remove()
 sheet.insertAdjacentHTML('beforeend',`<polyline class="wire preview" points="${[a,...bends,at].map(q=>q.x+','+q.y).join(' ')}"/>`)
 el('hint').textContent=(e.target as Element).closest('.hit,.wire')?'Соединить с проводом через узел':'Щелчок — изгиб без соединения · Esc — отмена'
 }
 return
 }
 const g=gesture
 if(g.kind==='pan'){
 const {x,y,zoom}=g.view
 project.view={x:x+(g.x-e.clientX)/zoom,y:y+(g.y-e.clientY)/zoom,zoom}
 paint()
 }else if(g.kind==='move'){
 const copy=structuredClone(project)
 translate(copy,ids(),at.x-g.at.x,at.y-g.at.y);paint(copy)
 }else{
 sheet.querySelector('.frame')?.remove()
 sheet.insertAdjacentHTML('beforeend',`<rect class="frame" x="${Math.min(g.at.x,at.x)}" y="${Math.min(g.at.y,at.y)}" width="${Math.abs(at.x-g.at.x)}" height="${Math.abs(at.y-g.at.y)}" fill="#22aacc22" stroke="#1488aa"/>`)
 }
}
sheet.onpointerup=e=>{
 const g=gesture
 if(!g)return
 gesture=undefined
 const at=point(e)
 if(g.kind==='move')edit(p=>translate(p,ids(),at.x-g.at.x,at.y-g.at.y))
 if(g.kind==='frame'&&(at.x!==g.at.x||at.y!==g.at.y)){
 group=new Set([...project.components,...project.junctions].filter(o=>(o.x-at.x)*(o.x-g.at.x)<=0&&(o.y-at.y)*(o.y-g.at.y)<=0).map(o=>o.id))
 selected=[...group][0]??''
 }
 render()
}
sheet.onpointercancel=()=>{gesture=undefined;paint()}
sheet.ondblclick=()=>{const input=el('properties').querySelector('input');input?.select()}
sheet.onwheel=e=>{
 e.preventDefault()
 const rect=sheet.getBoundingClientRect(),v=project.view
 const z=Math.min(4,Math.max(.25,v.zoom*(e.deltaY>0?.8:1.25)))
 v.x+=(e.clientX-rect.left-rect.width/2)*(1/v.zoom-1/z)
 v.y+=(e.clientY-rect.top-rect.height/2)*(1/v.zoom-1/z)
 v.zoom=z;paint()
}
sheet.ondragover=e=>e.preventDefault()
sheet.ondrop=e=>{
 e.preventDefault();const model=e.dataTransfer?.getData('application/x-polden')
 if(model&&Object.hasOwn(catalog,model)){tool='add:'+model;place(point(e))}
}
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]'))return
 const command=e.ctrlKey||e.metaKey
 if(command&&e.code==='KeyS'){e.preventDefault();(e.target as HTMLElement).blur();save();return}
 if((e.target as HTMLElement).matches('input,select,textarea'))return
 if(e.code==='Escape'){gesture=undefined;selected='';group.clear();choose('select');return}
 if(command){
 const id=({KeyZ:e.shiftKey?'redo':'undo',KeyY:'redo',KeyD:'copy'} as Record<string,string>)[e.code]
 if(id){e.preventDefault();el(id).click()}
 return
 }
 if(e.code==='Space'){space=true;return}
 if(e.code==='Delete')el('delete').click()
 if(e.code==='KeyR')el('rotate').click()
 if(e.code==='F5'){e.preventDefault();run()}
 if(e.code.startsWith('Arrow')&&selected){
 e.preventDefault();edit(p=>translate(p,ids(),e.code==='ArrowRight'?20:e.code==='ArrowLeft'?-20:0,e.code==='ArrowUp'?-20:e.code==='ArrowDown'?20:0))
 }
})
window.onkeyup=e=>{if(e.code==='Space')space=false}
window.onblur=()=>space=false
el('copy').onclick=()=>edit(p=>{group=duplicate(p,ids());selected=[...group][0]??''})
el('drafts').onclick=()=>{
 const dialog=el('recovery') as HTMLDialogElement
 const list=dialog.querySelector('section')!;list.replaceChildren()
 try{
 for(const d of drafts()){
 const row=document.createElement('div'),label=document.createElement('span')
 label.textContent=d.project?d.project.title+' · '+new Date(d.time).toLocaleString():'Неизвестный формат'
 row.append(label)
 for(const name of ['Открыть','Скачать','Удалить']){
 const b=document.createElement('button');b.textContent=name;b.disabled=name==='Открыть'&&!d.project
 b.onclick=()=>{
 if(name==='Открыть'){dialog.close();replace(d.project!)}
 if(name==='Скачать')download(d.text,'draft.psim')
 if(name==='Удалить'&&confirm('Удалить этот черновик?')){localStorage.removeItem(d.key);row.remove()}
 }
 row.append(b)
 }
 list.append(row)
 }
 if(!list.children.length)list.textContent='Нет локальных черновиков'
 dialog.showModal()
 }catch(err){fail(err)}
}
try{const count=drafts().length;if(count)el('drafts').textContent+=' ('+count+')'}catch{}
for(const [model,part] of Object.entries(catalog)){
 const b=document.createElement('button');b.dataset.model=model
 b.innerHTML=`<svg viewBox="-45 -25 90 55"><path stroke="currentColor" stroke-width="4" fill="none" d="${part.symbol}"/></svg>${part.name}`
 b.draggable=true;b.ondragstart=e=>e.dataTransfer?.setData('application/x-polden',model)
 b.onclick=e=>{choose('add:'+model);if(!e.detail){place({x:snap(project.view.x),y:snap(project.view.y)});sheet.focus()}}
 el('parts').append(b)
}
field('search').oninput=()=>{for(const b of el('parts').querySelectorAll('button'))b.style.display=(b.textContent+' '+b.dataset.model).toLowerCase().includes(field('search').value.toLowerCase())?'':'none'}
for(const id of ['select','wire','A','B'])el(id).onclick=()=>choose(id)
el('rotate').onclick=()=>edit(p=>{const c=p.components.find(c=>c.id===selected)!;c.turn=(c.turn+1)%4})
el('delete').onclick=()=>edit(p=>{remove(p,ids());group.clear();selected=''})
el('undo').onclick=()=>{if(past.length){future.push(project);change(past.pop()!)}}
el('redo').onclick=()=>{if(future.length){past.push(project);change(future.pop()!)}}
for(const [key,factor] of [['plus',1.25],['minus',0.8],['fit',0]] as const)el(key).onclick=()=>{if(!factor)project.view={x:0,y:0,zoom:1};project.view.zoom=factor?Math.min(4,Math.max(.25,project.view.zoom*factor)):1;paint()}
el('mode').onchange=()=>edit(p=>{
 const mode=field('mode').value as Project['experiments'][0]['mode']
 const [start,stop,step]=mode==='dc'?[0,5,.05]:mode==='ac'?[1,100000,40]:[0,.005,1e-6]
 p.experiments[0]={mode,start,stop,step,source:null}
})
el('netlist').onclick=()=>{try{download(compile(project).deck,project.title+'.cir')}catch(err){fail(err)}}
el('title').onchange=()=>edit(p=>p.title=field('title').value)
el('run').onclick=run;el('download').onclick=el('save').onclick=save
el('new').onclick=()=>replace(blank());el('rc').onclick=()=>replace(example());el('divider').onclick=()=>replace(example(false))
el('logic').onclick=()=>replace(mixedExample(false))
el('mixed').onclick=()=>replace(mixedExample(true))
el('open').onclick=()=>field('file').click()
let fileRequest=0
field('file').onchange=async()=>{
 const request=++fileRequest,initial=revision
 const file=field('file').files?.[0];field('file').value=''
 if(!file)return
 try{
 if(file.size>maxBytes)throw new Error('Файл больше 2 МиБ')
 const bytes=await file.arrayBuffer()
 if(request!==fileRequest||revision!==initial)return
 replace(open(bytes))
 }catch(err){status((err as Error).message,true)}
}
document.addEventListener('click',e=>document.querySelectorAll('details').forEach(d=>{if(!d.querySelector('summary')!.contains(e.target as Node))d.open=false}))
new ResizeObserver(()=>{paint();draw()}).observe(el('board'))
render();run()
el('offline').onclick=async()=>{
 try{
 if(!navigator.serviceWorker)throw Error('Для офлайн-работы откройте СИМ на localhost или по HTTPS')
 status('Сохраняем приложение на устройстве…')
 const registration=await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
 const pending=registration.installing
 if(pending)await new Promise<void>((resolve,reject)=>{
 pending.onstatechange=()=>{
 if(['installed','activated'].includes(pending.state))resolve()
 if(pending.state==='redundant')reject(Error('Не удалось сохранить приложение'))
 }
 })
 await navigator.serviceWorker.ready
 status(registration.waiting?'Обновление готово. Закройте вкладки СИМ для установки.':'Офлайн-копия готова')
 }catch(err){fail(err)}
}
