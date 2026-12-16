let py;
const send = stage => postMessage({stage});
const local = new URL("./", self.location.href);
const fontDirectory="/cad/fonts";
const geometryUploads={import_step:{format:"STEP",path:"/tmp/polden-import.step"},
  import_stl:{format:"STL",path:"/tmp/polden-import.stl"},
  sketch_import_dxf:{format:"DXF",path:"/tmp/polden-import.dxf"},
  sketch_import_svg:{format:"SVG",path:"/tmp/polden-import.svg"}};
let dxfWheel, dxfReady=false;
let bundledFonts;
const localFonts=[];
async function fontStorage(mode, action) {
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open("freeshape-fonts",2);
    request.onupgradeneeded=event=>{
      if(event.oldVersion===0)request.result.createObjectStore("faces",{keyPath:["family","style"]});
      if(event.oldVersion<2)request.result.createObjectStore("files",{autoIncrement:true});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const transaction=db.transaction(["faces","files"],mode);
      const result=action(transaction.objectStore("faces"),transaction.objectStore("files"));
      transaction.oncomplete=()=>resolve(result?.());
      transaction.onabort=()=>reject(transaction.error);
    });
  } finally {db.close();}
}
async function loadLocalFonts() {
  const {faces,files}=await fontStorage("readonly",(faces,files)=>{
    const entries=faces.getAll(),keys=files.getAllKeys(),contents=files.getAll();
    return ()=>({faces:entries.result,files:new Map(keys.result.map((key,i)=>[key,contents.result[i]]))});
  });
  for(const [id,font] of files)py.FS.writeFile(fontDirectory+"/stored-"+id+".sfnt",new Uint8Array(font));
  for(const {family,style,fileId,index,font} of faces){
    if(fileId!==undefined){
      if(files.has(fileId))localFonts.push({family,style,index,path:"stored-"+fileId+".sfnt"});
    }else{
      const path="legacy-"+localFonts.length+".sfnt";
      py.FS.writeFile(fontDirectory+"/"+path,new Uint8Array(font));
      localFonts.push({family,style,path,index:0});
    }
  }
}

function writeFontCatalog() {
  const imported=new Map();
  for(const {family,style,path,index} of localFonts){
    if(!imported.has(family))imported.set(family,Array(4).fill(null));
    imported.get(family)[style]={path,index};
  }
  py.FS.writeFile(fontDirectory+"/index.json",JSON.stringify({...bundledFonts,...Object.fromEntries(imported)}));
}
async function installFont(font) {
  if(!(font instanceof ArrayBuffer)||font.byteLength>100*1024*1024)throw Error("Некорректный файл шрифта");
  await py.loadPackage("fonttools");
  const path="import-"+localFonts.length+".sfnt",fullPath=fontDirectory+"/"+path;
  py.FS.writeFile(fullPath,new Uint8Array(font));
  const installed=[];
  try {
    py.globals.set("local_font_path",fullPath);
    const details=JSON.parse(py.runPython("json.dumps(web_font_details(local_font_path))"));
    if(details.error)throw Error(details.error);
    for(const face of details.faces){
      const {family,style}=face;
      if(Object.hasOwn(bundledFonts,family)||[...localFonts,...installed].some(f=>f.family===family&&f.style===style))continue;
      installed.push(face);
    }
    if(!installed.length)throw Error("Все начертания из этого файла уже установлены");
    await fontStorage("readwrite",(faces,files)=>{
      const request=files.add(font);
      request.onsuccess=()=>{
        for(const face of installed)faces.add({...face,fileId:request.result});
      };
    });
  } catch(err) {
    py.FS.unlink(fullPath);throw err;
  }
  localFonts.push(...installed.map(face=>({...face,path})));
  writeFontCatalog();
  return installed;
}

