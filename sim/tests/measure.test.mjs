import {test} from 'node:test'
import assert from 'node:assert/strict'
import {statistics,edges,nearest,csv} from '../dist/measure.js'
test('time weighted mean and true RMS for a linear ramp',()=>{
 const x=[0,.0001,.3,1]
 const {mean,rms}=statistics(x,x,0,3)
 assert(Math.abs(mean-.5)<1e-12)
 assert(Math.abs(rms-Math.sqrt(1/3))<1e-12)
 assert.deepEqual(statistics(x,x,2,2),{mean:.3,rms:.3})
})
test('rising edges, nearest sample and CSV',()=>{
 assert.deepEqual(edges([0,1,2,3],[0,1,0,1],.5),[1,3])
 assert.equal(nearest([0,1,2,3],.6),1)
 assert.equal(csv({x:[0,1],lines:[{id:'A',values:[1,.5],unit:'лог.'}]},'с'),'X (с),A (лог.)\r\n0,1\r\n1,U')
})
