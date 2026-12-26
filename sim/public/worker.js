importScripts("ngspice.js")
onmessage=async({data:{deck,runId}})=>{
 try{
 const module=await createNgspiceModule()
 const engine=new module.NgSpiceWasm()
 engine.loadNetlist(deck,'')
 engine.command('set no_mem_check')
 const code=engine.run()
 const raw=JSON.parse(engine.getRawResultJson())
 const plot=raw.plots.find(p=>p.name===raw.currentPlot)
 if(code||raw.diagnostics.errors.length||!plot)throw Error(raw.diagnostics.errors[0]||'Проверьте соединения и опорный узел')
 const vectors=Object.fromEntries(plot.vectors.map(v=>[v.name,v.real]))
 postMessage({runId,vectors})
 }catch(error){postMessage({runId,error:error.message})}
}
