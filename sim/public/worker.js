importScripts("ngspice.js")
onmessage=async({data:{deck,runId,channels,mode,hasLogic,labels}})=>{
 try{
 const module=await createNgspiceModule()
 if(hasLogic){
 const dir='/usr/lib/ngspice',scripts='/usr/share/ngspice/scripts'
 module.FS.mkdirTree(dir);module.FS.mkdirTree(scripts)
 const paths=['analog','digital'].map(name=>dir+'/'+name+'.cm')
 module.FS.writeFile(scripts+'/spinit',paths.map(path=>'codemodel '+path+'\n').join(''))
 for(const path of paths)await module.loadDynamicLibrary(path,{global:true,nodelete:true,allowUndefined:true})
 }
 const engine=new module.NgSpiceWasm()
 engine.loadNetlist(deck,'')
 engine.command('set no_mem_check')
 const code=engine.run()
 if(code)throw Error('Не удалось рассчитать схему. Проверьте подключения.')
 const raw=JSON.parse(engine.getRawResultJson())
 const plot=raw.plots.find(p=>p.name===raw.currentPlot)
 if(raw.diagnostics.errors.length||!plot||plot.name==='const')throw Error(raw.diagnostics.errors[0]||'Проверьте соединения и опорный узел')
 const vectors=new Map(plot.vectors.map(v=>[v.name,v]))
 const x=Float64Array.from(mode==='op'?[0]:vectors.get(mode==='tran'?'time':mode==='ac'?'frequency':plot.vectors.find(v=>v.name.endsWith('-sweep')).name).real)
 if(!x.length||x.length>100000||!x.every(Number.isFinite))throw Error('Превышен объём расчёта или нет данных')
 const lines=channels.map(({id,key,ref,unit,sign})=>{
 if(unit==='лог.'){
 const events=raw.events.find(event=>event.name===key)?.points
 if(!events?.length)throw Error('Не найдены цифровые события')
 let j=0
 const values=x.map(t=>{
 while(j+1<events.length&&events[j+1].step<=t)j++
 const bit=events[j].value[0]
 return bit==='0'?0:bit==='1'?1:0.5
 })
 return {id,unit,values}
 }
 const vector=name=>name==='0'?null:vectors.get(name)
 const a=vector(key),b=vector(ref)
 if(a===undefined||b===undefined)throw Error('Нет данных для щупа '+id)
 const values=x.map((_,i)=>{
 const re=((a?a.real[i]:0)-(b?b.real[i]:0))*sign
 const im=(a?.imag?.[i]??0)-(b?.imag?.[i]??0)
 return mode==='ac'?Math.hypot(re,im):re
 })
 if(!values.every(Number.isFinite))throw Error('Некорректный результат')
 return {id,unit,values}
 })
 for(const event of raw.events??[])event.name=labels[event.name]??event.name
 postMessage({runId,x,lines,events:raw.events},[x.buffer,...lines.map(l=>l.values.buffer)])
 }catch(error){postMessage({runId,error:error.message})}
}
