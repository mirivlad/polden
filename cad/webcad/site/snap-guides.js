// Geometry in sketch coordinates. Capture distances are always measured on screen.
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
export const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
export const add=(a,b,t=1)=>[a[0]+b[0]*t,a[1]+b[1]*t];
const middle=(a,b)=>add(a,sub(b,a),.5);

function foot(p,a,b){
 const v=sub(b,a),length2=dot(v,v);
 if(length2<1e-16)return null;
 const t=dot(sub(p,a),v)/length2;
 return {uv:add(a,v,t),t};
}

function lineGuides(lines,offer){
 // At least one of the two finite segments must need extending.
 for(const [i,l] of lines.entries())for(const m of lines.slice(0,i)){
  const u=sub(l.b,l.a),v=sub(m.b,m.a),den=cross(u,v);
  if(Math.abs(den)<1e-10)continue;
  const delta=sub(m.a,l.a),t=cross(delta,v)/den,s=cross(delta,u)/den;
  const uv=add(l.a,u,t),segments=[];
  if(t<0||t>1)segments.push([t<0?l.a:l.b,uv]);
  if(s<0||s>1)segments.push([s<0?m.a:m.b,uv]);
  if(segments.length)offer(uv,"Пересечение продолжений","intersection",segments);
 }
}

// A pair of adjacent contours can define a pitch or a free space. These differ
// when the widths differ. Use the facing edges for the gap, never the centres.
function pairGuides(first,second,tool,a,base,offer){
 const p=first.center,r=second.center,v=sub(r,p),length=Math.hypot(...v);
 if(length<1e-8)return;
 const rect=tool==="rect";
 if(!rect){
  const next=add(r,v);
  offer(next,"Равный шаг","step",[[p,r],[r,next]],length);
 }
 if(!first.half||!second.half)return;
 const k=Math.abs(v[0])>Math.abs(v[1])?0:1,j=1-k,sign=Math.sign(v[k]);
 if(first.kind==="rect"&&Math.abs(v[j])>1e-6)return;
 const dir=v.map(n=>n/length);
 const gap=length-first.half[k]-second.half[k];
 if(gap<=1e-8)return;
 const from=add(p,dir,first.half[k]),to=add(r,dir,-second.half[k]);
 const outer=add(r,dir,second.half[k]),next=add(outer,dir,gap);
 if(!rect){
  const center=add(next,dir,second.half[k]);
  offer(center,"Равный зазор","gap",[[from,to],[outer,next]],gap);
  offer(middle(from,to),"Середина зазора","mid",[[from,to]]);
 }else if(!a){
  for(const side of [-1,1]){
   const edge=[...next];edge[j]+=side*second.half[j];
   offer(edge,"Равный зазор","gap",[[from,to],[outer,next],[next,edge]],gap);
   const step=add(r,v);step[k]-=sign*second.half[k];step[j]=edge[j];
   offer(step,"Равный шаг","step",[[p,r],[r,add(r,v)]],length);
  }
 }else{
  // Match the space on the first corner's side of a rectangle inside the gap.
  const space=sign*(a[k]-from[k]);
  if(space<=0||space>=gap/2)return;
  const b=[...base],left=[...from],right=[...to];
  b[k]=to[k]-sign*space;left[k]=a[k];right[k]=b[k];
  offer(b,"Равные зазоры","gap",[[from,left],[right,to]],space);
 }
}

