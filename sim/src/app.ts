import {catalog,display,number} from './catalog'
import {blank,build,check,open,serialize,next,pinPositions,Problem,maxBytes,type Project,type Point} from './project'
import {example,compile} from './circuit'
const el=(id:string)=>document.getElementById(id)!
const field=(id:string)=>el(id) as HTMLInputElement
const sheet=document.querySelector<SVGSVGElement>('#sheet')!
let project=example(),tool='select',selected='',start='',revision=0,dirty=false
let past:Project[]=[],future:Project[]=[]
let worker:Worker|undefined
let result:{x:number[],lines:{id:string,values:number[]}[]}|undefined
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
function change(p:Project){
 stop();result=undefined;revision++;dirty=true;project=p;start=''
 status('Схема изменена. Нажмите «Пуск» для расчёта.')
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
 past=[];future=[];selected='';tool='select';change(p);dirty=false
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
 const {deck,channels}=compile(project)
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
 const vectors=data.vectors
 const x=vectors.time??[0]
 result={x,lines:channels.map(({id,key})=>({id,values:key==='0'?x.map(()=>0):vectors[key]}))}
 status('Готово · '+x.length+' отсч.')
 draw()
 }
 job.postMessage({deck,runId:revision})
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
 let lo=0,hi=0.001
 for(const l of lines)for(const y of l.values){lo=Math.min(lo,y);hi=Math.max(hi,y)}
 const px=(i:number)=>55+i*(w-90),py=(y:number)=>18+(hi-y)/(hi-lo)*(h-48)
 ctx.strokeStyle='#2d485b'
 for(let i=0;i<=10;i++){
 const a=i/10
 ctx.beginPath();ctx.moveTo(px(a),18);ctx.lineTo(px(a),h-30);ctx.stroke()
 if(i%2===0&&x.length>1)ctx.fillText(display(a*x.at(-1)!,'с'),px(a)-12,h-9)
 if(i%2===0){
 const y=lo+a*(hi-lo)
 ctx.beginPath();ctx.moveTo(55,py(y));ctx.lineTo(w-35,py(y));ctx.stroke()
 ctx.fillText(display(+y.toPrecision(3),'В'),5,py(y)+4)
 }
 }
 for(const l of lines){
 const div=document.createElement('div');div.className=l.id
 div.textContent=l.id+' · '+project.probes.find(p=>p.id===l.id)?.at
 const strong=document.createElement('strong');strong.textContent=display(l.values.at(-1)!,'В');div.append(strong);values.append(div)
 ctx.strokeStyle=l.id==='A'?'#43e4c4':'#ffb35a';ctx.lineWidth=2;ctx.setLineDash(l.id==='A'?[]:[7,4])
 ctx.beginPath();ctx.moveTo(px(0),py(l.values[0]))
 x.forEach((v,i)=>ctx.lineTo(px(v/(x.at(-1)||1)),py(l.values[i])))
 ctx.lineTo(px(1),py(l.values.at(-1)!));ctx.stroke()
 }
}
function point(e:MouseEvent){
 const r=sheet.getBoundingClientRect(),v=project.view
 return {x:snap((e.clientX-r.left-r.width/2)/v.zoom+v.x),y:snap((e.clientY-r.top-r.height/2)/v.zoom+v.y)}
}
function paint(){
 const {components,wires,probes,view}=project
 const width=sheet.clientWidth/view.zoom,height=sheet.clientHeight/view.zoom
 sheet.setAttribute('viewBox',[view.x-width/2,view.y-height/2,width,height].join(' '))
 const pins=[...components.flatMap(pinPositions),...project.junctions.map(j=>({...j,key:j.id}))]
 const at=(key:string)=>pins.find(p=>p.key===key)!
 const parts=components.map(c=>{
 const part=catalog[c.model],vertical=c.turn%2,tx=vertical?32:0
 return `<g data-id="${c.id}" class="component ${selected===c.id?'selected':''}" transform="translate(${c.x} ${c.y})">
 <g transform="rotate(${90*c.turn})"><rect x="-40" y="-22" width="80" height="44" rx="5" fill="${selected===c.id?'#d3eeea':'transparent'}"/>
 <path d="${part.symbol}" stroke="currentColor" fill="none" stroke-width="2.6"/></g>
 ${c.model==='G'?'':`<g text-anchor="${vertical?'start':'middle'}"><text class="name" x="${tx}" y="${vertical?-5:-23}">${c.id}</text><text x="${tx}" y="${vertical?16:31}">${display(c.params.value,part.unit)}</text></g>`}</g>`
 }).join('')
 sheet.innerHTML=`<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#c1d3df"/></pattern></defs><rect x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)"/>`+
 wires.map(w=>`<polyline data-id="${w.id}" class="wire" points="${[at(w.a),...w.bends,at(w.b)].map(p=>p.x+','+p.y).join(' ')}"/>`).join('')+parts+
 pins.map(p=>`<circle class="pin" data-pin="${p.key}" cx="${p.x}" cy="${p.y}" r="${p.key===start?8:4}"><title>${p.key}</title></circle>`).join('')+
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
 field('rotate').disabled=!c;field('delete').disabled=!selected
 el('properties').textContent=c?c.id+' · '+catalog[c.model].name:'Выберите элемент на схеме, чтобы изменить его параметры.'
 if(c&&'value' in c.params)prop('Номинал',c.params.value,catalog[c.model].unit,(p,n)=>p.components.find(x=>x.id===c.id)!.params.value=n)
 el('settings').replaceChildren()
 if(field('mode').value==='tran'){
 prop('Длительность',project.experiments[0].stop,'с',(p,n)=>p.experiments[0].stop=n,'settings')
 prop('Шаг',project.experiments[0].step,'с',(p,n)=>p.experiments[0].step=n,'settings')
 }
 el('hint').textContent=start?'Выберите второй вывод · Esc — отмена':tool.startsWith('add:')?'Щёлкните на листе для установки':tool==='select'?'Нажмите на вывод, чтобы начать провод':'Выберите вывод на схеме'
 paint();draw()
}
function choose(nextTool:string){start='';tool=nextTool;render()}
function terminal(pin:string){
 if(tool==='A'||tool==='B'){
 edit(p=>{p.probes=p.probes.filter(q=>q.id!==tool);p.probes.push({id:tool,at:pin,reference:null,quantity:'V'})})
 choose('select')
 }else if(!start){start=pin;render()}
 else{
 const a=start
 if(a!==pin)edit(p=>{p.wires.push({id:next(p.wires,'W'),a,b:pin,bends:[]})})
 start='';render()
 }
}
sheet.onpointerdown=e=>{
 const hit=(e.target as Element).closest<SVGElement>('[data-id],[data-pin]')?.dataset
 if(hit?.pin)return terminal(hit.pin)
 if(tool.startsWith('add:')){
 const model=tool.slice(4)
 edit(p=>{selected=next(p.components,model);p.components.push({id:selected,model,turn:0,...point(e),params:{...catalog[model].defaults}})})
 choose('select');return
 }
 selected=hit?.id??'';render()
}
for(const [model,part] of Object.entries(catalog)){
 const b=document.createElement('button');b.dataset.model=model
 b.innerHTML=`<svg viewBox="-45 -25 90 55"><path stroke="currentColor" stroke-width="4" fill="none" d="${part.symbol}"/></svg>${part.name}`
 b.onclick=()=>choose('add:'+model)
 el('parts').append(b)
}
field('search').oninput=()=>{for(const b of el('parts').querySelectorAll('button'))b.style.display=(b.textContent+' '+b.dataset.model).toLowerCase().includes(field('search').value.toLowerCase())?'':'none'}
for(const id of ['select','wire','A','B'])el(id).onclick=()=>choose(id)
el('rotate').onclick=()=>edit(p=>{const c=p.components.find(c=>c.id===selected)!;c.turn=(c.turn+1)%4})
el('delete').onclick=()=>edit(p=>{
 p.components=p.components.filter(c=>c.id!==selected)
 const keep=(s:string)=>!s.startsWith(selected+'.')
 p.wires=p.wires.filter(w=>w.id!==selected&&keep(w.a)&&keep(w.b))
 p.probes=p.probes.filter(q=>keep(q.at))
 selected=''
})
el('undo').onclick=()=>{if(past.length){future.push(project);change(past.pop()!)}}
el('redo').onclick=()=>{if(future.length){past.push(project);change(future.pop()!)}}
for(const [key,factor] of [['plus',1.25],['minus',0.8],['fit',0]] as const)el(key).onclick=()=>{project.view.zoom=factor?Math.min(4,Math.max(.25,project.view.zoom*factor)):1;paint()}
el('mode').onchange=()=>edit(p=>p.experiments[0].mode=field('mode').value as Project['experiments'][0]['mode'])
el('title').onchange=()=>edit(p=>p.title=field('title').value)
el('run').onclick=run;el('download').onclick=el('save').onclick=save
el('new').onclick=()=>replace(blank());el('rc').onclick=()=>replace(example());el('divider').onclick=()=>replace(example(false))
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