async function boot() {
  send("Loading Python / WebAssembly");
  importScripts(new URL("runtime/pyodide.js", local).href);
  const config = await (await fetch(new URL("runtime.json", local))).json();
  dxfWheel = new URL("runtime/" + config.dxfWheel, local).href;
  py = await loadPyodide({indexURL: new URL("runtime/", local).href});
  send("Loading NumPy and OCP.wasm");
  await py.loadPackage(["numpy", "micropip"]);
  py.globals.set("wheel_url", new URL("runtime/" + config.wheel, local).href);
  await py.runPythonAsync("import micropip\nawait micropip.install(wheel_url, deps=False)");
  send("Importing original FreeShape modules");
  const zip = await fetch(new URL("freeshape.zip", local));
  if (!zip.ok) throw Error("Missing FreeShape sources");
  py.unpackArchive(await zip.arrayBuffer(), "zip", {extractDir: "/cad"});
  const response = await fetch(new URL("bridge.py", local));
  if (!response.ok) throw Error("Missing Python bridge");
  const manifest=await fetch(new URL("fonts/index.json",local));
  if(!manifest.ok)throw Error("Missing CAD font catalogue");
  bundledFonts=await manifest.json();
  py.FS.mkdirTree(fontDirectory);
  await Promise.all(Object.values(bundledFonts).flat().map(async name=>{
    const file=await fetch(new URL("fonts/"+name,local));
    if(!file.ok)throw Error("Missing CAD font: "+name);
    py.FS.writeFile(fontDirectory+"/"+name,new Uint8Array(await file.arrayBuffer()));
  }));
  try {
    await loadLocalFonts();
  } catch(err) {
    console.warn("Local CAD fonts unavailable",err);
  }
  writeFontCatalog();
  py.globals.set("web_font_directory",fontDirectory);
  py.runPython("import sys, os\nsys.path.insert(0, '/cad')\nos.environ['FREESHAPE_NO_PLUGINS']='1'\nos.environ['FREESHAPE_STEP_CACHE']='off'\nos.environ['FREESHAPE_WEB_FONT_DIR']=web_font_directory");
  py.runPython(await response.text());
  return JSON.parse(py.runPython("runtime_info()"));
}
let queue = Promise.resolve();
onmessage = ({data}) => {
  const {requestId}=data;
  let {payload}=data;
  queue = queue.then(async () => {
    let uploadPath;
    try {
      if (payload.op === "init") {
        postMessage({requestId, result: await boot()});
        return;
      }
      let installedFaces;
      if(payload.op==="install_font"||payload.op==="sketch_install_font"){
        try{
          installedFaces=await installFont(payload.font);
        }catch(err){
          console.error(err);
          const message=err.name==="PythonError"?"Не удалось прочитать шрифт":err.message;
          postMessage({requestId,error:message||"Не удалось сохранить шрифт в браузере"});
          return;
        }
      }
      if(Object.hasOwn(geometryUploads,payload.op)){
        const {file,...args}=payload;
        const {format,path}=geometryUploads[payload.op];
        if(!(file instanceof File)||!file.size||file.size>100*1024*1024){
          postMessage({requestId,error:`Выберите непустой ${format} размером до 100 МиБ`});
          return;
        }
        if(payload.op==="sketch_import_dxf"&&!dxfReady){
          await py.loadPackage(["fonttools","pyparsing","typing-extensions"]);
          py.globals.set("dxf_wheel_url",dxfWheel);
          await py.runPythonAsync("await micropip.install(dxf_wheel_url, deps=False)");
          dxfReady=true;
        }
        if(payload.op==="sketch_import_svg")await py.loadPackage("fonttools");
        const bytes=new Uint8Array(await file.arrayBuffer());
        uploadPath=path;
        py.FS.writeFile(uploadPath,bytes,{canOwn:true});
        payload={...args,filename:file.name};
      }
      if(payload.op==="drawing"&&payload.action==="export"&&payload.format==="dxf"&&!dxfReady){
        await py.loadPackage(["fonttools","pyparsing","typing-extensions"]);
        py.globals.set("dxf_wheel_url",dxfWheel);
        await py.runPythonAsync("await micropip.install(dxf_wheel_url, deps=False)");
        dxfReady=true;
      }
      py.globals.set("request_json",JSON.stringify(installedFaces?{op:"refresh_fonts"}:payload));
      const reply=JSON.parse(py.runPython("dispatch(request_json)"));
      if(reply.error){console.error(reply.detail);postMessage({requestId,error:reply.error});}
      else{
        if(installedFaces){
          reply.result.installed_fonts=[...new Set(installedFaces.map(face=>face.family))];
          reply.result.installed_faces=installedFaces;
        }
        postMessage({requestId,result:reply.result});
      }
    } catch (err) {
      console.error(err);
      postMessage({requestId, error: payload.op==="init"?"Не удалось загрузить ядро FreeShape":"Ошибка вычисления"});
    } finally {
      if(uploadPath){
        try{if(py.FS.analyzePath(uploadPath).exists)py.FS.unlink(uploadPath);}
        catch(err){console.error(err);}
      }
    }
  });
};
