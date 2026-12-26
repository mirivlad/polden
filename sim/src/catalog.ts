// Named pins remain stable when an instance moves or rotates.
export type Part = {name:string, pins:string[], defaults:Record<string,number>, unit:string, symbol:string}
export const catalog: Record<string,Part> = {
 V:{name:'Источник напряжения',pins:['p','n'],defaults:{value:5},unit:'В',symbol:'M-40 0H-19M19 0H40 M0 -19A19 19 0 1 1 0 19A19 19 0 1 1 0 -19 M-13 0h10m-5 -5v10M8 -5v10'},
 R:{name:'Резистор',pins:['a','b'],defaults:{value:1000},unit:'Ом',symbol:'M-40 0H-22V-9H22V9H-22V0M22 0H40'},
 C:{name:'Конденсатор',pins:['a','b'],defaults:{value:1e-6},unit:'Ф',symbol:'M-40 0H-5M-5 -16v32M5 -16v32M5 0H40'},
 G:{name:'Земля',pins:['g'],defaults:{},unit:'',symbol:'M0 0v15M-16 15h32M-10 21h20M-4 27h8'}
}
export function display(value:number,unit=''){
 const [k,p]=([[1e9,'Г'],[1e6,'М'],[1e3,'к'],[1,''],[1e-3,'м'],[1e-6,'мк'],[1e-9,'н'],[1e-12,'п']] as [number,string][]).find(([n])=>Math.abs(value)>=n)??[1,'']
 return Number((value/k).toPrecision(6)).toString().replace('.',',')+' '+p+unit
}
export function number(text:string,unit:string){
 let s=text.trim().replace(',','.').replaceAll(' ','')
 if(unit && s.endsWith(unit))s=s.slice(0,-unit.length)
 const prefix:Record<string,number>={Г:1e9,G:1e9,M:1e6,М:1e6,k:1e3,K:1e3,к:1e3,m:1e-3,м:1e-3,мк:1e-6,u:1e-6,µ:1e-6,μ:1e-6,н:1e-9,n:1e-9,p:1e-12,п:1e-12}
 const match=/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(.*)$/.exec(s)
 return match?Number(match[1])*(match[2]?prefix[match[2]]:1):NaN
}