export function virtualSnaps({q,a,base,tool,state,curves,screen,tolerance,guides,relations,points}){
 const hits=[],cursor=screen(q),dist=p=>distance(cursor,screen(p));
 function offer(uv,label,icon,segments,value,caption){
  const d=dist(uv);
  if(!Number.isFinite(d)||d>tolerance||a&&distance(a,uv)<1e-8)return;
  if(a&&(tool==="rect"||tool==="center_rect")&&(Math.abs(a[0]-uv[0])<1e-8||Math.abs(a[1]-uv[1])<1e-8))return;
  hits.push({uv,label,icon,segments,value,caption,d});
 }
 if(a&&tool==="circle"){
  if(relations){
   const v=sub(q,a),len=Math.hypot(...v);
   if(len>1e-8)for(const c of curves)if(c.kind==="circle"&&!c.arc&&!state.draft.entities[c.id].helper){
    const uv=add(a,v,c.r/len);
    offer(uv,"Равный диаметр","equal",[[c.c,add(c.c,v,c.r/len)],[a,uv]],2*c.r,"⌀");
   }
  }
  return hits.sort((l,m)=>l.d-m.d);
 }
 if(a&&(tool==="line"||tool==="slot")&&guides&&dist(a)>20){
  const v=sub(q,a),step=Math.PI/12,n=Math.round(Math.atan2(v[1],v[0])/step);
  if(n%6!==0&&(n%2===0||n%3===0)){
   const u=[Math.cos(n*step),Math.sin(n*step)],uv=add(a,u,dot(v,u));
   if(Math.abs(cross(u,v))<=Math.hypot(...v)*Math.sin(Math.PI/60))
    offer(uv,"Угол","angle",[[a,uv]],null,Math.round(Math.atan2(Math.abs(u[1]),Math.abs(u[0]))*180/Math.PI)+"°");
  }
 }
 if(!guides&&(!relations||!points))return hits;
 const {entities}=state.draft,lines=[],axes=[],sources=[],projected=[];
 const circle=tool==="circle",rect=tool==="rect";
 for(const c of curves){
  const e=entities[c.id];
  if(e.helper)continue;
  if(c.kind==="line"){
   if(e.construction)axes.push({...c,d:dist(middle(c.a,c.b))});
   if(!guides)continue;
   const f=foot(q,c.a,c.b);
   if(!f)continue;
   if(dist(f.uv)<=tolerance)lines.push({...c,d:dist(middle(c.a,c.b))});
   if(points&&f.t>=0&&f.t<=1)projected.push({...c,uv:f.uv,d:dist(f.uv)});
  }else if(!c.arc){
   sources.push({center:c.c,half:[c.r,c.r],kind:"circle"});
  }else if(tool==="slot"&&Math.abs(c.arc[1]-Math.PI)<1e-6){
   // Pair corresponding semicircular ends of parallel slots.
   sources.push({center:c.c,half:[c.r,c.r],kind:"cap",angle:c.arc[0]});
  }
 }
 // Bound pair matching even on large imported drawings.
 const closest=items=>items.sort((l,m)=>l.d-m.d).slice(0,12);
 if(guides)lineGuides(closest(lines),offer);
 if(!points)return hits.sort((l,m)=>l.d-m.d);
 for(const r of state.rectangle_centres||[]){
  const [p,b]=r.diagonal.map(id=>state.draft.points[id]);
  const e=entities[r.ids[0]],v=sub(state.draft.points[e.p1],state.draft.points[e.p2]);
  const half=Math.min(Math.abs(v[0]),Math.abs(v[1]))<1e-6?sub(p,b).map(n=>Math.abs(n)/2):null;
  sources.push({center:r.uv,half,kind:"rect"});
 }
 for(const e of Object.values(entities))if(e.type==="point"&&!e.helper)
  sources.push({center:state.draft.points[e.p],kind:"point"});
 const nearby=closest(sources.map(s=>({...s,d:dist(s.center)})));
 for(const [i,l] of nearby.entries())for(const m of nearby.slice(0,i)){
  if(guides&&(!rect||!a))offer(middle(l.center,m.center),"Середина между объектами","mid",[[l.center,m.center]]);
  if(!relations||l.kind!==m.kind)continue;
  if((circle&&l.kind!=="circle")||(rect&&l.kind!=="rect"))continue;
  if(tool==="slot"&&(l.kind!=="cap"||Math.cos(l.angle-m.angle)<.999999))continue;
  pairGuides(l,m,tool,a,base,offer);pairGuides(m,l,tool,a,base,offer);
 }
 if(guides){
  // Bisect the clear span between two parallel edges over their shared length.
  const sides=closest(projected);
  for(const [i,l] of sides.entries())for(const m of sides.slice(0,i)){
   const u=sub(l.b,l.a),v=sub(m.b,m.a);
   if(Math.abs(cross(u,v))>1e-7*Math.hypot(...u)*Math.hypot(...v)||dot(sub(l.uv,q),sub(m.uv,q))>=0)continue;
   const left=foot(base,l.a,l.b),right=foot(base,m.a,m.b);
   offer(middle(left.uv,right.uv),"Середина между рёбрами","mid",[[left.uv,right.uv]]);
  }
  // Reflect across the sketch axes and the closest construction lines.
  const mirrors=closest(axes);
  mirrors.push({a:[0,0],b:[1,0]},{a:[0,0],b:[0,1]});
  const targets=[...Object.values(state.draft.points),...nearby.filter(s=>s.kind==="rect").map(s=>s.center)];
  if(a&&tool==="line")targets.push(a);
  for(const axis of mirrors){
   const f=foot(q,axis.a,axis.b);
   if(!f||dist(f.uv)<tolerance)continue;
   for(const p of targets){
    const origin=foot(p,axis.a,axis.b).uv,mirror=add(origin,sub(origin,p));
    if(dist(mirror)>tolerance)continue;
    const dir=sub(axis.b,axis.a),span=18/Math.max(1,distance(screen(axis.a),screen(axis.b)));
    offer(mirror,"Зеркальная точка","mirror",[[p,mirror],[add(origin,dir,-span),add(origin,dir,span)]]);
   }
  }
 }
 return hits.sort((l,m)=>l.d-m.d);
}
