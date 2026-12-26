import {blank, pinPositions,Problem, type Project} from './project'
export function example(rc=true){
 const p=blank(rc?'Заряд конденсатора':'Делитель напряжения')
 p.components=[
 {id:'V1',model:'V',turn:1,x:-160,y:0,params:{value:5}},
 {id:'R1',model:'R',turn:0,x:0,y:-100,params:{value:1000}},
 {id:rc?'C1':'R2',model:rc?'C':'R',turn:1,x:160,y:0,params:{value:rc?1e-6:1000}},
 {id:'G1',model:'G',turn:0,x:0,y:100,params:{}}]
 const right=p.components[2].id
 p.wires=[{id:'W1',a:'V1.p',b:'R1.a',bends:[{x:-160,y:-100}]},{id:'W2',a:'R1.b',b:right+'.a',bends:[{x:160,y:-100}]},{id:'W3',a:'V1.n',b:'G1.g',bends:[{x:-160,y:100}]},{id:'W4',a:right+'.b',b:'G1.g',bends:[{x:160,y:100}]}]
 p.probes=[{id:'A',at:right+'.a',reference:null,quantity:'V'},{id:'B',at:'V1.p',reference:null,quantity:'V'}]
 if(rc)p.experiments[0].mode='tran'
 return p
}
export function networks(p:Project){
 const nodes=new Map<string,string>()
 for(const c of p.components)for(const pin of pinPositions(c))nodes.set(pin.key,pin.key)
 for(const j of p.junctions)nodes.set(j.id,j.id)
 for(const {a,b} of p.wires){
 const from=nodes.get(a)!,to=nodes.get(b)!
 if(from!==to)for(const [key,value] of nodes)if(value===from)nodes.set(key,to)
 }
 return nodes
}
export function compile(p:Project){
 const nodes=networks(p)
 const ground=p.components.filter(c=>c.model==='G')
 if(!ground.length)throw new Problem('ground','Добавьте землю и соедините её с минусом источника.')
 const names=new Map(ground.map(c=>[nodes.get(c.id+'.g')!,'0']))
 const net=(key:string)=>{
 const root=nodes.get(key)!
 if(!names.has(root))names.set(root,'n'+names.size)
 return names.get(root)!
 }
 const lines=['Polden SIM v1']
 const e=p.experiments[0]
 for(const [index,c] of p.components.entries()){
 if(c.model==='G')continue
 const pins=pinPositions(c).map(pin=>{
 if(!p.wires.some(w=>w.a===pin.key||w.b===pin.key))throw new Problem('unwired','Подключите вывод '+pin.key,c.id)
 return net(pin.key)
 })
 if(pins[0]===pins[1])throw new Problem('short','Выводы '+c.id+' замкнуты',c.id)
 const v=c.params.value
 lines.push([c.model+(index+1),...pins,v].join(' '))
 }
 if(!p.probes.length)throw new Problem('probe','Выберите щуп A и нажмите на вывод схемы.')
 const channels=p.probes.map(q=>({id:q.id,key:net(q.at)}))
 if(e.mode==='op')lines.push('.op')
 else if(e.mode==='tran' && e.stop/e.step<=20000)lines.push('.tran '+e.step+' '+e.stop+' 0 '+e.step+' uic')
 else throw new Problem('mode','Недоступный режим или слишком много точек')
 return {deck:lines.join('\n')+'\n.end\n',channels}
}
