export type Trace={id:string,unit:string,values:Float64Array}
export type EventLine={name:string,points:{step:number,value:string}[]}
export type Data={x:Float64Array,lines:Trace[],events:EventLine[]}
export function statistics(x:Float64Array,y:Float64Array,a:number,b:number){
 if(x[a]===x[b])return {mean:y[b],rms:Math.abs(y[b])}
 let area=0,square=0
 for(let i=a;i<b;i++){
 const dt=x[i+1]-x[i],u=y[i],v=y[i+1]
 area+=dt*(u+v)/2
 square+=dt*(u*u+u*v+v*v)/3
 }
 const duration=x[b]-x[a]
 return {mean:area/duration,rms:Math.sqrt(square/duration)}
}
export function edges(x:Float64Array,y:Float64Array,level:number){
 const result:number[]=[]
 for(let i=1;i<x.length;i++){
 if(y[i-1]<level&&level<=y[i])result.push(i)
 }
 return result
}
export function nearest(x:Float64Array,value:number){
 let a=0,b=x.length-1
 while(a+1<b){const m=(a+b)>>1;if(x[m]<value)a=m;else b=m}
 return Math.abs(x[a]-value)<Math.abs(x[b]-value)?a:b
}
export function csv(data:Data,unit:string){
 const header=['X ('+unit+')',...data.lines.map(l=>l.id+' ('+l.unit+')')]
 const rows=[header.join(',')]
 for(let i=0;i<data.x.length;i++)rows.push([data.x[i],...data.lines.map(l=>l.unit==='лог.'&&l.values[i]===.5?'U':l.values[i])].join(','))
 return rows.join('\r\n')
}
