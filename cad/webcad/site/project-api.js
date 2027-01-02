// Standalone CAD uses its own server. A split installation pins the API in index.html.
const platform=document.querySelector('meta[name="polden-api"]')?.content;
export function projectRequest(path,options={}){
 const base=platform||".";
 return fetch(base+"/api/v1/"+path,{...options,credentials:"include",cache:"no-store",redirect:"error"});
}
