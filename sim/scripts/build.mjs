import {build} from 'esbuild'
import {cpSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
const hash=file=>JSON.stringify(createHash('sha256').update(readFileSync(file)).digest('hex'))
rmSync('dist',{recursive:true,force:true})
cpSync('public','dist',{recursive:true})
cpSync('.engine','dist',{recursive:true})
const define={ENGINE:hash('.engine/ngspice.wasm'),MODELS:hash('src/catalog.ts')}
for(const entry of ['project','app']){
 await build({entryPoints:['src/'+entry+'.ts'],bundle:true,format:'esm',outfile:'dist/'+entry+'.js',define})
}
const {schema}=await import('../dist/project.js')
writeFileSync('dist/project-v1.schema.json',JSON.stringify(schema,null,2))
