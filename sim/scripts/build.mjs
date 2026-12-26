import {build} from 'esbuild'
import {readdirSync,cpSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
const hash=file=>JSON.stringify(createHash('sha256').update(readFileSync(file)).digest('hex'))
rmSync('dist',{recursive:true,force:true})
cpSync('public','dist',{recursive:true})
cpSync('.engine','dist',{recursive:true})
const define={ENGINE:hash('.engine/ngspice.wasm'),MODELS:hash('src/catalog.ts')}
for(const entry of ['project','app','circuit','editor','measure']){
 await build({entryPoints:['src/'+entry+'.ts'],bundle:true,format:'esm',outfile:'dist/'+entry+'.js',define})
}
const {schema}=await import('../dist/project.js')
writeFileSync('dist/project-v1.schema.json',JSON.stringify(schema,null,2))
cpSync('node_modules/zod/LICENSE','dist/ZOD-LICENSE.txt')
const files=readdirSync('dist').sort()
const version=JSON.parse(readFileSync('package.json')).version
const worker=readFileSync('scripts/offline.js','utf8')
const fingerprint=createHash('sha256').update(worker).update(files.map(f=>f+hash('dist/'+f)).join()).digest('hex')
writeFileSync('dist/sw.js',`const CACHE="polden-sim-${version}-${fingerprint}", FILES=${JSON.stringify(files)};\n`+worker)
