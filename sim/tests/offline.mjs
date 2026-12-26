import {chromium,firefox} from 'playwright'
import assert from 'node:assert/strict'
for(const type of [chromium,firefox]){
 const b=await type.launch()
 try{
 const context=await b.newContext()
 const page=await context.newPage()
 const outside=[]
 page.on('request',req=>{if(new URL(req.url()).origin!==process.env.SIM_URL)outside.push(req.url())})
 await page.goto(process.env.SIM_URL)
 await page.click('#filemenu summary')
 await page.click('#offline')
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Офлайн')||navigator.serviceWorker.controller)
 await context.setOffline(true)
 await page.reload()
 await page.waitForFunction(()=>document.querySelector('#values strong')?.textContent.includes('4,966'))
 assert.deepEqual(outside,[])
 console.log(type.name(),'offline RC OK')
 }finally{await b.close()}
}
