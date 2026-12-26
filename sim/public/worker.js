importScripts("ngspice.js")
onmessage=async({data:{deck,runId,channels,mode}})=>{
 try{
 const module=await createNgspiceModule()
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
 postMessage({runId,x,lines},[x.buffer,...lines.map(l=>l.values.buffer)])
 }catch(error){postMessage({runId,error:error.message})}
}
